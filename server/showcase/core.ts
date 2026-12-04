// Vitrines d'un joueur : création, réglages, cartes. Le client Prisma est injecté (serveur ou test).
// Chaque écriture prend le verrou de la ligne User, le même que le recyclage : il ne peut pas
// supprimer un exemplaire qu'on met en vitrine. Le client envoie des ids de Card ; le serveur choisit
// l'exemplaire et vérifie la propriété. Les champs sont écrits un par un, jamais un objet du client.
// Chaque écriture relève Showcase.version (sauf le rang des vitrines, qui ne touche pas à leur contenu) : un
// enregistrement du compositeur fondé sur une version périmée est refusé (server/showcase/free-core.ts).
// Vitrine libre (étape 19) : ajouter une carte la place automatiquement au-dessus des autres, la retirer la supprime
// simplement ; aucune case, aucun resserrement. Les passages figée ↔ libre et l'enregistrement d'une composition
// sont dans free-core.ts, qui reprend les outils exportés ici.
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { COPY_MARKS, isSpecialCopy } from "@/lib/collection/copies";
import { DEFAULT_FREE_FORMAT, isFreeFormat, type FreeFormat } from "@/lib/showcase/free/formats";
import { FREE_MAX_CARDS, fromRows, importanceOrder, toRows, type Composition, type CompositionRows } from "@/lib/showcase/free/model";
import { DEFAULT_MOUNT, type OrnamentKind } from "@/lib/showcase/free/ornaments";
import { appendCards } from "@/lib/showcase/free/placement";
import { DEFAULT_LAYOUT, FREE_LAYOUT, isLayoutChoice, layoutCapacity, MAX_SHOWCASE_CARDS, type LayoutChoice, type ShowcaseLayoutId } from "@/lib/showcase/layouts";
import { mixSeed } from "@/lib/rng";
import { addToSlots, fitToCapacity, normalizeShowcase, type ShowcaseSlots } from "@/lib/showcase/slots";
import type { ShowcaseThemeId } from "@/lib/showcase/theme-registry";

export type ShowcaseErrorCode =
  | "NO_USER"
  | "BANNED"
  | "INVALID"
  | "NOT_OWNED"
  | "NOT_FOUND"
  | "LIMIT"
  | "FULL"
  // Vitrine libre
  | "STALE"
  | "CONFIRM"
  | "FORMAT_LOCKED"
  | "ORNAMENT_LIMIT"
  | "STYLE_LOCKED"
  | "TEXT_DISABLED"
  | "TEXT_GUEST"
  | "TEXT_INVALID"
  | "TEXT_BLOCKED";

/** Précisions d'un refus : version en base (STALE), cartes plus possédées (NOT_OWNED), rang du nœud fautif. */
export type ShowcaseErrorDetail = { version?: number; missing?: string[]; index?: number };

export class ShowcaseError extends Error {
  constructor(
    readonly code: ShowcaseErrorCode,
    readonly detail: ShowcaseErrorDetail = {},
  ) {
    super(code);
  }
}

type Tx = Prisma.TransactionClient;

/** Disposition enregistrée ; une valeur inconnue (base modifiée à la main) vaut la disposition par défaut. */
export function storedLayout(layout: string): LayoutChoice {
  return isLayoutChoice(layout) ? layout : DEFAULT_LAYOUT;
}

/** Format enregistré d'une vitrine libre ; un format que le code ne connaît plus vaut le format par défaut. */
export function storedFormat(format: string | null): FreeFormat {
  return isFreeFormat(format) ? format : DEFAULT_FREE_FORMAT;
}

/** Verrou de la ligne User du joueur (le même que le recyclage) ; NO_USER ou BANNED. */
export async function lockOwner(tx: Tx, userId: string): Promise<void> {
  const [user] = await tx.$queryRaw<{ bannedAt: Date | null }[]>`
    SELECT "bannedAt" FROM "User" WHERE id = ${userId} FOR UPDATE`;
  if (!user) throw new ShowcaseError("NO_USER");
  if (user.bannedAt) throw new ShowcaseError("BANNED");
}

export type OwnedShowcase = {
  id: string;
  layout: LayoutChoice;
  /** Format de la toile d'une vitrine libre, null pour une vitrine figée. */
  format: FreeFormat | null;
  version: number;
  /** Thème enregistré (montures par défaut des cartes ajoutées en libre). */
  theme: string;
};

