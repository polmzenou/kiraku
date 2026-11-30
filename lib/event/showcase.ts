import { z } from "@/lib/zod";
import type { CardView } from "@/lib/boosters/view";
import { eventGaugePhase, type EventGaugePhase } from "@/lib/home/event-gauge";
import { accountAgeMs } from "@/lib/market/rules";
import type { FreeComposition, FreeShowcaseCard, FreeShowcaseOrnament } from "@/lib/showcase/content";
import type { ShowcaseCard } from "@/lib/collection/view";
import { arrangeGrid } from "@/lib/showcase/free/arrange";
import { DEFAULT_FREE_FORMAT, isFreeFormat } from "@/lib/showcase/free/formats";
import { importanceOrder, normalizeComposition, type Composition, type FreeNode } from "@/lib/showcase/free/model";
import { DEFAULT_MOUNT, isMountId, isOrnamentKind } from "@/lib/showcase/free/ornaments";
import { FREE_LAYOUT, layoutCapacity, MAX_SHOWCASE_CARDS, type LayoutChoice } from "@/lib/showcase/layouts";

// Event vitrines (concours avec votes) : règles pures, sans base ni horloge cachée. Le serveur s'en sert
// pour décider ; les composants pour afficher.

export type ShowcaseEventPhase = EventGaugePhase;

/** Fenêtre `[startsAt, endsAt[` où l'on s'inscrit et vote ; null si les dates ne forment pas une fenêtre. */
export function showcaseEventPhase(startsAt: string, endsAt: string, now: number): ShowcaseEventPhase | null {
  return eventGaugePhase(Date.parse(startsAt), Date.parse(endsAt), now);
}

// --- Photo de la vitrine engagée ---

/** Carte d'une vitrine engagée : id de Card (pas d'exemplaire) et case. */
export type EntryCard = { position: number; cardId: string };

export const entryCardsSchema = z
  .array(z.object({ position: z.number().int().min(1).max(MAX_SHOWCASE_CARDS), cardId: z.string().min(1).max(64) }).strict())
  .max(MAX_SHOWCASE_CARDS);

