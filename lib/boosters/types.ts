import { rarityKeySchema } from "@/lib/catalog/definitions";
import { z } from "@/lib/zod";
import { type Rarity } from "@/lib/catalog/rarity";
import { boostRates, type DrawRules } from "./draw";
import { withOverrides, type RateOverrides } from "./events";
import type { PoolFilter } from "./pool-filter";

// Types de boosters (modèle BoosterType) : familles, thème du sachet, prix et disponibilité.
// Fonctions pures partagées par la page (affichage du coût) et le serveur (qui recalcule tout).

export const BOOSTER_FAMILIES = [
  "standard",
  "formats",
  "rarete",
  "demographie",
  "genre",
  "personnage",
  "epoque",
  "special",
] as const;
export type BoosterFamily = (typeof BOOSTER_FAMILIES)[number];

/** Kanji vertical du titre de chaque famille (縦書き). */
export const FAMILY_KANJI: Record<BoosterFamily, string> = {
  standard: "定番",
  formats: "形",
  rarete: "稀少",
  demographie: "読者",
  genre: "類",
  personnage: "人物",
  epoque: "時代",
  special: "特別",
};

export const BOOSTER_KINDS = ["STANDARD", "RARITY", "FILTERED", "BANNER", "FORMAT", "FOCUS", "DROP", "PRESTIGE", "GUARANTEED"] as const;
export type BoosterKind = (typeof BOOSTER_KINDS)[number];

/**
 * Un type inclut-il d'office les créations originales qui passent son filtre ? Oui, sauf les sachets
 * scellés (DROP) et les exclusifs boutique (PRESTIGE), dont le contenu se choisit carte par carte.
 */
/**
 * Types qu'une récompense réglée dans l'admin peut verser en crédits (pack Ambassadeur, renaissance,
 * expédition) : ni sachet scellé (il ne se crédite pas), ni booster garanti (il ne se donne qu'à la main).
 */
export const NOT_REWARDABLE_KINDS = ["DROP", "GUARANTEED"] as const satisfies readonly BoosterKind[];
export const isRewardableKind = (kind: BoosterKind): boolean => !(NOT_REWARDABLE_KINDS as readonly BoosterKind[]).includes(kind);

export const includesCustomByDefault = (kind: BoosterKind): boolean => kind !== "DROP" && kind !== "PRESTIGE";

export const BOOSTER_SHAPES = ["SACHET", "POCHIBUKURO", "JUBAKO"] as const;
export type BoosterShape = (typeof BOOSTER_SHAPES)[number];

/**
 * Motifs traditionnels (wagara) dessinés en CSS (classes .wagara-*), plus or, nacre et uni. Après « none », les huit
 * matières des boosters garantis, une par rareté de variante (BR, AR, VR, Gold, MR, Esprit, Kinema, XR) : aura, reflet et
 * étiquette assortis, choisissables pour tout booster. Puis les motifs des sachets de fête : yukiwa (cristaux de neige,
 * Noël), kumonosu (toile d'araignée, Halloween), mizutama (pois pastel, Pâques).
 */
export const WAGARA = [
  "asanoha",
  "seigaiha",
  "ichimatsu",
  "shippo",
  "uroko",
  "yagasuri",
  "kumo",
  "sakura",
  "kin",
  "raden",
  "goko",
  "kikko",
  "none",
  "yami",
  "suminagashi",
  "vitrail",
  "kinpaku",
  "shuchusen",
  "hitodama",
  "firumu",
  "prisme",
  "yukiwa",
  "kumonosu",
  "mizutama",
] as const;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** Thème d'un sachet : liste fermée, jamais de CSS libre venant de l'admin. */
export const boosterThemeSchema = z
  .object({
    /** Teinte métallisée et son ombre (dégradé du sachet). */
    base: hex,
    dark: hex,
    pattern: z.enum(WAGARA),
    /** Encre du texte sur le sachet : claire sur fond sombre, sombre sur fond clair (Shōjo, Mythique…). */
    ink: z.enum(["light", "dark"]),
  })
  .strict();
