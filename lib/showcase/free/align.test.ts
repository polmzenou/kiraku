import { describe, expect, it } from "vitest";
import { alignNodes, distributeNodes, sameSize } from "./align";
import { maxCardWidth } from "./formats";
import { boundsOf } from "./geometry";
import { nodeBox, type Composition, type FreeCardNode } from "./model";

const card = (cardId: string, x: number, y: number, w: number, rot = 0): FreeCardNode => ({ kind: "card", cardId, x, y, w, rot, mount: "shadow" });
const comp: Composition = { format: "1x1", nodes: [card("a", 2000, 2000, 1000), card("b", 5000, 4000, 2000), card("c", 8000, 3000, 1000, 90)] };
const keys = ["card:a", "card:b", "card:c"];
const rectOf = (c: Composition, i: number) => boundsOf(nodeBox(c.nodes[i], c.format));

describe("aligner, répartir, même taille", () => {
  it("aligne les bords gauches sur la boîte commune (rotation comprise)", () => {
    const out = alignNodes(comp, keys, "left");
    const lefts = [0, 1, 2].map((i) => Math.round(rectOf(out, i).minX));
    expect(new Set(lefts).size).toBe(1);
    expect(lefts[0]).toBe(1500);
    // Les y ne bougent pas
    expect(out.nodes.map((n) => n.y)).toEqual(comp.nodes.map((n) => n.y));
  });

  it("aligne en bas et au centre ; sur la toile", () => {
    const bottom = alignNodes(comp, keys, "bottom");
    const bottoms = [0, 1, 2].map((i) => Math.round(rectOf(bottom, i).maxY));
    expect(new Set(bottoms).size).toBe(1);
    const centered = alignNodes(comp, ["card:a"], "centerX", "canvas");
    expect(centered.nodes[0].x).toBe(5000);
    expect(centered.nodes.slice(1)).toEqual(comp.nodes.slice(1));
    const top = alignNodes(comp, ["card:b"], "top", "canvas");
    expect(Math.round(rectOf(top, 1).minY)).toBe(0);
  });

  it("un seul nœud sur la sélection : rien à aligner ; clé inconnue ignorée", () => {
    expect(alignNodes(comp, ["card:a"], "left")).toBe(comp);
    expect(alignNodes(comp, ["card:z"], "left", "canvas")).toBe(comp);
  });

  it("répartit à écarts égaux, les extrêmes immobiles", () => {
    const row: Composition = { format: "16x9", nodes: [card("a", 1000, 5000, 1000), card("b", 2500, 5000, 1000), card("c", 9000, 5000, 1000), card("d", 3000, 5000, 600)] };
    const out = distributeNodes(row, ["card:a", "card:b", "card:c", "card:d"], "x");
    const rects = [0, 1, 3, 2].map((i) => rectOf(out, i));
    const gaps = rects.slice(1).map((r, i) => r.minX - rects[i].maxX);
    for (const g of gaps) expect(g).toBeCloseTo(gaps[0], -1);
    expect(out.nodes[0].x).toBe(1000);
    expect(out.nodes[2].x).toBe(9000);
    // Moins de trois : inchangé
    expect(distributeNodes(row, ["card:a", "card:b"], "x")).toBe(row);
  });

  it("même taille : la plus grande, la plus petite, la première sélectionnée, bornée par le format", () => {
    expect(sameSize(comp, keys, "largest").nodes.map((n) => n.w)).toEqual([2000, 2000, 2000]);
    expect(sameSize(comp, keys, "smallest").nodes.map((n) => n.w)).toEqual([1000, 1000, 1000]);
    expect(sameSize(comp, ["card:b", "card:a"], "first").nodes.map((n) => n.w)).toEqual([2000, 2000, 1000]);
    const huge: Composition = { format: "16x9", nodes: [card("a", 2000, 5000, 1000), { kind: "ornament", id: "o", ornament: "TEXT", style: "text-dela-shu", text: "x", x: 5000, y: 1000, w: 8000, rot: 0, flip: false }] };
    expect(sameSize(huge, ["card:a", "ornament:o"]).nodes[0].w).toBe(maxCardWidth("16x9"));
  });
});
