import { z } from "@/lib/zod";
import { ORNAMENT_TEXT_MAX } from "@/lib/showcase/free/text";

// Modération des étiquettes des vitrines libres (/admin/vitrines/textes) : pagination et entrée de l'action, sans base.

export const SHOWCASE_TEXTS_PAGE_SIZE = 30;
/** Borne haute de la page demandée (au-delà, l'URL est bricolée). */
export const SHOWCASE_TEXTS_MAX_PAGE = 1000;

/** Page 0-basée lue dans l'URL : entier borné, 0 par défaut. */
export function parseShowcaseTextsPage(raw: unknown): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const n = typeof value === "string" && /^\d{1,4}$/.test(value) ? Number.parseInt(value, 10) : 0;
  return Math.min(n, SHOWCASE_TEXTS_MAX_PAGE);
}

/**
 * Retrait d'une étiquette par l'équipe : l'id de l'ornement et le texte affiché dans la liste, qui n'est jamais écrit
 * (seulement comparé : un texte retouché par le joueur depuis n'est pas retiré à l'aveugle).
 */
export const removeShowcaseTextSchema = z
  .object({
    ornamentId: z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/),
    text: z.string().min(1).max(ORNAMENT_TEXT_MAX),
  })
  .strict();
