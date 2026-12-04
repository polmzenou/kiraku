import { z } from "@/lib/zod";
import { appearanceSchema, VISUAL_PRESETS, type CardAppearance } from "./appearance";
import { BASE_RARITIES } from "./rarity";

export const rarityKeySchema = z.string().regex(/^[A-Z][A-Z0-9_]{1,39}$/);
export type RarityDefinition = {
  key: string; nameFr: string; nameEn: string; sortOrder: number; seal: string;
  appearance: CardAppearance; updatedAt?: string;
  /** Les cartes de cette rareté sont des variantes : carte de base et image propre obligatoires. */
  variantRequired?: boolean;
};
const seeds = [
  ["COMMON", "Commune", "Common", "並"], ["UNCOMMON", "Peu commune", "Uncommon", "良"],
  ["RARE", "Rare", "Rare", "稀"], ["EPIC", "Épique", "Epic", "秀"],
  ["LEGENDARY", "Légendaire", "Legendary", "金"], ["MYTHIC", "Mythique", "Mythic", "神"],
] as const;
export const BASE_DEFINITIONS: RarityDefinition[] = [
  ...seeds.map(([key, nameFr, nameEn, seal], i) => ({ key, nameFr, nameEn, sortOrder: i * 100, seal, appearance: {} })),
  // Repli sans base (pages statiques) : mêmes valeurs que les migrations catalogue_variantes_ar_gold, raretes_visuelles
  // rarete_esprit et rarete_kinema. BR = Mythique < AR = VR < Gold = MR < Esprit < Kinema < XR
  { key: "BR", nameFr: "Black Rare", nameEn: "Black Rare", sortOrder: 500, seal: "闇", appearance: VISUAL_PRESETS.BR, variantRequired: true },
  { key: "AR", nameFr: "AR", nameEn: "AR", sortOrder: 600, seal: "異", appearance: {}, variantRequired: true },
  { key: "VR", nameFr: "Vitrail Rare", nameEn: "Vitrail Rare", sortOrder: 600, seal: "彩", appearance: VISUAL_PRESETS.VR, variantRequired: true },
  { key: "GOLD", nameFr: "Gold", nameEn: "Gold", sortOrder: 700, seal: "煌", appearance: { artTone: "gold" }, variantRequired: true },
  { key: "MR", nameFr: "Manga Rare", nameEn: "Manga Rare", sortOrder: 700, seal: "漫", appearance: VISUAL_PRESETS.MR, variantRequired: true },
  { key: "SR", nameFr: "Esprit", nameEn: "Spirit", sortOrder: 750, seal: "霊", appearance: VISUAL_PRESETS.SR, variantRequired: true },
  { key: "KR", nameFr: "Kinema", nameEn: "Kinema", sortOrder: 775, seal: "映", appearance: VISUAL_PRESETS.KR, variantRequired: true },
  { key: "XR", nameFr: "Xtreme Rare", nameEn: "Xtreme Rare", sortOrder: 800, seal: "極", appearance: VISUAL_PRESETS.XR, variantRequired: true },
  // Éditions des fêtes (migration raretes_evenement) : entre Légendaire et Mythique, carte de base facultative
  { key: "HALLOWEEN", nameFr: "Halloween", nameEn: "Halloween", sortOrder: 450, seal: "魔", appearance: {} },
  { key: "NOEL", nameFr: "Noël", nameEn: "Christmas", sortOrder: 450, seal: "聖", appearance: {} },
  { key: "PAQUES", nameFr: "Pâques", nameEn: "Easter", sortOrder: 450, seal: "卵", appearance: {} },
];
export const rarityDefinitionSchema = z.object({
  key: rarityKeySchema, nameFr: z.string().trim().min(1).max(80), nameEn: z.string().trim().max(80),
  sortOrder: z.number().int().min(-100_000).max(100_000), seal: z.string().trim().min(1).max(8),
  appearance: appearanceSchema, updatedAt: z.string().optional(), variantRequired: z.boolean().optional(),
}).strict();
const isBase = (key: string) => (BASE_RARITIES as readonly string[]).includes(key);
/**
 * Ordre du registre. Les tirages, la pitié et les missions comparent des positions dans cette liste : à rang égal,
 * la rareté de base passe d'abord, pour qu'une BR compte comme « Mythique ou mieux ».
 */
export function compareRarities(a: { key: string; sortOrder: number }, b: { key: string; sortOrder: number }) {
  return a.sortOrder - b.sortOrder || Number(isBase(b.key)) - Number(isBase(a.key)) || a.key.localeCompare(b.key);
}
/**
 * Clés des raretés lues en base, dans l'ordre du registre. Jamais `orderBy: [sortOrder, key]` : à rang égal, l'ordre
 * des clés mettait BR (500) avant Mythique (500), et « Mythique ou mieux » ne comptait plus les BR.
 */
export function rarityKeyOrder(rows: readonly { key: string; sortOrder: number }[]): string[] {
  return [...rows].sort(compareRarities).map((r) => r.key);
}
export function orderedKeys(definitions: readonly RarityDefinition[]) {
  return [...definitions].sort(compareRarities).map((r) => r.key);
}
