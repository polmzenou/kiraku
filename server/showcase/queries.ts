import "server-only";
import { cache } from "react";
import type { Prisma } from "@/generated/prisma/client";
import { seriesTitle } from "@/lib/catalog/display";
import type { Rarity } from "@/lib/catalog/rarity";
import type { ShowcaseCard } from "@/lib/collection/view";
import { fudaCopyOf } from "@/lib/prestige/printing";
import type { FreeOptions, FreeShowcaseCard, FreeShowcaseOrnament, FreeThumb, FreeThumbNode, ShowcaseContent } from "@/lib/showcase/content";
import type { FreeFormat } from "@/lib/showcase/free/formats";
import { DEFAULT_MOUNT, isMountId, isOrnamentKind } from "@/lib/showcase/free/ornaments";
import { FREE_LAYOUT, layoutCapacity, type LayoutChoice } from "@/lib/showcase/layouts";
import { spoilerKeyOf } from "@/lib/spoiler";
import { prisma } from "../db";
import { getPrintingSeals } from "../prestige/rules";
import { getSetting } from "../settings";
import { storedFormat, storedLayout } from "./core";

// Lectures des vitrines. Chaque carte affichée doit appartenir au propriétaire de la vitrine : un
// exemplaire qui a changé de main pendant une bascule de version n'y apparaît jamais.

export type ShowcaseSummary = {
  id: string;
  name: string | null;
  /** Une des 16 dispositions figées, ou la disposition libre. */
  layout: LayoutChoice;
  /** Format de la toile d'une vitrine libre, null pour une vitrine figée. */
  format: FreeFormat | null;
  /** Thème enregistré (à passer par effectiveTheme avant l'affichage). */
  theme: string;
  sortOrder: number;
  /** Cartes en vitrine. */
  count: number;
  /** Fresque mise en avant (mini-navigation « Cartes · Fresque ») et vue ouverte d'abord. */
  frescoId: string | null;
  frescoFirst: boolean;
  /** Vignette d'une vitrine libre (cartes et ornements dans l'ordre des plans), null pour une vitrine figée. */
  thumb: FreeThumb | null;
};

/**
 * Vitrines d'un joueur, dans leur ordre (la première est à l'honneur). Une fois par requête : la page d'une vitrine
 * les lit pour ses métadonnées puis pour son rendu.
 */
export const listShowcases = cache(async (ownerId: string): Promise<ShowcaseSummary[]> => {
  const rows = await prisma.showcase.findMany({
    where: { userId: ownerId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      layout: true,
      format: true,
      theme: true,
      sortOrder: true,
      frescoId: true,
      frescoFirst: true,
      // Cases de ces vitrines seulement (clé showcaseId, position) : un `_count` agrégeait les cartes en vitrine de
      // tous les joueurs à chaque vue d'un profil. Géométrie : vignette d'une vitrine libre (nulle sinon)
      items: { where: { userCard: { ownerId } }, select: { position: true, x: true, y: true, w: true, rot: true, z: true } },
      ornaments: { select: { kind: true, style: true, x: true, y: true, w: true, rot: true, z: true } },
    },
  });
  return rows.map((r) => {
    const layout = storedLayout(r.layout);
    const format = layout === FREE_LAYOUT ? storedFormat(r.format) : null;
    return {
      id: r.id,
      name: r.name,
      layout,
      format,
      theme: r.theme,
      sortOrder: r.sortOrder,
      count: r.items.length,
      frescoId: r.frescoId,
      frescoFirst: r.frescoFirst,
      thumb: format ? freeThumb(format, r.items, r.ornaments) : null,
    };
  });
});

type ThumbItem = { x: number | null; y: number | null; w: number | null; rot: number | null; z: number | null };
type ThumbOrnament = { kind: string; style: string; x: number; y: number; w: number; rot: number; z: number };

/** Vignette d'une vitrine libre : nœuds dans l'ordre des plans (à z égal, cartes d'abord). */
function freeThumb(format: FreeFormat, items: readonly ThumbItem[], ornaments: readonly ThumbOrnament[]): FreeThumb {
  const ranked: { z: number; order: number; node: FreeThumbNode }[] = [];
  for (const i of items) {
    if (i.x === null || i.y === null || i.w === null || i.rot === null || i.z === null) continue;
    ranked.push({ z: i.z, order: 0, node: { kind: "card", x: i.x, y: i.y, w: i.w, rot: i.rot } });
  }
  for (const o of ornaments) {
    if (isOrnamentKind(o.kind)) ranked.push({ z: o.z, order: 1, node: { kind: "ornament", ornament: o.kind, style: o.style, x: o.x, y: o.y, w: o.w, rot: o.rot } });
  }
  ranked.sort((a, b) => a.z - b.z || a.order - b.order);
  return { format, nodes: ranked.map((r) => r.node) };
}

const cardSelect = {
  // Exemplaire exposé : une héritière ou une gravée garde ses marques en vitrine
  heritage: true,
  printing: true,
  serial: true,
  edition: { select: { size: true } },
  card: {
    select: {
      id: true,
      publicId: true,
      appearance: true,
      name: true,
      nameNative: true,
      formName: true,
      imageUrl: true,
      rank: true,
      rarity: true,
      power: true,
      ki: true,
      spoiler: true,
      seriesId: true,
      series: { select: { titleRomaji: true, titleEnglish: true, universeId: true } },
    },
  },
} as const satisfies Prisma.UserCardSelect;

