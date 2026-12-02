"use server";

import { after } from "next/server";
import { z } from "@/lib/zod";
import { clientActionSchema } from "@/lib/battle/client-action";
import { cleanDeckName } from "@/lib/battle/decks";
import type { Kit } from "@/lib/battle/loadout";
import { KEYWORDS, LEGACY_KEYWORDS, TEAM_SIZE, TECHNIQUES } from "@/lib/battle/types";
import type { BattleUpdateView, BattleView, CandidateCard } from "@/lib/battle/view";
import { isFrozen } from "@/lib/account/deletion";
import { prisma } from "../db";
import {
  BattleError,
  cancelRoomWith,
  claimTimeoutWith,
  createRoomWith,
  joinQueueWith,
  joinRoomWith,
  leaveQueueWith,
  normalizeCode,
  playActionWith,
  pollQueueWith,
  startBotBattleWith,
  startStoryBattleWith,
  type BattleErrorCode,
  type BattleUpdate,
  type QueueStatus,
} from "../battle/battle-core";
import { buyAbilityWith, equipWith } from "../battle/ability-shop-core";
import { deleteDeckWith, renameDeckWith, saveDeckWith } from "../battle/deck-core";
import { battleCtx, getBattleRules, getBattleView, getCandidates, getLastTeam, getUpdateSince, requeueTeamOf, sweepBattlesFor } from "../battle/queries";
import { publishBattle, publishMatched, toMessage } from "../battle/realtime";
import { pushLater } from "../market/queries";
import { ensureSeason } from "../ranked/queries";
import { rateLimit } from "../ratelimit";
import { getCurrentUser, requireActiveUser } from "../user";
import { getSetting } from "../settings";

// Combat 1v1. Ordre des contrôles : Zod → session → rate limit, puis tout est relu sous verrou dans
// la transaction (server/battle/battle-core.ts). Le client n'envoie que des ids de Card, un code,
// l'id d'une partie, la version qu'il a vue et une intention : le camp est toujours celui de la
// session, la légalité du coup est revérifiée par le moteur, les dégâts sont tirés ici.

export type BattleActionError =
  | Exclude<BattleErrorCode, "NO_USER" | "BANNED" | "ILLEGAL">
  | "NO_SESSION"
  | "INVALID"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "ILLEGAL";

type Failure = { ok: false; error: BattleActionError; battleId?: string };

const MINUTE = 60;
const idSchema = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const teamSchema = z.array(idSchema).length(TEAM_SIZE);

type Player = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

async function session(
  bucket: string,
  rule: { limit: number; windowSeconds: number },
): Promise<{ user: Player } | { error: "NO_SESSION" | "UNAVAILABLE" | "RATE_LIMITED" | "GUEST" }> {
  const user = await getCurrentUser();
  if (!user) return { error: "NO_SESSION" };
  if (user.bannedAt || isFrozen(user)) return { error: "UNAVAILABLE" };
  // Les invités regardent ; la transaction le revérifie
  if (user.isGuest) return { error: "GUEST" };
  if (!(await rateLimit(`${bucket}:${user.id}`, rule)).success) return { error: "RATE_LIMITED" };
  return { user };
}

function failure(scope: string, e: unknown): Failure {
  if (e instanceof BattleError) {
    if (e.code === "NO_USER" || e.code === "BANNED") return { ok: false, error: "UNAVAILABLE" };
    // Partie déjà en cours : l'écran y renvoie le joueur
    if (e.code === "IN_BATTLE") return { ok: false, error: "IN_BATTLE", battleId: e.detail };
    return { ok: false, error: e.code };
  }
  console.error(`[combat] ${scope}`, e);
  return { ok: false, error: "UNAVAILABLE" };
}

/**
 * Prévient les deux joueurs (Ably) d'une partie qui vient de démarrer, après la réponse : la partie
 * est déjà créée, une panne ici ne doit ni retarder ni faire échouer l'action (les clients sondent).
 */
