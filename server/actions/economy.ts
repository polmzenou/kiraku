"use server";

import { getLocale } from "next-intl/server";
import { refresh } from "next/cache";
import { z } from "@/lib/zod";
import type { OpenedCardView } from "@/lib/boosters/view";
import { parseLedgerFilter } from "@/lib/economy/ledger-view";
import { isFrozen } from "@/lib/account/deletion";
import { cardViews } from "../boosters/display";
import { parseInviteCode } from "@/lib/referral/codes";
import { prisma } from "../db";
import { claimDailyWith, DailyError } from "../economy/daily-core";
import { lotDeps } from "../economy/deps";
import { LotError, type LotGrant } from "../economy/lots";
import { claimMissionWith, MissionError, playerMissionsWith } from "../economy/missions-core";
import { forgetClaimableMission, listLedger, type LedgerRow } from "../economy/queries";
import { attachReferral, qualifyLater } from "../economy/referral";
import { claimReferralMilestoneWith, claimReferralWith, ReferralError } from "../economy/referral-core";
import { buyWithZeniWith, ShopError } from "../economy/shop-core";
import { loadShopItemIssue } from "../economy/shop-guard";
import { rateLimit } from "../ratelimit";
import { getSetting } from "../settings";
import { getCurrentUser, requireActiveUser } from "../user";

// Missions, boutique, parrainage et historique des Zeni. Ordre des contrôles : session → Zod →
// propriété → rate limit, puis tout est relu sous verrou dans la transaction (server/economy).
// Le client n'envoie que des ids et le prix qu'il a vu : montants, lots et soldes sont décidés ici.

export type EconomyActionError =
  | "NO_SESSION"
  | "INVALID"
  | "DISABLED"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  // Missions
  | "NOT_DONE"
  | "ALREADY_CLAIMED"
  // Boutique
  | "NOT_FOR_SALE"
  | "STALE"
  | "LIMIT_REACHED"
  | "NOT_ENOUGH_ZENI"
  // Parrainage
  | "GUEST"
  | "SELF"
  | "ALREADY_REFERRED"
  | "TOO_LATE"
  | "INVALID_CODE"
  | "REFERRER_FULL"
  | "NOT_QUALIFIED"
  | "NO_REWARD";

type Failure = { ok: false; error: EconomyActionError };

/** Ce que le joueur vient de recevoir : message de confirmation et cartes à révéler. */
export type RewardSummary = { zeni: number; boosters: number; cards: OpenedCardView[] };

const idSchema = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const MINUTE = 60;

async function summarize(grant: LotGrant): Promise<RewardSummary> {
  const views = grant.cards.length ? await cardViews(grant.cards.map((c) => c.cardId), await getLocale()) : new Map();
  return {
    zeni: grant.zeni,
    boosters: grant.boosters.reduce((s, b) => s + b.count, 0),
    cards: grant.cards.flatMap((c) => {
      const view = views.get(c.cardId);
      return view ? [{ ...view, userCardId: c.userCardId, isNew: c.isNew, wished: c.wished, featured: false }] : [];
    }),
  };
}

type Player = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

async function session(
  bucket: string,
  rule: { limit: number; windowSeconds: number },
): Promise<{ user: Player } | { error: "NO_SESSION" | "UNAVAILABLE" | "RATE_LIMITED" }> {
  const user = await getCurrentUser();
  if (!user) return { error: "NO_SESSION" };
  if (user.bannedAt || isFrozen(user)) return { error: "UNAVAILABLE" };
  if (!(await rateLimit(`${bucket}:${user.id}`, rule)).success) return { error: "RATE_LIMITED" };
  return { user };
}

function unexpected(scope: string, e: unknown): Failure {
  // Lot supprimé ou mal formé : erreur de configuration, détails dans les logs seulement
  if (!(e instanceof LotError)) console.error(`[economie] ${scope}`, e);
  else console.error(`[economie] ${scope} : lot introuvable`);
  return { ok: false, error: "UNAVAILABLE" };
}

