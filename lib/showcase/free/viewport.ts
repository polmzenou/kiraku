// Vitrine libre, éditeur et « Voir en grand » : zoom et déplacement de la vue sur la toile. La vue place la toile
// (unités isotropes, canvasIso) à l'écran : point écran = origine + point isotrope × échelle. Le zoom se compte
// par rapport à la vue ajustée (toute la toile visible) et reste borné ; la toile ne sort jamais entièrement de
// l'écran (son centre reste dans le cadre).
import { canvasIso, type FreeFormat } from "./formats";
import { clamp, type Pinch, type Vec } from "./geometry";

/** Échelle (px d'écran par unité isotrope) et position écran du coin haut-gauche de la toile. */
export type View = { scale: number; ox: number; oy: number };
export type Viewport = { width: number; height: number };

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 6;

/** Échelle de la vue ajustée : toute la toile visible, avec `margin` px autour. */
export function fitScale(viewport: Viewport, format: FreeFormat, margin = 16): number {
  const { w, h } = canvasIso(format);
  return Math.max(1e-6, Math.min((viewport.width - 2 * margin) / w, (viewport.height - 2 * margin) / h));
}

/** Vue ajustée et centrée. */
export function fitView(viewport: Viewport, format: FreeFormat, margin = 16): View {
  const scale = fitScale(viewport, format, margin);
  const { w, h } = canvasIso(format);
  return { scale, ox: (viewport.width - w * scale) / 2, oy: (viewport.height - h * scale) / 2 };
}

/** Zoom de la vue par rapport à la vue ajustée. */
export function zoomOf(view: View, viewport: Viewport, format: FreeFormat, margin = 16): number {
  return view.scale / fitScale(viewport, format, margin);
}

export function screenToCanvas(view: View, p: Vec): Vec {
  return { x: (p.x - view.ox) / view.scale, y: (p.y - view.oy) / view.scale };
}

export function canvasToScreen(view: View, p: Vec): Vec {
  return { x: view.ox + p.x * view.scale, y: view.oy + p.y * view.scale };
}

/** Vue ramenée dans ses bornes : zoom entre MIN_ZOOM et MAX_ZOOM, centre de la toile dans le cadre. */
export function clampView(view: View, viewport: Viewport, format: FreeFormat, margin = 16): View {
  const fit = fitScale(viewport, format, margin);
  const scale = clamp(view.scale, fit * MIN_ZOOM, fit * MAX_ZOOM);
  // Le zoom borné garde le centre de l'écran immobile
  const center = { x: viewport.width / 2, y: viewport.height / 2 };
  const anchor = screenToCanvas(view, center);
  let ox = scale === view.scale ? view.ox : center.x - anchor.x * scale;
  let oy = scale === view.scale ? view.oy : center.y - anchor.y * scale;
  const { w, h } = canvasIso(format);
  ox = clamp(ox, -(w * scale) / 2, viewport.width - (w * scale) / 2);
  oy = clamp(oy, -(h * scale) / 2, viewport.height - (h * scale) / 2);
  return { scale, ox, oy };
}

/** Zoom de `factor` autour du point écran `anchor` (molette, double appui), qui reste sous le doigt. */
export function zoomAt(view: View, factor: number, anchor: Vec, viewport: Viewport, format: FreeFormat, margin = 16): View {
  const p = screenToCanvas(view, anchor);
  const fit = fitScale(viewport, format, margin);
  const scale = clamp(view.scale * factor, fit * MIN_ZOOM, fit * MAX_ZOOM);
  return clampView({ scale, ox: anchor.x - p.x * scale, oy: anchor.y - p.y * scale }, viewport, format, margin);
}

/** Déplacement de la vue (px d'écran). */
export function panBy(view: View, dx: number, dy: number, viewport: Viewport, format: FreeFormat, margin = 16): View {
  return clampView({ ...view, ox: view.ox + dx, oy: view.oy + dy }, viewport, format, margin);
}

/** Vue au départ d'un geste à deux doigts, transformée par ce geste (échelle et translation ; pas de rotation de la vue). */
export function pinchView(start: View, pinch: Pinch, viewport: Viewport, format: FreeFormat, margin = 16): View {
  const p = screenToCanvas(start, pinch.origin);
  const fit = fitScale(viewport, format, margin);
  const scale = clamp(start.scale * pinch.scale, fit * MIN_ZOOM, fit * MAX_ZOOM);
  const anchor = { x: pinch.origin.x + pinch.translation.x, y: pinch.origin.y + pinch.translation.y };
  return clampView({ scale, ox: anchor.x - p.x * scale, oy: anchor.y - p.y * scale }, viewport, format, margin);
}
