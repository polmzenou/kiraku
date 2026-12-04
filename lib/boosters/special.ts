import { adminEngravingSchema, type AdminEngraving } from "@/lib/admin/users";
import { HERITAGE_LEVELS } from "@/lib/prestige/heritage";
import { noteSchema } from "@/lib/text/note-schema";
import { USERNAME_REGEX } from "@/lib/username";
import { z } from "@/lib/zod";
import { GUARANTEE_GRANT_MAX } from "./guaranteed";
import { slugSchema } from "./types";

// Boosters prestige / gravés (modèle SpecialBooster) : donnés depuis /admin/boosters/garantis seulement. Le tirage est
// celui du booster garanti de la rareté choisie ; sa dernière carte sort avec le prestige et la gravure réglés au don.

/**
 * Don d'un booster spécial : type garanti (sa rareté sert la dernière carte), joueur, quantité, prestige (0 à 5,
 * plafonné ensuite par prestige.heritageMax), gravure (tirage, numéro choisi ou null = au hasard), raison et mot.
 */
export const specialGrantSchema = z
  .object({
    slug: slugSchema,
    username: z.string().trim().regex(USERNAME_REGEX),
    quantity: z.number().int().min(1).max(GUARANTEE_GRANT_MAX),
    heritage: z.number().int().min(0).max(HERITAGE_LEVELS),
    engraving: adminEngravingSchema.nullable(),
    reason: z.string().trim().min(1).max(300),
    message: noteSchema,
  })
  .strict()
  // Sans prestige ni gravure, c'est un booster garanti : il se donne au-dessus
  .refine((v) => v.heritage > 0 || v.engraving !== null, { message: "Heritage or engraving" });

export type SpecialGrant = z.infer<typeof specialGrantSchema>;

/** Ce que promet un booster spécial : prestige, gravure, ou les deux. */
export type SpecialKind = "heritage" | "engraved" | "both";

export function specialKindOf(s: { heritage: number; printing: number | null }): SpecialKind {
  if (s.printing === null) return "heritage";
  return s.heritage > 0 ? "both" : "engraved";
}

/** Compteur d'un tirage déjà ouvert (CardPrinting) : taille figée, numéros sortis. */
export type PrintingCounter = { cardId: string; size: number; taken: readonly number[] };

/**
 * Cartes qui peuvent encore porter la gravure promise : tirage jamais ouvert pour la carte (il sera créé avec
 * `newRunSize(cardId)`), ou tirage ouvert où le numéro choisi est dans la taille et encore libre. Numéro au hasard
 * (`serial` null) : tout tirage qui n'est pas épuisé. Un numéro recyclé revient au tirage et redevient libre.
 */
export function cardsWithFreeSerial(
  cardIds: readonly string[],
  engraving: AdminEngraving,
  counters: readonly PrintingCounter[],
  newRunSize: (cardId: string) => number,
): string[] {
  const byCard = new Map(counters.map((c) => [c.cardId, c]));
  const { serial } = engraving;
  return cardIds.filter((cardId) => {
    const counter = byCard.get(cardId);
    const size = counter?.size ?? newRunSize(cardId);
    const taken = counter?.taken ?? [];
    if (serial === null) return taken.length < size;
    return serial <= size && !taken.includes(serial);
  });
}
