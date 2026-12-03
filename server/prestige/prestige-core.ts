// Passage de prestige (étape 16, refonte du prestige), atomique. Le client Prisma est injecté (serveur ou test de
// concurrence) : pas de server/db.ts ici. Le serveur décide de tout : améliorations, actives, exemplaires qui
// partent, Zeni et sceaux versés.
//
// Seuls partent les exemplaires ordinaires non améliorés. Les cartes Prestige (niveau > 0, non gravées) et les
// gravées restent toutes, à vie : chaque passage en améliore quelques-unes (un niveau de plus, ou une ordinaire qui
// devient Prestige), puis chaque carte Prestige ressort ACTIVE si le joueur l'a désignée, DORMANT sinon ; une libérée
// reste libérée, une gravée reste libre (FREE).
//
// Une seule transaction sous le verrou du joueur (SELECT … FOR UPDATE sur sa ligne User). Toute carte qui arrive
// chez lui prend un verrou de clé étrangère sur cette ligne, incompatible avec FOR UPDATE : rien n'entre pendant le
// passage, même par un chemin qui ne verrouille pas le joueur lui-même (clôture d'une enchère côté acheteur).
// Les retours en collection (fin de vente, table échue, fin de combat) sont couverts par les blocages et par le
// contrôle final : s'il reste au joueur un exemplaire ordinaire, ou pas exactement ses actives, tout est annulé.
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { isFrozen } from "@/lib/account/deletion";
import { ORDINARY_COPY, type TradeState } from "@/lib/collection/copies";
import type { RecycleValues } from "@/lib/collection/recycle";
import { eligibilityOf, type Eligibility } from "@/lib/prestige/eligibility";
import { heritageCap } from "@/lib/prestige/heritage";
import { canUpgrade, selectionProblem, type PassageSelection } from "@/lib/prestige/passage";
import type { PeakStats } from "@/lib/prestige/peak";
import { nextRebirthAt, type PrestigeRules } from "@/lib/prestige/rules";
import { rebirthRawValue, rebirthZeni } from "@/lib/prestige/zeni";
import { grantBoosters } from "../economy/credits";
import { credit } from "../economy/ledger";
import { isRewardableKind } from "@/lib/boosters/types";

type Tx = Prisma.TransactionClient;

export type RebirthErrorCode =
  | "NO_USER"
  | "GUEST"
  | "BANNED"
  | "FROZEN"
  | "STALE"
  | "TOO_SOON"
  | "BUSY"
  | "TOO_MANY"
  | "NOT_ELIGIBLE"
  | "UPGRADE_INVALID"
  | "ACTIVE_INVALID";

export class RebirthError extends Error {
  /**
   * UPGRADE_INVALID et ACTIVE_INVALID : cartes cochées et exemplaires désignés que le parcours décoche (vides quand
   * c'est le nombre ou un doublon qui pèche).
   */
  constructor(
    readonly code: RebirthErrorCode,
    readonly cardIds: readonly string[] = [],
    readonly copyIds: readonly string[] = [],
  ) {
    super(code);
  }
}

export type RebirthCtx = {
  now: Date;
  rules: PrestigeRules;
  /** collection.recycleValues : valeur de recyclage par rareté. */
  values: RecycleValues;
  /** Ordre du registre des raretés (affichage des seuils). */
  rarityOrder: readonly string[];
  /** Boosters offerts à chaque passage (prestige.rebirthBoosterSlug et prestige.rebirthBoosters ; 0 = aucun). */
  booster: RebirthBooster;
};

export type RebirthBooster = { slug: string; count: number };

/** Exemplaires ordinaires partis (ou qui partiraient), par rareté. */
export type Departed = { rarity: string; count: number };

/** Une amélioration : l'exemplaire, son niveau avant et après le passage, son édition s'il est gravé. */
export type PassageUpgrade = { userCardId: string; cardId: string; before: number; after: number; printing: number | null; serial: number | null };

/** Cartes Prestige à états d'un joueur (niveau > 0, non gravées), par état. */
export type PrestigeCardStates = { active: number; dormant: number; released: number };

const TX = { maxWait: 10_000, timeout: 30_000 };
/** Verrou consultatif du rang global : deux passages simultanés ne prennent jamais le même. */
const RANK_LOCK = 740_216_001;