export type BoosterTheme = z.infer<typeof boosterThemeSchema>;

export const FALLBACK_THEME: BoosterTheme = { base: "#C8372D", dark: "#5E1712", pattern: "asanoha", ink: "light" };

export function parseTheme(raw: unknown): BoosterTheme {
  const parsed = boosterThemeSchema.safeParse(raw);
  return parsed.success ? parsed.data : FALLBACK_THEME;
}

/** Texte saisi dans l'admin en français et en anglais (repli sur le français). */
export const localizedSchema = z.object({ fr: z.string().trim().min(1).max(80), en: z.string().trim().max(80) }).strict();
export type Localized = z.infer<typeof localizedSchema>;

export function parseLocalized(raw: unknown, fallback = ""): Localized {
  const parsed = localizedSchema.safeParse(raw);
  return parsed.success ? parsed.data : { fr: fallback, en: "" };
}

export function localize(value: Localized, locale: string): string {
  return (locale === "en" && value.en) || value.fr;
}

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const slugSchema = z.string().min(2).max(40).regex(SLUG_PATTERN);

/** Un type de booster tel que l'utilisent la page, le tirage et l'admin (données validées). */
export type BoosterTypeView = {
  id: string;
  slug: string;
  kind: BoosterKind;
  family: BoosterFamily;
  sortOrder: number;
  name: Localized;
  tagline: Localized;
  emblem: string;
  shape: BoosterShape;
  theme: BoosterTheme;
  /** null : filtre invalide en base, le type ne propose rien. */
  filter: PoolFilter | null;
  /** Planchers propres au type ; vide = réglage global booster.slotFloors. */
  slotFloors: Rarity[];
  usesFreeStock: boolean;
  priceZeni: number | null;
  countsForPity: boolean;
  /** Une Mythique tombée dans ce type remet la pitié à zéro ; sinon (Impérial) seule la Mythique garantie. */
  resetsPity: boolean;
  bonusEligible: boolean;
  /** Points de base : parts des raretés à partir de rateBoostFrom multipliées (27 000 = ×2,7). */
  rateBoost: number;
  /** Rareté de départ du boost ; null = taux normaux. */
  rateBoostFrom: Rarity | null;
  /** Booster garanti : la dernière carte est toujours de cette rareté (null pour les autres types). */
  guaranteed: Rarity | null;
  /**
   * Poids propres des raretés d'événement (Noël, Halloween, Pâques), à la place du réglage global (toujours 0 pour
   * elles). Une carte d'événement n'entre que dans le pool d'un type qui lui donne un poids (lib/boosters/events.ts).
   */
  rateOverrides: RateOverrides;
  featuredCardIds: string[];
  featuredRate: number;
  featuredPity: number;
  /** Focus série : œuvres mises en avant (ids AniList). */
  focusSeriesIds: number[];
  /** Focus série : cartes du pool de ces œuvres, recalculées avec le pool. */
  focusCardIds: string[];
  /**
   * Créations originales (origin CUSTOM) qui passent le filtre, comme les cartes AniList. Sinon, seules
   * celles cochées pour ce type sur leur fiche. Une variante exclusive reste toujours à cocher.
   */
  includeCustom: boolean;
  minPoolSize: number | null;
  startsAt: Date | null;
  endsAt: Date | null;
  active: boolean;
  /** Dernier passage d'inactif à actif (ordre des bannières Focus). */
  activatedAt: Date | null;
};

/**
 * Cartes « vedettes » d'un tirage : celles d'une bannière plus celles des séries d'un Focus. Les
 * deux passent par le même taux (`featuredRate`) et la même pitié (`featuredPity`).
 */
export function featuredIdsOf(type: Pick<BoosterTypeView, "featuredCardIds" | "focusCardIds">): string[] {
  if (type.focusCardIds.length === 0) return type.featuredCardIds;
  return [...new Set([...type.featuredCardIds, ...type.focusCardIds])];
}

export function isRarity(value: string): value is Rarity {
  return rarityKeySchema.safeParse(value).success;
}

