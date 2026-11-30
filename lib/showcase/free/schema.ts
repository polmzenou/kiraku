// Vitrine libre : entrée de l'action « enregistrer la composition » (Zod strict, serveur seulement) et validation
// des règles du jeu. Le client envoie la géométrie qu'il propose ; le serveur la vérifie entièrement (formats
// ouverts, bornes, nombre de cartes et d'ornements, doublons, styles disponibles, texte) et n'écrit que les lignes
// canoniques rendues ici, champ par champ. La propriété des cartes et la version se vérifient sous verrou
// (server/showcase/free-core.ts), pas ici.
import { z } from "@/lib/zod";
import { BASIS, isFreeFormat, maxCardWidth, minCardWidth } from "./formats";
import {
  FREE_MAX_CARDS,
  FREE_MAX_ORNAMENTS,
  settle,
  toRows,
  type CompositionRows,
  type FreeCardNode,
  type FreeNode,
  type FreeOrnamentNode,
} from "./model";
import {
  isMountId,
  isSealKanji,
  KIND_HAS_TEXT,
  ORNAMENT_KINDS,
  ornamentStatus,
  ornamentWidthBounds,
  STYLE_ID_PATTERN,
  styleOfKind,
  type OrnamentsSetting,
} from "./ornaments";
import { blockedWordHit, cleanOrnamentText, ORNAMENT_TEXT_MAX, parseBlockedWords } from "./text";

export { ORNAMENT_TEXT_MAX } from "./text";

const idSchema = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const coord = z.number().int().min(0).max(BASIS);
const width = z.number().int().min(1).max(BASIS);
const rotation = z.number().int().min(-180).max(180);
const styleId = z.string().regex(STYLE_ID_PATTERN);

export const freeCardNodeSchema = z
  .object({ kind: z.literal("card"), cardId: idSchema, x: coord, y: coord, w: width, rot: rotation, mount: styleId })
  .strict();

export const freeOrnamentNodeSchema = z
  .object({
    kind: z.literal("ornament"),
    id: idSchema.optional(),
    ornament: z.enum(ORNAMENT_KINDS),
    style: styleId,
    // Texte brut, nettoyé et borné ensuite (réglage showcase.free.text.maxLength)
    text: z.string().max(ORNAMENT_TEXT_MAX * 4).optional(),
    x: coord,
    y: coord,
    w: width,
    rot: rotation,
    flip: z.boolean(),
  })
  .strict();

export const compositionSchema = z
  .object({
    // Motif seulement : le format est vérifié contre le registre et le réglage par validateComposition
    format: z.string().regex(/^[1-9][0-9]?x[1-9][0-9]?$/),
    nodes: z.array(z.discriminatedUnion("kind", [freeCardNodeSchema, freeOrnamentNodeSchema])).max(FREE_MAX_CARDS + FREE_MAX_ORNAMENTS),
  })
  .strict();

/** Entrée de l'action : vitrine, version lue par le client (refus STALE si elle a bougé), composition. */
export const saveCompositionInputSchema = z
  .object({ showcaseId: idSchema, version: z.number().int().min(0).max(2_147_483_647), composition: compositionSchema })
  .strict();

export type CompositionInput = z.infer<typeof compositionSchema>;
export type SaveCompositionInput = z.infer<typeof saveCompositionInputSchema>;

/** Règles du moment, lues dans les réglages showcase.free.* par le serveur. */
export type CompositionLimits = {
  formats: readonly string[];
  maxCards: number;
  maxOrnaments: number;
  text: {
    enabled: boolean;
    maxLength: number;
    /** Ce joueur peut-il écrire une étiquette (compte inscrit quand showcase.free.text.registeredOnly) ? */
    allowed: boolean;
  };
  blockedWords: readonly string[];
  ornaments: OrnamentsSetting;
};

/**
 * Limites acquises : ce qu'une vitrine a déjà reste permis quand l'admin resserre les réglages. Son format reste
 * proposé, et les plafonds de cartes et d'ornements valent au moins ce qu'elle contient (sans dépasser ceux du code,
 * appliqués par validateComposition).
 */
export function acquiredLimits(limits: CompositionLimits, stored: { format: string | null; cards: number; ornaments: number }): CompositionLimits {
  const formats = stored.format !== null && !limits.formats.includes(stored.format) ? [...limits.formats, stored.format] : limits.formats;
  return { ...limits, formats, maxCards: Math.max(limits.maxCards, stored.cards), maxOrnaments: Math.max(limits.maxOrnaments, stored.ornaments) };
}

/** Ornement déjà enregistré dans cette vitrine : un ornement inchangé n'est pas revalidé contre les réglages du jour. */
export type StoredOrnament = { style: string; text: string | null };

export type CompositionError =
  | "FORMAT"
  | "TOO_MANY_CARDS"
  | "TOO_MANY_ORNAMENTS"
  | "DUPLICATE_CARD"
  | "DUPLICATE_ORNAMENT"
  | "BOUNDS"
  | "MOUNT"
  | "STYLE"
  | "STYLE_UNAVAILABLE"
  | "TEXT_MISSING"
  | "TEXT_UNEXPECTED"
  | "TEXT_DISABLED"
  | "TEXT_GUEST"
  | "TEXT_EMPTY"
  | "TEXT_TOO_LONG"
  | "TEXT_CHARSET"
  | "TEXT_BLOCKED"
  | "SEAL_KANJI";

