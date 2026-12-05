// Combat 1v1 en direct, atomique. Le client Prisma est injecté (serveur ou test de concurrence) : pas
// de server/db.ts ici. Le client n'envoie que des ids de Card, un code, l'id d'une partie, la version
// qu'il a vue et une intention (attaquer telle carte avec telle autre) : tout est revérifié ici par le
// moteur pur (lib/battle/engine.ts), sous le verrou de la partie.
//
// Ordre des verrous : à l'entrée (file, salle, bot), le joueur (lockPlayers), puis la partie ou la ligne de file. Une
// partie en cours se verrouille d'abord (FOR UPDATE : deux actions sur la même version, une seule passe), puis, quand
// elle se termine, ses deux joueurs ensemble par id croissant (lockPlayers, comme partout ailleurs), avant les Zeni et les PC.
//
// Hasard : une clé secrète de 32 octets par partie (rngKey, v2), jamais envoyée au navigateur avant la fin ; les
// parties d'avant la clé gardent leur graine de 31 bits (seed), pour que leurs rediffusions restent identiques.
// Les cartes engagées passent en BATTLE par updateMany conditionnel et reviennent en COLLECTION à la
// fin, quelle qu'elle soit (K.O., abandon, minuteur, salle expirée, file quittée).
import { Prisma, type BattleMode, type PrismaClient } from "@/generated/prisma/client";
import { BOT_NAMES, botAction, botRarities } from "@/lib/battle/bot";
import type { ClientAction } from "@/lib/battle/client-action";
import { endedTooEarly } from "@/lib/battle/anti-farm";
import { engineRules, type BattleRules } from "@/lib/battle/config";
import { applyAction, createState, type BattleSeed } from "@/lib/battle/engine";
import type { Kit } from "@/lib/battle/loadout";
import { buildSetup, fighterFrom, type FighterCard } from "@/lib/battle/stats";
import { universeOf } from "@/lib/battle/synergy";
import { botTurnGraceMs, queueFreshSeconds, queueStaleSeconds } from "@/lib/battle/timing";
import {
  IllegalAction,
  TEAM_SIZE,
  type Action,
  type BattleEvent,
  type BattleSetup,
  type BattleState,
  type FighterSetup,
  type Side,
} from "@/lib/battle/types";
import { rarityKeyOrder } from "@/lib/catalog/definitions";
import { enemyRarities, teamRarities, type EnemyPlan } from "@/lib/story/enemies";
import { type Rarity } from "@/lib/catalog/rarity";
import { keyedRng, mixSeed, seededRng, type Rng } from "@/lib/rng";
import { bytesToHex } from "@/lib/sha256";
import { COPY_MARKS } from "@/lib/collection/copies";
import { fudaCopyOf } from "@/lib/prestige/printing";
import { pickLoanCopy } from "@/lib/social/gifts";
import { StoryError, storyFightFor, type StoryFight } from "../story/story-core";
import { pairKey } from "@/lib/social/relation";
import type { RankedRules } from "@/lib/ranked/rules";
import { credit } from "../economy/ledger";
import { applyRankedWith, startTiers, type RankedOutcome } from "../ranked/ranked-core";
import { loadKits } from "./kits";
import { blocksBetween, lockPlayers, type Tx } from "../social/lock";
import { notify, notifyingTransaction, type OnNotified } from "../social/notify";

export type BattleErrorCode =
  | "NO_USER"
  | "BANNED"
  | "GUEST"
  | "DISABLED"
  | "BAD_TEAM"
  | "NOT_OWNED"
  | "DECK_LIMIT"
  | "IN_BATTLE"
  | "IN_QUEUE"
  | "NOT_QUEUED"
  | "TOO_EARLY"
  | "NOT_FOUND"
  | "CLOSED"
  | "OWN_ROOM"
  | "RESERVED"
  | "BLOCKED"
  | "NOT_FRIENDS"
  | "NOT_PARTICIPANT"
  | "STALE"
  | "ILLEGAL"
  | "NO_BOT_CARDS"
  // Mode histoire : point verrouillé, introuvable ou qui n'est pas un combat
  | "STORY_LOCKED"
  // Mode histoire : une carte de l'équipe sort de la fourchette de raretés du combat
  | "STORY_RARITY"
  // Atelier (server/battle/ability-shop-core.ts)
  | "NO_SLOT"
  | "ALREADY_OWNED"
  | "NOT_ENOUGH_ZENI"
  | "BAD_KIT";

export class BattleError extends Error {
  constructor(
    readonly code: BattleErrorCode,
    readonly detail?: string,
  ) {
    super(detail ? `${code}:${detail}` : code);
  }
}

const TX = { maxWait: 10_000, timeout: 20_000 };
/** Alphabet des codes ami : sans 0/O/1/I/L. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 6;
/** Garde-fou : un tour de bot ne dépasse jamais ce nombre d'actions. */
const MAX_BOT_ACTIONS = 24;

/** Ce que reçoivent les deux joueurs après chaque changement (diffusé tel quel : rien n'est caché). */
export type BattleUpdate = {
  battleId: string;
  /** Version de départ : le client n'applique la mise à jour que s'il en est là (sinon il se resynchronise). */
  from: number;
  version: number;
  events: BattleEvent[];
  state: BattleState;
  turnEndsAt: Date | null;
  finished: boolean;
  rewardZeni: number;
  /** Partie classée terminée : PC de chaque camp. */
  ranked: RankedOutcome | null;
};

/**
 * Victoire d'une partie de l'histoire : le point est validé dans la transaction de fin de partie (joueur déjà
 * verrouillé). Injecté par server/battle/queries.ts (récompenses et lots) ; absent des tests du combat.
 */
export type StoryWinHook = (tx: Tx, input: { userId: string; nodeId: string; battleId: string; now: Date }) => Promise<void>;

/** Contexte commun : réglages courants, horloge, hasard du serveur et début du jour de jeu (plafond des récompenses). */
export type Ctx = { now: Date; rules: BattleRules; random: Rng; dayStart: Date; ranked: RankedRules; timeZone: string; storyWin?: StoryWinHook };

// --- Lecture verrouillée d'une partie ---

type LockedBattle = {
  id: string;
  mode: BattleMode;
  status: "WAITING" | "ACTIVE" | "FINISHED" | "CANCELLED";
  code: string | null;
  codeExpiresAt: Date | null;
  seed: number;
  rngKey: string | null;
  p1Id: string;
  p2Id: string | null;
  botName: string | null;
  p1Team: string[];
  p2Team: string[];
  setup: Prisma.JsonValue;
  state: Prisma.JsonValue;
  version: number;
  turnEndsAt: Date | null;
  storyNodeId: string | null;
  botMistakePct: number | null;
};

