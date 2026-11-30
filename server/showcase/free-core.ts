// Vitrine libre (étape 19) : enregistrement d'une composition, passages d'une disposition figée à la disposition
// libre et retour, changement de format. Le client Prisma est injecté (serveur ou test). Même verrou que les autres
// écritures des vitrines (ligne User du joueur, server/showcase/core.ts) ; chaque écriture relève la version.
// Les règles du jeu (formats proposés, plafonds, étiquettes) sont lues dans les réglages showcase.free.* par l'action
// et passées ici ; ce qu'une vitrine a déjà reste permis (acquiredLimits).
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { FreeFormat } from "@/lib/showcase/free/formats";
import { refitFormat, toRows, type Composition } from "@/lib/showcase/free/model";
import { acquiredLimits, validateComposition, type CompositionError, type CompositionLimits, type SaveCompositionInput } from "@/lib/showcase/free/schema";
import { defaultMount } from "@/lib/showcase/free/ornaments";
import { appendCards } from "@/lib/showcase/free/placement";
import { layoutToComposition } from "@/lib/showcase/free/templates";
import { FREE_LAYOUT, layoutCapacity, MAX_SHOWCASE_CARDS, type ShowcaseLayoutId } from "@/lib/showcase/layouts";
import { fitToCapacity } from "@/lib/showcase/slots";
import {
  bumpVersion,
  itemsByImportance,
  keepAll,
  lockOwner,
  ownedShowcase,
  pickCopies,
  readFreeState,
  readItems,
  readOrnaments,
  refitFixedLayout,
  seedOf,
  ShowcaseError,
  writeComposition,
  writeSlotRows,
  type OwnedShowcase,
  type ShowcaseErrorCode,
  type ShowcaseWrite,
} from "./core";

type Tx = Prisma.TransactionClient;

/** Composition enregistrée et version relevée (le compositeur repart de là : ids des nouveaux ornements). */
export type FreeWrite = { version: number; composition: Composition };

/** Refus de validateComposition traduits en codes d'erreur des vitrines (les fautes d'un client honnête : INVALID). */
const COMPOSITION_ERRORS: Record<CompositionError, ShowcaseErrorCode> = {
  FORMAT: "FORMAT_LOCKED",
  TOO_MANY_CARDS: "FULL",
  TOO_MANY_ORNAMENTS: "ORNAMENT_LIMIT",
  DUPLICATE_CARD: "INVALID",
  DUPLICATE_ORNAMENT: "INVALID",
  BOUNDS: "INVALID",
  MOUNT: "INVALID",
  STYLE: "INVALID",
  STYLE_UNAVAILABLE: "STYLE_LOCKED",
  TEXT_MISSING: "INVALID",
  TEXT_UNEXPECTED: "INVALID",
  TEXT_DISABLED: "TEXT_DISABLED",
  TEXT_GUEST: "TEXT_GUEST",
  TEXT_EMPTY: "TEXT_INVALID",
  TEXT_TOO_LONG: "TEXT_INVALID",
  TEXT_CHARSET: "TEXT_INVALID",
  TEXT_BLOCKED: "TEXT_BLOCKED",
  SEAL_KANJI: "INVALID",
};

export function compositionErrorCode(error: CompositionError): ShowcaseErrorCode {
  return COMPOSITION_ERRORS[error];
}

/** Vitrine libre telle qu'en base (sans écriture) : réponse d'une conversion ou d'un changement sans effet. */
async function currentFree(tx: Tx, userId: string, showcase: OwnedShowcase): Promise<FreeWrite> {
  const state = await readFreeState(tx, userId, showcase);
  return { version: showcase.version, composition: state.composition };
}

/**
 * Enregistre la composition d'une vitrine libre, dans cet ordre : verrou du joueur et propriété de la vitrine,
 * version lue par le client (STALE avec la version en base sinon), exemplaires des cartes (NOT_OWNED avec les cartes
 * qu'il n'a plus), règles du jeu (validateComposition, limites acquises), puis écriture champ par champ : cartes
 * (position d'importance, z), ornements (ids gardés, étiquette nouvelle ou modifiée datée de `now`), format et version.
 */
export async function saveCompositionWith(
  db: PrismaClient,
  userId: string,
  input: SaveCompositionInput,
  limits: CompositionLimits,
  now = new Date(),
): Promise<FreeWrite> {
  return db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    const showcase = await ownedShowcase(tx, userId, input.showcaseId);
    if (showcase.layout !== FREE_LAYOUT) throw new ShowcaseError("INVALID");
    if (input.version !== showcase.version) throw new ShowcaseError("STALE", { version: showcase.version });
    const cardIds = input.composition.nodes.flatMap((n) => (n.kind === "card" ? [n.cardId] : []));
    const copyOf = await pickCopies(tx, userId, [...new Set(cardIds)]);

    const cardCount = await tx.showcaseItem.count({ where: { showcaseId: showcase.id } });
    const stored = await readOrnaments(tx, showcase.id);
    // Un id d'ornement repris sous un autre genre désigne un nouvel ornement : son texte se revalide en entier
    const sentKind = new Map(input.composition.nodes.flatMap((n) => (n.kind === "ornament" && n.id !== undefined ? [[n.id, n.ornament] as const] : [])));
    const existing = new Map(stored.filter((o) => (sentKind.get(o.id) ?? o.kind) === o.kind).map((o) => [o.id, { style: o.style, text: o.text }]));
    const rules = acquiredLimits(limits, { format: showcase.format, cards: cardCount, ornaments: stored.length });
    const checked = validateComposition(input.composition, rules, existing);
    if (!checked.ok) throw new ShowcaseError(compositionErrorCode(checked.error), checked.index === undefined ? {} : { index: checked.index });

    const composition = await writeComposition(tx, showcase.id, checked.rows, copyOf, {
      stored: new Map(stored.filter((o) => existing.has(o.id)).map((o) => [o.id, o])),
      textChanged: checked.textChanged,
      now,
    });
    const version = await bumpVersion(tx, showcase.id, checked.rows.format !== showcase.format ? { format: checked.rows.format } : {});
    return { version, composition };
  });
}