/** Planchers effectifs : ceux du type, sinon le réglage global. */
export function effectiveSlotFloors(own: readonly Rarity[], global: readonly Rarity[]): Rarity[] {
  return own.length > 0 ? [...own] : [...global];
}

/**
 * Règles de tirage d'un type : ses planchers effectifs et ses taux (poids propres des raretés d'événement, puis boost
 * s'il en a un).
 */
export function typeDrawRules(
  type: Pick<BoosterTypeView, "slotFloors" | "rateBoost" | "rateBoostFrom"> & { rateOverrides?: RateOverrides },
  global: DrawRules,
): DrawRules {
  return {
    ...global,
    slotFloors: effectiveSlotFloors(type.slotFloors, global.slotFloors),
    rates: boostRates(withOverrides(global.rates, type.rateOverrides), type.rateBoostFrom, type.rateBoost, global.rarities),
  };
}

export type Price = { kind: "free" } | { kind: "zeni"; amount: number } | { kind: "unavailable" };

/**
 * Coût d'une ouverture de `count` boosters : gratuit tant que le stock couvre toute l'ouverture
 * (types gratuits), sinon le prix en Zeni s'il existe. Le serveur recalcule ce coût sous verrou.
 */
export function priceFor(
  type: Pick<BoosterTypeView, "usesFreeStock" | "priceZeni">,
  stock: number,
  count: number,
): Price {
  if (type.usesFreeStock && stock >= count) return { kind: "free" };
  // Un prix nul ou négatif (donnée ancienne) n'ouvre jamais un achat gratuit et illimité
  if (type.priceZeni !== null && type.priceZeni > 0) return { kind: "zeni", amount: type.priceZeni * count };
  return { kind: "unavailable" };
}

/** open : ouvrable · locked : visible mais réservé aux événements · hidden : absent de la page. */
export type Availability = "open" | "locked" | "hidden";

/**
 * Disponibilité d'un type sur les pages de boosters (`pages`) ou en boutique (`shop`). Un Prestige
 * (Impérial) ne s'achète qu'en boutique : caché des pages, en vente s'il passe les mêmes contrôles.
 */
export function availability(
  type: Pick<BoosterTypeView, "kind" | "active" | "startsAt" | "endsAt" | "usesFreeStock" | "priceZeni" | "filter">,
  now: Date,
  poolSize: number,
  minPool: number,
  channel: "pages" | "shop" = "pages",
): Availability {
  if (!type.active || type.filter === null) return "hidden";
  // Sachet scellé : jamais proposé, il s'ouvre seulement depuis l'inventaire. Booster garanti : donné
  // par l'équipe, il ne s'ouvre que depuis les crédits du joueur
  if (type.kind === "DROP" || type.kind === "GUARANTEED") return "hidden";
  if (type.startsAt && type.startsAt > now) return "hidden";
  if (type.endsAt && type.endsAt <= now) return "hidden";
  if (poolSize < minPool) return "hidden";
  if (type.kind === "PRESTIGE") return channel === "shop" ? "open" : "hidden";
  if (!type.usesFreeStock && (type.priceZeni === null || type.priceZeni <= 0)) return "locked";
  return "open";
}

/** Bonus applicables à un type : doré et sachets scellés pour les sachets gratuits, pitié selon le type. */
export function bonusesFor(type: Pick<BoosterTypeView, "bonusEligible" | "countsForPity" | "resetsPity">) {
  return { golden: type.bonusEligible, drop: type.bonusEligible, pity: type.countsForPity, pityReset: type.resetsPity };
}

/**
 * Bonus d'un booster crédité (boutique, cadeau, récompense) : jamais de sachet scellé, ni de doré, sauf
 * pour un Prestige qui fait avancer le compteur du sachet doré et peut l'être lui-même.
 */
export function creditBonuses(type: Pick<BoosterTypeView, "kind" | "bonusEligible" | "countsForPity" | "resetsPity">) {
  return { ...bonusesFor(type), golden: type.kind === "PRESTIGE" && type.bonusEligible, drop: false };
}
