// Vitrine libre : schémas Zod des réglages showcase.free.* qui ne sont pas de simples nombres ou interrupteurs
// (lib/settings/defaults.ts), et leurs valeurs par défaut. Formulaire de l'admin : lib/settings/showcase-free-form.ts.
import { z } from "@/lib/zod";
import { FREE_FORMATS } from "./formats";
import { ORNAMENT_STATUSES, ornamentsDefault, STYLE_ID_PATTERN, type OrnamentsSetting } from "./ornaments";

/** Formats proposés aux joueurs : au moins un, sans doublon, du registre du code. */
export const freeFormatsSettingSchema = z
  .array(z.enum(FREE_FORMATS))
  .min(1)
  .max(FREE_FORMATS.length)
  .refine((list) => new Set(list).size === list.length, { message: "Format en double" });

/**
 * Statut de chaque style d'ornement, comme les thèmes (showcase.themes). Clés libres : un style retiré du code
 * n'invalide pas tout le réglage ; un style absent prend son statut par défaut (lib/showcase/free/ornaments.ts).
 */
export const ornamentsSettingSchema = z.record(z.string().regex(STYLE_ID_PATTERN), z.enum(ORNAMENT_STATUSES));

export const ORNAMENTS_DEFAULT: OrnamentsSetting = ornamentsDefault();

/**
 * Mots bloqués dans les étiquettes : comparés sous leur forme normalisée (lib/showcase/free/text.ts), « = » devant
 * un mot pour ne bloquer que le mot entier.
 */
export const blockedWordsSchema = z.array(z.string().trim().min(1).max(64)).max(500);