type LockedPlayer = {
  prestige: number;
  prestigedAt: Date | null;
  isGuest: boolean;
  bannedAt: Date | null;
  deletionRequestedAt: Date | null;
  anonymizedAt: Date | null;
};

export async function lockPlayer(tx: Tx, userId: string): Promise<LockedPlayer | null> {
  const [row] = await tx.$queryRaw<LockedPlayer[]>`
    SELECT prestige, "prestigedAt", "isGuest", "bannedAt", "deletionRequestedAt", "anonymizedAt"
    FROM "User" WHERE id = ${userId} FOR UPDATE`;
  return row ?? null;
}

/** Compte qui ne peut ni passer ni consacrer : invité, banni, gelé ou anonymisé. */
export function accountRefusal(player: Pick<LockedPlayer, "isGuest" | "bannedAt" | "deletionRequestedAt" | "anonymizedAt">): "GUEST" | "BANNED" | "FROZEN" | null {
  if (player.isGuest) return "GUEST";
  if (player.bannedAt) return "BANNED";
  if (isFrozen(player)) return "FROZEN";
  return null;
}

/** Ce qui interdit le passage à ce joueur maintenant (hors blocages et seuils). */
export function playerRefusal(player: Omit<LockedPlayer, "prestige">, rules: Pick<PrestigeRules, "minDaysBetween">, now: Date): RebirthErrorCode | null {
  return accountRefusal(player) ?? (nextRebirthAt(player.prestigedAt, rules.minDaysBetween, now) ? "TOO_SOON" : null);
}

export type Busy = {
  /** Exemplaires hors de la collection, par statut (vente, combat, expédition, casino). */
  copies: { status: string; count: number }[];
  /** Annonces, offres et propositions d'échange que le joueur a lui-même ouvertes. */
  listings: number;
  offers: number;
  trades: number;
};

const isBusy = (b: Busy) => b.copies.length > 0 || b.listings > 0 || b.offers > 0 || b.trades > 0;

/**
 * Ce qui empêche le passage. Les propositions reçues ne bloquent pas : elles échouent d'elles-mêmes à
 * l'acceptation, comme aujourd'hui (et personne ne peut ainsi bloquer le passage d'un autre).
 */
export async function busyWith(db: Pick<Tx, "userCard" | "tradeListing" | "listingOffer" | "trade">, userId: string, now: Date): Promise<Busy> {
  const [copies, listings, offers, trades] = await Promise.all([
    db.userCard.groupBy({ by: ["status"], where: { ownerId: userId, status: { not: "COLLECTION" } }, _count: { _all: true } }),
    db.tradeListing.count({ where: { ownerId: userId, status: "OPEN", expiresAt: { gt: now } } }),
    db.listingOffer.count({ where: { bidderId: userId, status: "PENDING", listing: { status: "OPEN", expiresAt: { gt: now } } } }),
    db.trade.count({ where: { proposerId: userId, status: "PENDING", expiresAt: { gt: now } } }),
  ]);
  return { copies: copies.map((c) => ({ status: c.status, count: c._count._all })), listings, offers, trades };
}

/**
 * Cartes distinctes publiées possédées en exemplaire ordinaire, par rareté, contre les seuils réglés. Les cartes
 * Prestige et les gravées restent en collection mais ne comptent pas : elles ne partent jamais au passage. `published` :
 * décompte du catalogue déjà en cache (page /prestige) ; sans lui, relu en base (transaction du passage).
 */
export async function eligibilityWith(
  db: Pick<Tx, "$queryRaw">,
  userId: string,
  ctx: Pick<RebirthCtx, "rules" | "rarityOrder">,
  published?: Readonly<Record<string, number>>,
): Promise<Eligibility> {
  const [catalog, owned] = await Promise.all([
    published ??
      db.$queryRaw<{ rarity: string; n: number }[]>`
        SELECT "rarityKey" AS rarity, count(*)::int AS n FROM "Card" WHERE status = 'PUBLISHED' GROUP BY 1`.then((rows) => Object.fromEntries(rows.map((r) => [r.rarity, r.n]))),
    db.$queryRaw<{ rarity: string; n: number }[]>`
      SELECT c."rarityKey" AS rarity, COUNT(DISTINCT uc."cardId")::int AS n
      FROM "UserCard" uc JOIN "Card" c ON c.id = uc."cardId"
      WHERE uc."ownerId" = ${userId} AND uc.heritage = 0 AND uc.printing IS NULL AND c.status = 'PUBLISHED'
      GROUP BY 1`,
  ]);
  return eligibilityOf({
    order: ctx.rarityOrder,
    published: catalog,
    owned: Object.fromEntries(owned.map((r) => [r.rarity, r.n])),
    required: ctx.rules.requiredCount,
  });
}