/** Règles d'un passage en libre ou d'un changement de format : formats proposés (réglage showcase.free.formats). */
export type FormatRules = { formats: readonly string[] };

/** Changement de format d'une vitrine libre déjà verrouillée : même composition réajustée (refitFormat). */
async function refitTx(tx: Tx, userId: string, showcase: OwnedShowcase, format: FreeFormat, rules: FormatRules): Promise<FreeWrite> {
  if (format === showcase.format) return currentFree(tx, userId, showcase);
  if (!rules.formats.includes(format)) throw new ShowcaseError("FORMAT_LOCKED");
  const state = await readFreeState(tx, userId, showcase);
  let composition = refitFormat(state.composition, format);
  // Filet : une carte sans géométrie (refusée par le déclencheur) est placée au-dessus des autres
  if (state.missing.length > 0) composition = appendCards(composition, state.missing, defaultMount(showcase.theme, false), seedOf(showcase.id));
  const written = await writeComposition(tx, showcase.id, toRows(composition), state.copyOf, keepAll(state.ornaments));
  return { version: await bumpVersion(tx, showcase.id, { format }), composition: written };
}

/**
 * Passe une vitrine figée à la disposition libre : chaque carte reprend la place de sa case dans ce format
 * (layoutToComposition), avec la monture par défaut du décor. Disposition et format s'écrivent dans la même mise à
 * jour (CHECK de la migration), puis les cartes avec leur géométrie. Déjà libre : changement de format s'il diffère.
 */
export async function convertToFreeWith(db: PrismaClient, userId: string, showcaseId: string, format: FreeFormat, rules: FormatRules): Promise<FreeWrite> {
  return db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    const showcase = await ownedShowcase(tx, userId, showcaseId);
    if (showcase.layout === FREE_LAYOUT) return refitTx(tx, userId, showcase, format, rules);
    if (!rules.formats.includes(format)) throw new ShowcaseError("FORMAT_LOCKED");
    const layout: ShowcaseLayoutId = showcase.layout;
    const items = await readItems(tx, userId, showcase.id);
    // Toutes les cases (une carte au-delà de la capacité, invisible jusque-là, est placée au-dessus)
    const size = Math.max(layoutCapacity(layout), ...items.map((i) => i.position));
    const slots: (string | null)[] = Array.from({ length: Math.min(size, MAX_SHOWCASE_CARDS) }, () => null);
    for (const i of items) if (i.position >= 1 && i.position <= slots.length) slots[i.position - 1] = i.cardId;
    const composition = layoutToComposition(layout, format, slots, showcase.theme, seedOf(showcase.id));
    const version = await bumpVersion(tx, showcase.id, { layout: FREE_LAYOUT, format });
    const written = await writeComposition(tx, showcase.id, toRows(composition), new Map(items.map((i) => [i.cardId, i.userCardId])), keepAll([]));
    return { version, composition: written };
  });
}

/**
 * Passe une vitrine libre à une disposition figée. Destructif (géométrie, montures et ornements effacés) : refusé
 * sans `confirm: true` (CONFIRM). Les ornements partent, la disposition s'écrit avant les cartes (le déclencheur
 * refuse une carte sans géométrie dans une vitrine libre), puis les cartes sont reposées sans géométrie dans l'ordre
 * d'importance, la plus grande en vedette, et ramenées à la capacité de la disposition. Une vitrine déjà figée change
 * simplement de disposition.
 */
export async function convertToFixedWith(
  db: PrismaClient,
  userId: string,
  showcaseId: string,
  input: { layout: ShowcaseLayoutId; confirm: boolean },
): Promise<ShowcaseWrite> {
  if (input.confirm !== true) throw new ShowcaseError("CONFIRM");
  return db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    const showcase = await ownedShowcase(tx, userId, showcaseId);
    if (showcase.layout !== FREE_LAYOUT) {
      const slots = await refitFixedLayout(tx, userId, showcase.id, input.layout);
      return { slots, version: await bumpVersion(tx, showcase.id, { layout: input.layout }) };
    }
    const items = await readItems(tx, userId, showcase.id);
    await tx.showcaseOrnament.deleteMany({ where: { showcaseId: showcase.id } });
    const version = await bumpVersion(tx, showcase.id, { layout: input.layout, format: null });
    const slots = fitToCapacity(itemsByImportance(items), layoutCapacity(input.layout));
    await writeSlotRows(tx, showcase.id, slots, new Map(items.map((i) => [i.cardId, i.userCardId])));
    return { slots, version };
  });
}

/** Change le format d'une vitrine libre (composition réajustée, refitFormat) ; INVALID pour une vitrine figée. */
export async function setFormatWith(db: PrismaClient, userId: string, showcaseId: string, format: FreeFormat, rules: FormatRules): Promise<FreeWrite> {
  return db.$transaction(async (tx) => {
    await lockOwner(tx, userId);
    const showcase = await ownedShowcase(tx, userId, showcaseId);
    if (showcase.layout !== FREE_LAYOUT) throw new ShowcaseError("INVALID");
    return refitTx(tx, userId, showcase, format, rules);
  });
}