type ShownCopy = Prisma.UserCardGetPayload<{ select: typeof cardSelect }>;

function showcaseCard(position: number, copy: ShownCopy, locale: string, seals: Record<string, string>): ShowcaseCard {
  const c = copy.card;
  const { heritage, printing, serial, edition } = copy;
  return {
    position,
    cardId: c.id,
    anilistId: c.publicId,
    name: c.name,
    nameNative: c.nameNative,
    formName: c.formName,
    imageUrl: c.imageUrl,
    appearance: c.appearance,
    rank: c.rank,
    rarity: c.rarity as Rarity,
    power: c.power,
    ki: c.ki,
    spoiler: c.spoiler,
    spoilerKey: c.spoiler ? spoilerKeyOf({ id: c.seriesId, universeId: c.series.universeId }) : null,
    series: seriesTitle(c.series, locale),
    copy: fudaCopyOf({ heritage, printing, serial, size: edition?.size ?? null }, seals),
  };
}

/**
 * Vitrine libre proposée au propriétaire (création, passage en libre, compositeur) ; null tant qu'elle est coupée.
 * `isGuest` : compte invité du propriétaire (étiquettes réservées aux comptes inscrits si l'admin le veut). La liste
 * des mots bloqués n'est jamais envoyée : le serveur la vérifie à l'enregistrement (TEXT_BLOCKED).
 */
export async function freeShowcaseOptions(isGuest: boolean): Promise<FreeOptions | null> {
  const [enabled, formats, maxCards, maxOrnaments, ornaments, textEnabled, maxLength, registeredOnly] = await Promise.all([
    getSetting("showcase.free.enabled"),
    getSetting("showcase.free.formats"),
    getSetting("showcase.free.maxCards"),
    getSetting("showcase.free.maxOrnaments"),
    getSetting("showcase.free.ornaments"),
    getSetting("showcase.free.text.enabled"),
    getSetting("showcase.free.text.maxLength"),
    getSetting("showcase.free.text.registeredOnly"),
  ]);
  if (!enabled) return null;
  return {
    formats: [...formats],
    maxCards,
    maxOrnaments,
    ornaments: { ...ornaments },
    text: { enabled: textEnabled, maxLength, allowed: !registeredOnly || !isGuest },
  };
}

/**
 * Contenu d'une vitrine (null si elle n'existe pas ou n'est pas à `ownerId`) : ses cases, sur la capacité de sa
 * disposition figée, ou sa composition libre (cartes par ordre d'importance, avec leur géométrie et leur monture ;
 * ornements dans l'ordre des plans). Les étiquettes de texte sont retirées quand l'admin les a coupées
 * (showcase.free.text.enabled) ; `revealText` les garde (compositeur du propriétaire, qui doit pouvoir les réenregistrer
 * telles quelles). Une fois par requête et par vitrine.
 */
export const getShowcaseContent = cache(async (showcaseId: string, ownerId: string, locale: string, revealText = false): Promise<ShowcaseContent | null> => {
  const row = await prisma.showcase.findFirst({
    where: { id: showcaseId, userId: ownerId },
    select: {
      layout: true,
      format: true,
      version: true,
      items: {
        where: { userCard: { ownerId } },
        orderBy: { position: "asc" },
        select: { position: true, x: true, y: true, w: true, rot: true, z: true, mount: true, userCard: { select: cardSelect } },
      },
      ornaments: {
        orderBy: [{ z: "asc" }, { id: "asc" }],
        select: { id: true, kind: true, style: true, text: true, x: true, y: true, w: true, rot: true, z: true, flip: true },
      },
    },
  });
  if (!row) return null;
  const seals = await getPrintingSeals();
  const layout = storedLayout(row.layout);
  if (layout !== FREE_LAYOUT) {
    const capacity = layoutCapacity(layout);
    const cards: (ShowcaseCard | null)[] = Array.from({ length: capacity }, () => null);
    for (const item of row.items) if (item.position >= 1 && item.position <= capacity) cards[item.position - 1] = showcaseCard(item.position, item.userCard, locale, seals);
    return { kind: "slots", layout, version: row.version, cards };
  }
  const showText = revealText || (await getSetting("showcase.free.text.enabled"));
  // Une carte sans géométrie (refusée par le déclencheur) ne se montre pas ; positions renumérotées sans trou
  // (une carte partie au Marché en laisse un)
  const cards: FreeShowcaseCard[] = row.items.flatMap((item) => {
    const { x, y, w, rot, z } = item;
    if (x === null || y === null || w === null || rot === null || z === null) return [];
    return [{ ...showcaseCard(item.position, item.userCard, locale, seals), x, y, w, rot, z, mount: isMountId(item.mount) ? item.mount : DEFAULT_MOUNT }];
  });
  cards.forEach((c, i) => (c.position = i + 1));
  const ornaments: FreeShowcaseOrnament[] = row.ornaments.flatMap((o) => (isOrnamentKind(o.kind) && (showText || o.kind !== "TEXT") ? [{ ...o, kind: o.kind }] : []));
  return { kind: "free", format: storedFormat(row.format), version: row.version, cards, ornaments };
});
