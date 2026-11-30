"use server";

import { getLocale } from "next-intl/server";
import { refresh } from "next/cache";
import { z } from "@/lib/zod";
import { rarityKeySchema } from "@/lib/catalog/definitions";
import { referencedSeries } from "@/lib/profile/conditions";
import type { ShowcaseCard } from "@/lib/collection/view";
import type { ShowcaseContent } from "@/lib/showcase/content";
import { FREE_FORMATS, type FreeFormat } from "@/lib/showcase/free/formats";
import { cardsOf, importanceOrder, type Composition } from "@/lib/showcase/free/model";
import { saveCompositionInputSchema, type CompositionLimits } from "@/lib/showcase/free/schema";
import { FREE_LAYOUT, LAYOUT_IDS, layoutCapacity, MAX_SHOWCASE_CARDS } from "@/lib/showcase/layouts";
import { cleanShowcaseName, SHOWCASE_NAME_MAX } from "@/lib/showcase/name";
import type { ShowcaseSlots } from "@/lib/showcase/slots";
import { THEME_IDS, type ShowcaseThemeId, type ThemeChoice } from "@/lib/showcase/theme-registry";
import { themeChoice, themeChoices, themeConditions, themeConfig } from "@/lib/showcase/themes";
import { prisma } from "../db";
import { getProfileStats } from "../profile/progress";
import { rateLimit } from "../ratelimit";
import { getSetting } from "../settings";
import { autofillCards } from "../showcase/autofill";
import {
  addShowcaseCardsWith,
  createShowcaseWith,
  deleteShowcaseWith,
  removeShowcaseCardWith,
  reorderShowcasesWith,
  setShowcaseCardsWith,
  setShowcaseFrescoWith,
  ShowcaseError,
  storedLayout,
  updateShowcaseWith,
  type ShowcaseWrite,
} from "../showcase/core";
import { convertToFixedWith, convertToFreeWith, saveCompositionWith, setFormatWith, type FreeWrite } from "../showcase/free-core";
import { getShowcaseContent, listShowcases } from "../showcase/queries";
import { requireActiveUser } from "../user";

// Vitrines du joueur. Ordre des contrôles : session (compte actif) → Zod → rate limit → propriété,
// vérifiée sous verrou par server/showcase/core.ts (et free-core.ts pour la vitrine libre). Le client n'envoie que
// des ids et des intentions ; la géométrie d'une composition libre est entièrement revérifiée par le serveur.
// Vitrine libre derrière l'interrupteur showcase.free.enabled : coupé, on ne peut ni en créer, ni y passer, ni
// enregistrer une composition, ni changer de format, ni y ajouter des cartes ; une vitrine libre existante se lit
// toujours, et l'on peut encore en retirer des cartes, la renommer, changer son décor, la supprimer ou la repasser
// à une disposition figée (rien ne reste coincé).

export type ShowcaseActionError =
  | "NO_SESSION"
  | "INVALID"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "NOT_OWNED"
  | "NOT_FOUND"
  | "LIMIT"
  | "FULL"
  | "THEME_LOCKED"
  // Vitrine libre
  | "STALE"
  | "CONFIRM"
  | "FREE_DISABLED"
  | "FORMAT_LOCKED"
  | "ORNAMENT_LIMIT"
  | "STYLE_LOCKED"
  | "TEXT_DISABLED"
  | "TEXT_GUEST"
  | "TEXT_INVALID"
  | "TEXT_BLOCKED";

/**
 * Refus. `version` : version en base (STALE, à recharger) ; `missing` : cartes que le joueur n'a plus (NOT_OWNED,
 * enregistrement d'une composition) ; `index` : rang du nœud fautif dans la composition envoyée.
 */
type Failure = { ok: false; error: ShowcaseActionError; version?: number; missing?: string[]; index?: number };
/** Cases d'une vitrine figée, ou ses cartes par ordre d'importance (libre) ; version relevée par l'écriture. */
export type SlotsResult = { ok: true; slots: ShowcaseSlots; version: number } | Failure;
/** Composition libre enregistrée (ids des nouveaux ornements) et sa version. */
export type CompositionResult = { ok: true; version: number; composition: Composition } | Failure;