/**
 * Exemplaires ordinaires du joueur, tous statuts confondus : la garde de taille `prestige.maxCopies` (TOO_MANY). Seuls
 * eux partent au passage ; les cartes Prestige et les gravées restent, elles ne comptent donc pas.
 */
export function ordinaryCopiesWith(db: Pick<Tx, "userCard">, userId: string): Promise<number> {
  return db.userCard.count({ where: { ownerId: userId, ...ORDINARY_COPY } });
}

/** Cartes Prestige du joueur par état (une gravée, même avec un niveau, reste libre et n'en fait pas partie). */
export async function prestigeCardStatesWith(db: Pick<Tx, "userCard">, userId: string): Promise<PrestigeCardStates> {
  const rows = await db.userCard.groupBy({ by: ["tradeState"], where: { ownerId: userId, heritage: { gt: 0 }, printing: null }, _count: { _all: true } });
  const of = (state: TradeState) => rows.find((r) => r.tradeState === state)?._count._all ?? 0;
  return { active: of("ACTIVE"), dormant: of("DORMANT"), released: of("RELEASED") };
}

/** Une amélioration désignée, telle qu'elle est avant le passage. `byCard` : plus ancien ordinaire d'une carte cochée. */
type ResolvedUpgrade = { id: string; cardId: string; heritage: number; printing: number | null; serial: number | null; tradeState: TradeState; byCard: boolean };
type ResolvedActive = { id: string; cardId: string };

/**
 * Améliorations désignées : les exemplaires choisis (au joueur, en collection, sous le niveau maximum), et pour
 * chaque carte cochée son plus ancien exemplaire ordinaire en collection. Ce qui ne va pas est nommé pour être décoché.
 */
async function resolveUpgrades(tx: Tx, userId: string, sel: PassageSelection, rules: Pick<PrestigeRules, "heritageMax">): Promise<ResolvedUpgrade[]> {
  const copyIds = [...sel.upgradeCopyIds];
  const cardIds = [...sel.upgradeCardIds];
  const designated = copyIds.length
    ? await tx.userCard.findMany({ where: { id: { in: copyIds }, ownerId: userId, status: "COLLECTION" }, select: { id: true, cardId: true, heritage: true, printing: true, serial: true, tradeState: true } })
    : [];
  const picked = cardIds.length
    ? await tx.$queryRaw<{ id: string; cardId: string }[]>`
        SELECT DISTINCT ON ("cardId") id, "cardId" FROM "UserCard"
        WHERE "ownerId" = ${userId} AND status = 'COLLECTION' AND heritage = 0 AND printing IS NULL
          AND "cardId" = ANY(${cardIds}::text[]) AND id <> ALL(${copyIds}::text[])
        ORDER BY "cardId", "obtainedAt", id`
    : [];
  // Exemplaire absent, cédé, hors de la collection ou déjà au niveau maximum
  const upgradable = new Map(designated.filter((c) => canUpgrade(c, rules)).map((c) => [c.id, c]));
  const badCopies = copyIds.filter((id) => !upgradable.has(id));
  // Carte cochée sans exemplaire ordinaire en collection (seulement des cartes Prestige ou des gravées, à désigner une à une)
  const found = new Set(picked.map((p) => p.cardId));
  const badCards = cardIds.filter((id) => !found.has(id));
  if (badCopies.length > 0 || badCards.length > 0) throw new RebirthError("UPGRADE_INVALID", badCards, badCopies);
  return [
    ...copyIds.map((id) => ({ ...upgradable.get(id)!, byCard: false })),
    ...picked.map((p) => ({ id: p.id, cardId: p.cardId, heritage: 0, printing: null, serial: null, tradeState: "FREE" as const, byCard: true })),
  ];
}

/**
 * Actives désignées : des cartes Prestige du joueur aujourd'hui actives ou dormantes, et des ordinaires que ce
 * passage fait devenir Prestige (par leur id, ou par leur carte cochée). Une libérée, une gravée ou une ordinaire non
 * améliorée est refusée (ACTIVE_INVALID), nommée pour être décochée.
 */
