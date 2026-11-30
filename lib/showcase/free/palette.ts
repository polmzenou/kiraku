// Vitrine libre, compositeur : palette des ornements (ce que le joueur peut poser, ce qui est encore « bientôt ») et
// nouvel ornement posé à un point de la toile. Le statut de chaque style vient du réglage showcase.free.ornaments
// (ornamentStatus : jamais « disponible » sans ses images) ; un style masqué par l'admin n'apparaît pas.
import { clamp } from "./geometry";
import { BASIS } from "./formats";
import type { Composition, FreeOrnamentNode } from "./model";
import {
  ornamentStatus,
  ornamentWidthBounds,
  stylesOf,
  TEXT_FAMILIES,
  type OrnamentKind,
  type OrnamentStyle,
  type OrnamentsSetting,
  type TextFamily,
  type TextStyle,
} from "./ornaments";

/** Style proposé : disponible, ou visible mais verrouillé (« bientôt »). */
export type PaletteEntry<S extends OrnamentStyle = OrnamentStyle> = { style: S; available: boolean };

/** Styles proposés de ce genre, dans l'ordre du registre. */
export function paletteOf(kind: OrnamentKind, setting: OrnamentsSetting): PaletteEntry[] {
  return stylesOf(kind).flatMap((style) => {
    const status = ornamentStatus(setting, style);
    return status === "HIDDEN" ? [] : [{ style, available: status === "AVAILABLE" }];
  });
}

/** Familles d'étiquettes proposées, chacune avec ses couleurs proposées ; une famille sans couleur n'y est pas. */
export function textPalette(setting: OrnamentsSetting): { family: TextFamily; entries: PaletteEntry<TextStyle>[] }[] {
  return TEXT_FAMILIES.flatMap((family) => {
    const entries = family.styles.flatMap((style) => {
      const status = ornamentStatus(setting, style);
      return status === "HIDDEN" ? [] : [{ style, available: status === "AVAILABLE" }];
    });
    return entries.length > 0 ? [{ family, entries }] : [];
  });
}

/** Nombre d'ornements de la composition. */
export function ornamentCount(comp: Composition): number {
  return comp.nodes.reduce((n, node) => n + (node.kind === "ornament" ? 1 : 0), 0);
}

/** Décalage (pb) entre deux ornements posés au même endroit, pour qu'ils ne se cachent pas l'un l'autre. */
export const STACK_STEP = 350;
/** Deux centres plus proches que ceci (pb, sur chaque axe) comptent comme le même endroit. */
const SAME_SPOT = 80;

/**
 * Nouvel ornement de ce style, centré en `at` (pb de la toile), à sa largeur par défaut (bornée par le format), droit
 * et sans miroir ; décalé en diagonale tant qu'un autre ornement occupe déjà ce point (appuis répétés). `text` :
 * l'étiquette ou le kanji.
 */
export function newOrnament(style: OrnamentStyle, at: { x: number; y: number }, comp: Composition, text?: string): Omit<FreeOrnamentNode, "id"> {
  const { minW, maxW } = ornamentWidthBounds(style, comp.format);
  let x = clamp(Math.round(at.x), 0, BASIS);
  let y = clamp(Math.round(at.y), 0, BASIS);
  const taken = (px: number, py: number) => comp.nodes.some((n) => n.kind === "ornament" && Math.abs(n.x - px) < SAME_SPOT && Math.abs(n.y - py) < SAME_SPOT);
  for (let i = 0; i < 8 && taken(x, y); i++) {
    x = clamp(x + STACK_STEP, 0, BASIS);
    y = clamp(y + STACK_STEP, 0, BASIS);
  }
  return {
    kind: "ornament",
    ornament: style.kind,
    style: style.id,
    ...(text === undefined ? {} : { text }),
    x,
    y,
    w: clamp(style.defaultW, minW, maxW),
    rot: 0,
    flip: false,
  };
}