async function lockBattle(tx: Tx, where: { id: string } | { code: string }): Promise<LockedBattle | null> {
  const rows =
    "id" in where
      ? await tx.$queryRaw<LockedBattle[]>`
          SELECT id, mode::text AS mode, status::text AS status, code, "codeExpiresAt", seed, "rngKey", "p1Id", "p2Id", "botName",
                 "p1Team", "p2Team", setup, state, version, "turnEndsAt", "storyNodeId", "botMistakePct"
          FROM "Battle" WHERE id = ${where.id} FOR UPDATE`
      : await tx.$queryRaw<LockedBattle[]>`
          SELECT id, mode::text AS mode, status::text AS status, code, "codeExpiresAt", seed, "rngKey", "p1Id", "p2Id", "botName",
                 "p1Team", "p2Team", setup, state, version, "turnEndsAt", "storyNodeId", "botMistakePct"
          FROM "Battle" WHERE code = ${where.code} FOR UPDATE`;
  return rows[0] ?? null;
}

/** Hasard de la partie : la clé v2, ou la graine v1 d'une partie lancée avant elle. */
const seedOf = (b: Pick<LockedBattle, "seed" | "rngKey">): BattleSeed => b.rngKey ?? b.seed;
const setupOf = (b: LockedBattle) => b.setup as unknown as BattleSetup;
const stateOf = (b: LockedBattle) => b.state as unknown as BattleState;
const sideOf = (b: Pick<LockedBattle, "p1Id" | "p2Id">, userId: string): Side | null =>
  b.p1Id === userId ? 0 : b.p2Id === userId ? 1 : null;
/** Le bot joue toujours le camp 1 (p2Id null). */
const botSide = (b: Pick<LockedBattle, "p2Id" | "botName">): Side | null => (b.p2Id === null && b.botName ? 1 : null);

// --- Joueurs et équipes ---

async function lockPlayer(tx: Tx, userId: string) {
  const me = (await lockPlayers(tx, [userId])).get(userId);
  if (!me) throw new BattleError("NO_USER");
  if (me.bannedAt) throw new BattleError("BANNED");
  if (me.isGuest) throw new BattleError("GUEST");
  return me;
}

/** Un joueur ne fait qu'une chose à la fois : une file, une salle ouverte ou une partie en cours. */
async function assertFree(tx: Tx, userId: string) {
  const queued = await tx.battleQueue.findUnique({ where: { userId }, select: { userId: true } });
  if (queued) throw new BattleError("IN_QUEUE");
  const busy = await tx.battle.findFirst({
    where: {
      OR: [
        { p1Id: userId, status: { in: ["WAITING", "ACTIVE"] } },
        { p2Id: userId, status: "ACTIVE" },
      ],
    },
    select: { id: true },
  });
  if (busy) throw new BattleError("IN_BATTLE", busy.id);
}

export function checkTeam(cardIds: readonly string[]) {
  if (cardIds.length !== TEAM_SIZE || new Set(cardIds).size !== TEAM_SIZE) throw new BattleError("BAD_TEAM");
}

/**
 * Engage un exemplaire de chacune des 3 cartes (le plus récent hors vitrine de préférence ; la vitrine
 * n'est pas touchée, le blocage n'est que temporaire). Un exemplaire ordinaire d'abord : une pièce spéciale
 * (héritière ou gravée) ne part que s'il n'y a qu'elle, et revient intacte. Renvoie les ids de UserCard dans l'ordre choisi.
 */
async function lockTeam(tx: Tx, userId: string, cardIds: readonly string[]): Promise<string[]> {
  checkTeam(cardIds);
  const copies = await tx.userCard.findMany({
    where: { ownerId: userId, cardId: { in: [...cardIds] }, status: "COLLECTION" },
    select: { id: true, cardId: true, obtainedAt: true, ...COPY_MARKS },
  });
  const shown = new Set(
    (
      await tx.showcaseItem.findMany({ where: { userCardId: { in: copies.map((c) => c.id) } }, select: { userCardId: true } })
    ).map((s) => s.userCardId),
  );
  const chosen = cardIds.map((cardId) => pickLoanCopy(copies.filter((c) => c.cardId === cardId), shown)?.id ?? null);
  if (chosen.some((id) => id === null)) throw new BattleError("NOT_OWNED");
  const ids = chosen as string[];
  const reserved = await tx.userCard.updateMany({
    where: { id: { in: ids }, ownerId: userId, status: "COLLECTION" },
    data: { status: "BATTLE" },
  });
  if (reserved.count !== TEAM_SIZE) throw new BattleError("NOT_OWNED");
  await tx.user.update({ where: { id: userId }, data: { battleTeam: [...cardIds] } });
  return ids;
}

async function releaseTeam(tx: Tx, userId: string | null, userCardIds: readonly string[]) {
  if (!userId || userCardIds.length === 0) return;
  await tx.userCard.updateMany({
    where: { id: { in: [...userCardIds] }, ownerId: userId, status: "BATTLE" },
    data: { status: "COLLECTION" },
  });
}

const cardSelect = {
  id: true,
  anilistId: true, publicId: true, appearance: true,
  name: true,
  nameNative: true,
  imageUrl: true,
  rank: true,
  rarity: true,
  power: true,
  ki: true,
  spoiler: true,
  series: { select: { id: true, titleRomaji: true, universeId: true, universe: { select: { name: true } } } },
} as const;

/** Carte de la base → carte de combat : `anilistId` est l'alias de `publicId`, l'univers vient de la série. */
function fighterCard({ series, publicId, ...card }: Prisma.CardGetPayload<{ select: typeof cardSelect }>): FighterCard {
  return { ...card, rarity: card.rarity as FighterCard["rarity"], anilistId: publicId, universe: universeOf(series) };
}

/**
 * Les cartes engagées, avec le kit que leur propriétaire a choisi à l'atelier (lu ici, au lancement : une
 * carte qui attend en file part avec son kit du moment). Le setup fige ensuite ce kit pour toute la partie.
 */
export async function fightersOf(tx: Tx, userCardIds: readonly string[], rules: BattleRules): Promise<FighterSetup[]> {
  const rows = await tx.userCard.findMany({
    where: { id: { in: [...userCardIds] } },
    select: { id: true, ownerId: true, heritage: true, printing: true, serial: true, edition: { select: { size: true } }, card: { select: cardSelect } },
  });
  const byId = new Map(rows.map((r) => [r.id, { ownerId: r.ownerId, card: fighterCard(r.card), copy: fudaCopyOf({ ...r, size: r.edition?.size ?? null }, {}) }]));
  const kits = new Map<string, Map<string, Kit>>();
  for (const ownerId of new Set(rows.map((r) => r.ownerId))) {
    const cards = rows.filter((r) => r.ownerId === ownerId).map((r) => byId.get(r.id)!.card);
    kits.set(ownerId, await loadKits(tx, ownerId, cards.map((c) => ({ cardId: c.id, anilistId: c.anilistId, rarity: c.rarity })), rules));
  }
  return userCardIds.map((id) => {
    const row = byId.get(id);
    if (!row) throw new BattleError("NOT_OWNED");
    const fighter = fighterFrom(row.card, rules, kits.get(row.ownerId)?.get(row.card.id));
    // Héritière ou gravée engagée : son habillage la suit sur le plateau et dans les replays
    return row.copy ? { ...fighter, copy: row.copy } : fighter;
  });
}