async function resolveActives(tx: Tx, userId: string, sel: PassageSelection, upgrades: readonly ResolvedUpgrade[]): Promise<ResolvedActive[]> {
  const copyIds = [...sel.activeCopyIds];
  // Carte cochée active : l'exemplaire que son amélioration fait passer Prestige (selectionProblem : elle est cochée)
  const promotedOf = new Map(upgrades.filter((u) => u.byCard).map((u) => [u.cardId, u.id]));
  const promoted = new Set(upgrades.filter((u) => u.heritage === 0 && u.printing === null).map((u) => u.id));
  const rows = copyIds.length
    ? await tx.userCard.findMany({ where: { id: { in: copyIds }, ownerId: userId, status: "COLLECTION" }, select: { id: true, cardId: true, heritage: true, printing: true, tradeState: true } })
    : [];
  const eligible = new Map(
    rows
      .filter((r) => promoted.has(r.id) || (r.heritage > 0 && r.printing === null && (r.tradeState === "ACTIVE" || r.tradeState === "DORMANT")))
      .map((r) => [r.id, r]),
  );
  const bad = copyIds.filter((id) => !eligible.has(id));
  if (bad.length > 0) throw new RebirthError("ACTIVE_INVALID", [], bad);
  // Le même exemplaire désigné deux fois, par son id et par sa carte : la carte est décochée
  const twice = sel.activeCardIds.filter((cardId) => eligible.has(promotedOf.get(cardId)!));
  if (twice.length > 0) throw new RebirthError("ACTIVE_INVALID", twice);
  return [
    ...copyIds.map((id) => ({ id, cardId: eligible.get(id)!.cardId })),
    ...sel.activeCardIds.map((cardId) => ({ id: promotedOf.get(cardId)!, cardId })),
  ];
}

/** Le choix du joueur, relu en base : améliorations puis actives, chacune refusée avec ce qu'il faut décocher. */
async function resolveSelection(tx: Tx, userId: string, sel: PassageSelection, rules: PrestigeRules): Promise<{ upgrades: ResolvedUpgrade[]; actives: ResolvedActive[] }> {
  const problem = selectionProblem(sel, rules);
  if (problem) throw new RebirthError(problem.code, problem.cardIds, problem.copyIds);
  const upgrades = await resolveUpgrades(tx, userId, sel, rules);
  return { upgrades, actives: await resolveActives(tx, userId, sel, upgrades) };
}

/** Zeni d'un passage : valeur de recyclage des ordinaires partis, puis barème dégressif et plafond. */
function passageZeni(departed: readonly Departed[], ctx: Pick<RebirthCtx, "values" | "rules">): number {
  return rebirthZeni(rebirthRawValue(departed, ctx.values), ctx.rules.zeniTiers, ctx.rules.zeniCap);
}

const leavingOf = (departed: readonly Departed[]) => departed.reduce((sum, d) => sum + d.count, 0);

/**
 * Collection telle que la retiennent les cosmétiques : cartes distinctes par rareté (chaque carte a une seule rareté,
 * leur somme donne les cartes distinctes ; le `distinct` de Prisma 7 s'appliquerait en mémoire, sur tous les
 * exemplaires) et séries publiées complètes. Le profil et la photo du passage la
 * lisent de la même façon : bestOfCycles compare des chiffres comparables.
 */
export async function collectionStatsWith(tx: Pick<Tx, "$queryRaw">, userId: string): Promise<Omit<PeakStats, "printingsOwned">> {
  const [byRarity, completed] = await Promise.all([
    tx.$queryRaw<{ rarity: string; n: number }[]>`
      SELECT c."rarityKey" AS rarity, COUNT(DISTINCT uc."cardId")::int AS n
      FROM "UserCard" uc JOIN "Card" c ON c.id = uc."cardId"
      WHERE uc."ownerId" = ${userId}
      GROUP BY 1`,
    tx.$queryRaw<{ id: string }[]>`
      WITH owned AS (SELECT DISTINCT "cardId" FROM "UserCard" WHERE "ownerId" = ${userId})
      SELECT c."seriesId" AS id
      FROM "Card" c LEFT JOIN owned o ON o."cardId" = c.id
      WHERE c.status = 'PUBLISHED'
      GROUP BY c."seriesId"
      HAVING COUNT(o."cardId") = COUNT(*) AND COUNT(*) > 0`,
  ]);
  return {
    uniqueCards: byRarity.reduce((sum, r) => sum + r.n, 0),
    byRarity: Object.fromEntries(byRarity.map((r) => [r.rarity, r.n])),
    completedSeries: completed.map((c) => c.id),
  };
}

