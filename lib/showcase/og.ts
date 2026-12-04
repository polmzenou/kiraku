// Image de partage d'une vitrine (1200 × 630) : la scène à dessiner, sans base ni React. Vitrines libres et figées
// passent par le même moteur : une disposition figée est convertie en géométrie libre au format 16:9 (ses zones
// d'ordinateur, avec les montures par défaut de son décor), comme le fait le passage en libre. Les nœuds sont rangés
// dans l'ordre des plans (le premier au fond) ; seuls les 12 plus grandes cartes non spoil reçoivent leur illustration.
// L'empreinte (sceneKeyInput) couvre tout ce qui se voit : le marché et les autres cœurs retirent des cartes sans
// toucher à Showcase.version, et le retrait d'une étiquette par l'équipe change le texte des ornements.
import { ogText } from "../og/text";
import { FORMAT_DEFS, formatRatio, type FreeFormat } from "./free/formats";
import { compositionKey, importanceOrder, type Composition, type FreeNode } from "./free/model";
import { isSealKanji, styleOfKind, themeMount, type MountId, type OrnamentKind } from "./free/ornaments";
import { layoutToComposition } from "./free/templates";
import type { ShowcaseLayoutId } from "./layouts";
import type { ShowcaseThemeId } from "./theme-registry";

/** Taille de l'image (lib/seo/open-graph.ts : OG_IMAGE_SIZE). */
export const OG_SHOWCASE_SIZE = { width: 1200, height: 630 } as const;
/** Cartes dont l'illustration est chargée (les plus grandes) : les autres montrent le papier et le sceau de leur rareté. */
export const OG_ILLUSTRATED_CARDS = 12;
/** Format d'une vitrine figée dans l'image : celui de la scène sur ordinateur. */
export const OG_FIXED_FORMAT: FreeFormat = "16x9";
/** À relever quand le dessin change sans que l'adresse change (sinon OG_IMAGE_VERSION de lib/seo/open-graph.ts). */
const SCENE_VERSION = 1;

/** Ce que l'image montre d'une carte (lu en base, déjà traduit). */
export type OgCardInfo = {
  cardId: string;
  name: string;
  rarity: string;
  /** Couleur du cadre (rareté sans matière dédiée). */
  frame: string;
  /** Teinte Gold de l'illustration. */
  gold: boolean;
  /** Orientation de la fuda (cadrage de l'éditeur du catalogue) : miroir, rotation en degrés. Absents : aucune. */
  mirror?: boolean;
  rotate?: number;
  /** Carte spoil : montrée de dos, jamais son illustration. */
  spoiler: boolean;
  imageUrl: string | null;
};

type Geometry = { x: number; y: number; w: number; rot: number };

export type OgSceneCard = Geometry & OgCardInfo & { kind: "card"; mount: MountId; illustrated: boolean };
export type OgSceneOrnament = Geometry & { kind: "ornament"; ornament: OrnamentKind; style: string; text: string | null; flip: boolean };
export type OgSceneNode = OgSceneCard | OgSceneOrnament;

export type OgScene = {
  format: FreeFormat;
  /** Décor affiché (thème effectif). */
  theme: ShowcaseThemeId;
  /** Nom de la vitrine (caractères des polices de l'image seulement), null sans nom. */
  name: string | null;
  owner: string;
  /** Cartes dessinées. */
  count: number;
  /** Dans l'ordre des plans : le premier au fond. */
  nodes: OgSceneNode[];
};

/** Ornement lu en base (vitrine libre), avec son plan. */
export type OgOrnamentInput = Geometry & { kind: OrnamentKind; style: string; text: string | null; flip: boolean; z: number; id: string };
/** Carte d'une vitrine libre, avec sa géométrie, son plan et sa monture. */
export type OgFreeCardInput = OgCardInfo & Geometry & { z: number; mount: MountId };

/**
 * Ornement tel que l'image le dessine, ou null : style inconnu ou d'un autre genre, sticker sans ses images, étiquette
 * vide. Texte réduit aux caractères des polices ; un sceau garde son kanji s'il est dans la liste des sceaux.
 */
function ornamentNode(o: OgOrnamentInput): OgSceneOrnament | null {
  const style = styleOfKind(o.kind, o.style);
  if (!style || (style.kind === "STICKER" && !style.ready)) return null;
  let text: string | null = null;
  if (style.kind === "TEXT") {
    text = ogText(o.text ?? "");
    if (text === "") return null;
  } else if (style.kind === "SEAL") {
    text = o.text !== null && isSealKanji(o.text) ? o.text : null;
  }
  return { kind: "ornament", ornament: o.kind, style: o.style, text, x: o.x, y: o.y, w: o.w, rot: o.rot, flip: o.flip };
}

function cardNode(info: OgCardInfo, g: Geometry, mount: MountId): OgSceneCard {
  return { kind: "card", ...info, name: ogText(info.name), x: g.x, y: g.y, w: g.w, rot: g.rot, mount, illustrated: false };
}

/** Les OG_ILLUSTRATED_CARDS plus grandes cartes (ordre d'importance) reçoivent leur illustration, sauf les spoils. */
function markIllustrated(nodes: OgSceneNode[]): OgSceneNode[] {
  const cards = nodes.filter((n): n is OgSceneCard => n.kind === "card");
  const shown = new Set(importanceOrder(cards).slice(0, OG_ILLUSTRATED_CARDS).filter((c) => !c.spoiler && c.imageUrl).map((c) => c.cardId));
  return nodes.map((n) => (n.kind === "card" && shown.has(n.cardId) ? { ...n, illustrated: true } : n));
}