const idSchema = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const nameSchema = z.string().max(SHOWCASE_NAME_MAX * 4);
const layoutChoiceSchema = z.enum([...LAYOUT_IDS, FREE_LAYOUT]);
const formatSchema = z.enum(FREE_FORMATS);
const themeSchema = z.enum(THEME_IDS);

type Bucket = "structure" | "cards" | "compose";
// Réglages et vitrines : peu fréquents ; cartes : glisser-déposer, enregistré par lots côté client ; composition
// libre : bouton Enregistrer explicite du compositeur
const LIMITS: Record<Bucket, { key: string; limit: number }> = {
  structure: { key: "showcase", limit: 20 },
  cards: { key: "showcase-items", limit: 40 },
  compose: { key: "showcase-compose", limit: 12 },
};

async function guard<T>(input: unknown, schema: z.ZodType<T>, bucket: Bucket) {
  const user = await requireActiveUser();
  if (!user) return { error: "NO_SESSION" as const };
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { error: "INVALID" as const };
  const { key, limit } = LIMITS[bucket];
  if (!(await rateLimit(`${key}:${user.id}`, { limit, windowSeconds: 60 })).success) return { error: "RATE_LIMITED" as const };
  return { userId: user.id, isGuest: user.isGuest, data: parsed.data };
}

function failure(e: unknown): Failure {
  if (e instanceof ShowcaseError) {
    const code = e.code;
    // Joueur disparu ou banni entre la session et le verrou
    if (code === "NO_USER" || code === "BANNED") return { ok: false, error: "UNAVAILABLE" };
    const { version, missing, index } = e.detail;
    return {
      ok: false,
      error: code,
      ...(version === undefined ? {} : { version }),
      ...(missing === undefined ? {} : { missing }),
      ...(index === undefined ? {} : { index }),
    };
  }
  console.error("[vitrines] action impossible", e);
  return { ok: false, error: "UNAVAILABLE" };
}

const slotsResult = (w: ShowcaseWrite): SlotsResult => ({ ok: true, slots: w.slots, version: w.version });
const compositionResult = (w: FreeWrite): CompositionResult => ({ ok: true, version: w.version, composition: w.composition });

/** Le joueur peut-il choisir ce thème maintenant (statut réglé dans l'admin et condition remplie) ? */
async function themeAllowed(userId: string, theme: ShowcaseThemeId): Promise<boolean> {
  const setting = await getSetting("showcase.themes");
  const config = themeConfig(setting, theme);
  if (config.status !== "AVAILABLE") return false;
  if (config.condition.type === "ALWAYS") return true;
  const stats = await getProfileStats(userId, referencedSeries([config.condition]));
  return themeChoice(theme, setting, stats)?.state === "available";
}

/** Vitrine libre ouverte (interrupteur) et format proposé ; un refus, ou null. */
async function freeRefusal(format: FreeFormat | undefined): Promise<"FREE_DISABLED" | "FORMAT_LOCKED" | null> {
  if (!(await getSetting("showcase.free.enabled"))) return "FREE_DISABLED";
  if (format !== undefined && !(await getSetting("showcase.free.formats")).includes(format)) return "FORMAT_LOCKED";
  return null;
}

/** Règles d'une composition libre lues dans les réglages ; étiquettes réservées aux comptes inscrits si l'admin le veut. */
async function compositionLimits(isGuest: boolean): Promise<CompositionLimits> {
  const [formats, maxCards, maxOrnaments, textEnabled, maxLength, registeredOnly, blockedWords, ornaments] = await Promise.all([
    getSetting("showcase.free.formats"),
    getSetting("showcase.free.maxCards"),
    getSetting("showcase.free.maxOrnaments"),
    getSetting("showcase.free.text.enabled"),
    getSetting("showcase.free.text.maxLength"),
    getSetting("showcase.free.text.registeredOnly"),
    getSetting("showcase.free.blockedWords"),
    getSetting("showcase.free.ornaments"),
  ]);
  return { formats, maxCards, maxOrnaments, text: { enabled: textEnabled, maxLength, allowed: !registeredOnly || !isGuest }, blockedWords, ornaments };
}