/** Meilleur score du cycle qui se termine, photographié pour les cosmétiques (lib/prestige/peak.ts). */
async function peakStatsWith(tx: Tx, userId: string): Promise<PeakStats> {
  const [collection, engraved, consecratedEngraved] = await Promise.all([
    collectionStatsWith(tx, userId),
    // Éditions gravées, sanctuaire compris
    tx.userCard.count({ where: { ownerId: userId, printing: { not: null } } }),
    tx.consecratedCard.count({ where: { userId, printing: { not: null } } }),
  ]);
  return { ...collection, printingsOwned: engraved + consecratedEngraved };
}

export type RebirthPreview = {
  /** Améliorations résolues, niveau avant et après, avec l'état de cession de l'exemplaire avant le passage. */
  upgrades: (PassageUpgrade & { tradeState: TradeState })[];
  /** Cartes Prestige actives après le passage. */
  actives: { userCardId: string; cardId: string }[];
  /** Cartes Prestige dormantes après le passage, et libérées (inchangées). */
  dormant: number;
  released: number;
  departed: Departed[];
  /** Exemplaires ordinaires qui partent. */
  leaving: number;
  zeni: number;
  /** Sceaux de libération donnés par le passage. */
  seals: number;
};

/** Récapitulatif d'un passage, sans rien écrire : améliorations, actives, dormantes, ce qui part, Zeni et sceaux. */
export async function previewRebirthWith(db: PrismaClient, userId: string, sel: PassageSelection, ctx: RebirthCtx): Promise<RebirthPreview> {
  return db.$transaction(async (tx) => {
    const { upgrades, actives } = await resolveSelection(tx, userId, sel, ctx.rules);
    const ids = upgrades.map((u) => u.id);
    const departed = await tx.$queryRaw<Departed[]>`
      SELECT c."rarityKey" AS rarity, count(*)::int AS count
      FROM "UserCard" uc JOIN "Card" c ON c.id = uc."cardId"
      WHERE uc."ownerId" = ${userId} AND uc.status = 'COLLECTION' AND uc.heritage = 0 AND uc.printing IS NULL
        AND uc.id <> ALL(${ids}::text[])
      GROUP BY 1`;
    const states = await prestigeCardStatesWith(tx, userId);
    // Après le passage, toute carte Prestige non libérée et non désignée dort : les ordinaires améliorées en font partie
    const promoted = upgrades.filter((u) => u.heritage === 0 && u.printing === null).length;
    return {
      upgrades: upgrades.map((u) => ({
        userCardId: u.id,
        cardId: u.cardId,
        before: u.heritage,
        after: u.heritage + 1,
        printing: u.printing,
        serial: u.serial,
        tradeState: u.tradeState,
      })),
      actives: actives.map((a) => ({ userCardId: a.id, cardId: a.cardId })),
      dormant: states.active + states.dormant + promoted - actives.length,
      released: states.released,
      departed,
      leaving: leavingOf(departed),
      zeni: passageZeni(departed, ctx),
      seals: ctx.rules.releaseSealsPerPass,
    };
  }, TX);
}

export type RebirthInput = {
  userId: string;
  /** Prestige que voit le joueur : un deuxième envoi trouve un autre nombre et échoue (STALE). */
  expectedPrestige: number;
  selection: PassageSelection;
  /** Zeni annoncés dans le récapitulatif. */
  expectedZeni: number;
  /** Exemplaires ordinaires annoncés au départ dans le récapitulatif. */
  expectedLeaving: number;
};

export type RebirthOutcome = {
  cycleId: string;
  prestige: number;
  globalRank: number;
  zeni: number;
  coins: number;
  departed: Departed[];
  /** Améliorations, dans l'ordre du choix (exemplaires désignés, puis cartes cochées). */
  upgrades: PassageUpgrade[];
  /** Cartes Prestige actives après le passage. */
  actives: number;
  /** Sceaux de libération donnés. */
  seals: number;
  /** Boosters crédités par ce passage ; null si le réglage n'en offre pas ou vise un type introuvable. */
  boosters: RebirthBooster | null;
};