/** Vitrine du joueur (à lire sous son verrou) ; NOT_FOUND si elle n'existe pas ou appartient à un autre. */
export async function ownedShowcase(tx: Tx, userId: string, showcaseId: string): Promise<OwnedShowcase> {
  const showcase = await tx.showcase.findFirst({
    where: { id: showcaseId, userId },
    select: { id: true, layout: true, format: true, version: true, theme: true },
  });
  if (!showcase) throw new ShowcaseError("NOT_FOUND");
  const layout = storedLayout(showcase.layout);
  return { id: showcase.id, layout, format: layout === FREE_LAYOUT ? storedFormat(showcase.format) : null, version: showcase.version, theme: showcase.theme };
}

/** Relève la version de la vitrine en écrivant les champs donnés ; renvoie la nouvelle version. */
export async function bumpVersion(tx: Tx, showcaseId: string, data: Prisma.ShowcaseUncheckedUpdateInput = {}): Promise<number> {
  const { version } = await tx.showcase.update({ where: { id: showcaseId }, data: { ...data, version: { increment: 1 } }, select: { version: true } });
  return version;
}

/** Carte en vitrine, géométrie nulle dans une vitrine figée. */
export type Item = {
  position: number;
  userCardId: string;
  cardId: string;
  x: number | null;
  y: number | null;
  w: number | null;
  rot: number | null;
  z: number | null;
  mount: string | null;
};

/** Cartes d'une vitrine dont le joueur a encore l'exemplaire, par position. */
export async function readItems(tx: Tx, userId: string, showcaseId: string): Promise<Item[]> {
  const items = await tx.showcaseItem.findMany({
    where: { showcaseId, userCard: { ownerId: userId } },
    orderBy: { position: "asc" },
    select: { position: true, userCardId: true, x: true, y: true, w: true, rot: true, z: true, mount: true, userCard: { select: { cardId: true } } },
  });
  return items.map(({ userCard, ...i }) => ({ ...i, cardId: userCard.cardId }));
}

function slotsOf(items: readonly Item[], capacity: number): ShowcaseSlots {
  const slots: ShowcaseSlots = Array.from({ length: capacity }, () => null);
  for (const i of items) if (i.position >= 1 && i.position <= capacity) slots[i.position - 1] = i.cardId;
  return slots;
}

/** Cartes d'une vitrine libre par ordre d'importance (ce que renvoient ses écritures, à la place des cases). */
function importanceIds(items: readonly Item[]): string[] {
  return [...items].sort((a, b) => a.position - b.position).map((i) => i.cardId);
}

/**
 * Exemplaire de chaque carte, en collection ou engagé (en combat, misé au casino ou en expédition : il reste exposé
 * jusqu'à son retour ou son transfert), jamais en vente (la mise en vente le retire de toutes les vitrines) : celui déjà
 * exposé dans une vitrine du joueur, sinon une pièce spéciale (héritière ou gravée : une vitrine sert à la montrer),
 * sinon un exemplaire libre plutôt qu'engagé, et le plus ancien à rang égal.
 * NOT_OWNED (avec les cartes manquantes) si une carte n'en a aucun.
 */
export async function pickCopies(tx: Tx, userId: string, cardIds: readonly string[]): Promise<Map<string, string>> {
  if (cardIds.length === 0) return new Map();
  const copies = await tx.userCard.findMany({
    where: {
      ownerId: userId,
      cardId: { in: [...cardIds] },
      status: { not: "AUCTION" },
    },
    orderBy: [{ obtainedAt: "asc" }, { id: "asc" }],
    // Vitrines de ces exemplaires (index userCardId) : un `_count` agrégeait toutes les cartes en vitrine de tous les joueurs
    select: { id: true, cardId: true, status: true, ...COPY_MARKS, showcaseItems: { select: { showcaseId: true } } },
  });
  // Rang : déjà exposé (4), pièce spéciale (2), puis en collection plutôt qu'engagé (+1) ; à rang égal, le plus ancien
  // (ordre de lecture)
  const chosen = new Map<string, { id: string; rank: number }>();
  for (const c of copies) {
    const rank = (c.showcaseItems.length > 0 ? 4 : isSpecialCopy(c) ? 2 : 0) + (c.status === "COLLECTION" ? 1 : 0);
    const current = chosen.get(c.cardId);
    if (!current || rank > current.rank) chosen.set(c.cardId, { id: c.id, rank });
  }
  const missing = [...new Set(cardIds)].filter((id) => !chosen.has(id));
  if (missing.length > 0) throw new ShowcaseError("NOT_OWNED", { missing });
  return new Map([...chosen].map(([cardId, copy]) => [cardId, copy.id]));
}