/** Cartes d'une vitrine libre « remplie » : autant qu'il en faut pour qu'elle compte pleine, sans dépasser le plafond. */
async function freeFillTarget(): Promise<number> {
  const [fullAt, maxCards] = await Promise.all([getSetting("showcase.free.fullAt"), getSetting("showcase.free.maxCards")]);
  return Math.min(fullAt, maxCards);
}

// --- Vitrines ---

const createSchema = z
  .object({
    name: nameSchema,
    layout: layoutChoiceSchema,
    // Format de la toile : obligatoire pour la disposition libre, refusé sinon
    format: formatSchema.optional(),
    theme: themeSchema,
    autofill: z.object({ series: idSchema.nullable(), minRarity: rarityKeySchema.nullable() }).strict().nullable(),
  })
  .strict();

/**
 * Nouvelle vitrine, à la suite des autres, éventuellement remplie avec les meilleures cartes. Vitrine libre : format
 * proposé, et un remplissage qui la rend « pleine » (showcase.free.fullAt), cartes placées automatiquement.
 */
export async function createShowcaseAction(input: unknown): Promise<{ ok: true; id: string } | Failure> {
  const g = await guard(input, createSchema, "structure");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  const { layout, format, theme, autofill } = g.data;
  const name = cleanShowcaseName(g.data.name);
  if (name === undefined) return { ok: false, error: "INVALID" };
  if ((layout === FREE_LAYOUT) !== (format !== undefined)) return { ok: false, error: "INVALID" };
  if (layout === FREE_LAYOUT) {
    const refusal = await freeRefusal(format);
    if (refusal) return { ok: false, error: refusal };
  }
  if (!(await themeAllowed(g.userId, theme))) return { ok: false, error: "THEME_LOCKED" };
  try {
    const capacity = layout === FREE_LAYOUT ? await freeFillTarget() : layoutCapacity(layout);
    const cards = autofill ? await autofillCards(g.userId, capacity, autofill) : undefined;
    const id = await createShowcaseWith(prisma, g.userId, { name, layout, theme, ...(format ? { format } : {}), cards }, await getSetting("showcase.maxPerPlayer"));
    refresh();
    return { ok: true, id };
  } catch (e) {
    return failure(e);
  }
}

const updateSchema = z
  .object({
    showcaseId: idSchema,
    name: nameSchema.optional(),
    layout: layoutChoiceSchema.optional(),
    theme: themeSchema.optional(),
    // Vitrine libre : format de la toile (passage en libre, changement de format)
    format: formatSchema.optional(),
    // Passage d'une vitrine libre à une disposition figée : efface la composition, confirmé par le joueur
    confirm: z.literal(true).optional(),
  })
  .strict()
  // Disposition libre : avec son format ; un format seul : celui d'une vitrine libre ; la confirmation : vers une
  // disposition figée. Un passage s'envoie seul (nom et thème à part) : une seule écriture, sans demi-mesure
  .refine((d) => (d.layout === FREE_LAYOUT) === (d.format !== undefined) || (d.layout === undefined && d.format !== undefined))
  .refine((d) => d.confirm === undefined || (d.layout !== undefined && d.layout !== FREE_LAYOUT))
  .refine((d) => (d.format === undefined && d.confirm === undefined) || (d.name === undefined && d.theme === undefined));

/**
 * Nom, disposition ou thème d'une vitrine. Renvoie ses cases (resserrées si la disposition rétrécit). Disposition
 * libre : `layout: "FREE"` et un format la convertit (ou change son format) ; une disposition figée demande
 * `confirm: true` pour une vitrine libre (CONFIRM sinon) ; un format seul réajuste une vitrine libre.
 */