/**
 * Boosters offerts par le passage, crédités dans sa transaction. Un type introuvable ou scellé (DROP) ne crédite
 * rien : une récompense mal réglée ne doit jamais faire échouer le passage.
 */
async function grantRebirthBoosters(tx: Tx, userId: string, booster: RebirthBooster): Promise<RebirthBooster | null> {
  if (booster.count < 1) return null;
  const type = await tx.boosterType.findUnique({ where: { slug: booster.slug }, select: { id: true, kind: true } });
  if (!type || !isRewardableKind(type.kind)) {
    console.warn(`[prestige] booster du passage introuvable ou scellé : ${booster.slug}`);
    return null;
  }
  await grantBoosters(tx, userId, type.id, booster.count);
  return booster;
}

/** Le passage : une transaction, idempotente par `expectedPrestige`. */
export async function rebirthWith(db: PrismaClient, input: RebirthInput, ctx: RebirthCtx): Promise<RebirthOutcome> {
  const { userId } = input;
  const now = ctx.now;
  return db.$transaction(async (tx) => {
    // 1. Verrou et refus : tout doit être en collection (BUSY), dans la taille permise, aux seuils, et le choix valide
    const player = await lockPlayer(tx, userId);
    if (!player) throw new RebirthError("NO_USER");
    if (player.prestige !== input.expectedPrestige) throw new RebirthError("STALE");
    const refusal = playerRefusal(player, ctx.rules, now);
    if (refusal) throw new RebirthError(refusal);
    if (isBusy(await busyWith(tx, userId, now))) throw new RebirthError("BUSY");
    if ((await ordinaryCopiesWith(tx, userId)) > ctx.rules.maxCopies) throw new RebirthError("TOO_MANY");
    if (!(await eligibilityWith(tx, userId, ctx)).eligible) throw new RebirthError("NOT_ELIGIBLE");
    const { upgrades, actives } = await resolveSelection(tx, userId, input.selection, ctx.rules);

    // 2. Albums : chaque carte possédée au moment du passage y reste, même quand son exemplaire part
    await tx.$executeRaw`
      UPDATE "Discovery" d SET "albumAt" = ${now}
      WHERE d."userId" = ${userId} AND d."albumAt" IS NULL
        AND EXISTS (SELECT 1 FROM "UserCard" uc WHERE uc."ownerId" = ${userId} AND uc."cardId" = d."cardId")`;

    // 3. Meilleur score du cycle qui se termine, avant tout départ
    const peak = await peakStatsWith(tx, userId);

    // 4. Améliorations : un niveau de plus, jamais au-delà du maximum (le déclencheur usercard_copy_state fait dormir
    // une ordinaire qui devient Prestige ; son état final est posé plus bas)
    const ids = upgrades.map((u) => u.id);
    const raised = ids.length
      ? await tx.$queryRaw<PassageUpgrade[]>`
          WITH old AS (
            SELECT id, heritage FROM "UserCard"
            WHERE id = ANY(${ids}::text[]) AND "ownerId" = ${userId} AND status = 'COLLECTION' AND heritage < ${heritageCap(ctx.rules)}::int
          )
          UPDATE "UserCard" uc SET heritage = uc.heritage + 1
          FROM old WHERE uc.id = old.id
          RETURNING uc.id AS "userCardId", uc."cardId", old.heritage AS before, uc.heritage AS after, uc.printing, uc.serial`
      : [];
    if (raised.length !== ids.length) throw new RebirthError("STALE");
    const order = new Map(ids.map((id, i) => [id, i]));
    raised.sort((a, b) => order.get(a.userCardId)! - order.get(b.userCardId)!);
    // Provenance : une ordinaire devenue carte Prestige ouvre son histoire (les gravées ont la leur depuis leur tirage)
    const fresh = raised.filter((u) => u.before === 0 && u.printing === null);
    if (fresh.length > 0) {
      await tx.userCardOwner.createMany({ data: fresh.map((u) => ({ userCardId: u.userCardId, ownerId: userId, via: "REBIRTH" as const, at: now })) });
    }

    // 5. Départ des seuls ordinaires non améliorés, supprimés et comptés en une requête : les Zeni portent sur eux seuls
    const departed = await tx.$queryRaw<Departed[]>`
      WITH gone AS (
        DELETE FROM "UserCard" uc
        WHERE uc."ownerId" = ${userId} AND uc.status = 'COLLECTION' AND uc.heritage = 0 AND uc.printing IS NULL
        RETURNING uc."cardId"
      )
      SELECT c."rarityKey" AS rarity, count(*)::int AS count
      FROM gone g JOIN "Card" c ON c.id = g."cardId"
      GROUP BY 1`;
    const zeni = passageZeni(departed, ctx);
    // 6. Le récapitulatif n'est plus à jour : tout est annulé, le joueur doit revoir ce qu'il confirme
    if (zeni !== input.expectedZeni || leavingOf(departed) !== input.expectedLeaving) throw new RebirthError("STALE");

    // 7. Un passage de plus traversé chez leur propriétaire pour tout exemplaire qui a un niveau (consécration), puis
    // les états : les désignées actives, toute autre carte Prestige dormante ; libérées et gravées inchangées
    await tx.userCard.updateMany({ where: { ownerId: userId, heritage: { gt: 0 } }, data: { keptByOwner: { increment: 1 } } });
    const activeIds = actives.map((a) => a.id);
    await tx.userCard.updateMany({ where: { ownerId: userId, tradeState: "ACTIVE", id: { notIn: activeIds } }, data: { tradeState: "DORMANT" } });
    if (activeIds.length > 0) {
      const activated = await tx.userCard.updateMany({
        where: { id: { in: activeIds }, ownerId: userId, heritage: { gt: 0 }, printing: null, tradeState: { in: ["ACTIVE", "DORMANT"] } },
        data: { tradeState: "ACTIVE" },
      });
      if (activated.count !== activeIds.length) throw new RebirthError("STALE");
    }

    // 8. Retrouvailles : le nouveau cycle repart de zéro. Rien n'est reposé : une carte re-tirée alors qu'on la garde en
    // carte Prestige ou en gravée est « Retrouvée » et compte pour la mission des découvertes
    await tx.discovery.updateMany({ where: { userId, regainedAt: { not: null } }, data: { regainedAt: null } });

    // 9. Rang global : n-ième passage de Kiraku, sous verrou consultatif (index unique en filet)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${RANK_LOCK}::bigint)`;
    const [{ rank }] = await tx.$queryRaw<{ rank: number }[]>`SELECT (COALESCE(MAX("globalRank"), 0) + 1)::int AS rank FROM "PrestigeCycle"`;
    const cycleId = randomUUID();
    // Le nouveau cycle commence avec des boosters à ouvrir (un Mythique par défaut), gardés dans la photo du cycle
    const boosters = await grantRebirthBoosters(tx, userId, ctx.booster);
    const seals = ctx.rules.releaseSealsPerPass;
    await tx.prestigeCycle.create({
      data: {
        id: cycleId,
        userId,
        number: player.prestige + 1,
        globalRank: rank,
        uniqueCards: peak.uniqueCards,
        zeni,
        // Photo des améliorations, à leur nouveau niveau (rouleau du cycle, parcours d'une carte consacrée)
        heirs: raised.map((u) => ({ userCardId: u.userCardId, cardId: u.cardId, heritage: u.after, printing: u.printing, serial: u.serial })),
        stats: peak,
        // Ce que le passage a crédité, tel quel : le réglage peut changer ensuite, la trace reste
        ...(boosters && { boosters }),
        seals,
        createdAt: now,
      },
    });

    // 10. Zeni, prestige et sceaux de libération
    const coins =
      zeni > 0
        ? await credit(tx, { userId, amount: zeni, reason: "REBIRTH", refId: cycleId, now })
        : (await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { coins: true } })).coins;
    const bumped = await tx.user.updateMany({
      where: { id: userId, prestige: player.prestige },
      data: { prestige: { increment: 1 }, prestigedAt: now, releaseSeals: { increment: seals } },
    });
    if (bumped.count !== 1) throw new RebirthError("STALE");

    // 11. Contrôle final : plus aucun exemplaire ordinaire, exactement les actives désignées
    const [ordinaries, activeNow] = await Promise.all([ordinaryCopiesWith(tx, userId), tx.userCard.count({ where: { ownerId: userId, tradeState: "ACTIVE" } })]);
    if (ordinaries !== 0 || activeNow !== activeIds.length) throw new RebirthError("STALE");
    return { cycleId, prestige: player.prestige + 1, globalRank: rank, zeni, coins, departed, upgrades: raised, actives: activeIds.length, seals, boosters };
  }, TX);
}
