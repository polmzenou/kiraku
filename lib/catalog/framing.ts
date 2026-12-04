import type { CSSProperties } from "react";

// Cadrage d'une illustration de carte, non destructif : l'image envoyée reste intacte, ces réglages (Card.appearance)
// sont appliqués à l'affichage. Point focal (object-position et origine des transformations), puis dans l'ordre :
// déplacement libre (en % du cadre de l'image), rotation, zoom et miroir horizontal.

export type Framing = {
  focalX: number;
  focalY: number;
  zoom: number;
  /** Miroir horizontal. */
  mirror?: boolean;
  /** Rotation en degrés, de -180 à 180. */
  rotate?: number;
  /** Déplacement en % du cadre de l'image, de -100 à 100. */
  panX?: number;
  panY?: number;
};

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 4;
export const PAN_LIMIT = 100;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const round = (n: number, step: number) => Math.round(n / step) * step;
const tidy = (n: number) => Number(n.toFixed(2));

/** Transformation CSS du cadrage ; sans réglage nouveau, la même chaîne qu'avant (`scale(z)`). */
export function artTransform(f: Framing): string {
  const parts: string[] = [];
  if (f.panX || f.panY) parts.push(`translate(${f.panX ?? 0}%, ${f.panY ?? 0}%)`);
  if (f.rotate) parts.push(`rotate(${f.rotate}deg)`);
  parts.push(f.mirror ? `scale(${-f.zoom}, ${f.zoom})` : `scale(${f.zoom})`);
  return parts.join(" ");
}

/** Style d'une image de carte (fuda, détourage, vignettes, vidéo Kinema). */
export function artStyle(f: Framing): CSSProperties {
  const origin = `${f.focalX}% ${f.focalY}%`;
  return { objectPosition: origin, transform: artTransform(f), transformOrigin: origin };
}

/**
 * Orientation seule (rotation et miroir), pour les recadrages propres à un écran (bandeau de cut-in, cases de manga
 * du combat) qui gardent leur propre cadrage : le personnage regarde du même côté que sur sa fuda. undefined : rien.
 */
export function orientTransform(f: Pick<Framing, "mirror" | "rotate">): string | undefined {
  const parts = [f.rotate ? `rotate(${f.rotate}deg)` : "", f.mirror ? "scaleX(-1)" : ""].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : undefined;
}

/** Rotation ramenée entre -180 et 180 degrés. */
export function wrapRotation(deg: number): number {
  const r = ((((deg + 180) % 360) + 360) % 360) - 180;
  return tidy(r === -180 && deg > 0 ? 180 : r);
}

/** Bornes du schéma, valeurs arrondies : ce que l'éditeur enregistre après un geste. */
export function clampFraming<T extends Partial<Framing>>(f: T): T {
  const next = { ...f };
  if (next.zoom !== undefined) next.zoom = tidy(clamp(next.zoom, ZOOM_MIN, ZOOM_MAX));
  if (next.panX !== undefined) next.panX = tidy(clamp(round(next.panX, 0.1), -PAN_LIMIT, PAN_LIMIT));
  if (next.panY !== undefined) next.panY = tidy(clamp(round(next.panY, 0.1), -PAN_LIMIT, PAN_LIMIT));
  if (next.rotate !== undefined) next.rotate = wrapRotation(round(next.rotate, 0.1));
  return next;
}

/** Geste cumulé sur l'aperçu : déplacement en pixels, zoom multiplié, rotation ajoutée en degrés. */
export type Gesture = { dx: number; dy: number; scale: number; angle: number };

/** Applique un geste au cadrage : déplacement en % du cadre de l'image (`box`, en pixels), puis bornes du schéma. */
export function applyGesture<T extends Partial<Framing>>(a: T, g: Gesture, box: { width: number; height: number }): T {
  return clampFraming({
    ...a,
    panX: (a.panX ?? 0) + (box.width > 0 ? (g.dx / box.width) * 100 : 0),
    panY: (a.panY ?? 0) + (box.height > 0 ? (g.dy / box.height) * 100 : 0),
    zoom: (a.zoom ?? 1) * g.scale,
    rotate: (a.rotate ?? 0) + g.angle,
  });
}
