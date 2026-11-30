// Vitrine libre, éditeur : aimantation d'une sélection qu'on déplace (bords et centres des autres nœuds, axes et
// bords de la toile, grille de 5 %, espacements égaux) et de la largeur qu'on tire (même largeur qu'un autre
// nœud). Tout en unités isotropes ; le seuil est donné en pixels d'écran et converti par le zoom, pour que
// l'aimant ait la même force à toutes les échelles. Rend le décalage à appliquer et les guides à dessiner.
import type { Rect } from "./geometry";

/** Ligne d'alignement : `axis` x = ligne verticale en x = pos, de y = from à y = to (et inversement pour y). */
export type LineGuide = { kind: "line"; axis: "x" | "y"; pos: number; from: number; to: number; source: "edge" | "center" | "canvas" | "grid" };
/** Écart égal : segment sur l'axe `axis` de from à to, tracé à la hauteur (ou l'abscisse) `at`. */
export type GapGuide = { kind: "gap"; axis: "x" | "y"; from: number; to: number; at: number };
export type Guide = LineGuide | GapGuide;

export type SnapResult = { dx: number; dy: number; guides: Guide[] };

export type SnapInput = {
  /** Boîte englobante de la sélection à sa position brute (avant aimantation). */
  moving: Rect;
  /** Boîtes englobantes des autres nœuds. */
  others: readonly Rect[];
  canvas: { w: number; h: number };
  /** Pixels d'écran par unité isotrope (zoom de la vue). */
  pxPerUnit: number;
  /** Seuil de l'aimant en pixels d'écran. */
  thresholdPx?: number;
  /** Grille de 5 % de la toile (seulement sans autre aimant à portée). */
  grid?: boolean;
  spacing?: boolean;
};

export const SNAP_THRESHOLD_PX = 6;
/** Pas de la grille, en fraction de la toile. */
export const GRID_STEP = 0.05;

type Axis = "x" | "y";
type Target = { pos: number; source: LineGuide["source"]; span: [number, number] };
type Candidate = { d: number; gaps?: GapGuide[] };

const lo = (r: Rect, axis: Axis) => (axis === "x" ? r.minX : r.minY);
const hi = (r: Rect, axis: Axis) => (axis === "x" ? r.maxX : r.maxY);
const other = (axis: Axis): Axis => (axis === "x" ? "y" : "x");
const mid = (r: Rect, axis: Axis) => (lo(r, axis) + hi(r, axis)) / 2;

function lineTargets(input: SnapInput, axis: Axis): { strong: Target[]; grid: Target[] } {
  const size = axis === "x" ? input.canvas.w : input.canvas.h;
  const cross = axis === "x" ? input.canvas.h : input.canvas.w;
  const strong: Target[] = [0, size / 2, size].map((pos) => ({ pos, source: "canvas", span: [0, cross] }));
  for (const r of input.others) {
    const span: [number, number] = [lo(r, other(axis)), hi(r, other(axis))];
    strong.push({ pos: lo(r, axis), source: "edge", span }, { pos: mid(r, axis), source: "center", span }, { pos: hi(r, axis), source: "edge", span });
  }
  const grid: Target[] = [];
  if (input.grid !== false) {
    const steps = Math.round(1 / GRID_STEP);
    for (let i = 1; i < steps; i++) if (i !== steps / 2) grid.push({ pos: (size * i) / steps, source: "grid", span: [0, cross] });
  }
  return { strong, grid };
}

/** Nœuds qui partagent la bande de la sélection sur l'autre axe (même rangée pour x, même colonne pour y). */
function band(rects: readonly Rect[], moving: Rect, axis: Axis): Rect[] {
  const o = other(axis);
  return rects.filter((r) => hi(r, o) > lo(moving, o) && lo(r, o) < hi(moving, o));
}