/** Une carte au hasard de chaque rareté demandée, toutes différentes. Les bots gardent le tirage de leurs cartes. */
export async function botFighters(tx: Tx, rarities: readonly Rarity[], ctx: Ctx): Promise<FighterSetup[]> {
  const RARITIES = rarityKeyOrder(await tx.rarityDefinition.findMany({ select: { key: true, sortOrder: true } }));
  const picked: FighterSetup[] = [];
  for (const wanted of botRarities(rarities, ctx.random, ctx.rules.botUpgradePct, RARITIES)) {
    // Rareté vide (petit catalogue) : on descend jusqu'à en trouver une
    let card: FighterCard | null = null;
    for (let i = RARITIES.indexOf(wanted); i >= 0 && !card; i--) {
      const rarity = RARITIES[i];
      const where: Prisma.CardWhereInput = { rarity, status: "PUBLISHED", id: { notIn: picked.map((f) => f.cardId) } };
      const count = await tx.card.count({ where });
      if (count === 0) continue;
      const row = await tx.card.findFirst({ where, select: cardSelect, orderBy: { id: "asc" }, skip: ctx.random(count) });
      card = row ? fighterCard(row) : null;
    }
    if (!card) throw new BattleError("NO_BOT_CARDS");
    picked.push(fighterFrom(card, ctx.rules));
  }
  return picked;
}

// --- Déroulé d'une partie ---

const json = (v: unknown) => v as Prisma.InputJsonValue;
/** Clé du hasard d'une nouvelle partie : 32 octets du hasard du serveur (crypto.randomInt), en hexadécimal minuscule. */
const newRngKey = (random: Rng) => bytesToHex(Uint8Array.from({ length: 32 }, () => random(256)));
/** Coups du bot : tirés à part des actions (étiquette « bot »), de la clé ou de l'ancienne graine. */
const botRng = (seed: BattleSeed, seq: number) => (typeof seed === "number" ? seededRng(mixSeed(seed ^ 0x0b07b07, seq)) : keyedRng(seed, `bot:${seq}`));

type Progress = { state: BattleState; events: BattleEvent[]; actions: { seq: number; side: Side; action: Action }[] };

function apply(setup: BattleSetup, seed: BattleSeed, p: Progress, action: Action) {
  const seq = p.state.seq;
  const res = applyAction(setup, seed, p.state, action);
  p.state = res.state;
  p.events.push(...res.events);
  p.actions.push({ seq, side: action.side, action });
}

/** Fait jouer le bot tant que c'est son tour. */
function runBot(setup: BattleSetup, seed: BattleSeed, p: Progress, side: Side | null, mistakePct: number) {
  for (let i = 0; side !== null && !p.state.finished && p.state.active === side; i++) {
    const action = i >= MAX_BOT_ACTIONS ? { type: "END_TURN" as const, side } : botAction(setup, p.state, side, botRng(seed, p.state.seq), mistakePct);
    apply(setup, seed, p, action);
  }
}

/**
 * Zeni du gagnant selon le mode, dans la limite des combats récompensés par jour (joueurs déjà verrouillés par persist).
 * Anti-farm : rien pour un abandon ou un minuteur avant battle.rewardMinTurns, même règle que les PC du classé.
 */
async function rewardFor(tx: Tx, b: LockedBattle, winnerId: string, state: BattleState, ctx: Ctx): Promise<number> {
  // Histoire : la récompense est celle du point (validé par ctx.storyWin), pas les Zeni du combat
  if (b.mode === "STORY") return 0;
  const r = ctx.rules.rewards;
  const base = botSide(b) !== null ? r.bot : b.mode === "FRIEND" ? r.friend : b.mode === "RANKED" ? r.ranked : r.exhibition;
  if (base <= 0 || endedTooEarly(state, ctx.rules.rewardMinTurns)) return 0;
  const today = await tx.coinTransaction.count({ where: { userId: winnerId, reason: "BATTLE_WIN", createdAt: { gte: ctx.dayStart } } });
  return today < r.dailyCap ? base : 0;
}

async function persist(tx: Tx, b: LockedBattle, p: Progress, ctx: Ctx, nextDeadline: (prev: BattleState) => Date | null) {
  const prev = stateOf(b);
  if (p.actions.length > 0) {
    await tx.battleAction.createMany({
      data: p.actions.map((a) => ({ battleId: b.id, seq: a.seq, side: a.side, payload: json(a.action), createdAt: ctx.now })),
    });
  }
  let rewardZeni = 0;
  let ranked: { outcome: RankedOutcome; data: Prisma.BattleUncheckedUpdateManyInput } | null = null;
  if (p.state.finished) {
    // Les deux joueurs ensemble, par id croissant, avant le gain et les PC : jamais le gagnant seul puis le perdant,
    // à rebours d'une autre transaction qui les prendrait dans l'ordre des ids
    await lockPlayers(tx, [b.p1Id, b.p2Id].filter((id): id is string => id !== null));
    await releaseTeam(tx, b.p1Id, b.p1Team);
    await releaseTeam(tx, b.p2Id, b.p2Team);
    const winnerId = p.state.winner === 0 ? b.p1Id : p.state.winner === 1 ? b.p2Id : null;
    if (winnerId) {
      rewardZeni = await rewardFor(tx, b, winnerId, p.state, ctx);
      if (rewardZeni > 0) await credit(tx, { userId: winnerId, amount: rewardZeni, reason: "BATTLE_WIN", refId: b.id, now: ctx.now });
    }
    // Histoire : le joueur (camp 0, toujours face au bot) a gagné, son point est validé
    if (b.mode === "STORY" && b.storyNodeId && p.state.winner === 0 && ctx.storyWin) {
      await ctx.storyWin(tx, { userId: b.p1Id, nodeId: b.storyNodeId, battleId: b.id, now: ctx.now });
    }
    // Classé : PC des deux camps, dans la même transaction que la fin de partie
    if (b.mode === "RANKED") {
      ranked = await applyRankedWith(tx, b, setupOf(b), p.state, ctx.ranked, { now: ctx.now, dayStart: ctx.dayStart, minTurn: ctx.rules.rewardMinTurns });
    }
  }
  const turnEndsAt = p.state.finished ? null : nextDeadline(prev);
  // version = nombre d'actions appliquées : le client renvoie celle qu'il a vue
  const updated = await tx.battle.updateMany({
    where: { id: b.id, version: b.version, status: "ACTIVE" },
    data: {
      state: json(p.state),
      version: p.state.seq,
      turnEndsAt,
      ...(p.state.finished
        ? { status: "FINISHED", winnerSide: p.state.winner, endReason: p.state.endReason, endedAt: ctx.now, rewardZeni, ...ranked?.data }
        : {}),
    },
  });
  if (updated.count !== 1) throw new BattleError("STALE");
  return { turnEndsAt, rewardZeni, ranked: ranked?.outcome ?? null };
}

