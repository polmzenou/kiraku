// Vitrine libre, compositeur : brouillon gardé dans le navigateur (localStorage), pour ne rien perdre si la page se
// ferme avant l'enregistrement. Une clé par vitrine, effacée après l'enregistrement ou au bout de 14 jours. Ce qui
// revient du stockage est relu avec méfiance (format, nœuds, bornes) : le serveur revérifie tout à l'enregistrement.
import type { ShowcaseCard } from "@/lib/collection/view";
import { isFreeFormat } from "./formats";
import { normalizeComposition, type Composition, type FreeNode, type FreeOrnamentNode } from "./model";
import { isMountId, isOrnamentKind, STYLE_ID_PATTERN } from "./ornaments";

export const DRAFT_PREFIX = "kiraku:composer:";
/** Durée de vie d'un brouillon. */
export const DRAFT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** Délai d'écriture après le dernier changement. */
export const DRAFT_DELAY_MS = 1000;
/** Nœuds au plus dans un brouillon relu (garde-fou : le serveur borne bien plus bas). */
const MAX_NODES = 200;
const ID = /^[A-Za-z0-9_-]{1,40}$/;

/**
 * Brouillon d'une vitrine : la composition en cours, la version du serveur sur laquelle elle repose, l'heure de la
 * dernière écriture et la vue de ses cartes (nom, illustration…) pour la redessiner sans le serveur.
 */
export type Draft = { v: 1; savedAt: number; version: number; composition: Composition; cards: Record<string, ShowcaseCard> };

export function draftKey(showcaseId: string): string {
  return `${DRAFT_PREFIX}${showcaseId}`;
}

/** Brouillon prêt à écrire : seulement les vues des cartes posées. */
export function serializeDraft(composition: Composition, version: number, views: ReadonlyMap<string, ShowcaseCard>, now: number): string {
  const cards: Record<string, ShowcaseCard> = {};
  for (const n of composition.nodes) if (n.kind === "card" && views.has(n.cardId)) cards[n.cardId] = views.get(n.cardId)!;
  const draft: Draft = { v: 1, savedAt: now, version, composition, cards };
  return JSON.stringify(draft);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function readNode(raw: unknown): FreeNode | null {
  if (!isObject(raw) || !isNum(raw.x) || !isNum(raw.y) || !isNum(raw.w) || !isNum(raw.rot)) return null;
  const place = { x: raw.x, y: raw.y, w: raw.w, rot: raw.rot };
  if (raw.kind === "card") {
    if (typeof raw.cardId !== "string" || !ID.test(raw.cardId) || !isMountId(raw.mount)) return null;
    return { kind: "card", cardId: raw.cardId, ...place, mount: raw.mount };
  }
  if (raw.kind === "ornament") {
    if (!isOrnamentKind(raw.ornament) || typeof raw.style !== "string" || !STYLE_ID_PATTERN.test(raw.style) || typeof raw.flip !== "boolean") return null;
    const node: FreeOrnamentNode = { kind: "ornament", ornament: raw.ornament, style: raw.style, ...place, flip: raw.flip };
    if (typeof raw.id === "string" && ID.test(raw.id)) node.id = raw.id;
    if (typeof raw.text === "string" && raw.text.length <= 256) node.text = raw.text;
    return node;
  }
  return null;
}

/** Vue d'une carte relue : au moins son id, son nom et son illustration. */
function readCard(raw: unknown, cardId: string): ShowcaseCard | null {
  if (!isObject(raw) || raw.cardId !== cardId || typeof raw.name !== "string" || typeof raw.imageUrl !== "string" || typeof raw.rarity !== "string") return null;
  return raw as unknown as ShowcaseCard;
}

/**
 * Brouillon relu, ou null : illisible, d'un autre format, ou plus vieux que 14 jours. Les nœuds invalides et les
 * cartes sans leur vue sont écartés ; la composition est ramenée aux bornes (entiers, centre dans la toile).
 */
export function parseDraft(raw: string | null, now: number): Draft | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(data) || data.v !== 1 || !isNum(data.savedAt) || !Number.isInteger(data.version) || !isObject(data.composition) || !isObject(data.cards)) return null;
  if (now - data.savedAt > DRAFT_TTL_MS || data.savedAt - now > DRAFT_TTL_MS) return null;
  const { format, nodes } = data.composition;
  if (!isFreeFormat(format) || !Array.isArray(nodes) || nodes.length > MAX_NODES) return null;
  const cards: Record<string, ShowcaseCard> = {};
  const read: FreeNode[] = [];
  for (const rawNode of nodes) {
    const node = readNode(rawNode);
    if (!node) continue;
    if (node.kind === "card") {
      const view = readCard(data.cards[node.cardId], node.cardId);
      if (!view) continue;
      cards[node.cardId] = view;
    }
    read.push(node);
  }
  return { v: 1, savedAt: data.savedAt, version: data.version as number, composition: normalizeComposition({ format, nodes: read }), cards };
}

/** Clés de brouillons à effacer : illisibles ou plus vieux que 14 jours. */
export function staleDraftKeys(entries: Iterable<readonly [string, string | null]>, now: number): string[] {
  const out: string[] = [];
  for (const [key, raw] of entries) if (key.startsWith(DRAFT_PREFIX) && parseDraft(raw, now) === null) out.push(key);
  return out;
}
