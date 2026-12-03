"use server";

import { getLocale } from "next-intl/server";
import { refresh, updateTag } from "next/cache";
import type { FudaCopy } from "@/components/fuda/Fuda";
import { isStaff } from "@/lib/admin/roles";
import type { CardView } from "@/lib/boosters/view";
import type { RebirthBoosterView } from "@/lib/prestige/cinematic";
import { z } from "@/lib/zod";
import { cardViews } from "../boosters/display";
import { LEADERBOARD_TAG } from "../collection/leaderboard";
import { prisma } from "../db";
import { copyMarksOf } from "../prestige/copy-marks";
import { consecrateWith, ConsecrateError, type ConsecrateErrorCode } from "../prestige/consecrate-core";
import { previewRebirthWith, rebirthWith, RebirthError, type Departed, type PassageUpgrade, type RebirthErrorCode } from "../prestige/prestige-core";
import { printingsUnlockedAt, rebirthBoosterView, rebirthCtx } from "../prestige/queries";
import { releaseCopyWith, ReleaseError, type ReleaseErrorCode } from "../prestige/release-core";
import { getPrestigeRules } from "../prestige/rules";
import { rateLimit } from "../ratelimit";
import { getSetting } from "../settings";
import { requireActiveUser } from "../user";

// Prestige. Ordre des contrôles : session → Zod → interrupteur → rate limit, puis tout est relu sous le verrou
// du joueur (server/prestige/prestige-core.ts) : prestige attendu, blocages, seuils, améliorations, actives, Zeni.
// Le client n'envoie que des ids d'exemplaires et de cartes, et ce qu'il a vu dans le récapitulatif.

export type PrestigeActionError = "NO_SESSION" | "INVALID" | "DISABLED" | "RATE_LIMITED" | RebirthErrorCode;

/** UPGRADE_INVALID, ACTIVE_INVALID : cartes et exemplaires que le parcours décoche avant de ramener à leur étape. */
type Failure = { ok: false; error: PrestigeActionError; cardIds?: string[]; copyIds?: string[] };

const id = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
// Au plus 100 ids par liste ; doublons et places réglées sont revérifiés par le serveur (lib/prestige/passage.ts)
const selectionSchema = {
  upgradeCopyIds: z.array(id).max(100),
  upgradeCardIds: z.array(id).max(100),
  activeCopyIds: z.array(id).max(100),
  activeCardIds: z.array(id).max(100),
};
const previewSchema = z.object(selectionSchema).strict();
const rebirthSchema = z
  .object({
    ...selectionSchema,
    expectedPrestige: z.number().int().min(0).max(100_000),
    expectedZeni: z.number().int().min(0).max(100_000_000),
    expectedLeaving: z.number().int().min(0).max(1_000_000),
  })
  .strict();

/** Interrupteur : coupé, seule l'équipe peut essayer (aperçu). */
async function allowed(role: string | null | undefined, enabled: boolean) {
  return enabled || isStaff(role);
}

/**
 * Renaissance et consécration réelles : interrupteur allumé, ou équipe tant que prestige.staffLiveWhenDisabled le
 * permet (oui par défaut ; éteint, l'équipe ne garde que l'aperçu et le récapitulatif, sans rien écrire).
 */
async function allowedLive(role: string | null | undefined, enabled: boolean) {
  if (enabled) return true;
  return isStaff(role) && (await getSetting("prestige.staffLiveWhenDisabled"));
}

function failure(scope: string, e: unknown): Failure {
  if (e instanceof RebirthError) {
    return {
      ok: false,
      error: e.code,
      ...(e.cardIds.length > 0 && { cardIds: [...e.cardIds] }),
      ...(e.copyIds.length > 0 && { copyIds: [...e.copyIds] }),
    };
  }
  console.error(`[prestige] ${scope}`, e);
  throw e;
}

export type RebirthPreviewView = {
  /** Améliorations, niveau avant et après ; `engraved` : une gravée, qui reste libre. */
  upgrades: { userCardId: string; name: string; before: number; after: number; engraved: boolean }[];
  /** Cartes Prestige actives après le passage. */
  actives: { userCardId: string; name: string }[];
  /** Cartes Prestige dormantes après le passage, et libérées (inchangées). */
  dormant: number;
  released: number;
  departed: Departed[];
  leaving: number;
  zeni: number;
  /** Sceaux de libération donnés par le passage. */
  seals: number;
  /** Boosters offerts avec le passage. */
  booster: RebirthBoosterView | null;
};