type SceneHead = { theme: ShowcaseThemeId; name: string | null; owner: string };

function scene(head: SceneHead, format: FreeFormat, nodes: OgSceneNode[]): OgScene {
  const name = head.name === null ? "" : ogText(head.name);
  return {
    format,
    theme: head.theme,
    name: name === "" ? null : name,
    owner: head.owner,
    count: nodes.filter((n) => n.kind === "card").length,
    nodes: markIllustrated(nodes),
  };
}

/** Scène d'une vitrine libre : cartes et ornements dans l'ordre des plans (à plan égal, cartes d'abord, puis par id). */
export function freeScene(head: SceneHead, format: FreeFormat, cards: readonly OgFreeCardInput[], ornaments: readonly OgOrnamentInput[]): OgScene {
  type Ranked = { z: number; order: number; tie: string; node: OgSceneNode };
  const ranked: Ranked[] = [];
  for (const c of cards) ranked.push({ z: c.z, order: 0, tie: c.cardId, node: cardNode(c, c, c.mount) });
  for (const o of ornaments) {
    const node = ornamentNode(o);
    if (node) ranked.push({ z: o.z, order: 1, tie: o.id, node });
  }
  ranked.sort((a, b) => a.z - b.z || a.order - b.order || (a.tie < b.tie ? -1 : a.tie > b.tie ? 1 : 0));
  return scene(head, format, ranked.map((r) => r.node));
}

/**
 * Scène d'une vitrine figée : ses cases (`slots[i]` = carte de la position i + 1, null = case vide) converties en
 * géométrie libre au format 16:9, avec l'habillage de son décor tel que le site le dessine (themeMount).
 */
export function fixedScene(head: SceneHead, layout: ShowcaseLayoutId, slots: readonly (OgCardInfo | null)[]): OgScene {
  const comp = layoutToComposition(layout, OG_FIXED_FORMAT, slots.map((s) => s?.cardId ?? null), {
    mountOf: (hero) => themeMount(head.theme, hero),
  });
  const info = new Map(slots.flatMap((s) => (s ? [[s.cardId, s] as const] : [])));
  const nodes = comp.nodes.flatMap((n) => (n.kind === "card" && info.has(n.cardId) ? [cardNode(info.get(n.cardId)!, n, n.mount)] : []));
  return scene(head, OG_FIXED_FORMAT, nodes);
}

/**
 * Entrée de l'empreinte de la scène (hachée par le serveur) : décor, nom, propriétaire, composition (géométrie,
 * montures, ornements avec leur style et leur texte) et ce que montre chaque carte (rareté, cadre, teinte, dos,
 * illustration). Deux scènes identiques à l'œil donnent la même chaîne.
 */
export function sceneKeyInput(scene: OgScene, backdrop: string | null): string {
  const nodes: FreeNode[] = scene.nodes.map((n) =>
    n.kind === "card"
      ? { kind: "card", cardId: n.cardId, x: n.x, y: n.y, w: n.w, rot: n.rot, mount: n.mount }
      : { kind: "ornament", ornament: n.ornament, style: n.style, ...(n.text === null ? {} : { text: n.text }), x: n.x, y: n.y, w: n.w, rot: n.rot, flip: n.flip },
  );
  const comp: Composition = { format: scene.format, nodes };
  const cards = scene.nodes.flatMap((n) =>
    n.kind === "card" ? [[n.cardId, JSON.stringify(n.name), n.rarity, n.frame, n.gold ? 1 : 0, n.mirror ? 1 : 0, n.rotate ?? 0, n.spoiler ? 1 : 0, n.illustrated ? (n.imageUrl ?? "") : "-"].join("~")] : [],
  );
  return [`og${SCENE_VERSION}`, scene.theme, backdrop ?? "-", JSON.stringify(scene.name ?? ""), scene.owner, compositionKey(comp), ...cards].join("|");
}

// --- Mise en page de l'image ---

/** Place de la toile dans l'image (px) et de la légende : à gauche (portrait, carré) ou en bas (paysage). */
export type OgCanvasRect = { x: number; y: number; width: number; height: number; caption: "side" | "bottom" };

/** Marges de l'image autour de la toile. */
const EDGE = 30;
/** Hauteur de la légende du bas (format paysage). */
const CAPTION_H = 94;
/** Marge à droite de la toile quand la légende est à gauche. */
const RIGHT = 56;

/**
 * Toile au format de la vitrine dans l'image de partage : en portrait et en carré, elle prend toute la hauteur, à droite,
 * et la légende (nom, propriétaire, cartes) occupe la gauche ; en paysage, elle prend la largeur qui reste au-dessus de
 * la légende, centrée. Les cartes y gardent leur taille relative : la géométrie est celle du compositeur.
 */
export function ogCanvasRect(format: FreeFormat): OgCanvasRect {
  const { width: W, height: H } = OG_SHOWCASE_SIZE;
  const ratio = formatRatio(format);
  if (FORMAT_DEFS[format].orientation === "landscape") {
    const height = Math.min(H - EDGE - CAPTION_H, (W - 2 * EDGE) / ratio);
    const width = height * ratio;
    return { x: (W - width) / 2, y: EDGE, width, height, caption: "bottom" };
  }
  const height = H - 2 * EDGE;
  const width = height * ratio;
  return { x: W - RIGHT - width, y: EDGE, width, height, caption: "side" };
}