/** Réécrit les cases d'une vitrine figée avec des exemplaires connus (carte → exemplaire), sans géométrie. */
export async function writeSlotRows(tx: Tx, showcaseId: string, slots: readonly (string | null)[], copyOf: ReadonlyMap<string, string>): Promise<void> {
  await tx.showcaseItem.deleteMany({ where: { showcaseId } });
  const rows = slots.flatMap((cardId, i) => (cardId ? [{ showcaseId, position: i + 1, userCardId: copyOf.get(cardId)! }] : []));
  if (rows.length > 0) await tx.showcaseItem.createMany({ data: rows });
}

/** Remplace les cartes d'une vitrine (exemplaires choisis avant d'effacer les anciennes cases). */
async function writeSlots(tx: Tx, userId: string, showcaseId: string, slots: readonly (string | null)[]): Promise<void> {
  const copyOf = await pickCopies(tx, userId, slots.filter((s): s is string => s !== null));
  await writeSlotRows(tx, showcaseId, slots, copyOf);
}

/**
 * Cases d'une vitrine figée ramenées à la capacité de `layout` : si tout tient, rien ne bouge ; sinon les cartes sont
 * resserrées dans leur ordre et les dernières sortent (mêmes exemplaires). Ne s'applique jamais à une vitrine libre.
 */
export async function refitFixedLayout(tx: Tx, userId: string, showcaseId: string, layout: ShowcaseLayoutId): Promise<ShowcaseSlots> {
  const items = await readItems(tx, userId, showcaseId);
  const before = slotsOf(items, Math.max(MAX_SHOWCASE_CARDS, ...items.map((i) => i.position)));
  const after = fitToCapacity(before, layoutCapacity(layout));
  const moved = items.some((i) => after[i.position - 1] !== i.cardId);
  if (moved) await writeSlotRows(tx, showcaseId, after, new Map(items.map((i) => [i.cardId, i.userCardId])));
  return after;
}

// --- Vitrine libre : lecture et écriture de la composition ---

/** Ornement en base, avec ce qu'une réécriture garde (date de création, date du texte d'une étiquette). */
export type StoredOrnament = {
  id: string;
  kind: OrnamentKind;
  style: string;
  text: string | null;
  x: number;
  y: number;
  w: number;
  rot: number;
  z: number;
  flip: boolean;
  createdAt: Date;
  textAt: Date | null;
};

export async function readOrnaments(tx: Tx, showcaseId: string): Promise<StoredOrnament[]> {
  return tx.showcaseOrnament.findMany({
    where: { showcaseId },
    orderBy: [{ z: "asc" }, { id: "asc" }],
    select: { id: true, kind: true, style: true, text: true, x: true, y: true, w: true, rot: true, z: true, flip: true, createdAt: true, textAt: true },
  });
}

/** État d'une vitrine libre : sa composition, ses cartes sans géométrie (à placer), leurs exemplaires, ses ornements. */
export type FreeState = {
  composition: Composition;
  /** Cartes sans géométrie (le déclencheur les refuse ; filet), par position. */
  missing: string[];
  copyOf: Map<string, string>;
  ornaments: StoredOrnament[];
  cardCount: number;
};

export async function readFreeState(tx: Tx, userId: string, showcase: OwnedShowcase): Promise<FreeState> {
  const items = await readItems(tx, userId, showcase.id);
  const ornaments = await readOrnaments(tx, showcase.id);
  const { composition, missing } = fromRows(showcase.format ?? DEFAULT_FREE_FORMAT, items, ornaments);
  return { composition, missing, copyOf: new Map(items.map((i) => [i.cardId, i.userCardId])), ornaments, cardCount: items.length };
}

/** Ce qu'une réécriture des ornements garde : ornements déjà en base par id, étiquettes nouvelles ou modifiées. */
export type OrnamentKeep = { stored: ReadonlyMap<string, Pick<StoredOrnament, "createdAt" | "textAt">>; textChanged?: readonly boolean[]; now: Date };

/**
 * Réécrit cartes et ornements d'une vitrine libre depuis des lignes canoniques (lib/showcase/free/model.ts, toRows) :
 * supprimer puis recréer, car la clé (vitrine, position) et l'unicité de (vitrine, z) ne sont pas différées. Un
 * ornement déjà en base garde son id, sa date de création et la date de son texte s'il n'a pas changé ; une étiquette
 * nouvelle ou modifiée est datée de `now` (liste de modération). Renvoie la composition écrite (ids des ornements).
 */