export async function updateShowcaseAction(input: unknown): Promise<SlotsResult> {
  const g = await guard(input, updateSchema, "structure");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  const { showcaseId, layout, theme, format, confirm } = g.data;
  const name = g.data.name === undefined ? undefined : cleanShowcaseName(g.data.name);
  if (g.data.name !== undefined && name === undefined) return { ok: false, error: "INVALID" };
  try {
    if (layout === FREE_LAYOUT || format !== undefined) {
      if (format === undefined) return { ok: false, error: "INVALID" };
      const refusal = await freeRefusal(format);
      if (refusal) return { ok: false, error: refusal };
      const formats = await getSetting("showcase.free.formats");
      const write = layout === FREE_LAYOUT ? await convertToFreeWith(prisma, g.userId, showcaseId, format, { formats }) : await setFormatWith(prisma, g.userId, showcaseId, format, { formats });
      refresh();
      return { ok: true, slots: importanceSlots(write.composition), version: write.version };
    }
    if (confirm && layout !== undefined) {
      const write = await convertToFixedWith(prisma, g.userId, showcaseId, { layout, confirm });
      refresh();
      return slotsResult(write);
    }
    if (theme !== undefined) {
      // Le thème déjà posé reste acquis : la condition ne se revérifie que pour en choisir un autre
      const current = await prisma.showcase.findFirst({ where: { id: showcaseId, userId: g.userId }, select: { theme: true } });
      if (!current) return { ok: false, error: "NOT_FOUND" };
      if (current.theme !== theme && !(await themeAllowed(g.userId, theme))) return { ok: false, error: "THEME_LOCKED" };
    }
    const write = await updateShowcaseWith(prisma, g.userId, showcaseId, { name, layout, theme });
    refresh();
    return slotsResult(write);
  } catch (e) {
    return failure(e);
  }
}

/** Cartes d'une composition libre par ordre d'importance (ce que renvoie une écriture à la place des cases). */
function importanceSlots(composition: Composition): ShowcaseSlots {
  return importanceOrder(cardsOf(composition)).map((c) => c.cardId);
}

const convertSchema = z.object({ showcaseId: idSchema, format: formatSchema }).strict();

/**
 * Passe une vitrine figée à la disposition libre dans ce format (cartes à la place de leur case, montures par défaut
 * du décor) ; déjà libre, change son format. Renvoie la composition et sa version : le compositeur part de là.
 */
export async function convertShowcaseToFreeAction(input: unknown): Promise<CompositionResult> {
  const g = await guard(input, convertSchema, "structure");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  const refusal = await freeRefusal(g.data.format);
  if (refusal) return { ok: false, error: refusal };
  try {
    const write = await convertToFreeWith(prisma, g.userId, g.data.showcaseId, g.data.format, { formats: await getSetting("showcase.free.formats") });
    refresh();
    return compositionResult(write);
  } catch (e) {
    return failure(e);
  }
}

/** Change le format d'une vitrine libre (même composition réajustée) ; renvoie la composition et sa version. */
export async function setShowcaseFormatAction(input: unknown): Promise<CompositionResult> {
  const g = await guard(input, convertSchema, "structure");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  const refusal = await freeRefusal(g.data.format);
  if (refusal) return { ok: false, error: refusal };
  try {
    const write = await setFormatWith(prisma, g.userId, g.data.showcaseId, g.data.format, { formats: await getSetting("showcase.free.formats") });
    refresh();
    return compositionResult(write);
  } catch (e) {
    return failure(e);
  }
}

/**
 * Enregistre la composition d'une vitrine libre (bouton Enregistrer du compositeur). Le serveur revérifie tout :
 * version (STALE avec la version en base), cartes encore possédées (NOT_OWNED avec la liste), format proposé,
 * plafonds, styles disponibles, étiquettes (ouvertes, comptes inscrits, longueur, caractères, mots bloqués).
 */
export async function saveShowcaseCompositionAction(input: unknown): Promise<CompositionResult> {
  const g = await guard(input, saveCompositionInputSchema, "compose");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  if (!(await getSetting("showcase.free.enabled"))) return { ok: false, error: "FREE_DISABLED" };
  try {
    const write = await saveCompositionWith(prisma, g.userId, g.data, await compositionLimits(g.isGuest));
    refresh();
    return compositionResult(write);
  } catch (e) {
    return failure(e);
  }
}

const frescoSchema = z.object({ showcaseId: idSchema, frescoId: idSchema.nullable(), first: z.boolean() }).strict();