/** Cartes enregistrées d'une inscription (JSON de la base) ; une valeur illisible n'en donne aucune. */
export function parseEntryCards(value: unknown): EntryCard[] {
  const parsed = entryCardsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

export type SnapshotResult = { ok: true; cards: EntryCard[] } | { ok: false; error: "TOO_FEW_CARDS" };

/** Cases d'une disposition ; une vitrine libre n'a pas de cases, ses positions sont des rangs d'importance (20 au plus). */
const capacityOf = (layout: LayoutChoice) => (layout === FREE_LAYOUT ? MAX_SHOWCASE_CARDS : layoutCapacity(layout));

/**
 * Photo d'une vitrine au moment de l'inscription : cases 1 à la capacité de sa disposition, une carte par
 * case, triées. `items` ne contient que les exemplaires encore possédés (le serveur filtre). Refusée sous
 * `minCards` cartes. Vitrine libre : ses cartes par ordre d'importance, renumérotées sans trou (une carte partie au
 * Marché en laisse un) ; l'ancien code, qui lit une disposition inconnue comme une grille, en montre les plus grandes.
 */
export function entrySnapshot(items: readonly EntryCard[], layout: LayoutChoice, minCards: number): SnapshotResult {
  const capacity = capacityOf(layout);
  const byPosition = new Map<number, string>();
  for (const { position, cardId } of items) {
    if (Number.isInteger(position) && position >= 1 && position <= capacity && !byPosition.has(position)) byPosition.set(position, cardId);
  }
  const sorted = [...byPosition].map(([position, cardId]) => ({ position, cardId })).sort((a, b) => a.position - b.position);
  const cards = layout === FREE_LAYOUT ? sorted.map((c, i) => ({ position: i + 1, cardId: c.cardId })) : sorted;
  if (cards.length < Math.max(1, minCards)) return { ok: false, error: "TOO_FEW_CARDS" };
  return { ok: true, cards };
}

/**
 * Cases d'une vitrine engagée (null = vide), sur la capacité de sa disposition. Vitrine libre : ses cartes par ordre
 * d'importance, celles que le catalogue ne connaît plus retirées.
 */
export function entrySlots<T>(cards: readonly EntryCard[], layout: LayoutChoice, lookup: (cardId: string) => T | undefined): (T | null)[] {
  if (layout === FREE_LAYOUT) {
    return [...cards]
      .sort((a, b) => a.position - b.position)
      .flatMap(({ cardId }) => {
        const card = lookup(cardId);
        return card === undefined ? [] : [card];
      });
  }
  const slots: (T | null)[] = Array.from({ length: layoutCapacity(layout) }, () => null);
  for (const { position, cardId } of cards) {
    if (position >= 1 && position <= slots.length) slots[position - 1] = lookup(cardId) ?? null;
  }
  return slots;
}

// --- Composition d'une vitrine libre engagée ---
// Colonne ShowcaseEventEntry.composition (JSONB) : `cards` garde sa forme stricte pour l'ancien code, la composition
// (format, nœuds dans l'ordre des plans) va à part. Elle se lit avec tolérance : clés inconnues ignorées, nœud
// illisible écarté, et une composition illisible rend l'entrée sans composition (ses cartes restent) plutôt que vide.

/** Version de la forme de la colonne (la lecture reste tolérante d'une version à l'autre). */
export const ENTRY_COMPOSITION_VERSION = 1;

/** Valeur à écrire dans la colonne : la composition photographiée (cartes par id de Card, ornements avec leur id). */
export function entryComposition(composition: Composition): { v: number; format: string; nodes: FreeNode[] } {
  return { v: ENTRY_COMPOSITION_VERSION, format: composition.format, nodes: composition.nodes };
}

const coord = z.number().int().min(0).max(10_000);
const placementShape = { x: coord, y: coord, w: z.number().int().min(1).max(10_000), rot: z.number().int().min(-180).max(180) };
// Objets non stricts : une clé ajoutée par une version plus récente est ignorée
const entryCardNodeSchema = z.object({ kind: z.literal("card"), cardId: z.string().min(1).max(64), mount: z.string().max(32).optional(), ...placementShape });
const entryOrnamentNodeSchema = z.object({
  kind: z.literal("ornament"),
  id: z.string().min(1).max(64).optional(),
  ornament: z.string().max(16),
  style: z.string().min(1).max(32),
  text: z.string().max(64).optional(),
  flip: z.boolean().optional(),
  ...placementShape,
});
const entryCompositionSchema = z.object({ format: z.string().max(8), nodes: z.array(z.unknown()).max(200) });

export type EntryCompositionRead = {
  /** Composition relue ; null si l'entrée n'en a pas (vitrine figée) ou si elle est illisible. */
  composition: Composition | null;
  /** Pourquoi elle est illisible, ou ce qui en a été écarté (à journaliser) ; null sinon. */
  error: string | null;
};

/**
 * Composition enregistrée d'une inscription. Format inconnu du code : le format par défaut ; monture inconnue :
 * l'ombre ; ornement d'un genre inconnu ou nœud illisible : écarté (et signalé) ; une carte en double ne garde que
 * son plan le plus haut. Valeur absente : pas de composition, sans erreur.
 */
export function parseEntryComposition(value: unknown): EntryCompositionRead {
  if (value === null || value === undefined) return { composition: null, error: null };
  const parsed = entryCompositionSchema.safeParse(value);
  if (!parsed.success) return { composition: null, error: `composition illisible : ${parsed.error.issues[0]?.message ?? "forme inconnue"}` };
  const format = isFreeFormat(parsed.data.format) ? parsed.data.format : DEFAULT_FREE_FORMAT;
  const nodes: FreeNode[] = [];
  let dropped = 0;
  for (const raw of parsed.data.nodes) {
    const card = entryCardNodeSchema.safeParse(raw);
    if (card.success) {
      const { cardId, x, y, w, rot, mount } = card.data;
      nodes.push({ kind: "card", cardId, x, y, w, rot, mount: isMountId(mount) ? mount : DEFAULT_MOUNT });
      continue;
    }
    const ornament = entryOrnamentNodeSchema.safeParse(raw);
    if (ornament.success && isOrnamentKind(ornament.data.ornament)) {
      const { id, ornament: kind, style, text, x, y, w, rot, flip } = ornament.data;
      nodes.push({ kind: "ornament", ...(id ? { id } : {}), ornament: kind, style, ...(text === undefined ? {} : { text }), x, y, w, rot, flip: flip ?? false });
      continue;
    }
    dropped += 1;
  }
  const composition = normalizeComposition({ format, nodes });
  const notes = [dropped > 0 ? `${dropped} nœud(s) illisible(s) écarté(s)` : null, parsed.data.format !== format ? `format inconnu « ${parsed.data.format} »` : null].filter(Boolean);
  return { composition, error: notes.length > 0 ? notes.join(", ") : null };
}

/**
 * Composition engagée prête à rendre : cartes relues dans le catalogue (`views` ; une carte qu'il ne connaît plus est
 * écartée), par ordre d'importance et numérotées, avec leur plan ; ornements dans l'ordre des plans, étiquettes de
 * texte retirées quand `showText` est faux (l'admin les a coupées). Un ornement sans id reçoit un id local stable.
 */
export function entryFreeView(composition: Composition, views: ReadonlyMap<string, CardView>, showText: boolean): FreeComposition {
  const cards: FreeShowcaseCard[] = [];
  const ornaments: FreeShowcaseOrnament[] = [];
  composition.nodes.forEach((n, i) => {
    const z = i + 1;
    if (n.kind === "card") {
      const view = views.get(n.cardId);
      if (view) cards.push({ ...view, position: 0, x: n.x, y: n.y, w: n.w, rot: n.rot, z, mount: n.mount });
    } else if (showText || n.ornament !== "TEXT") {
      ornaments.push({ id: n.id ?? `o${z}`, kind: n.ornament, style: n.style, text: n.text ?? null, x: n.x, y: n.y, w: n.w, rot: n.rot, z, flip: n.flip });
    }
  });
  const ranked = importanceOrder(cards).map((c, i) => ({ ...c, position: i + 1 }));
  return { format: composition.format, cards: ranked, ornaments };
}

/** Étiquette retirée par l'équipe : l'id de l'ornement et son texte. */
export type RemovedLabel = { id: string; text: string };

function isRemovedLabel(node: unknown, label: RemovedLabel): boolean {
  if (!node || typeof node !== "object" || Array.isArray(node)) return false;
  const n = node as Record<string, unknown>;
  if (n.kind !== "ornament" || n.ornament !== "TEXT") return false;
  return n.id === label.id || (typeof n.text === "string" && n.text.trim() === label.text.trim());
}

/**
 * Composition engagée (valeur brute de la colonne) sans l'étiquette retirée par l'équipe : les nœuds d'étiquette de
 * même id (photographiés avant une retouche du texte) ou de même texte (reposée sous un autre id) en sortent ; tout le
 * reste est gardé tel quel, clés inconnues comprises. null si rien ne change, ou si la valeur est illisible (laissée
 * telle quelle : sa lecture tolérante n'en montre de toute façon aucun ornement).
 */
export function withoutEntryLabel(value: unknown, label: RemovedLabel): { value: Record<string, unknown>; removed: number } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.nodes)) return null;
  const kept = record.nodes.filter((n) => !isRemovedLabel(n, label));
  const removed = record.nodes.length - kept.length;
  return removed === 0 ? null : { value: { ...record, nodes: kept }, removed };
}