export type CompositionValidation =
  | {
      ok: true;
      rows: CompositionRows;
      /** Pour chaque ligne de rows.ornaments : texte nouveau ou modifié (textAt à dater, liste de modération). */
      textChanged: boolean[];
    }
  | { ok: false; error: CompositionError; index?: number };

const fail = (error: CompositionError, index?: number): CompositionValidation => ({ ok: false, error, ...(index === undefined ? {} : { index }) });

/**
 * Composition canonique, ou la première règle enfreinte (`index` : rang du nœud fautif). `existing` : ornements
 * déjà enregistrés dans cette vitrine, par id ; un id inconnu est traité comme un nouvel ornement (id retiré). Un
 * ornement garde son style même si l'admin l'a depuis fermé, et son texte inchangé même si les étiquettes ont été
 * coupées ; un style changé doit être disponible, un texte nouveau ou modifié passe toutes les règles.
 */
export function validateComposition(
  input: CompositionInput,
  limits: CompositionLimits,
  existing: ReadonlyMap<string, StoredOrnament> = new Map(),
): CompositionValidation {
  const format = input.format;
  if (!isFreeFormat(format) || !limits.formats.includes(format)) return fail("FORMAT");
  const cards = input.nodes.filter((n) => n.kind === "card").length;
  const ornaments = input.nodes.length - cards;
  if (cards > Math.min(limits.maxCards, FREE_MAX_CARDS)) return fail("TOO_MANY_CARDS");
  if (ornaments > Math.min(limits.maxOrnaments, FREE_MAX_ORNAMENTS)) return fail("TOO_MANY_ORNAMENTS");

  const blocked = parseBlockedWords(limits.blockedWords);
  const maxLength = Math.min(limits.text.maxLength, ORNAMENT_TEXT_MAX);
  const seenCards = new Set<string>();
  const seenOrnaments = new Set<string>();
  const nodes: FreeNode[] = [];
  const textChanged: boolean[] = [];

  for (const [index, n] of input.nodes.entries()) {
    if (n.kind === "card") {
      if (seenCards.has(n.cardId)) return fail("DUPLICATE_CARD", index);
      seenCards.add(n.cardId);
      if (!isMountId(n.mount)) return fail("MOUNT", index);
      if (n.w < minCardWidth(format) || n.w > maxCardWidth(format)) return fail("BOUNDS", index);
      const card: FreeCardNode = { kind: "card", cardId: n.cardId, x: n.x, y: n.y, w: n.w, rot: n.rot, mount: n.mount };
      nodes.push(settle(card, format));
      continue;
    }
    const style = styleOfKind(n.ornament, n.style);
    if (!style) return fail("STYLE", index);
    const { minW, maxW } = ornamentWidthBounds(style, format);
    if (n.w < minW || n.w > maxW) return fail("BOUNDS", index);
    const stored = n.id !== undefined ? existing.get(n.id) : undefined;
    if (n.id !== undefined && stored) {
      if (seenOrnaments.has(n.id)) return fail("DUPLICATE_ORNAMENT", index);
      seenOrnaments.add(n.id);
    }
    const sameStyle = stored?.style === n.style;
    if (!sameStyle && ornamentStatus(limits.ornaments, style) !== "AVAILABLE") return fail("STYLE_UNAVAILABLE", index);

    let text: string | undefined;
    let changed = false;
    if (!KIND_HAS_TEXT[n.ornament]) {
      if (n.text !== undefined) return fail("TEXT_UNEXPECTED", index);
    } else if (n.text === undefined) {
      return fail("TEXT_MISSING", index);
    } else if (n.ornament === "SEAL") {
      if (!isSealKanji(n.text)) return fail("SEAL_KANJI", index);
      text = n.text;
    } else if (stored && stored.text === n.text) {
      // Étiquette inchangée (même si son style change) : gardée telle qu'enregistrée
      text = n.text;
    } else {
      if (!limits.text.enabled) return fail("TEXT_DISABLED", index);
      if (!limits.text.allowed) return fail("TEXT_GUEST", index);
      const cleaned = cleanOrnamentText(n.text, maxLength);
      if (!cleaned.ok) return fail(cleaned.error === "EMPTY" ? "TEXT_EMPTY" : cleaned.error === "TOO_LONG" ? "TEXT_TOO_LONG" : "TEXT_CHARSET", index);
      if (blockedWordHit(cleaned.text, blocked) !== null) return fail("TEXT_BLOCKED", index);
      text = cleaned.text;
      changed = stored?.text !== cleaned.text;
    }
    const ornament: FreeOrnamentNode = {
      kind: "ornament",
      ...(stored ? { id: n.id } : {}),
      ornament: n.ornament,
      style: n.style,
      ...(text === undefined ? {} : { text }),
      x: n.x,
      y: n.y,
      w: n.w,
      rot: n.rot,
      flip: n.flip,
    };
    nodes.push(settle(ornament, format));
    textChanged.push(changed);
  }
  return { ok: true, rows: toRows({ format, nodes }), textChanged };
}