function update(b: LockedBattle, p: Progress, saved: { turnEndsAt: Date | null; rewardZeni: number; ranked: RankedOutcome | null }): BattleUpdate {
  return {
    battleId: b.id,
    from: b.version,
    version: p.state.seq,
    events: p.events,
    state: p.state,
    turnEndsAt: saved.turnEndsAt,
    finished: p.state.finished,
    rewardZeni: saved.rewardZeni,
    ranked: saved.ranked,
  };
}

/**
 * Nouveau tour → nouveau minuteur ; même tour → même échéance. Contre le bot, le tour qu'il vient de jouer dans la
 * même requête s'anime sur le temps du joueur : battle.botTurnGraceMs par coup lui est rendu (0 par défaut).
 */
const deadlineAfter = (ctx: Ctx, p: Progress, current: Date | null, bot: Side | null) => (prev: BattleState) =>
  prev.turn !== p.state.turn || prev.active !== p.state.active || !current
    ? new Date(ctx.now.getTime() + ctx.rules.turnSeconds * 1_000 + botTurnGraceMs(p.actions, bot, ctx.rules.botTurnGraceMs, ctx.rules.turnSeconds))
    : current;

/**
 * Lance une partie : équipes figées dans le setup, premier tour posé.
 * Contre un bot, le joueur commence toujours : il arrive sur un plateau intact.
 * La ligne Battle existe déjà (salle d'amis) ou est créée ici (file, bot).
 */
async function start(
  tx: Tx,
  base: {
    id?: string;
    mode: BattleMode;
    p1Id: string;
    p2Id: string | null;
    botName: string | null;
    p1Team: string[];
    p2Team: string[];
    storyNodeId?: string;
    botMistakePct?: number;
  },
  teams: [FighterSetup[], FighterSetup[]],
  ctx: Ctx,
): Promise<BattleUpdate> {
  const bot = botSide(base);
  const human = bot === null ? undefined : bot === 0 ? 1 : 0;
  // Clé tirée au lancement, gardée en base et jamais envoyée avant la fin ; la graine v1 reste à 0
  const rngKey = newRngKey(ctx.random);
  const setup = buildSetup(teams, engineRules(ctx.rules), keyedRng(rngKey, "setup"), human);
  const first = createState(setup);
  const p: Progress = { state: first.state, events: first.events, actions: [] };
  const turnEndsAt = p.state.finished ? null : new Date(ctx.now.getTime() + ctx.rules.turnSeconds * 1_000);
  // Classé : rang de chaque camp figé au lancement (couleur du plateau)
  const tiers = base.mode === "RANKED" ? await startTiers(tx, base.p1Id, base.p2Id, ctx.ranked) : null;
  const data = {
    p1Tier: tiers?.[0] ?? null,
    p2Tier: tiers?.[1] ?? null,
    mode: base.mode,
    status: "ACTIVE" as const,
    code: null,
    codeExpiresAt: null,
    seed: 0,
    rngKey,
    p1Id: base.p1Id,
    p2Id: base.p2Id,
    botName: base.botName,
    p1Team: base.p1Team,
    p2Team: base.p2Team,
    storyNodeId: base.storyNodeId ?? null,
    botMistakePct: base.botMistakePct ?? null,
    setup: json(setup),
    state: json(p.state),
    version: p.state.seq,
    turnEndsAt,
    startedAt: ctx.now,
  };
  const row = base.id
    ? await tx.battle.update({ where: { id: base.id }, data, select: { id: true } })
    : await tx.battle.create({ data: { ...data, createdAt: ctx.now }, select: { id: true } });
  return { battleId: row.id, from: 0, version: p.state.seq, events: p.events, state: p.state, turnEndsAt, finished: false, rewardZeni: 0, ranked: null };
}

// --- Actions en partie ---

/** Ce que le client peut demander (le camp est toujours celui du joueur de la session ; l'ulti est revérifié par le moteur). */
export type { ClientAction };

export async function playActionWith(
  db: PrismaClient,
  input: { userId: string; battleId: string; version: number; action: ClientAction },
  ctx: Ctx,
): Promise<BattleUpdate> {
  return db.$transaction(async (tx) => {
    const b = await lockBattle(tx, { id: input.battleId });
    if (!b) throw new BattleError("NOT_FOUND");
    const side = sideOf(b, input.userId);
    if (side === null) throw new BattleError("NOT_PARTICIPANT");
    if (b.status !== "ACTIVE") throw new BattleError("CLOSED");
    // L'abandon vaut à tout moment, quel que soit l'état vu : confirmé pendant un coup adverse pas encore reçu,
    // il n'est pas refusé en STALE (le joueur rattrape la partie avec la réponse)
    if (b.version !== input.version && input.action.type !== "FORFEIT") throw new BattleError("STALE");
    // Tour échu depuis plus que la marge de latence : l'échéance s'applique d'abord (fin de tour forcée, tour manqué
    // compté) et l'action n'est pas jouée ; sinon une action hors délai repartait avec une échéance neuve
    if (b.turnEndsAt && b.turnEndsAt.getTime() <= ctx.now.getTime() - LATE_ACTION_GRACE_MS) {
      const expired = await expireInTx(tx, b, ctx, false);
      if (expired) return expired;
    }
    const setup = setupOf(b);
    const seed = seedOf(b);
    const p: Progress = { state: stateOf(b), events: [], actions: [] };
    try {
      apply(setup, seed, p, { ...input.action, side } as Action);
    } catch (e) {
      if (e instanceof IllegalAction) throw new BattleError("ILLEGAL", e.code);
      throw e;
    }
    const bot = botSide(b);
    runBot(setup, seed, p, bot, b.botMistakePct ?? ctx.rules.botMistakePct);
    const saved = await persist(tx, b, p, ctx, deadlineAfter(ctx, p, b.turnEndsAt, bot));
    return update(b, p, saved);
  }, TX);
}

/**
 * Tour expiré : fin de tour forcée pour le camp actif (forfait au-delà de maxMissedTurns).
 * `chain` (balayage d'une partie abandonnée) enchaîne les échéances depuis la précédente au lieu de
 * repartir de maintenant : une partie oubliée depuis des heures se termine d'un coup.
 */
