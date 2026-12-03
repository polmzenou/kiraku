import "server-only";
import { randomInt } from "node:crypto";
import { buildRarityTables, featuredFromPool, SEALED_KINDS, type DrawRules, type SealedKind } from "@/lib/boosters/draw";
import { drawFeaturedIds } from "@/lib/boosters/events";
import { incenseDrawRules, superIncenseDrawRules } from "@/lib/boosters/incense";
import { featuredIdsOf, typeDrawRules } from "@/lib/boosters/types";
import { prisma } from "../db";
import type { OnNotified } from "../social/notify";
import { getIncenseSettings, getSuperIncenseSettings } from "./incense";
import { OpenError, openBoostersWith, openSealedWith, openSpecialWith, type IncenseDraw, type SuperIncenseDraw } from "./open-core";
import { getBoosterOffers, getBoosterPool, getBoosterTypeEntry, type BoosterTypeEntry } from "./pools";
import { getBoosterRules } from "./rules";
import { getPrintingRules } from "../prestige/rules";
import { frescoDropInput } from "../fresco/drops";

/** Types des sachets scellés en service (actifs, pool non vide) : un sachet sans type ne tombe pas. */
async function sealedEntries(): Promise<Partial<Record<SealedKind, BoosterTypeEntry>>> {
  const entries = await Promise.all(SEALED_KINDS.map((kind) => getBoosterTypeEntry(kind)));
  return Object.fromEntries(
    SEALED_KINDS.flatMap((kind, i) => {
      const entry = entries[i];
      return entry && entry.type.kind === "DROP" && entry.type.active && entry.type.filter !== null ? [[kind, entry]] : [];
    }),
  );
}

/**
 * Règles sous Encens et sous Super Encens d'un type (le boost s'ajoute à celui du type), appliquées si le
 * joueur en a un actif (lu sous verrou par open-core).
 */
async function incenseFor(draw: DrawRules): Promise<{ incense: IncenseDraw; superIncense: SuperIncenseDraw }> {
  const [settings, superSettings] = await Promise.all([getIncenseSettings(), getSuperIncenseSettings()]);
  const boosted = incenseDrawRules(draw, settings);
  const superBoosted = superIncenseDrawRules(draw, settings, superSettings);
  return {
    incense: { draw: boosted, tables: buildRarityTables(boosted.rates) },
    // Mêmes taux que l'Encens : mêmes tables
    superIncense: { draw: superBoosted, tables: buildRarityTables(superBoosted.rates), minPrestige: superSettings.minPrestige },
  };
}

/**
 * Ouvre `count` boosters du type `slug` pour ce joueur : type lu en base (actif, dans ses dates,
 * pool suffisant), réglages de l'admin, hasard cryptographique. `pay` : le joueur accepte de payer
 * en Zeni si le stock gratuit ne suffit pas (jamais de débit sans cet accord) ; `expectedZeni` : le montant
 * qu'il a confirmé, refusé (PRICE_CHANGED) si le prix a changé depuis. `credit` : ouvre des
 * boosters crédités (cadeau, boutique, récompense) ; ils restent ouvrables après la fin d'un
 * événement, tant que le type existe et que son pool n'est pas vide.
 */
export async function openBoosters(userId: string, slug: string, count: number, pay: boolean, credit = false, expectedZeni?: number) {
  const [entry, offers, rules, sealed, printing, fresco] = await Promise.all([
    getBoosterTypeEntry(slug),
    getBoosterOffers(),
    getBoosterRules(),
    sealedEntries(),
    getPrintingRules(),
    frescoDropInput(),
  ]);
  const offer = offers.find((o) => o.type.slug === slug);
  if (!entry || entry.type.filter === null) throw new OpenError("NOT_FOR_SALE");
  if (!credit && (!offer || offer.availability !== "open")) throw new OpenError("NOT_FOR_SALE");

  const { type } = entry;
  const pool = await getBoosterPool(entry);
  const draw = typeDrawRules(type, rules.draw);
  const boosts = await incenseFor(draw);
  const outcome = await openBoostersWith(prisma, {
    userId,
    type,
    count,
    pay: credit ? false : pay,
    expectedZeni: credit ? undefined : expectedZeni,
    credit,
    rules: { draw, stock: rules.stock },
    tables: buildRarityTables(draw.rates),
    pool,
    // Vedettes : bannière ou Focus, plus les cartes de la fête d'un sachet d'événement (pitié d'événement)
    featured: featuredFromPool(drawFeaturedIds(featuredIdsOf(type), type.rateOverrides, pool), pool, { rate: type.featuredRate, pityThreshold: type.featuredPity }),
    // Un sachet dont le type est absent ou désactivé ne peut pas tomber
    sealedTypes: Object.fromEntries(Object.entries(sealed).map(([kind, e]) => [kind, e.type.id])),
    ...boosts,
    printing,
    fresco,
    rng: (max) => randomInt(0, max),
  });
  return { outcome, rules, type };
}

