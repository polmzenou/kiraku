// Vitrine libre, éditeur : aligner, répartir et mettre à la même taille les nœuds sélectionnés. On raisonne sur
// leurs boîtes englobantes (rotation comprise) en unités isotropes ; seuls les centres bougent (et la largeur pour
// « même taille »). Les nœuds sont désignés par leur clé (nodeKey) ; le reste de la composition ne bouge pas. Les
// nœuds `fixed` (verrouillés dans le compositeur) comptent pour la référence mais ne bougent pas.
import { canvasIso, formatRatio } from "./formats";
import { boundsOf, rectSize, unionRects, type Rect } from "./geometry";
import { nodeBox, nodeKey, settle, widthBounds, type Composition, type FreeNode } from "./model";

export type AlignMode = "left" | "centerX" | "right" | "top" | "centerY" | "bottom";
export const ALIGN_MODES: readonly AlignMode[] = ["left", "centerX", "right", "top", "centerY", "bottom"];

type Picked = { index: number; node: FreeNode; rect: Rect; fixed: boolean };

function picked(comp: Composition, keys: readonly string[], fixed: ReadonlySet<string>): Picked[] {
  const wanted = new Set(keys);
  return comp.nodes.flatMap((node, index) => {
    const key = nodeKey(node, index);
    return wanted.has(key) ? [{ index, node, rect: boundsOf(nodeBox(node, comp.format)), fixed: fixed.has(key) }] : [];
  });
}

/** Composition où les nœuds `moves` (index → décalage isotrope) sont déplacés, bornés. */
function shifted(comp: Composition, moves: ReadonlyMap<number, { dx: number; dy: number }>): Composition {
  const ratio = formatRatio(comp.format);
  return {
    format: comp.format,
    nodes: comp.nodes.map((n, i) => {
      const m = moves.get(i);
      return m ? settle({ ...n, x: n.x + m.dx, y: n.y + m.dy * ratio }, comp.format) : n;
    }),
  };
}

/**
 * Aligne les nœuds sur un bord ou un axe : de leur boîte commune (`to` « selection », au moins deux nœuds) ou de la
 * toile (« canvas »).
 */
export function alignNodes(
  comp: Composition,
  keys: readonly string[],
  mode: AlignMode,
  to: "selection" | "canvas" = "selection",
  fixed: ReadonlySet<string> = new Set(),
): Composition {
  const list = picked(comp, keys, fixed);
  if (list.length === 0 || (to === "selection" && list.length < 2)) return comp;
  const canvas = canvasIso(comp.format);
  const ref: Rect = to === "canvas" ? { minX: 0, minY: 0, maxX: canvas.w, maxY: canvas.h } : unionRects(list.map((p) => p.rect));
  const refSize = rectSize(ref);
  const moves = new Map<number, { dx: number; dy: number }>();
  for (const p of list) {
    if (p.fixed) continue;
    const s = rectSize(p.rect);
    const dx = mode === "left" ? ref.minX - p.rect.minX : mode === "right" ? ref.maxX - p.rect.maxX : mode === "centerX" ? refSize.cx - s.cx : 0;
    const dy = mode === "top" ? ref.minY - p.rect.minY : mode === "bottom" ? ref.maxY - p.rect.maxY : mode === "centerY" ? refSize.cy - s.cy : 0;
    moves.set(p.index, { dx, dy });
  }
  return shifted(comp, moves);
}

/** Répartit les nœuds à écarts égaux sur un axe (au moins trois : le premier et le dernier ne bougent pas). */
export function distributeNodes(comp: Composition, keys: readonly string[], axis: "x" | "y", fixed: ReadonlySet<string> = new Set()): Composition {
  const list = picked(comp, keys, fixed);
  if (list.length < 3) return comp;
  const lo = (r: Rect) => (axis === "x" ? r.minX : r.minY);
  const hi = (r: Rect) => (axis === "x" ? r.maxX : r.maxY);
  const sorted = [...list].sort((a, b) => lo(a.rect) + hi(a.rect) - (lo(b.rect) + hi(b.rect)) || a.index - b.index);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const total = sorted.reduce((s, p) => s + hi(p.rect) - lo(p.rect), 0);
  const gap = (hi(last.rect) - lo(first.rect) - total) / (sorted.length - 1);
  const moves = new Map<number, { dx: number; dy: number }>();
  let cursor = hi(first.rect) + gap;
  for (const p of sorted.slice(1, -1)) {
    const d = cursor - lo(p.rect);
    if (!p.fixed) moves.set(p.index, axis === "x" ? { dx: d, dy: 0 } : { dx: 0, dy: d });
    cursor += hi(p.rect) - lo(p.rect) + gap;
  }
  return shifted(comp, moves);
}

/** Même largeur pour tous les nœuds : celle du plus grand, du plus petit ou du premier sélectionné (bornée par nœud). */
export function sameSize(
  comp: Composition,
  keys: readonly string[],
  ref: "largest" | "smallest" | "first" = "largest",
  fixed: ReadonlySet<string> = new Set(),
): Composition {
  const list = picked(comp, keys, fixed);
  if (list.length < 2) return comp;
  const firstKey = keys.find((k) => list.some((p) => nodeKey(p.node, p.index) === k));
  const widths = list.map((p) => p.node.w);
  const target =
    ref === "largest" ? Math.max(...widths) : ref === "smallest" ? Math.min(...widths) : list.find((p) => nodeKey(p.node, p.index) === firstKey)!.node.w;
  const indices = new Set(list.filter((p) => !p.fixed).map((p) => p.index));
  return {
    format: comp.format,
    nodes: comp.nodes.map((n, i) => {
      if (!indices.has(i)) return n;
      const { minW, maxW } = widthBounds(n, comp.format);
      return settle({ ...n, w: Math.min(maxW, Math.max(minW, target)) }, comp.format);
    }),
  };
}
