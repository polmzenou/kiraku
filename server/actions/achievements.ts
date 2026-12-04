"use server";

import { refresh } from "next/cache";
import { achievementByKey } from "@/lib/achievements/catalog";
import { rewardFor, type AchievementReward } from "@/lib/achievements/rewards";
import { isFrozen } from "@/lib/account/deletion";
import { z } from "@/lib/zod";
import { AchievementClaimError, claimAchievementsWith } from "../achievements/claim-core";
import { getAchievementSettings } from "../achievements/sync";
import { prisma } from "../db";
import { rateLimit } from "../ratelimit";
import { getSetting } from "../settings";
import { getCurrentUser } from "../user";
import type { ClaimResult } from "./economy";

// Succès mis en avant sous l'avatar. Session → Zod → compte inscrit actif → propriété (succès débloqué et actif)
// → rate limit ; seul le champ featuredAchievement est écrit. null retire la mise en avant.

export type FeatureAchievementError = "NO_SESSION" | "INVALID" | "GUEST" | "UNAVAILABLE" | "LOCKED" | "RATE_LIMITED";

const featureSchema = z
  .object({
    key: z
      .string()
      .max(40)
      .refine((key) => achievementByKey(key) !== undefined)
      .nullable(),
  })
  .strict();

export async function featureAchievementAction(input: unknown): Promise<{ ok: true } | { ok: false; error: FeatureAchievementError }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "NO_SESSION" };
  const parsed = featureSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  if (user.isGuest) return { ok: false, error: "GUEST" };
  if (user.bannedAt || isFrozen(user)) return { ok: false, error: "UNAVAILABLE" };

  const { key } = parsed.data;
  if (key !== null) {
    const settings = await getAchievementSettings();
    if (!settings.enabled || settings.disabled.includes(key)) return { ok: false, error: "LOCKED" };
    const owned = await prisma.userAchievement.findUnique({ where: { userId_key: { userId: user.id, key } }, select: { key: true } });
    if (!owned) return { ok: false, error: "LOCKED" };
  }
  if (!(await rateLimit(`achievement-feature:${user.id}`, { limit: 10, windowSeconds: 60 })).success) return { ok: false, error: "RATE_LIMITED" };

  await prisma.user.update({ where: { id: user.id }, data: { featuredAchievement: key }, select: { id: true } });
  // Pas de refresh() : la grille de /succes garde la mise en avant dans son état, et un nouveau rendu y relancerait
  // tout le calcul des succès (syncAchievements, une quarantaine de requêtes) pour rien. Le profil, seul autre écran
  // qui l'affiche, est relu à la prochaine visite.
  return { ok: true };
}

// Récompenses : session → Zod → compte actif → propriété (succès débloqués, actifs, d'un rang récompensé, pas encore
// réclamés : relu sous verrou dans claimAchievementsWith) → rate limit. Le montant vient du réglage, jamais du client.

const claimSchema = z.object({ key: z.string().max(40).refine((key) => achievementByKey(key) !== undefined) }).strict();

/** Récompenses réclamables du joueur parmi `only` (toutes si absent) : clé → récompense de son rang. */
async function claimable(userId: string, only: string | null): Promise<Map<string, AchievementReward> | "DISABLED"> {
  const settings = await getAchievementSettings();
  if (!settings.enabled) return "DISABLED";
  const rewards = await getSetting("achievements.rewards");
  const rows = await prisma.userAchievement.findMany({
    where: { userId, claimedAt: null, ...(only !== null && { key: only }) },
    select: { key: true },
  });
  const out = new Map<string, AchievementReward>();
  for (const { key } of rows) {
    const def = achievementByKey(key);
    if (!def || settings.disabled.includes(key)) continue;
    const reward = rewardFor(def.rank, rewards);
    if (reward) out.set(key, reward);
  }
  return out;
}

async function claim(only: string | null): Promise<ClaimResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "NO_SESSION" };
  if (user.bannedAt || isFrozen(user)) return { ok: false, error: "UNAVAILABLE" };
  if (!(await rateLimit(`achievement-claim:${user.id}`, { limit: 20, windowSeconds: 60 })).success) return { ok: false, error: "RATE_LIMITED" };
  const ready = await claimable(user.id, only);
  if (ready === "DISABLED") return { ok: false, error: "DISABLED" };
  if (ready.size === 0) return { ok: false, error: only === null ? "ALREADY_CLAIMED" : "NOT_DONE" };
  try {
    const { grant } = await claimAchievementsWith(prisma, {
      userId: user.id,
      rewards: ready,
      boosterSlug: await getSetting("achievements.rewardBoosterSlug"),
      now: new Date(),
    });
    refresh();
    return { ok: true, reward: { zeni: grant.zeni, boosters: grant.boosters.reduce((s, b) => s + b.count, 0), cards: [] } };
  } catch (e) {
    if (e instanceof AchievementClaimError) {
      if (e.code === "NOTHING") {
        // Réclamé dans un autre onglet : l'erreur et la page à jour arrivent ensemble
        refresh();
        return { ok: false, error: "ALREADY_CLAIMED" };
      }
      if (e.code === "NO_BOOSTER_TYPE") console.error("[succes] type de booster des récompenses introuvable (achievements.rewardBoosterSlug)");
      return { ok: false, error: "UNAVAILABLE" };
    }
    console.error("[succes] réclamation", e);
    return { ok: false, error: "UNAVAILABLE" };
  }
}

/** Réclame la récompense d'un succès. */
export async function claimAchievementAction(input: unknown): Promise<ClaimResult> {
  const parsed = claimSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  return claim(parsed.data.key);
}

/** « Tout réclamer » : toutes les récompenses en attente, en une transaction. */
export async function claimAllAchievementsAction(): Promise<ClaimResult> {
  return claim(null);
}