async function expireInTx(tx: Tx, b: LockedBattle, ctx: Ctx, chain: boolean): Promise<BattleUpdate | null> {
  if (b.status !== "ACTIVE" || !b.turnEndsAt || b.turnEndsAt > ctx.now) return null;
  const setup = setupOf(b);
  const seed = seedOf(b);
  const p: Progress = { state: stateOf(b), events: [], actions: [] };
  let deadline = b.turnEndsAt;
  const bot = botSide(b);
  do {
    apply(setup, seed, p, { type: "TIMEOUT", side: p.state.active });
    runBot(setup, seed, p, bot, b.botMistakePct ?? ctx.rules.botMistakePct);
    deadline = new Date((chain ? deadline.getTime() : ctx.now.getTime()) + ctx.rules.turnSeconds * 1_000);
  } while (chain && !p.state.finished && deadline <= ctx.now);
  // Le joueur reprend la main en direct : le tour du bot joué ici s'anime sur son temps (pas pour une partie oubliée)
  if (!chain) deadline = new Date(deadline.getTime() + botTurnGraceMs(p.actions, bot, ctx.rules.botTurnGraceMs, ctx.rules.turnSeconds));
  const saved = await persist(tx, b, p, ctx, () => deadline);
  return update(b, p, saved);
}

/** Un participant réclame la fin d'un tour expiré (son minuteur client est arrivé à zéro). */
export async function claimTimeoutWith(db: PrismaClient, input: { userId: string; battleId: string }, ctx: Ctx) {
  return db.$transaction(async (tx) => {
    const b = await lockBattle(tx, { id: input.battleId });
    if (!b) throw new BattleError("NOT_FOUND");
    if (sideOf(b, input.userId) === null) throw new BattleError("NOT_PARTICIPANT");
    if (b.status !== "ACTIVE") throw new BattleError("CLOSED");
    if (!b.turnEndsAt || b.turnEndsAt > ctx.now) throw new BattleError("TOO_EARLY");
    return expireInTx(tx, b, ctx, false);
  }, TX);
}

// --- File d'attente (exhibition et classé, une file par mode) ---

export type QueueStatus =
  | { state: "MATCHED"; battleId: string; update: BattleUpdate | null }
  | { state: "WAITING"; joinedAt: Date; botAt: Date }
  | { state: "NONE" };

type QueueRow = { userId: string; mode: BattleMode; rankPoints: number; team: string[]; joinedAt: Date };

// STORY n'a pas de file : sa clé n'est jamais prise, elle complète seulement la table
const QUEUE_LOCK: Record<BattleMode, number> = { FRIEND: 0x6b72_0001, EXHIBITION: 0x6b72_0002, RANKED: 0x6b72_0003, STORY: 0x6b72_0004 };

/**
 * Un seul appariement à la fois par file (verrou consultatif de transaction). Sans lui, deux joueurs
 * qui sondent au même instant verrouillent chacun leur place et sautent celle de l'autre : ils ne se
 * trouveraient jamais. Pris après le verrou du joueur, avant toute ligne de file.
 */