export async function writeComposition(tx: Tx, showcaseId: string, rows: CompositionRows, copyOf: ReadonlyMap<string, string>, keep: OrnamentKeep): Promise<Composition> {
  const missing = rows.items.filter((r) => !copyOf.has(r.cardId)).map((r) => r.cardId);
  if (missing.length > 0) throw new ShowcaseError("NOT_OWNED", { missing });
  await tx.showcaseItem.deleteMany({ where: { showcaseId } });
  if (rows.items.length > 0) {
    await tx.showcaseItem.createMany({
      data: rows.items.map((r) => ({ showcaseId, position: r.position, userCardId: copyOf.get(r.cardId)!, x: r.x, y: r.y, w: r.w, rot: r.rot, z: r.z, mount: r.mount })),
    });
  }
  await tx.showcaseOrnament.deleteMany({ where: { showcaseId } });
  const created =
    rows.ornaments.length === 0
      ? []
      : await tx.showcaseOrnament.createManyAndReturn({
          data: rows.ornaments.map((o, i) => {
            const old = o.id !== undefined ? keep.stored.get(o.id) : undefined;
            const textAt = o.kind === "TEXT" ? (keep.textChanged?.[i] || !old?.textAt ? keep.now : old.textAt) : (old?.textAt ?? null);
            return {
              ...(old ? { id: o.id, createdAt: old.createdAt } : {}),
              showcaseId,
              kind: o.kind,
              style: o.style,
              text: o.text,
              x: o.x,
              y: o.y,
              w: o.w,
              rot: o.rot,
              z: o.z,
              flip: o.flip,
              textAt,
            };
          }),
          select: { id: true, kind: true, style: true, text: true, x: true, y: true, w: true, rot: true, z: true, flip: true },
        });
  return fromRows(rows.format, rows.items, created).composition;
}

/** Garde des ornements déjà en base, inchangés (ajout de cartes, conversion, changement de format). */
export function keepAll(ornaments: readonly StoredOrnament[], now = new Date()): OrnamentKeep {
  return { stored: new Map(ornaments.map((o) => [o.id, o])), now };
}

/** Graine 32 bits d'un texte (FNV-1a) : placements automatiques reproductibles pour une même vitrine. */
export function seedOf(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 16777619);
  return h >>> 0;
}

/** Cartes ajoutées à une composition libre, placées au-dessus des autres, sans monture (le joueur la choisit). */
function placeCards(state: { composition: Composition }, cardIds: readonly string[], seed: number): Composition {
  return appendCards(state.composition, cardIds, DEFAULT_MOUNT, seed);
}

// --- Écritures ---

/** Résultat d'une écriture : cases (vitrine figée) ou cartes par ordre d'importance (libre), et version relevée. */
export type ShowcaseWrite = { slots: ShowcaseSlots; version: number };

export type NewShowcase = {
  name: string | null;
  layout: LayoutChoice;
  theme: ShowcaseThemeId;
  /** Format de la toile, obligatoire pour une vitrine libre (refusé pour une figée). */
  format?: FreeFormat;
  /**
   * Cartes de départ (remplissage automatique) : case par case pour une disposition figée, par ordre de préférence
   * pour une vitrine libre (placées automatiquement).
   */
  cards?: readonly (string | null)[];
};

/** Crée une vitrine à la suite des autres ; LIMIT si le joueur en a déjà `max`. Renvoie son id. */
export async function createShowcaseWith(db: PrismaClient, userId: string, input: NewShowcase, max: number): Promise<string> {
  const layout = input.layout;
  let slots: ShowcaseSlots | null = null;
  let freeCards: string[] = [];
  if (layout === FREE_LAYOUT) {
    if (!input.format) throw new ShowcaseError("INVALID");
    freeCards = [...new Set((input.cards ?? []).filter((s): s is string => s !== null))];
    if (freeCards.length > FREE_MAX_CARDS) throw new ShowcaseError("INVALID");
  } else {
    if (input.format !== undefined) throw new ShowcaseError("INVALID");
    slots = normalizeShowcase(input.cards ?? [], layoutCapacity(layout));
    if (!slots) throw new ShowcaseError("INVALID");
  }
  return db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    const existing = await tx.showcase.findMany({ where: { userId }, select: { sortOrder: true } });
    if (existing.length >= max) throw new ShowcaseError("LIMIT");
    const sortOrder = existing.reduce((next, s) => Math.max(next, s.sortOrder + 1), 0);
    // Vitrine libre : disposition et format dans la même insertion (CHECK de la migration)
    const { id } = await tx.showcase.create({
      data: { userId, sortOrder, name: input.name, layout, theme: input.theme, ...(input.format ? { format: input.format } : {}) },
      select: { id: true },
    });
    if (layout === FREE_LAYOUT && input.format && freeCards.length > 0) {
      const copyOf = await pickCopies(tx, userId, freeCards);
      const composition = placeCards({ composition: { format: input.format, nodes: [] } }, freeCards, seedOf(id));
      await writeComposition(tx, id, toRows(composition), copyOf, keepAll([]));
    } else if (slots?.some((s) => s !== null)) {
      await writeSlots(tx, userId, id, slots);
    }
    return id;
  });
}

