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

// --- « Voir en grand » : molette, double appui, touches, transformation CSS ---

/** Zoom d'un pas (touches + et −, boutons de la visionneuse). */
export const ZOOM_STEP = 1.25;
/** Zoom d'un double appui depuis la vue ajustée. */
export const DOUBLE_TAP_ZOOM = 2.5;
/** Double appui : deux relâchés à moins de tant de ms et de px l'un de l'autre. */
export const DOUBLE_TAP_MS = 320;
export const DOUBLE_TAP_PX = 28;
/** Déplacement d'une flèche du clavier (px d'écran). */
export const KEY_PAN_PX = 48;

/**
 * Facteur de zoom d'un cran de molette avec Ctrl (et du pincement d'un pavé tactile, que les navigateurs envoient
 * ainsi). `deltaMode` : 0 en pixels, 1 en lignes, 2 en pages. Borné pour qu'un cran brutal ne saute pas tout.
 */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return clamp(Math.exp(-px * 0.0025), 0.5, 2);
}

/** Pas de zoom autour du centre de l'écran : vers l'avant (1) ou l'arrière (-1). */
export function stepZoom(view: View, direction: 1 | -1, viewport: Viewport, format: FreeFormat, margin = 16): View {
  return zoomAt(view, direction === 1 ? ZOOM_STEP : 1 / ZOOM_STEP, { x: viewport.width / 2, y: viewport.height / 2 }, viewport, format, margin);
}

/** Double appui : zoom sous le doigt depuis une vue peu agrandie, sinon retour à la vue ajustée. */
export function toggleZoom(view: View, anchor: Vec, viewport: Viewport, format: FreeFormat, margin = 16): View {
  const zoom = zoomOf(view, viewport, format, margin);
  if (zoom < (1 + DOUBLE_TAP_ZOOM) / 2) return zoomAt(view, DOUBLE_TAP_ZOOM / zoom, anchor, viewport, format, margin);
  return fitView(viewport, format, margin);
}

/** Deux relâchés forment un double appui : assez proches dans le temps et sur l'écran. */
export function isDoubleTap(previous: { t: number; x: number; y: number } | null, now: { t: number; x: number; y: number }): boolean {
  return previous !== null && now.t - previous.t <= DOUBLE_TAP_MS && Math.hypot(now.x - previous.x, now.y - previous.y) <= DOUBLE_TAP_PX;
}

/**
 * La toile est rendue à la taille de la vue ajustée (`width` × `height` px) puis transformée : translation (px) et
 * échelle `k` (zoom par rapport à la vue ajustée), origine en haut à gauche. Ainsi la mise en page ne bouge pas
 * pendant un geste, seule la transformation change.
 */
export function canvasTransform(view: View, viewport: Viewport, format: FreeFormat, margin = 16): { width: number; height: number; x: number; y: number; k: number } {
  const fit = fitScale(viewport, format, margin);
  const { w, h } = canvasIso(format);
  return { width: w * fit, height: h * fit, x: view.ox, y: view.oy, k: view.scale / fit };
}

/**
 * Centre de ce qui est visible de la toile, en pb (où se pose un ornement touché dans la palette) : le centre de
 * l'écran, ramené dans la toile.
 */
export function visibleCenter(view: View, viewport: Viewport, format: FreeFormat): Vec {
  const p = screenToCanvas(view, { x: viewport.width / 2, y: viewport.height / 2 });
  const { w, h } = canvasIso(format);
  return { x: Math.round((clamp(p.x, 0, w) / w) * 10_000), y: Math.round((clamp(p.y, 0, h) / h) * 10_000) };
}