function spacingCandidates(input: SnapInput, axis: Axis, threshold: number): Candidate[] {
  const m = input.moving;
  const row = band(input.others, m, axis).sort((a, b) => lo(a, axis) - lo(b, axis));
  const o = other(axis);
  const at = (r: Rect) => (Math.max(lo(r, o), lo(m, o)) + Math.min(hi(r, o), hi(m, o))) / 2;
  const before = row.filter((r) => hi(r, axis) <= lo(m, axis) + threshold).sort((a, b) => hi(b, axis) - hi(a, axis))[0];
  const after = row.filter((r) => lo(r, axis) >= hi(m, axis) - threshold).sort((a, b) => lo(a, axis) - lo(b, axis))[0];
  const size = hi(m, axis) - lo(m, axis);
  const out: Candidate[] = [];
  // Au milieu de ses deux voisins
  if (before && after) {
    const gap = (lo(after, axis) - hi(before, axis) - size) / 2;
    if (gap > 0) {
      const d = hi(before, axis) + gap - lo(m, axis);
      out.push({
        d,
        gaps: [
          { kind: "gap", axis, from: hi(before, axis), to: hi(before, axis) + gap, at: at(before) },
          { kind: "gap", axis, from: lo(after, axis) - gap, to: lo(after, axis), at: at(after) },
        ],
      });
    }
  }
  // Même écart qu'entre deux autres nœuds voisins de la rangée
  const gaps: { from: number; to: number; at: number }[] = [];
  for (let i = 0; i + 1 < row.length; i++) {
    const g = lo(row[i + 1], axis) - hi(row[i], axis);
    if (g > 0) gaps.push({ from: hi(row[i], axis), to: lo(row[i + 1], axis), at: (mid(row[i], o) + mid(row[i + 1], o)) / 2 });
  }
  for (const g of gaps) {
    const len = g.to - g.from;
    const ref: GapGuide = { kind: "gap", axis, from: g.from, to: g.to, at: g.at };
    if (before) out.push({ d: hi(before, axis) + len - lo(m, axis), gaps: [ref, { kind: "gap", axis, from: hi(before, axis), to: hi(before, axis) + len, at: at(before) }] });
    if (after) out.push({ d: lo(after, axis) - len - hi(m, axis), gaps: [ref, { kind: "gap", axis, from: lo(after, axis) - len, to: lo(after, axis), at: at(after) }] });
  }
  return out;
}

function snapAxis(input: SnapInput, axis: Axis, threshold: number): { d: number; guides: Guide[] } {
  const m = input.moving;
  const anchors = [lo(m, axis), mid(m, axis), hi(m, axis)];
  const { strong, grid } = lineTargets(input, axis);
  const nearest = (targets: Target[]): number | null => {
    let best: number | null = null;
    for (const t of targets) for (const a of anchors) {
      const d = t.pos - a;
      if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best) - 1e-9)) best = d;
    }
    return best;
  };
  let d = nearest(strong);
  let gaps: GapGuide[] = [];
  if (input.spacing !== false) {
    for (const c of spacingCandidates(input, axis, threshold)) {
      if (Math.abs(c.d) <= threshold && (d === null || Math.abs(c.d) < Math.abs(d) - 1e-9)) {
        d = c.d;
        gaps = c.gaps ?? [];
      }
    }
  }
  if (d === null) d = nearest(grid);
  if (d === null) return { d: 0, guides: [] };
  // Toutes les lignes que la sélection touche à sa place aimantée
  const shifted = anchors.map((a) => a + d);
  const o = other(axis);
  const guides: Guide[] = [];
  const seen = new Set<string>();
  for (const t of [...strong, ...grid]) {
    if (!shifted.some((a) => Math.abs(a - t.pos) < 0.5)) continue;
    const from = Math.min(t.span[0], lo(m, o));
    const to = Math.max(t.span[1], hi(m, o));
    const key = `${t.pos.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    guides.push({ kind: "line", axis, pos: t.pos, from, to, source: t.source });
  }
  guides.push(...gaps);
  return { d, guides };
}

/** Décalage aimanté d'une sélection et guides à dessiner ; rien n'aimante au-delà du seuil. */
export function snapMove(input: SnapInput): SnapResult {
  const threshold = (input.thresholdPx ?? SNAP_THRESHOLD_PX) / Math.max(input.pxPerUnit, 1e-9);
  const x = snapAxis(input, "x", threshold);
  const y = snapAxis(input, "y", threshold);
  return { dx: x.d, dy: y.d, guides: [...x.guides, ...y.guides] };
}

/**
 * Largeur aimantée à celle d'un autre nœud quand elle en est à moins du seuil (pixels d'écran convertis par le zoom)
 * ; `matched` : la largeur reprise, null sinon.
 */
export function snapWidth(w: number, others: readonly number[], pxPerUnit: number, thresholdPx = SNAP_THRESHOLD_PX): { w: number; matched: number | null } {
  const threshold = thresholdPx / Math.max(pxPerUnit, 1e-9);
  let best: number | null = null;
  for (const o of others) if (Math.abs(o - w) <= threshold && (best === null || Math.abs(o - w) < Math.abs(best - w))) best = o;
  return best === null ? { w, matched: null } : { w: best, matched: best };
}