async function lockQueue(tx: Tx, mode: BattleMode) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${QUEUE_LOCK[mode]}::bigint)`;
}

async function ownQueueRow(tx: Tx, userId: string): Promise<QueueRow | null> {
  const [row] = await tx.$queryRaw<QueueRow[]>`
    SELECT "userId", mode::text AS mode, "rankPoints", team, "joinedAt"
    FROM "BattleQueue" WHERE "userId" = ${userId} FOR UPDATE`;
  return row ?? null;
}

/** Verrou de la file du joueur (s'il y est), puis sa ligne. */
async function lockOwnQueue(tx: Tx, userId: string): Promise<QueueRow | null> {
  const peek = await tx.battleQueue.findUnique({ where: { userId }, select: { mode: true } });
  if (!peek) return null;
  await lockQueue(tx, peek.mode);
  return ownQueueRow(tx, userId);
}

/** Cherche un autre joueur présent dans la même file ; lignes déjà prises par un autre appariement sautées. */
/**
 * Classé : écart de PC accepté, qui s'élargit avec l'attente du plus patient des deux
 * (ranked.matchRange). Toujours vrai pour les autres files.
 */
function rankedRange(me: QueueRow, ctx: Ctx): Prisma.Sql {
  if (me.mode !== "RANKED") return Prisma.sql`TRUE`;
  const { base, perSecond, max } = ctx.ranked.matchRange;
  const myWait = Math.max(0, Math.floor((ctx.now.getTime() - me.joinedAt.getTime()) / 1_000));
  const theirWait = Prisma.sql`floor(extract(epoch FROM (${ctx.now}::timestamptz - q."joinedAt"::timestamptz)))::int`;
  return Prisma.sql`abs(q."rankPoints" - ${me.rankPoints}::int) <= LEAST(${max}::int, ${base}::int + ${perSecond}::int * GREATEST(${myWait}::int, ${theirWait}))`;
}

async function findOpponent(tx: Tx, me: QueueRow, ctx: Ctx): Promise<QueueRow | null> {
  // Présent = a sondé récemment, au rythme de battle.queuePollSeconds
  const fresh = new Date(ctx.now.getTime() - queueFreshSeconds(ctx.rules.queuePollSeconds) * 1_000);
  const rows = await tx.$queryRaw<QueueRow[]>`
    SELECT q."userId", q.mode::text AS mode, q."rankPoints", q.team, q."joinedAt"
    FROM "BattleQueue" q
    WHERE q.mode = ${me.mode}::"BattleMode" AND q."userId" <> ${me.userId} AND q."seenAt" > ${fresh}
      AND ${rankedRange(me, ctx)}
      AND NOT EXISTS (
        SELECT 1 FROM "UserBlock" b
        WHERE (b."blockerId" = ${me.userId} AND b."blockedId" = q."userId")
           OR (b."blockerId" = q."userId" AND b."blockedId" = ${me.userId})
      )
    ORDER BY q."joinedAt" ASC
    LIMIT 1
    FOR UPDATE OF q SKIP LOCKED`;
  return rows[0] ?? null;
}

async function matchInTx(tx: Tx, me: QueueRow, ctx: Ctx): Promise<BattleUpdate | null> {
  const opp = await findOpponent(tx, me, ctx);
  if (!opp) return null;
  await tx.battleQueue.deleteMany({ where: { userId: { in: [me.userId, opp.userId] } } });
  // Le plus ancien en file est p1
  const teams: [FighterSetup[], FighterSetup[]] = [await fightersOf(tx, opp.team, ctx.rules), await fightersOf(tx, me.team, ctx.rules)];
  return start(tx, { mode: me.mode, p1Id: opp.userId, p2Id: me.userId, botName: null, p1Team: opp.team, p2Team: me.team }, teams, ctx);
}

/** Partie en cours du joueur (pour le renvoyer dessus après un appariement fait par l'autre). */
async function currentBattleId(tx: Tx, userId: string): Promise<string | null> {
  const b = await tx.battle.findFirst({
    where: { status: "ACTIVE", OR: [{ p1Id: userId }, { p2Id: userId }] },
    orderBy: { startedAt: "desc" },
    select: { id: true },
  });
  return b?.id ?? null;
}

export async function joinQueueWith(
  db: PrismaClient,
  input: { userId: string; cardIds: string[]; mode: "EXHIBITION" | "RANKED" },
  ctx: Ctx,
): Promise<QueueStatus> {
  if (!ctx.rules.enabled) throw new BattleError("DISABLED");
  return db.$transaction(async (tx) => {
    await lockPlayer(tx, input.userId);
    await assertFree(tx, input.userId);
    const team = await lockTeam(tx, input.userId, input.cardIds);
    const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, select: { rankPoints: true } });
    await lockQueue(tx, input.mode);
    const me: QueueRow = { userId: input.userId, mode: input.mode, rankPoints: user.rankPoints, team, joinedAt: ctx.now };
    await tx.battleQueue.create({ data: { ...me, seenAt: ctx.now } });
    const matched = await matchInTx(tx, me, ctx);
    if (matched) return { state: "MATCHED", battleId: matched.battleId, update: matched };
    return { state: "WAITING", joinedAt: ctx.now, botAt: new Date(ctx.now.getTime() + ctx.rules.queueSeconds * 1_000) };
  }, TX);
}

/** Marge accordée à une action arrivée juste après l'échéance du tour (latence du réseau). */
const LATE_ACTION_GRACE_MS = 2_000;

/** La file de ce joueur est-elle fermée (combat coupé, ou classé coupé pour une place classée) ? */
function queueClosed(row: { mode: string }, ctx: Ctx): boolean {
  return !ctx.rules.enabled || (row.mode === "RANKED" && !ctx.ranked.enabled);
}

/** Sondage de la file : « je suis toujours là » + nouvel essai d'appariement. */
export async function pollQueueWith(db: PrismaClient, input: { userId: string }, ctx: Ctx): Promise<QueueStatus> {
  return db.$transaction(async (tx) => {
    const row = await lockOwnQueue(tx, input.userId);
    if (!row) {
      const battleId = await currentBattleId(tx, input.userId);
      return battleId ? { state: "MATCHED", battleId, update: null } : { state: "NONE" };
    }
    // Combat ou classé coupé par l'équipe pendant l'attente : la place est rendue, plus d'appariement ni de bot
    if (queueClosed(row, ctx)) {
      await tx.battleQueue.delete({ where: { userId: input.userId } });
      await releaseTeam(tx, input.userId, row.team);
      return { state: "NONE" };
    }
    await tx.battleQueue.update({ where: { userId: input.userId }, data: { seenAt: ctx.now } });
    const matched = await matchInTx(tx, row, ctx);
    if (matched) return { state: "MATCHED", battleId: matched.battleId, update: matched };
    return { state: "WAITING", joinedAt: row.joinedAt, botAt: new Date(row.joinedAt.getTime() + ctx.rules.queueSeconds * 1_000) };
  }, TX);
}

/**
 * Compte fermé (anonymisation) : sa place en file disparaît et ses trois cartes engagées reviennent en collection, dans
 * la transaction de l'appelant (joueur déjà verrouillé). Une place qu'un appariement tient en ce moment est laissée à la
 * partie qu'il lance (SKIP LOCKED : pas d'attente sur un appariement qui attend lui-même le joueur).
 */
export async function dropQueueSeatInTx(tx: Tx, userId: string) {
  const [row] = await tx.$queryRaw<QueueRow[]>`
    SELECT "userId", mode::text AS mode, "rankPoints", team, "joinedAt"
    FROM "BattleQueue" WHERE "userId" = ${userId} FOR UPDATE SKIP LOCKED`;
  if (!row) return;
  await tx.battleQueue.delete({ where: { userId } });
  await releaseTeam(tx, userId, row.team);
}

/**
 * Retrait d'un exemplaire engagé, par l'équipe (joueur déjà verrouillé : file et salle se prennent après lui, comme à
 * l'entrée). Sa place en file est rendue et sa salle qui attend se ferme, le reste de l'équipe revenant en collection ;
 * une partie en cours continue avec la photo de son lancement (setup), seul cet exemplaire la quitte. L'exemplaire
 * revient en COLLECTION pour que l'appelant le supprime. Renvoie ce qui a été fermé, pour le journal.
 */
export async function releaseBattleCopyInTx(tx: Tx, userId: string, userCardId: string, now: Date) {
  const queue = await lockOwnQueue(tx, userId);
  const queued = queue?.team.includes(userCardId) ?? false;
  if (queue && queued) {
    await tx.battleQueue.delete({ where: { userId } });
    await releaseTeam(tx, userId, queue.team);
  }
  let roomId: string | null = null;
  const room = await tx.battle.findFirst({ where: { status: "WAITING", p1Id: userId, p1Team: { has: userCardId } }, select: { id: true } });
  if (room) {
    const b = await lockBattle(tx, { id: room.id });
    if (b && b.status === "WAITING" && b.p1Id === userId) {
      await cancelInTx(tx, b, { now });
      roomId = b.id;
    }
  }
  const active = await tx.battle.findFirst({
    where: { status: "ACTIVE", OR: [{ p1Id: userId, p1Team: { has: userCardId } }, { p2Id: userId, p2Team: { has: userCardId } }] },
    select: { id: true },
  });
  // Partie en cours (ou exemplaire resté en BATTLE sans partie) : la fin de partie ne rendra rien pour lui
  await tx.userCard.updateMany({ where: { id: userCardId, ownerId: userId, status: "BATTLE" }, data: { status: "COLLECTION" } });
  return { queued, roomId, battleId: active?.id ?? null };
}

export async function leaveQueueWith(db: PrismaClient, input: { userId: string }): Promise<QueueStatus> {
  return db.$transaction(async (tx) => {
    const row = await lockOwnQueue(tx, input.userId);
    if (!row) {
      const battleId = await currentBattleId(tx, input.userId);
      return battleId ? { state: "MATCHED", battleId, update: null } : { state: "NONE" };
    }
    await tx.battleQueue.delete({ where: { userId: input.userId } });
    await releaseTeam(tx, input.userId, row.team);
    return { state: "NONE" };
  }, TX);
}

/**
 * Personne en vue après battle.queueSeconds : un bot prend la place, avec une équipe de même rareté.
 * `skipWait` : le joueur a demandé le bot lui-même, sans attendre la fin du délai (en classé, seulement si
 * ranked.botOnDemand le permet).
 */
export async function startBotBattleWith(db: PrismaClient, input: { userId: string; skipWait?: boolean }, ctx: Ctx): Promise<BattleUpdate> {
  return db.$transaction(async (tx) => {
    const row = await lockOwnQueue(tx, input.userId);
    if (!row) throw new BattleError("NOT_QUEUED");
    if (queueClosed(row, ctx)) throw new BattleError("DISABLED");
    const skipWait = input.skipWait && (row.mode !== "RANKED" || ctx.ranked.botOnDemand);
    if (!skipWait && row.joinedAt.getTime() + ctx.rules.queueSeconds * 1_000 > ctx.now.getTime()) throw new BattleError("TOO_EARLY");
    // Dernière chance : un vrai joueur est peut-être arrivé entre-temps
    const matched = await matchInTx(tx, row, ctx);
    if (matched) return matched;
    await tx.battleQueue.delete({ where: { userId: input.userId } });
    const mine = await fightersOf(tx, row.team, ctx.rules);
    const bot = await botFighters(tx, mine.map((f) => f.rarity), ctx);
    return start(
      tx,
      {
        mode: row.mode,
        p1Id: input.userId,
        p2Id: null,
        botName: BOT_NAMES[ctx.random(BOT_NAMES.length)],
        p1Team: row.team,
        p2Team: [],
      },
      [mine, bot],
      ctx,
    );
  }, TX);
}

// --- Mode histoire ---

const raritiesInOrder = async (tx: Tx) => rarityKeyOrder(await tx.rarityDefinition.findMany({ select: { key: true, sortOrder: true } }));

/**
 * Ennemis d'un point de l'histoire : l'équipe fixe du boss si elle est complète et publiée, sinon une carte
 * par rareté voulue (lib/story/enemies.ts), prise dans les univers du monde. Rareté vide : on descend ; univers
 * sans aucune carte : on lâche le filtre plutôt que de refuser le combat.
 */
export async function storyEnemyFighters(tx: Tx, player: readonly Rarity[], plan: EnemyPlan, ctx: Ctx, order?: readonly Rarity[]): Promise<FighterSetup[]> {
  if (plan.fixedCardIds.length === TEAM_SIZE) {
    const rows = await tx.card.findMany({ where: { id: { in: plan.fixedCardIds }, status: "PUBLISHED" }, select: cardSelect });
    if (rows.length === TEAM_SIZE) {
      const byId = new Map(rows.map((r) => [r.id, r]));
      return plan.fixedCardIds.map((id) => fighterFrom(fighterCard(byId.get(id)!), ctx.rules));
    }
  }
  const RARITIES = order ?? (await raritiesInOrder(tx));
  const picked: FighterSetup[] = [];
  const universes = plan.universeIds.length > 0 ? { series: { universeId: { in: plan.universeIds } } } : {};
  for (const wanted of enemyRarities(player, plan, RARITIES, ctx.random, ctx.rules.botUpgradePct)) {
    let card: FighterCard | null = null;
    for (const filter of plan.universeIds.length > 0 ? [universes, {}] : [{}]) {
      for (let i = RARITIES.indexOf(wanted); i >= 0 && !card; i--) {
        const where: Prisma.CardWhereInput = { rarity: RARITIES[i], status: "PUBLISHED", id: { notIn: picked.map((f) => f.cardId) }, ...filter };
        const count = await tx.card.count({ where });
        if (count === 0) continue;
        const row = await tx.card.findFirst({ where, select: cardSelect, orderBy: { id: "asc" }, skip: ctx.random(count) });
        card = row ? fighterCard(row) : null;
      }
      if (card) break;
    }
    if (!card) throw new BattleError("NO_BOT_CARDS");
    picked.push(fighterFrom(card, ctx.rules));
  }
  return picked;
}

/**
 * Lance le combat d'un point de l'histoire contre un bot réglé par le monde. Le point est revérifié ici (ouvert,
 * de type combat) ; `preview` : aperçu admin d'un monde pas encore jouable.
 */
export async function startStoryBattleWith(
  db: PrismaClient,
  input: { userId: string; nodeId: string; cardIds: string[]; preview?: boolean },
  ctx: Ctx,
): Promise<BattleUpdate> {
  return db.$transaction(async (tx) => {
    await lockPlayer(tx, input.userId);
    await assertFree(tx, input.userId);
    let fight: StoryFight;
    try {
      fight = await storyFightFor(tx, input, ctx.rules.botMistakePct);
    } catch (e) {
      if (e instanceof StoryError) throw new BattleError(e.code === "NOT_FOUND" ? "NOT_FOUND" : "STORY_LOCKED");
      throw e;
    }
    // L'équipe suit la même fourchette de raretés que les ennemis : vérifiée avant d'engager les cartes
    const order = await raritiesInOrder(tx);
    const allowed = teamRarities(fight.plan, order);
    if (allowed) {
      const cards = await tx.card.findMany({ where: { id: { in: [...input.cardIds] } }, select: { rarity: true } });
      if (cards.some((c) => !allowed.includes(c.rarity))) throw new BattleError("STORY_RARITY");
    }
    const team = await lockTeam(tx, input.userId, input.cardIds);
    const mine = await fightersOf(tx, team, ctx.rules);
    const enemies = await storyEnemyFighters(tx, mine.map((f) => f.rarity), fight.plan, ctx, order);
    return start(
      tx,
      {
        mode: "STORY",
        p1Id: input.userId,
        p2Id: null,
        botName: fight.botName,
        p1Team: team,
        p2Team: [],
        storyNodeId: fight.nodeId,
        botMistakePct: fight.plan.mistakePct,
      },
      [mine, enemies],
      ctx,
    );
  }, TX);
}

// --- Salles d'amis (code) ---

function newCode(random: Rng): string {
  return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[random(CODE_ALPHABET.length)]).join("");
}

export function normalizeCode(raw: string): string | null {
  const code = raw.trim().toUpperCase();
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c)) ? code : null;
}

/** Ouvre une salle ; avec `inviteeId`, elle est réservée à cet ami, qui reçoit une notification. */
export async function createRoomWith(
  db: PrismaClient,
  input: { userId: string; cardIds: string[]; inviteeId: string | null },
  ctx: Ctx,
  onNotified?: OnNotified,
): Promise<{ battleId: string; code: string; expiresAt: Date }> {
  if (!ctx.rules.enabled) throw new BattleError("DISABLED");
  if (input.inviteeId === input.userId) throw new BattleError("OWN_ROOM");
  return notifyingTransaction(
    db,
    async (tx) => {
      await lockPlayer(tx, input.userId);
      await assertFree(tx, input.userId);
      if (input.inviteeId) {
        const friendship = await tx.friendship.findUnique({ where: { pairKey: pairKey(input.userId, input.inviteeId) }, select: { status: true } });
        if (friendship?.status !== "ACCEPTED") throw new BattleError("NOT_FRIENDS");
        const blocks = await blocksBetween(tx, input.userId, input.inviteeId);
        if (blocks.byMe || blocks.byThem) throw new BattleError("BLOCKED");
      }
      const team = await lockTeam(tx, input.userId, input.cardIds);
      let code = newCode(ctx.random);
      // Les codes ne sont gardés que pendant l'attente : une collision est rare, on retente
      for (let i = 0; i < 5 && (await tx.battle.findUnique({ where: { code }, select: { id: true } })); i++) code = newCode(ctx.random);
      const expiresAt = new Date(ctx.now.getTime() + ctx.rules.roomMinutes * 60_000);
      const battle = await tx.battle.create({
        data: {
          mode: "FRIEND",
          status: "WAITING",
          code,
          codeExpiresAt: expiresAt,
          // Hasard tiré au lancement (rngKey, dans start) : la graine v1 reste à 0
          seed: 0,
          p1Id: input.userId,
          p2Id: input.inviteeId,
          p1Team: team,
          createdAt: ctx.now,
        },
        select: { id: true },
      });
      if (input.inviteeId) {
        await notify(tx, { userId: input.inviteeId, type: "BATTLE_INVITE", actorId: input.userId, refId: battle.id, payload: { battleId: battle.id }, now: ctx.now });
      }
      return { battleId: battle.id, code, expiresAt };
    },
    TX,
    onNotified,
  );
}

/** Rejoint une salle par son code ou par son id (invitation) : la partie démarre aussitôt. */
export async function joinRoomWith(
  db: PrismaClient,
  input: { userId: string; cardIds: string[]; code?: string; battleId?: string },
  ctx: Ctx,
): Promise<BattleUpdate> {
  if (!ctx.rules.enabled) throw new BattleError("DISABLED");
  return db.$transaction(async (tx) => {
    await lockPlayer(tx, input.userId);
    const where = input.code ? { code: input.code } : input.battleId ? { id: input.battleId } : null;
    if (!where) throw new BattleError("NOT_FOUND");
    const b = await lockBattle(tx, where);
    if (!b || b.mode !== "FRIEND") throw new BattleError("NOT_FOUND");
    if (b.status !== "WAITING" || !b.codeExpiresAt || b.codeExpiresAt <= ctx.now) throw new BattleError("CLOSED");
    if (b.p1Id === input.userId) throw new BattleError("OWN_ROOM");
    if (b.p2Id && b.p2Id !== input.userId) throw new BattleError("RESERVED");
    // Sans code, seul l'invité désigné entre (RoomLobby) : une salle ouverte à tous ne s'ouvre qu'avec son code, pas avec
    // son id (vu dans l'adresse de la page de l'hôte)
    if (!input.code && b.p2Id !== input.userId) throw new BattleError("NOT_FOUND");
    const blocks = await blocksBetween(tx, input.userId, b.p1Id);
    if (blocks.byMe || blocks.byThem) throw new BattleError("BLOCKED");
    await assertFree(tx, input.userId);
    const team = await lockTeam(tx, input.userId, input.cardIds);
    const teams: [FighterSetup[], FighterSetup[]] = [await fightersOf(tx, b.p1Team, ctx.rules), await fightersOf(tx, team, ctx.rules)];
    return start(
      tx,
      { id: b.id, mode: "FRIEND", p1Id: b.p1Id, p2Id: input.userId, botName: null, p1Team: b.p1Team, p2Team: team },
      teams,
      ctx,
    );
  }, TX);
}

/** Ferme sa salle avant que quelqu'un la rejoigne : l'équipe revient en collection. */
export async function cancelRoomWith(db: PrismaClient, input: { userId: string; battleId: string }, ctx: Ctx) {
  return db.$transaction(async (tx) => {
    const b = await lockBattle(tx, { id: input.battleId });
    if (!b || b.p1Id !== input.userId) throw new BattleError("NOT_FOUND");
    if (b.status !== "WAITING") throw new BattleError("CLOSED");
    await cancelInTx(tx, b, ctx);
  }, TX);
}

async function cancelInTx(tx: Tx, b: LockedBattle, ctx: Pick<Ctx, "now">) {
  await releaseTeam(tx, b.p1Id, b.p1Team);
  await tx.battle.update({ where: { id: b.id }, data: { status: "CANCELLED", code: null, endedAt: ctx.now } });
}

// --- Balayage (cloche, page de la partie, cron toutes les 5 minutes) ---

/** `failed` : parties, salles ou places en erreur (journalisées), sautées pour ne pas bloquer le reste du balayage. */
export type SweepResult = { expired: BattleUpdate[]; roomsClosed: number; queueCleared: number; failed: number };

/**
 * Termine les tours expirés, ferme les salles périmées et vide les places de file abandonnées.
 * `userId` limite le balayage aux affaires d'un joueur (appel paresseux) ; sans, tout y passe par lots.
 */
export async function sweepStaleWith(db: PrismaClient, ctx: Ctx, opts: { userId?: string; limit?: number } = {}): Promise<SweepResult> {
  const limit = opts.limit ?? 50;
  const mine = opts.userId ? { OR: [{ p1Id: opts.userId }, { p2Id: opts.userId }] } : {};
  const result: SweepResult = { expired: [], roomsClosed: 0, queueCleared: 0, failed: 0 };
  // Une transaction en erreur (interblocage, délai, état incohérent) est journalisée et sautée : elle ne doit pas
  // arrêter tout le lot, ni bloquer chaque passage en restant en tête de la liste
  const safely = async (what: string, id: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (e) {
      result.failed += 1;
      console.error(`[combat] balayage : ${what} ${id}`, e);
    }
  };

  const due = await db.battle.findMany({
    where: { status: "ACTIVE", turnEndsAt: { lte: ctx.now }, ...mine },
    select: { id: true },
    orderBy: { turnEndsAt: "asc" },
    take: limit,
  });
  for (const { id } of due) {
    await safely("partie", id, async () => {
      const u = await db.$transaction(async (tx) => {
        const b = await lockBattle(tx, { id });
        return b ? expireInTx(tx, b, ctx, true) : null;
      }, TX);
      if (u) result.expired.push(u);
    });
  }

  const rooms = await db.battle.findMany({
    where: { status: "WAITING", codeExpiresAt: { lte: ctx.now }, ...(opts.userId ? { p1Id: opts.userId } : {}) },
    select: { id: true },
    take: limit,
  });
  for (const { id } of rooms) {
    await safely("salle", id, () => db.$transaction(async (tx) => {
      const b = await lockBattle(tx, { id });
      if (b?.status === "WAITING" && b.codeExpiresAt && b.codeExpiresAt <= ctx.now) {
        await cancelInTx(tx, b, ctx);
        result.roomsClosed += 1;
      }
    }, TX));
  }

  const stale = new Date(ctx.now.getTime() - queueStaleSeconds(ctx.rules.queuePollSeconds) * 1_000);
  const gone = await db.battleQueue.findMany({
    where: { seenAt: { lte: stale }, ...(opts.userId ? { userId: opts.userId } : {}) },
    select: { userId: true },
    take: limit,
  });
  for (const { userId } of gone) {
    await safely("place de file", userId, () => db.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<QueueRow[]>`
        SELECT "userId", mode::text AS mode, "rankPoints", team, "joinedAt"
        FROM "BattleQueue" WHERE "userId" = ${userId} AND "seenAt" <= ${stale} FOR UPDATE SKIP LOCKED`;
      if (!row) return;
      await tx.battleQueue.delete({ where: { userId } });
      await releaseTeam(tx, userId, row.team);
      result.queueCleared += 1;
    }, TX));
  }
  return result;
}
