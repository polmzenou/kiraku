import "server-only";
import {
  cardsToNextIncense,
  incenseAvailable,
  incenseToNextSuper,
  isIncenseActive,
  superIncenseAvailable,
  type IncenseSettings,
  type SuperIncenseSettings,
} from "@/lib/boosters/incense";
import { pulledTally } from "@/lib/boosters/pulled-tally";
import { prisma } from "../db";
import { getSetting } from "../settings";
import { activateIncenseWith, activateSuperIncenseWith, cardsPulledLoaders } from "./incense-core";

// Affichage (accueil, profil) : compteur en cache par joueur, exact sans invalidation. L'activation,
// elle, recompte tout sous le verrou du joueur (activateIncenseWith).
const displayedPulled = pulledTally(cardsPulledLoaders(prisma));

/** Réglages de l'Encens, lus dans GameSetting. */
export async function getIncenseSettings(): Promise<IncenseSettings> {
  const [cardStep, durationHours, rateBoost, boostFrom] = await Promise.all([
    getSetting("incense.cardStep"),
    getSetting("incense.durationHours"),
    getSetting("incense.rateBoost"),
    getSetting("incense.boostFrom"),
  ]);
  return { cardStep, durationHours, rateBoost, boostFrom };
}

/** Réglages du Super Encens, lus dans GameSetting. */
export async function getSuperIncenseSettings(): Promise<SuperIncenseSettings> {
  const [every, minPrestige, durationHours, dropBoost] = await Promise.all([
    getSetting("incense.super.every"),
    getSetting("incense.super.minPrestige"),
    getSetting("incense.super.durationHours"),
    getSetting("incense.super.dropBoost"),
  ]);
  return { every, minPrestige, durationHours, dropBoost };
}

/** Panneau du Super Encens ; null tant que le joueur n'a pas le prestige requis (rien n'est affiché). */
export type SuperIncenseState = {
  available: number;
  activeUntil: number | null;
  /** Encens à gagner encore avant le prochain Super Encens. */
  toNext: number;
  every: number;
  durationHours: number;
  /** Multiplicateur des drops Divin / Apocalyptique (30 000 points de base → 3). */
  dropFactor: number;
};

/** Ce que le panneau de l'Encens affiche ; le client n'en tire qu'un compte à rebours. */
export type IncenseState = {
  available: number;
  /** Fin du boost en cours (ms depuis l'époque), null s'il n'y en a pas. */
  activeUntil: number | null;
  pulled: number;
  cardStep: number;
  toNext: number;
  durationHours: number;
  /** Multiplicateur affiché (30 000 points de base → 3). */
  factor: number;
  boostFrom: string;
  serverNow: number;
  super: SuperIncenseState | null;
};

export async function getIncenseState(userId: string, now = new Date()): Promise<IncenseState | null> {
  const [settings, superSettings, user, pulled] = await Promise.all([
    getIncenseSettings(),
    getSuperIncenseSettings(),
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        incenseUsed: true,
        incenseBonus: true,
        incenseUntil: true,
        prestige: true,
        superIncenseUsed: true,
        superIncenseBonus: true,
        superIncenseUntil: true,
      },
    }),
    displayedPulled(userId, now),
  ]);
  if (!user) return null;
  const superState: SuperIncenseState | null =
    user.prestige >= superSettings.minPrestige
      ? {
          available: superIncenseAvailable(
            pulled,
            settings.cardStep,
            superSettings.every,
            user.superIncenseUsed,
            user.superIncenseBonus,
            user.prestige,
            superSettings.minPrestige,
          ),
          activeUntil: isIncenseActive(user.superIncenseUntil, now) ? user.superIncenseUntil!.getTime() : null,
          toNext: incenseToNextSuper(pulled, settings.cardStep, superSettings.every),
          every: superSettings.every,
          durationHours: superSettings.durationHours,
          dropFactor: superSettings.dropBoost / 10_000,
        }
      : null;
  return {
    available: incenseAvailable(pulled, settings.cardStep, user.incenseUsed, user.incenseBonus),
    activeUntil: isIncenseActive(user.incenseUntil, now) ? user.incenseUntil!.getTime() : null,
    pulled,
    cardStep: settings.cardStep,
    toNext: cardsToNextIncense(pulled, settings.cardStep),
    durationHours: settings.durationHours,
    factor: settings.rateBoost / 10_000,
    boostFrom: settings.boostFrom,
    serverNow: now.getTime(),
    super: superState,
  };
}

export async function activateIncense(userId: string) {
  return activateIncenseWith(prisma, userId, await getIncenseSettings());
}

export async function activateSuperIncense(userId: string) {
  const [settings, superSettings] = await Promise.all([getIncenseSettings(), getSuperIncenseSettings()]);
  return activateSuperIncenseWith(prisma, userId, { cardStep: settings.cardStep, ...superSettings });
}
