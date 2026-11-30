"use server";

import { refresh, updateTag } from "next/cache";
import { removeShowcaseTextSchema } from "@/lib/admin/showcase-texts";
import { getAdmin } from "../admin";
import { prisma } from "../db";
import { SHOWCASE_EVENT_TAG } from "../event/showcase-queries";
import { rateLimit } from "../ratelimit";
import { removeShowcaseTextWith, ShowcaseModerationError } from "../showcase/moderation";

// Modération des vitrines libres depuis /admin/vitrines/textes. Ordre : rôle admin → Zod → rate limit → transaction
// avec une ligne AdminLog (server/showcase/moderation.ts). Le client n'envoie que l'id de l'étiquette et le texte qu'il
// a affiché, seulement comparé à celui en base (jamais écrit).

export type AdminShowcaseTextResult =
  | { ok: true; entries: number }
  | { ok: false; error: "FORBIDDEN" | "INVALID" | "RATE_LIMITED" | "NOT_FOUND" | "CHANGED" | "UNAVAILABLE" };

/**
 * Retire une étiquette de texte d'une vitrine libre (et de ses inscriptions à l'event). Le joueur qui avait son
 * compositeur ouvert tombe sur le conflit d'enregistrement ; s'il garde sa version, l'étiquette revient comme une
 * nouvelle et repasse par la liste des mots bloqués.
 */
export async function removeShowcaseTextAction(input: unknown): Promise<AdminShowcaseTextResult> {
  const admin = await getAdmin();
  if (!admin) return { ok: false, error: "FORBIDDEN" };
  const parsed = removeShowcaseTextSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  if (!(await rateLimit(`admin:${admin.id}`, { limit: 30, windowSeconds: 60 })).success) return { ok: false, error: "RATE_LIMITED" };
  let entries: number;
  try {
    ({ entries } = await removeShowcaseTextWith(prisma, { adminId: admin.id, ornamentId: parsed.data.ornamentId, expectedText: parsed.data.text }));
  } catch (e) {
    if (e instanceof ShowcaseModerationError) {
      // Texte retouché par le joueur : la liste se relit pour montrer le nouveau
      if (e.code === "CHANGED") refresh();
      return { ok: false, error: e.code };
    }
    console.error("[admin vitrines] retrait d'une étiquette impossible", e);
    return { ok: false, error: "UNAVAILABLE" };
  }
  // Galerie et podium de l'event en cache : la composition engagée a changé
  if (entries > 0) updateTag(SHOWCASE_EVENT_TAG);
  refresh();
  return { ok: true, entries };
}