/**
 * Vitrine libre dont la composition est illisible : ses cartes (par ordre d'importance) rangées en grille dans le format
 * par défaut, avec une ombre, sans ornement. L'entrée reste visible et votable plutôt que vide.
 */
export function entryFallbackComposition<T extends ShowcaseCard>(cards: readonly (T | null)[]): FreeComposition {
  const shown = cards.filter((c): c is T => c !== null).sort((a, b) => a.position - b.position);
  const places = arrangeGrid(shown.length, DEFAULT_FREE_FORMAT);
  return {
    format: DEFAULT_FREE_FORMAT,
    cards: shown.map((card, i) => ({ ...card, position: i + 1, x: places[i].x, y: places[i].y, w: places[i].w, rot: places[i].rot, z: i + 1, mount: DEFAULT_MOUNT })),
    ornaments: [],
  };
}

// --- Votes ---

export type VoteError = "CLOSED" | "TOO_NEW" | "NOT_FOUND" | "OWN_ENTRY";

/**
 * Le joueur peut-il voter pour cette inscription ? Event allumé et en cours, compte inscrit depuis au moins
 * `minAccountAgeHours` (anti-multicomptes, compté depuis l'inscription comme au Marché), inscription de l'édition
 * en cours, et jamais sa propre vitrine.
 */