export type ShowcasePatch = { name?: string | null; layout?: ShowcaseLayoutId; theme?: ShowcaseThemeId };

/**
 * Nom, disposition figée ou thème. Vers une disposition plus petite, les cartes sont resserrées dans leur ordre et
 * les dernières quittent la vitrine. Une vitrine libre garde ses cartes telles quelles : la passer à une disposition
 * figée efface sa composition et demande une confirmation (CONFIRM, voir convertToFixedWith).
 */
export async function updateShowcaseWith(db: PrismaClient, userId: string, showcaseId: string, patch: ShowcasePatch): Promise<ShowcaseWrite> {
  return db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    const showcase = await ownedShowcase(tx, userId, showcaseId);
    let slots: ShowcaseSlots;
    if (showcase.layout === FREE_LAYOUT) {
      if (patch.layout !== undefined) throw new ShowcaseError("CONFIRM");
      slots = importanceIds(await readItems(tx, userId, showcaseId));
    } else {
      slots = await refitFixedLayout(tx, userId, showcaseId, patch.layout ?? showcase.layout);
    }
    const version = await bumpVersion(tx, showcaseId, {
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.layout !== undefined && { layout: patch.layout }),
      ...(patch.theme !== undefined && { theme: patch.theme }),
    });
    return { slots, version };
  });
}

/** Remplace toutes les cartes d'une vitrine figée (glisser-déposer, carte choisie pour une case) ; INVALID en libre. */
export async function setShowcaseCardsWith(db: PrismaClient, userId: string, showcaseId: string, slots: readonly (string | null)[]): Promise<ShowcaseWrite> {
  return db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    const showcase = await ownedShowcase(tx, userId, showcaseId);
    // Une vitrine libre n'a pas de cases : sa composition s'enregistre en entier (saveCompositionWith)
    if (showcase.layout === FREE_LAYOUT) throw new ShowcaseError("INVALID");
    const wanted = normalizeShowcase(slots, layoutCapacity(showcase.layout));
    if (!wanted) throw new ShowcaseError("INVALID");
    await writeSlots(tx, userId, showcaseId, wanted);
    return { slots: wanted, version: await bumpVersion(tx, showcaseId) };
  });
}

/**
 * Ajoute des cartes : dans les premières cases libres d'une vitrine figée (FULL si la place manque), au-dessus des
 * autres dans une vitrine libre, placées automatiquement (FULL au-delà de `freeMaxCards`, réglage
 * showcase.free.maxCards). Une carte déjà exposée n'est pas doublée.
 */
export async function addShowcaseCardsWith(
  db: PrismaClient,
  userId: string,
  showcaseId: string,
  cardIds: readonly string[],
  freeMaxCards: number = FREE_MAX_CARDS,
): Promise<ShowcaseWrite> {
  return db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    const showcase = await ownedShowcase(tx, userId, showcaseId);
    if (showcase.layout === FREE_LAYOUT) {
      const state = await readFreeState(tx, userId, showcase);
      const fresh = [...new Set(cardIds)].filter((id) => !state.copyOf.has(id));
      if (fresh.length === 0) return { slots: importanceIds(await readItems(tx, userId, showcaseId)), version: showcase.version };
      if (state.copyOf.size + fresh.length > Math.min(freeMaxCards, FREE_MAX_CARDS)) throw new ShowcaseError("FULL");
      const picked = await pickCopies(tx, userId, fresh);
      const composition = placeCards(state, [...state.missing, ...fresh], mixSeed(seedOf(showcaseId), showcase.version));
      const rows = toRows(composition);
      await writeComposition(tx, showcaseId, rows, new Map([...state.copyOf, ...picked]), keepAll(state.ornaments));
      return { slots: [...rows.items].sort((a, b) => a.position - b.position).map((r) => r.cardId), version: await bumpVersion(tx, showcaseId) };
    }
    const current = slotsOf(await readItems(tx, userId, showcaseId), layoutCapacity(showcase.layout));
    const next = addToSlots(current, cardIds);
    if (!next) throw new ShowcaseError("FULL");
    if (!next.some((s, i) => s !== current[i])) return { slots: next, version: showcase.version };
    await writeSlots(tx, userId, showcaseId, next);
    return { slots: next, version: await bumpVersion(tx, showcaseId) };
  });
}