/** Fresque mise en avant dans la vitrine (mini-navigation « Cartes · Fresque »), ou aucune. */
export async function setShowcaseFrescoAction(input: unknown): Promise<{ ok: true } | Failure> {
  const g = await guard(input, frescoSchema, "structure");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  try {
    await setShowcaseFrescoWith(prisma, g.userId, g.data);
    refresh();
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

const deleteSchema = z.object({ showcaseId: idSchema }).strict();

export async function deleteShowcaseAction(input: unknown): Promise<{ ok: true } | Failure> {
  const g = await guard(input, deleteSchema, "structure");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  try {
    await deleteShowcaseWith(prisma, g.userId, g.data.showcaseId);
    refresh();
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

const reorderSchema = z.object({ ids: z.array(idSchema).min(1).max(20) }).strict();

/** Nouvel ordre des vitrines ; la première passe à l'honneur sur le profil. */
export async function reorderShowcasesAction(input: unknown): Promise<{ ok: true } | Failure> {
  const g = await guard(input, reorderSchema, "structure");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  try {
    await reorderShowcasesWith(prisma, g.userId, g.data.ids);
    refresh();
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

// --- Cartes d'une vitrine ---

const cardIdSchema = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const setCardsSchema = z.object({ showcaseId: idSchema, slots: z.array(cardIdSchema.nullable()).max(MAX_SHOWCASE_CARDS) }).strict();
const addCardsSchema = z.object({ showcaseId: idSchema, cardIds: z.array(cardIdSchema).min(1).max(MAX_SHOWCASE_CARDS) }).strict();
const cardSchema = z.object({ showcaseId: idSchema, cardId: cardIdSchema }).strict();

/** Remplace toutes les cartes d'une vitrine figée (ordre après un glisser-déposer, carte choisie pour une case). */
export async function setShowcaseCardsAction(input: unknown): Promise<SlotsResult> {
  const g = await guard(input, setCardsSchema, "cards");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  try {
    const write = await setShowcaseCardsWith(prisma, g.userId, g.data.showcaseId, g.data.slots);
    refresh();
    return slotsResult(write);
  } catch (e) {
    return failure(e);
  }
}

/** Ajoute des cartes : premières cases libres (figée), ou placées au-dessus des autres (libre). */
export async function addShowcaseCardsAction(input: unknown): Promise<SlotsResult> {
  const g = await guard(input, addCardsSchema, "cards");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  const layout = await showcaseLayout(g.data.showcaseId, g.userId);
  if (layout === FREE_LAYOUT && !(await getSetting("showcase.free.enabled"))) return { ok: false, error: "FREE_DISABLED" };
  try {
    const write = await addShowcaseCardsWith(prisma, g.userId, g.data.showcaseId, g.data.cardIds, await getSetting("showcase.free.maxCards"));
    refresh();
    return slotsResult(write);
  } catch (e) {
    return failure(e);
  }
}

/** Disposition d'une vitrine du joueur (lecture hors verrou, pour l'interrupteur ; le cœur revérifie tout). */
async function showcaseLayout(showcaseId: string, userId: string) {
  const row = await prisma.showcase.findFirst({ where: { id: showcaseId, userId }, select: { layout: true } });
  return row ? storedLayout(row.layout) : null;
}

export async function removeShowcaseCardAction(input: unknown): Promise<SlotsResult> {
  const g = await guard(input, cardSchema, "cards");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  try {
    const write = await removeShowcaseCardWith(prisma, g.userId, g.data.showcaseId, g.data.cardId);
    refresh();
    return slotsResult(write);
  } catch (e) {
    return failure(e);
  }
}

const fillSchema = z.object({ showcaseId: idSchema, minRarity: rarityKeySchema.nullable() }).strict();

/**
 * « Remplir » : les cases libres reçoivent les meilleures cartes du joueur qui n'y sont pas encore. Vitrine libre :
 * jusqu'à ce qu'elle compte « pleine » (showcase.free.fullAt), les cartes placées automatiquement au-dessus des autres,
 * comme le remplissage d'une vitrine libre neuve ; au-delà, le joueur ajoute lui-même ses cartes (un remplissage
 * jusqu'au plafond tasserait vingt petites cartes). Renvoie le contenu de la vitrine (le client n'a pas les données
 * des cartes ajoutées) : ses cases, ou ses cartes par ordre d'importance, et le contenu complet.
 */
export async function fillShowcaseAction(
  input: unknown,
): Promise<{ ok: true; added: number; cards: (ShowcaseCard | null)[]; content: ShowcaseContent } | Failure> {
  const g = await guard(input, fillSchema, "cards");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  const showcase = await prisma.showcase.findFirst({
    where: { id: g.data.showcaseId, userId: g.userId },
    select: { layout: true, items: { where: { userCard: { ownerId: g.userId } }, select: { userCard: { select: { cardId: true } } } } },
  });
  if (!showcase) return { ok: false, error: "NOT_FOUND" };
  const layout = storedLayout(showcase.layout);
  if (layout === FREE_LAYOUT && !(await getSetting("showcase.free.enabled"))) return { ok: false, error: "FREE_DISABLED" };
  const capacity = layout === FREE_LAYOUT ? await freeFillTarget() : layoutCapacity(layout);
  const present = new Set(showcase.items.map((i) => i.userCard.cardId));
  const free = capacity - present.size;
  try {
    const best = await autofillCards(g.userId, capacity + present.size, { series: null, minRarity: g.data.minRarity });
    const picked = best.filter((id): id is string => id !== null && !present.has(id)).slice(0, Math.max(0, free));
    if (picked.length > 0) await addShowcaseCardsWith(prisma, g.userId, g.data.showcaseId, picked, await getSetting("showcase.free.maxCards"));
    const content = await getShowcaseContent(g.data.showcaseId, g.userId, await getLocale());
    if (!content) return { ok: false, error: "NOT_FOUND" };
    if (picked.length > 0) refresh();
    return { ok: true, added: picked.length, cards: content.cards, content };
  } catch (e) {
    return failure(e);
  }
}

/**
 * Vitrine proposée sur la fiche d'une carte. `capacity` : cases de la disposition, ou plafond de cartes d'une vitrine
 * libre ; `locked` : vitrine libre alors que l'interrupteur est coupé (on peut en retirer la carte, pas l'y ajouter).
 */
export type CardShowcaseOption = { id: string; name: string | null; count: number; capacity: number; hasCard: boolean; locked: boolean };

const cardOnlySchema = z.object({ cardId: cardIdSchema }).strict();

/** Vitrines du joueur pour la fiche d'une carte : celles qui la contiennent, et la place restante. */
export async function showcasesForCardAction(input: unknown): Promise<{ ok: true; showcases: CardShowcaseOption[] } | Failure> {
  const g = await guard(input, cardOnlySchema, "cards");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  const [summaries, containing, freeOn, maxCards] = await Promise.all([
    listShowcases(g.userId),
    prisma.showcaseItem.findMany({
      where: { showcase: { userId: g.userId }, userCard: { ownerId: g.userId, cardId: g.data.cardId } },
      select: { showcaseId: true },
    }),
    getSetting("showcase.free.enabled"),
    getSetting("showcase.free.maxCards"),
  ]);
  const has = new Set(containing.map((c) => c.showcaseId));
  return {
    ok: true,
    showcases: summaries.map((s) => ({
      id: s.id,
      name: s.name,
      count: s.count,
      // Vitrine libre : le plafond réglé, jamais sous ce qu'elle contient déjà (limite acquise)
      capacity: s.layout === FREE_LAYOUT ? Math.max(maxCards, s.count) : layoutCapacity(s.layout),
      hasCard: has.has(s.id),
      locked: s.layout === FREE_LAYOUT && !freeOn,
    })),
  };
}

const noInputSchema = z.object({}).strict();

/** Thèmes proposés au joueur (création, mode édition) : disponibles, verrouillés avec leur progression, bientôt. */
export async function myThemeChoicesAction(input: unknown): Promise<{ ok: true; themes: ThemeChoice[] } | Failure> {
  const g = await guard(input, noInputSchema, "cards");
  if ("error" in g) return { ok: false, error: g.error ?? "INVALID" };
  const setting = await getSetting("showcase.themes");
  const stats = await getProfileStats(g.userId, referencedSeries(themeConditions(setting)));
  return { ok: true, themes: themeChoices(setting, stats) };
}