// --- Missions ---

export type ClaimResult = { ok: true; reward: RewardSummary } | Failure;

const claimMissionSchema = z.object({ missionId: idSchema }).strict();

export async function claimMissionAction(input: unknown): Promise<ClaimResult> {
  const parsed = claimMissionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("mission", { limit: 20, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  if (!(await getSetting("missions.enabled"))) return { ok: false, error: "DISABLED" };
  try {
    // Propriété : la réclamation porte toujours sur le joueur de la session
    const { grant } = await claimMissionWith(
      prisma,
      { userId: g.user.id, missionId: parsed.data.missionId, now: new Date(), timeZone: await getSetting("game.timeZone") },
      lotDeps(),
    );
    forgetClaimableMission(g.user.id);
    refresh();
    return { ok: true, reward: await summarize(grant) };
  } catch (e) {
    if (e instanceof MissionError) {
      if (e.code === "NOT_DONE" || e.code === "ALREADY_CLAIMED") {
        // Réclamée dans un autre onglet, ou période changée : l'erreur et la page à jour arrivent ensemble
        refresh();
        return { ok: false, error: e.code };
      }
      return { ok: false, error: e.code === "NOT_FOUND" ? "INVALID" : "UNAVAILABLE" };
    }
    return unexpected("mission", e);
  }
}

/**
 * « Tout réclamer » : chaque mission prête est réclamée par `claimMissionWith`, une transaction
 * chacune (mêmes contrôles sous verrou qu'au clic). Une mission déjà prise entre-temps est ignorée.
 */
export async function claimAllMissionsAction(): Promise<ClaimResult> {
  const g = await session("mission", { limit: 20, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  if (!(await getSetting("missions.enabled"))) return { ok: false, error: "DISABLED" };
  const now = new Date();
  const timeZone = await getSetting("game.timeZone");
  const total: LotGrant = { zeni: 0, boosters: [], sealedIds: [], cards: [], coins: null };
  let claimed = 0;
  try {
    const ready = (await playerMissionsWith(prisma, g.user.id, now, timeZone)).filter((m) => m.state === "CLAIMABLE");
    for (const m of ready) {
      try {
        const { grant } = await claimMissionWith(prisma, { userId: g.user.id, missionId: m.id, now, timeZone }, lotDeps());
        total.zeni += grant.zeni;
        total.boosters.push(...grant.boosters);
        total.sealedIds.push(...grant.sealedIds);
        total.cards.push(...grant.cards);
        claimed++;
      } catch (e) {
        if (e instanceof MissionError && (e.code === "NOT_DONE" || e.code === "ALREADY_CLAIMED" || e.code === "NOT_FOUND")) continue;
        throw e;
      }
    }
  } catch (e) {
    // Les missions déjà versées restent acquises : on montre ce qui a été reçu
    if (claimed === 0) {
      if (e instanceof MissionError) return { ok: false, error: "UNAVAILABLE" };
      return unexpected("missions", e);
    }
    console.error("[economie] missions (tout réclamer)", e);
  }
  if (claimed === 0) {
    // Tout était déjà pris (autre onglet) : la page montre l'état réel avec l'erreur
    refresh();
    return { ok: false, error: "NOT_DONE" };
  }
  forgetClaimableMission(g.user.id);
  refresh();
  return { ok: true, reward: await summarize(total) };
}

// --- Récompense quotidienne ---

/** Récompense du jour : palier lu dans les réglages, série relue dans le journal, jour de l'heure du jeu ; rien du client. */
export async function claimDailyAction(): Promise<ClaimResult> {
  const g = await session("daily", { limit: 10, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  const [enabled, tiers, bonus, timeZone] = await Promise.all([getSetting("daily.enabled"), getSetting("daily.tiers"), getSetting("daily.bonus"), getSetting("game.timeZone")]);
  if (!enabled) return { ok: false, error: "DISABLED" };
  try {
    // Propriété : la récompense va toujours au joueur de la session
    const done = await claimDailyWith(prisma, { userId: g.user.id, now: new Date(), timeZone, tiers, bonus });
    forgetClaimableMission(g.user.id);
    refresh();
    return { ok: true, reward: { zeni: done.zeni, boosters: done.boosters, cards: [] } };
  } catch (e) {
    if (e instanceof DailyError) {
      if (e.code === "ALREADY_CLAIMED") {
        // Prise dans un autre onglet : l'erreur et la page à jour arrivent ensemble
        refresh();
        return { ok: false, error: "ALREADY_CLAIMED" };
      }
      return { ok: false, error: e.code === "DISABLED" ? "DISABLED" : "UNAVAILABLE" };
    }
    return unexpected("récompense quotidienne", e);
  }
}

// --- Boutique ---

export type BuyResult = { ok: true; reward: RewardSummary; coins: number } | Failure;

const buySchema = z.object({ shopItemId: idSchema, expectedPrice: z.number().int().min(1).max(10_000_000) }).strict();

export async function buyShopItemAction(input: unknown): Promise<BuyResult> {
  const parsed = buySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("shop", { limit: 10, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  if (!(await getSetting("shop.enabled"))) return { ok: false, error: "DISABLED" };
  try {
    // Article que la page ne montre plus (booster plus vendable, sachet scellé, Mythique) : refusé sans
    // débit, et la page rafraîchie le retire
    const issue = await loadShopItemIssue(parsed.data.shopItemId);
    if (issue) {
      refresh();
      return { ok: false, error: "NOT_FOR_SALE" };
    }
    const { grant, coins } = await buyWithZeniWith(
      prisma,
      {
        userId: g.user.id,
        shopItemId: parsed.data.shopItemId,
        expectedPrice: parsed.data.expectedPrice,
        now: new Date(),
        timeZone: await getSetting("game.timeZone"),
      },
      lotDeps(),
    );
    refresh();
    return { ok: true, reward: await summarize(grant), coins };
  } catch (e) {
    if (e instanceof ShopError) {
      if (e.code === "NO_USER" || e.code === "BANNED") return { ok: false, error: "UNAVAILABLE" };
      // Prix, limite, solde ou article changés : l'erreur et la page à jour arrivent ensemble
      refresh();
      return { ok: false, error: e.code };
    }
    return unexpected("achat", e);
  }
}

// --- Parrainage ---

export type SimpleResult = { ok: true } | Failure;

const attachSchema = z.object({ code: z.string().min(1).max(32) }).strict();

/** Saisie manuelle d'un code de parrainage (comptes inscrits, dans les jours qui suivent l'inscription). */
export async function attachReferralAction(input: unknown): Promise<SimpleResult> {
  const parsed = attachSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  // Code standard ou code perso (le parrainage v2 accepte les deux ; la v1 ne trouvera pas un code perso)
  const code = parseInviteCode(parsed.data.code)?.code ?? null;
  if (!code) return { ok: false, error: "INVALID_CODE" };
  // Par joueur en plus de la limite par IP : on ne devine pas les codes en série
  const g = await session("referral-attach", { limit: 5, windowSeconds: 3600 });
  if ("error" in g) return { ok: false, error: g.error };
  if (g.user.isGuest) return { ok: false, error: "GUEST" };
  try {
    const result = await attachReferral(g.user.id, code);
    if (!result.ok) {
      const error = result.error;
      if (error === "NO_USER" || error === "BANNED" || error === "NOT_FOUND" || error === "NOT_QUALIFIED") {
        return { ok: false, error: "UNAVAILABLE" };
      }
      return { ok: false, error };
    }
    qualifyLater(g.user.id);
    refresh();
    return { ok: true };
  } catch (e) {
    return unexpected("rattachement", e);
  }
}

export type ClaimReferralResult = { ok: true; reward: RewardSummary } | Failure;

const claimReferralSchema = z.object({ referralId: idSchema }).strict();

export async function claimReferralAction(input: unknown): Promise<ClaimReferralResult> {
  const parsed = claimReferralSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("referral-claim", { limit: 20, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  if (!(await getSetting("referral.enabled"))) return { ok: false, error: "DISABLED" };

  // Le lot dépend du côté du joueur : relu en base ici, revérifié dans la transaction
  const referral = await prisma.referral.findUnique({
    where: { id: parsed.data.referralId },
    select: { referrerId: true, refereeId: true },
  });
  const side = referral?.referrerId === g.user.id ? "referrer" : referral?.refereeId === g.user.id ? "referee" : null;
  if (!side) return { ok: false, error: "INVALID" };
  const lotId = await getSetting(side === "referrer" ? "referral.referrerLotId" : "referral.refereeLotId");

  try {
    const { grant } = await claimReferralWith(
      prisma,
      { userId: g.user.id, referralId: parsed.data.referralId, lotId, now: new Date() },
      lotDeps(),
    );
    refresh();
    return { ok: true, reward: await summarize(grant) };
  } catch (e) {
    if (e instanceof ReferralError) {
      switch (e.code) {
        case "NOT_QUALIFIED":
        case "ALREADY_CLAIMED":
        case "NO_REWARD":
          return { ok: false, error: e.code };
        case "NOT_FOUND":
          return { ok: false, error: "INVALID" };
        default:
          return { ok: false, error: "UNAVAILABLE" };
      }
    }
    return unexpected("parrainage", e);
  }
}

const claimMilestoneSchema = z.object({ referrals: z.number().int().min(1).max(1_000) }).strict();

/** Réclame le lot d'un palier atteint : le seuil vient du client, le lot des réglages. */
export async function claimReferralMilestoneAction(input: unknown): Promise<ClaimReferralResult> {
  const parsed = claimMilestoneSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const g = await session("referral-claim", { limit: 20, windowSeconds: MINUTE });
  if ("error" in g) return { ok: false, error: g.error };
  if (g.user.isGuest) return { ok: false, error: "GUEST" };
  const [enabled, milestones] = await Promise.all([getSetting("referral.enabled"), getSetting("referral.milestones")]);
  if (!enabled) return { ok: false, error: "DISABLED" };
  const milestone = milestones.find((m) => m.referrals === parsed.data.referrals);
  if (!milestone) return { ok: false, error: "NO_REWARD" };

  try {
    const grant = await claimReferralMilestoneWith(prisma, { userId: g.user.id, milestone, now: new Date() }, lotDeps());
    refresh();
    return { ok: true, reward: await summarize(grant) };
  } catch (e) {
    if (e instanceof ReferralError) {
      return e.code === "NOT_QUALIFIED" || e.code === "ALREADY_CLAIMED" ? { ok: false, error: e.code } : { ok: false, error: "UNAVAILABLE" };
    }
    return unexpected("palier de parrainage", e);
  }
}

// --- Historique des Zeni ---

export type LedgerPageResult = { ok: true; items: LedgerRow[]; nextCursor: string | null } | Failure;

const ledgerSchema = z.object({ filter: z.string().max(20), cursor: idSchema.nullable() }).strict();

/** Pages suivantes de l'historique (la première est rendue par le serveur). */
export async function loadLedgerPageAction(input: unknown): Promise<LedgerPageResult> {
  const parsed = ledgerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const user = await requireActiveUser();
  if (!user) return { ok: false, error: "NO_SESSION" };
  if (!(await rateLimit(`ledger:${user.id}`, { limit: 60, windowSeconds: MINUTE }, { store: "memory" })).success) {
    return { ok: false, error: "RATE_LIMITED" };
  }
  const page = await listLedger(user.id, parseLedgerFilter(parsed.data.filter), parsed.data.cursor);
  return { ok: true, ...page };
}