/** Retire une carte d'une vitrine (en libre : sa ligne et sa géométrie, rien d'autre ne bouge). */
export async function removeShowcaseCardWith(db: PrismaClient, userId: string, showcaseId: string, cardId: string): Promise<ShowcaseWrite> {
  return db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    const showcase = await ownedShowcase(tx, userId, showcaseId);
    const { count } = await tx.showcaseItem.deleteMany({ where: { showcaseId, userCard: { cardId } } });
    const version = count > 0 ? await bumpVersion(tx, showcaseId) : showcase.version;
    const items = await readItems(tx, userId, showcaseId);
    return { slots: showcase.layout === FREE_LAYOUT ? importanceIds(items) : slotsOf(items, layoutCapacity(showcase.layout)), version };
  });
}

/** Supprime une vitrine ; les suivantes remontent d'un rang. */
export async function deleteShowcaseWith(db: PrismaClient, userId: string, showcaseId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    await ownedShowcase(tx, userId, showcaseId);
    await tx.showcase.delete({ where: { id: showcaseId }, select: { id: true } });
    const rest = await tx.showcase.findMany({ where: { userId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { id: true, sortOrder: true } });
    for (const [i, s] of rest.entries()) {
      if (s.sortOrder !== i) await tx.showcase.update({ where: { id: s.id }, data: { sortOrder: i }, select: { id: true } });
    }
  });
}

/**
 * Nouvel ordre des vitrines (la première est à l'honneur) ; `ids` doit les contenir toutes, une fois. Le rang ne
 * touche pas au contenu des vitrines : leur version ne bouge pas (un compositeur ouvert n'a pas à recharger).
 */
export async function reorderShowcasesWith(db: PrismaClient, userId: string, ids: readonly string[]): Promise<void> {
  await db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    const existing = await tx.showcase.findMany({ where: { userId }, select: { id: true, sortOrder: true } });
    const known = new Set(existing.map((s) => s.id));
    if (ids.length !== existing.length || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
      throw new ShowcaseError("INVALID");
    }
    const order = new Map(existing.map((s) => [s.id, s.sortOrder]));
    for (const [i, id] of ids.entries()) {
      if (order.get(id) !== i) await tx.showcase.update({ where: { id }, data: { sortOrder: i }, select: { id: true } });
    }
  });
}

/**
 * Fresque mise en avant dans une vitrine (ou aucune). Le joueur doit en avoir au moins un fragment, d'une
 * fresque publiée ou archivée : un brouillon ne se montre jamais. `first` : la vitrine s'ouvre sur la fresque.
 */
export async function setShowcaseFrescoWith(db: PrismaClient, userId: string, input: { showcaseId: string; frescoId: string | null; first: boolean }): Promise<void> {
  await db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    await ownedShowcase(tx, userId, input.showcaseId);
    if (input.frescoId) {
      const owned = await tx.userFrescoPiece.count({ where: { userId, frescoId: input.frescoId, fresco: { status: { in: ["PUBLISHED", "ARCHIVED"] } } } });
      if (owned === 0) throw new ShowcaseError("NOT_OWNED");
    }
    await bumpVersion(tx, input.showcaseId, { frescoId: input.frescoId, frescoFirst: input.frescoId !== null && input.first });
  });
}

/** Cartes par ordre d'importance recalculé sur leur géométrie (passage d'une vitrine libre à une disposition figée). */
export function itemsByImportance(items: readonly Item[]): string[] {
  const placed = items.flatMap((i) => (i.x !== null && i.y !== null && i.w !== null ? [{ cardId: i.cardId, x: i.x, y: i.y, w: i.w }] : []));
  const rest = items.filter((i) => i.x === null || i.y === null || i.w === null).sort((a, b) => a.position - b.position);
  return [...importanceOrder(placed).map((c) => c.cardId), ...rest.map((i) => i.cardId)];
}