/**
 * Sachet scellé non ouvert du joueur, avec son type ; null s'il n'existe pas ou n'est pas à lui.
 * `includeOpened` : aussi un sachet déjà ouvert (la page d'ouverture re-rendue juste après).
 */
export async function findOwnSealed(userId: string, dropId: string, { includeOpened = false } = {}) {
  const drop = await prisma.sealedDrop.findFirst({
    where: { id: dropId, ownerId: userId, ...(includeOpened ? {} : { openedAt: null }) },
    select: { id: true, giftable: true, openedAt: true, boosterType: { select: { slug: true } } },
  });
  if (!drop) return null;
  const kind = SEALED_KINDS.find((k) => k === drop.boosterType.slug);
  return kind ? { id: drop.id, giftable: drop.giftable, kind, opened: drop.openedAt !== null } : null;
}

/** Ouvre un sachet scellé du joueur (Divin, Apocalyptique), même si son type a été désactivé depuis. */
export async function openSealed(userId: string, dropId: string, onNotified?: OnNotified) {
  const found = await findOwnSealed(userId, dropId);
  if (!found) throw new OpenError("NO_BOOSTER");
  const [entry, rules, printing, fresco] = await Promise.all([getBoosterTypeEntry(found.kind), getBoosterRules(), getPrintingRules(), frescoDropInput()]);
  if (!entry || entry.type.filter === null) throw new OpenError("NOT_FOR_SALE");

  const pool = await getBoosterPool(entry);
  const draw = typeDrawRules(entry.type, rules.draw);
  const boosts = await incenseFor(draw);
  const outcome = await openSealedWith(prisma, {
    userId,
    dropId: found.id,
    kind: found.kind,
    type: entry.type,
    rules: { draw, ruin: rules.ruin },
    tables: buildRarityTables(draw.rates),
    pool,
    ...boosts,
    printing,
    fresco,
    rng: (max) => randomInt(0, max),
  }, onNotified);
  return { outcome, rules, type: entry.type };
}

/**
 * Booster prestige / gravé du joueur, avec le slug de son type garanti ; null s'il n'existe pas ou n'est pas à lui.
 * `includeOpened` : aussi un booster déjà ouvert (la page d'ouverture re-rendue juste après).
 */
export async function findOwnSpecial(userId: string, specialId: string, { includeOpened = false } = {}) {
  const row = await prisma.specialBooster.findFirst({
    where: { id: specialId, ownerId: userId, ...(includeOpened ? {} : { openedAt: null }) },
    select: { id: true, heritage: true, printing: true, serial: true, openedAt: true, boosterType: { select: { slug: true } } },
  });
  if (!row) return null;
  return { id: row.id, slug: row.boosterType.slug, heritage: row.heritage, printing: row.printing, serial: row.serial, opened: row.openedAt !== null };
}

/** Ouvre un booster prestige / gravé du joueur : tirage de son booster garanti, dernière carte réglée par le don. */
export async function openSpecial(userId: string, specialId: string) {
  const found = await findOwnSpecial(userId, specialId);
  if (!found) throw new OpenError("NO_BOOSTER");
  const [entry, rules, printing] = await Promise.all([getBoosterTypeEntry(found.slug), getBoosterRules(), getPrintingRules()]);
  if (!entry || entry.type.filter === null || entry.type.kind !== "GUARANTEED") throw new OpenError("NOT_FOR_SALE");

  const pool = await getBoosterPool(entry);
  const draw = typeDrawRules(entry.type, rules.draw);
  const boosts = await incenseFor(draw);
  const outcome = await openSpecialWith(prisma, {
    userId,
    specialId: found.id,
    type: entry.type,
    rules: { draw },
    tables: buildRarityTables(draw.rates),
    pool,
    ...boosts,
    printing,
    rng: (max) => randomInt(0, max),
  });
  return { outcome, rules, type: entry.type };
}