function announceStart(u: BattleUpdate) {
  after(async () => {
    try {
      const b = await prisma.battle.findUnique({ where: { id: u.battleId }, select: { p1Id: true, p2Id: true } });
      if (!b) return;
      await Promise.all([publishMatched(b.p1Id, u.battleId), b.p2Id ? publishMatched(b.p2Id, u.battleId) : null, publishBattle(u)]);
    } catch (e) {
      console.error("[combat] annonce du début", e instanceof Error ? e.message : e);
    }
  });
}

// --- Mode histoire ---

const storyBattleSchema = z.object({ nodeId: idSchema, cardIds: teamSchema }).strict();

/**
 * Combat d'un point de l'histoire contre le bot du monde. Le mode coupé n'est jouable que par l'admin (aperçu) ;
 * le point (ouvert, de type combat) est revérifié sous verrou.
 */
export async function startStoryBattleAction(input: unknown): Promise<StartResult> {
  const parsed = storyBattleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("battle-story", { limit: 12, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  const preview = g.user.role === "ADMIN";
  if (!preview && !(await getSetting("story.enabled"))) return { ok: false, error: "DISABLED" };
  try {
    const u = await startStoryBattleWith(prisma, { userId: g.user.id, ...parsed.data, preview }, await battleCtx());
    announceStart(u);
    return { ok: true, battleId: u.battleId };
  } catch (e) {
    return failure("histoire", e);
  }
}

// --- File d'attente ---

export type QueueResult =
  | { ok: true; state: "MATCHED"; battleId: string }
  | { ok: true; state: "WAITING"; joinedAt: string; botAt: string }
  | { ok: true; state: "NONE" }
  | Failure;

async function queueResult(s: QueueStatus): Promise<QueueResult> {
  if (s.state === "MATCHED") {
    if (s.update) announceStart(s.update);
    return { ok: true, state: "MATCHED", battleId: s.battleId };
  }
  if (s.state === "WAITING") return { ok: true, state: "WAITING", joinedAt: s.joinedAt.toISOString(), botAt: s.botAt.toISOString() };
  return { ok: true, state: "NONE" };
}

const joinQueueSchema = z.object({ cardIds: teamSchema, mode: z.enum(["EXHIBITION", "RANKED"]) }).strict();

async function enterQueue(userId: string, cardIds: string[], mode: "EXHIBITION" | "RANKED"): Promise<QueueResult> {
  const ctx = await battleCtx();
  if (mode === "RANKED") {
    if (!ctx.ranked.enabled) return { ok: false, error: "DISABLED" };
    // Saison terminée : clôturée avant d'entrer en file (les PC repartent remis à zéro)
    await ensureSeason(ctx.ranked, ctx.now);
  }
  return queueResult(await joinQueueWith(prisma, { userId, cardIds, mode }, ctx));
}

export async function joinQueueAction(input: unknown): Promise<QueueResult> {
  const parsed = joinQueueSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("battle-queue", { limit: 12, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  try {
    return await enterQueue(g.user.id, parsed.data.cardIds, parsed.data.mode);
  } catch (e) {
    return failure("file", e);
  }
}

/** « Relancer » en fin de partie : retour en file, même mode et mêmes cartes, lus côté serveur depuis la partie. */
export async function requeueAction(input: unknown): Promise<QueueResult> {
  const parsed = z.object({ battleId: idSchema }).strict().safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("battle-queue", { limit: 12, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  try {
    const last = await requeueTeamOf(parsed.data.battleId, g.user.id);
    if (!last) return { ok: false, error: "NOT_FOUND" };
    if (last.cardIds.length !== TEAM_SIZE) return { ok: false, error: "NOT_OWNED" };
    return await enterQueue(g.user.id, last.cardIds, last.mode);
  } catch (e) {
    return failure("relance", e);
  }
}

/** Sondé par l'écran d'attente : présence + nouvel essai d'appariement. */
export async function pollQueueAction(): Promise<QueueResult> {
  const user = await requireActiveUser();
  if (!user) return { ok: false, error: "NO_SESSION" };
  if (!(await rateLimit(`battle-queue-poll:${user.id}`, { limit: 40, windowSeconds: MINUTE }, { store: "memory" })).success) {
    return { ok: false, error: "RATE_LIMITED" };
  }
  try {
    return await queueResult(await pollQueueWith(prisma, { userId: user.id }, await battleCtx()));
  } catch (e) {
    return failure("sondage de file", e);
  }
}

export async function leaveQueueAction(): Promise<QueueResult> {
  // Seau à part : des entrées, relances ou demandes de bot répétées ne doivent jamais empêcher de quitter la file
  const g = await session("battle-queue-leave", { limit: 12, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  try {
    return await queueResult(await leaveQueueWith(prisma, { userId: g.user.id }));
  } catch (e) {
    return failure("sortie de file", e);
  }
}

export type StartResult = { ok: true; battleId: string } | Failure;

const botSchema = z.object({ skipWait: z.boolean() }).strict().optional();

/**
 * Sans argument : le délai d'attente doit être écoulé. `{ skipWait: true }` : le joueur demande le bot tout de suite
 * (en classé, seulement si ranked.botOnDemand le permet ; sinon TOO_EARLY jusqu'à la fin du délai).
 */
export async function startBotBattleAction(input?: unknown): Promise<StartResult> {
  const parsed = botSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  // Seau à part : les nouveaux essais espacés de l'attente ne vident pas celui de l'entrée en file
  const g = await session("battle-queue-bot", { limit: 12, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  try {
    const u = await startBotBattleWith(prisma, { userId: g.user.id, skipWait: parsed.data?.skipWait ?? false }, await battleCtx());
    announceStart(u);
    return { ok: true, battleId: u.battleId };
  } catch (e) {
    return failure("bot", e);
  }
}

// --- Salles d'amis ---

export type RoomResult = { ok: true; battleId: string } | Failure;

const createRoomSchema = z.object({ cardIds: teamSchema, inviteeId: idSchema.nullable() }).strict();

export async function createRoomAction(input: unknown): Promise<RoomResult> {
  const parsed = createRoomSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("battle-room", { limit: 6, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  try {
    const room = await createRoomWith(prisma, { userId: g.user.id, ...parsed.data }, await battleCtx(), pushLater);
    return { ok: true, battleId: room.battleId };
  } catch (e) {
    return failure("salle", e);
  }
}

const joinRoomSchema = z
  .object({ cardIds: teamSchema, code: z.string().min(1).max(12).optional(), battleId: idSchema.optional() })
  .strict()
  .refine((v) => Boolean(v.code) !== Boolean(v.battleId));

export async function joinRoomAction(input: unknown): Promise<RoomResult> {
  const parsed = joinRoomSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const code = parsed.data.code ? normalizeCode(parsed.data.code) : undefined;
  if (code === null) return { ok: false, error: "NOT_FOUND" };
  const g = await session("battle-room", { limit: 6, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  try {
    const u = await joinRoomWith(
      prisma,
      { userId: g.user.id, cardIds: parsed.data.cardIds, code, battleId: parsed.data.battleId },
      await battleCtx(),
    );
    announceStart(u);
    return { ok: true, battleId: u.battleId };
  } catch (e) {
    return failure("rejoindre", e);
  }
}

const battleSchema = z.object({ battleId: idSchema }).strict();

export async function cancelRoomAction(input: unknown): Promise<{ ok: true } | Failure> {
  const parsed = battleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("battle-room", { limit: 6, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  try {
    await cancelRoomWith(prisma, { userId: g.user.id, battleId: parsed.data.battleId }, await battleCtx());
    return { ok: true };
  } catch (e) {
    return failure("fermeture de salle", e);
  }
}

// --- Choix d'équipe ---

export type CandidatesResult = { ok: true; candidates: CandidateCard[]; lastTeam: string[] } | Failure;

/**
 * Cartes proposées au choix d'équipe et à l'éditeur de deck, chargées à leur ouverture (plutôt qu'avec chaque
 * affichage de /combat et de /combat/decks) : même lecture plafonnée, et la dernière équipe encore disponible.
 */
export async function teamCandidatesAction(): Promise<CandidatesResult> {
  const g = await session("battle-candidates", { limit: 30, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  try {
    const rules = await getBattleRules();
    if (!rules.enabled) return { ok: false, error: "DISABLED" };
    const candidates = await getCandidates(g.user.id, rules);
    return { ok: true, candidates, lastTeam: await getLastTeam(g.user.id, candidates) };
  } catch (e) {
    return failure("cartes du choix d'équipe", e);
  }
}

// --- Decks ---

const DECK_RATE = { limit: 20, windowSeconds: MINUTE };
// Bornée avant nettoyage ; cleanDeckName tranche la longueur et renvoie null pour un nom vide
const deckName = z.string().max(200).transform(cleanDeckName).pipe(z.string());

export type DeckResult = { ok: true } | Failure;

const saveDeckSchema = z.object({ deckId: idSchema.nullable(), name: deckName, cardIds: teamSchema }).strict();

/** `deckId` null : création. Le joueur, la limite et la possession sont lus côté serveur. */
export async function saveDeckAction(input: unknown): Promise<DeckResult> {
  const parsed = saveDeckSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("battle-deck", DECK_RATE);
  if ("error" in g) return { ok: false, error: g.error };
  try {
    const rules = await getBattleRules();
    if (!rules.enabled) return { ok: false, error: "DISABLED" };
    await saveDeckWith(prisma, { userId: g.user.id, ...parsed.data, maxDecks: rules.maxDecks });
    return { ok: true };
  } catch (e) {
    return failure("enregistrement du deck", e);
  }
}

const renameDeckSchema = z.object({ deckId: idSchema, name: deckName }).strict();

export async function renameDeckAction(input: unknown): Promise<DeckResult> {
  const parsed = renameDeckSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("battle-deck", DECK_RATE);
  if ("error" in g) return { ok: false, error: g.error };
  try {
    await renameDeckWith(prisma, { userId: g.user.id, ...parsed.data });
    return { ok: true };
  } catch (e) {
    return failure("renommage du deck", e);
  }
}

const deleteDeckSchema = z.object({ deckId: idSchema }).strict();

export async function deleteDeckAction(input: unknown): Promise<DeckResult> {
  const parsed = deleteDeckSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("battle-deck", DECK_RATE);
  if ("error" in g) return { ok: false, error: g.error };
  try {
    await deleteDeckWith(prisma, { userId: g.user.id, deckId: parsed.data.deckId });
    return { ok: true };
  } catch (e) {
    return failure("suppression du deck", e);
  }
}

// --- Atelier (passifs et technique par personnage) ---

const ATELIER_RATE = { limit: 30, windowSeconds: MINUTE };

const buyAbilitySchema = z.discriminatedUnion("kind", [
  z
    .object({
      cardId: idSchema,
      kind: z.literal("KEYWORD"),
      ability: z.enum(KEYWORDS),
      expectedPrice: z.number().int().min(1).max(1_000_000),
      slot: z.number().int().min(0).max(LEGACY_KEYWORDS.length - 1).nullable(),
    })
    .strict(),
  z
    .object({
      cardId: idSchema,
      kind: z.literal("TECHNIQUE"),
      ability: z.enum(TECHNIQUES),
      expectedPrice: z.number().int().min(1).max(1_000_000),
      slot: z.literal(0).nullable(),
    })
    .strict(),
]);

export type AtelierResult = { ok: true; kit: Kit; coins?: number } | Failure;

/** Achat d'une capacité pour un personnage ; `slot` l'équipe aussitôt. Prix et possession relus côté serveur. */
export async function buyAbilityAction(input: unknown): Promise<AtelierResult> {
  const parsed = buyAbilitySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("battle-atelier", ATELIER_RATE);
  if ("error" in g) return { ok: false, error: g.error };
  try {
    const res = await buyAbilityWith(prisma, { userId: g.user.id, ...parsed.data, now: new Date() }, await getBattleRules());
    return { ok: true, kit: res.kit, coins: res.coins };
  } catch (e) {
    return failure("atelier : achat", e);
  }
}

const equipSchema = z
  .object({
    cardId: idSchema,
    // null : retour au kit tiré au sort
    kit: z
      .object({ keywords: z.array(z.enum(KEYWORDS)).max(LEGACY_KEYWORDS.length), technique: z.enum(TECHNIQUES) })
      .strict()
      .nullable(),
  })
  .strict();

/** Rééquipe un personnage parmi ses capacités acquises : gratuit. */
export async function equipAbilitiesAction(input: unknown): Promise<AtelierResult> {
  const parsed = equipSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("battle-atelier", ATELIER_RATE);
  if ("error" in g) return { ok: false, error: g.error };
  try {
    const res = await equipWith(prisma, { userId: g.user.id, ...parsed.data }, await getBattleRules());
    return { ok: true, kit: res.kit };
  } catch (e) {
    return failure("atelier : équipement", e);
  }
}

// --- En partie ---

export type PlayResult = { ok: true; update: BattleUpdateView } | Failure;

const playSchema = z.object({ battleId: idSchema, version: z.number().int().min(0).max(100_000), action: clientActionSchema }).strict();

export async function playAction(input: unknown): Promise<PlayResult> {
  const parsed = playSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("battle-action", { limit: 40, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  try {
    const u = await playActionWith(prisma, { userId: g.user.id, ...parsed.data }, await battleCtx());
    // Après la réponse : le joueur n'attend pas Ably ; l'adversaire reçoit le coup juste après
    after(() => publishBattle(u));
    return { ok: true, update: toMessage(u) };
  } catch (e) {
    return failure("action", e);
  }
}

/** Le minuteur client est à zéro : le serveur vérifie l'échéance et termine le tour. */
export async function claimTimeoutAction(input: unknown): Promise<PlayResult | { ok: true; update: null }> {
  const parsed = battleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("battle-action", { limit: 40, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  try {
    const u = await claimTimeoutWith(prisma, { userId: g.user.id, battleId: parsed.data.battleId }, await battleCtx());
    if (!u) return { ok: true, update: null };
    after(() => publishBattle(u));
    return { ok: true, update: toMessage(u) };
  } catch (e) {
    return failure("minuteur", e);
  }
}

export type ViewResult = { ok: true; view: BattleView } | Failure;

/** Resynchronisation (rechargement, message Ably manqué, sondage sans Ably). Consultation ouverte aux invités participants. */
export async function battleViewAction(input: unknown): Promise<ViewResult> {
  const parsed = battleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const user = await requireActiveUser();
  if (!user) return { ok: false, error: "NO_SESSION" };
  if (!(await rateLimit(`battle-view:${user.id}`, { limit: 90, windowSeconds: MINUTE }, { store: "memory" })).success) {
    return { ok: false, error: "RATE_LIMITED" };
  }
  await sweepBattlesFor(user.id);
  const ctx = await battleCtx();
  const view = await getBattleView(parsed.data.battleId, user.id, ctx.rules, null, ctx.ranked);
  return view ? { ok: true, view } : { ok: false, error: "NOT_FOUND" };
}

/** `serverNow` même sans nouveauté : chaque sondage recale l'horloge du plateau sur celle du serveur. */
export type SinceResult = { ok: true; update: BattleUpdateView | null; serverNow: string } | Failure;

const sinceSchema = z.object({ battleId: idSchema, version: z.number().int().min(0).max(100_000) }).strict();

/** Événements manqués depuis `version` (sondage sans Ably, ou trou dans les messages temps réel). */
export async function battleSinceAction(input: unknown): Promise<SinceResult> {
  const parsed = sinceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const user = await requireActiveUser();
  if (!user) return { ok: false, error: "NO_SESSION" };
  if (!(await rateLimit(`battle-view:${user.id}`, { limit: 90, windowSeconds: MINUTE }, { store: "memory" })).success) {
    return { ok: false, error: "RATE_LIMITED" };
  }
  // Balayage des parties échues (trois lectures et tous les réglages du combat) au plus toutes les 30 s
  // par joueur : l'échéance d'un tour est de toute façon réclamée par les joueurs (claimTimeoutAction)
  if ((await rateLimit(`battle-sweep:${user.id}`, { limit: 1, windowSeconds: 30 }, { store: "memory" })).success) {
    await sweepBattlesFor(user.id);
  }
  const update = await getUpdateSince(parsed.data.battleId, user.id, parsed.data.version);
  return { ok: true, update, serverNow: new Date().toISOString() };
}