export function voteError(input: {
  enabled: boolean;
  phase: ShowcaseEventPhase | null;
  edition: string;
  entry: { edition: string; userId: string } | null;
  voterId: string;
  voter: { createdAt: Date; registeredAt: Date | null };
  minAccountAgeHours: number;
  now: Date;
}): VoteError | null {
  if (!input.enabled || input.phase !== "live") return "CLOSED";
  if (accountAgeMs(input.voter, input.now) < input.minAccountAgeHours * 3_600_000) return "TOO_NEW";
  if (!input.entry || input.entry.edition !== input.edition) return "NOT_FOUND";
  if (input.entry.userId === input.voterId) return "OWN_ENTRY";
  return null;
}

// --- Classement ---

export type RankInput = {
  entryId: string;
  votes: number;
  /** Dernier vote compté (ms) : à égalité, la vitrine qui a atteint ce score la première passe devant. */
  lastVoteAt: number | null;
  /** Inscription (ms) : dernier départage. */
  createdAt: number;
};
export type RankedEntry = RankInput & { rank: number };

/** Classement final : votes décroissants, puis score atteint le plus tôt, puis inscription la plus ancienne. */
export function rankEntries(rows: readonly RankInput[]): RankedEntry[] {
  const lastVote = (r: RankInput) => r.lastVoteAt ?? Number.POSITIVE_INFINITY;
  return [...rows]
    .sort((a, b) => {
      if (a.votes !== b.votes) return b.votes - a.votes;
      if (lastVote(a) !== lastVote(b)) return lastVote(a) < lastVote(b) ? -1 : 1;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return a.entryId < b.entryId ? -1 : a.entryId > b.entryId ? 1 : 0;
    })
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

// --- Galerie ---

/** Graine 32 bits d'un texte (FNV-1a). */
function hash(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 16777619);
  return h >>> 0;
}

/**
 * Ordre mélangé, stable pour une même graine (joueur et édition) : pendant l'event, personne n'est
 * avantagé par sa date d'inscription, et la pagination reste cohérente d'une page à l'autre.
 */
export function seededOrder(ids: readonly string[], seed: string): string[] {
  const out = [...ids].sort();
  let state = hash(seed) || 1;
  // mulberry32
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Page demandée (1 à la dernière) et ses ids. */
export function pageOf<T>(items: readonly T[], requested: number, pageSize: number): { items: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(pages, Math.max(1, Number.isFinite(requested) ? Math.trunc(requested) : 1));
  return { items: items.slice((page - 1) * pageSize, page * pageSize), page, pages };
}