/** Récapitulatif du passage pour le choix fait : améliorations, actives, ce qui part, les Zeni et les sceaux. */
export async function previewRebirthAction(input: unknown): Promise<{ ok: true; preview: RebirthPreviewView } | Failure> {
  const user = await requireActiveUser();
  if (!user) return { ok: false, error: "NO_SESSION" };
  const parsed = previewSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const ctx = await rebirthCtx();
  if (!(await allowed(user.role, ctx.rules.enabled))) return { ok: false, error: "DISABLED" };
  if (!(await rateLimit(`prestige-preview:${user.id}`, { limit: 30, windowSeconds: 60 }, { store: "memory" })).success) {
    return { ok: false, error: "RATE_LIMITED" };
  }
  try {
    const preview = await previewRebirthWith(prisma, user.id, parsed.data, ctx);
    const locale = await getLocale();
    // Brouillons compris : une carte remise en brouillon reste au joueur, son nom s'affiche quand même
    const [views, booster] = await Promise.all([
      cardViews([...preview.upgrades, ...preview.actives].map((u) => u.cardId), locale, { includeDrafts: true }),
      rebirthBoosterView(ctx.booster, locale),
    ]);
    const name = (cardId: string) => views.get(cardId)?.name ?? cardId;
    return {
      ok: true,
      preview: {
        upgrades: preview.upgrades.map((u) => ({ userCardId: u.userCardId, name: name(u.cardId), before: u.before, after: u.after, engraved: u.printing !== null })),
        actives: preview.actives.map((a) => ({ userCardId: a.userCardId, name: name(a.cardId) })),
        dormant: preview.dormant,
        released: preview.released,
        departed: preview.departed,
        leaving: preview.leaving,
        zeni: preview.zeni,
        seals: preview.seals,
        booster,
      },
    };
  } catch (e) {
    return failure("récapitulatif", e);
  }
}

export type RebirthResultView = {
  prestige: number;
  globalRank: number;
  zeni: number;
  departed: Departed[];
  /** Cartes améliorées, avec la marque complète de leur exemplaire (sceau et taille d'une gravée). */
  upgrades: (PassageUpgrade & { card: CardView; copy: FudaCopy | null })[];
  /** Sceaux de libération donnés par le passage. */
  seals: number;
  /** Boosters crédités par le passage (à ouvrir depuis l'accueil ou le lien de fin du rite). */
  booster: RebirthBoosterView | null;
  /** Les éditions gravées tombent déjà à ce prestige (box de la cinématique). */
  printingsUnlocked: boolean;
};

/** Le passage : une seule transaction, idempotente par le prestige que voit le joueur. */
export async function rebirthAction(input: unknown): Promise<{ ok: true; result: RebirthResultView } | Failure> {
  const user = await requireActiveUser();
  if (!user) return { ok: false, error: "NO_SESSION" };
  const parsed = rebirthSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const ctx = await rebirthCtx();
  if (!(await allowedLive(user.role, ctx.rules.enabled))) return { ok: false, error: "DISABLED" };
  if (!(await rateLimit(`prestige-rebirth:${user.id}`, { limit: 3, windowSeconds: 60 })).success) return { ok: false, error: "RATE_LIMITED" };
  try {
    const outcome = await rebirthWith(
      prisma,
      {
        userId: user.id,
        expectedPrestige: parsed.data.expectedPrestige,
        selection: {
          upgradeCopyIds: parsed.data.upgradeCopyIds,
          upgradeCardIds: parsed.data.upgradeCardIds,
          activeCopyIds: parsed.data.activeCopyIds,
          activeCardIds: parsed.data.activeCardIds,
        },
        expectedZeni: parsed.data.expectedZeni,
        expectedLeaving: parsed.data.expectedLeaving,
      },
      ctx,
    );
    // Classement des collectionneurs et en-tête (solde, chiffre romain) à jour
    updateTag(LEADERBOARD_TAG);
    refresh();
    const locale = await getLocale();
    const [views, marks, booster, printingsUnlocked] = await Promise.all([
      cardViews(outcome.upgrades.map((u) => u.cardId), locale, { includeDrafts: true }),
      copyMarksOf(outcome.upgrades.map((u) => u.userCardId)),
      rebirthBoosterView(outcome.boosters, locale),
      printingsUnlockedAt(outcome.prestige),
    ]);
    return {
      ok: true,
      result: {
        prestige: outcome.prestige,
        globalRank: outcome.globalRank,
        zeni: outcome.zeni,
        departed: outcome.departed,
        upgrades: outcome.upgrades.flatMap((u) => {
          const card = views.get(u.cardId);
          return card ? [{ ...u, card, copy: marks.get(u.userCardId) ?? null }] : [];
        }),
        seals: outcome.seals,
        booster,
        printingsUnlocked,
      },
    };
  } catch (e) {
    return failure("passage", e);
  }
}

export type ConsecrateActionError = "NO_SESSION" | "INVALID" | "DISABLED" | "RATE_LIMITED" | ConsecrateErrorCode;

const consecrateSchema = z.object({ userCardId: id }).strict();

/**
 * Consécration d'une héritière au plafond, gardée par le joueur : elle quitte le jeu pour le sanctuaire de son profil,
 * pour toujours. Le client n'envoie que l'id de l'exemplaire ; tout est revérifié sous le verrou du joueur.
 */
export async function consecrateAction(input: unknown): Promise<{ ok: true; cardId: string } | { ok: false; error: ConsecrateActionError }> {
  const user = await requireActiveUser();
  if (!user) return { ok: false, error: "NO_SESSION" };
  const parsed = consecrateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const rules = await getPrestigeRules();
  if (!(await allowedLive(user.role, rules.enabled))) return { ok: false, error: "DISABLED" };
  // Propriété, statut, héritage et garde : vérifiés sous le verrou du joueur, dans la requête qui déplace l'exemplaire
  if (!(await rateLimit(`prestige-consecrate:${user.id}`, { limit: 5, windowSeconds: 60 })).success) return { ok: false, error: "RATE_LIMITED" };
  try {
    const moved = await consecrateWith(prisma, { userId: user.id, userCardId: parsed.data.userCardId, now: new Date() }, rules);
    // La carte n'est plus possédée : classement des collectionneurs et profil à jour
    updateTag(LEADERBOARD_TAG);
    refresh();
    return { ok: true, cardId: moved.cardId };
  } catch (e) {
    if (e instanceof ConsecrateError) return { ok: false, error: e.code };
    console.error("[prestige] consécration", e);
    throw e;
  }
}

export type ReleaseActionError = "NO_SESSION" | "INVALID" | "DISABLED" | "RATE_LIMITED" | ReleaseErrorCode;

const releaseSchema = z.object({ userCardId: id }).strict();

/**
 * Libère une carte Prestige dormante contre un sceau : elle se cède tant que le joueur la garde. Le client n'envoie que
 * l'id de l'exemplaire ; propriété, état et sceaux sont revérifiés sous le verrou du joueur (release-core.ts).
 */
export async function releaseCopyAction(input: unknown): Promise<{ ok: true; seals: number } | { ok: false; error: ReleaseActionError }> {
  const user = await requireActiveUser();
  if (!user) return { ok: false, error: "NO_SESSION" };
  const parsed = releaseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  if (!(await allowedLive(user.role, await getSetting("prestige.enabled")))) return { ok: false, error: "DISABLED" };
  if (!(await rateLimit(`prestige-release:${user.id}`, { limit: 10, windowSeconds: 60 })).success) return { ok: false, error: "RATE_LIMITED" };
  try {
    const { seals } = await releaseCopyWith(prisma, { userId: user.id, userCardId: parsed.data.userCardId });
    // Fiche de la carte (étiquette « Libérée ») et compteurs de /prestige à jour
    refresh();
    return { ok: true, seals };
  } catch (e) {
    if (e instanceof ReleaseError) return { ok: false, error: e.code };
    console.error("[prestige] libération", e);
    throw e;
  }
}
