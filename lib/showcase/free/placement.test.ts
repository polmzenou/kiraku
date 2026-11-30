import { describe, expect, it } from "vitest";
import { canvasIso, defaultCardWidth, FREE_FORMATS, minCardWidth } from "./formats";
import { boundsOf, boxesCollide } from "./geometry";
import { nodeBox, type Composition, type FreeCardNode, type FreeNode } from "./model";
import { appendCards, placeNewCards } from "./placement";

const asNodes = (places: ReturnType<typeof placeNewCards>, prefix = "n"): FreeCardNode[] =>
  places.map((p, i) => ({ kind: "card", cardId: `${prefix}${i}`, ...p, mount: "shadow" }));

describe("placement des cartes ajoutées", () => {
  it.each(FREE_FORMATS)("%s : déterministe, dans la toile, sans recouvrement tant qu'il y a de la place", (format) => {
    const a = placeNewCards([], 6, format, 7);
    expect(placeNewCards([], 6, format, 7)).toEqual(a);
    const boxes = asNodes(a).map((n) => nodeBox(n, format));
    const { w, h } = canvasIso(format);
    for (const b of boxes) {
      const r = boundsOf(b);
      expect(r.minX).toBeGreaterThanOrEqual(-1);
      expect(r.minY).toBeGreaterThanOrEqual(-1);
      expect(r.maxX).toBeLessThanOrEqual(w + 1);
      expect(r.maxY).toBeLessThanOrEqual(h + 1);
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(boxesCollide(boxes[i], boxes[j])).toBe(false);
  });

  it("la première carte a la taille par défaut ; les suivantes rétrécissent quand la place manque", () => {
    const [first] = placeNewCards([], 1, "3x4");
    expect(first.w).toBe(defaultCardWidth("3x4"));
    expect(first.rot).toBe(0);
    const many = placeNewCards([], 20, "3x4", 3);
    const widths = many.map((p) => p.w);
    expect(Math.min(...widths)).toBeLessThan(defaultCardWidth("3x4"));
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(minCardWidth("3x4"));
  });

  it("évite les nœuds déjà posés", () => {
    const existing: FreeNode[] = [{ kind: "card", cardId: "big", x: 5000, y: 5000, w: 5000, rot: 0, mount: "shadow" }];
    const [p] = placeNewCards(existing, 1, "1x1");
    expect(boxesCollide(nodeBox({ kind: "card", ...p }, "1x1"), nodeBox(existing[0], "1x1"))).toBe(false);
  });

  it("toile pleine : pile légère inclinée de ±4°, toujours dans la toile", () => {
    // Plus grande que la toile : aucune place libre
    const full: FreeNode[] = [{ kind: "card", cardId: "wall", x: 5000, y: 5000, w: 10_000, rot: 0, mount: "shadow" }];
    const pile = placeNewCards(full, 3, "1x1", 11);
    expect(placeNewCards(full, 3, "1x1", 11)).toEqual(pile);
    for (const p of pile) {
      expect(Math.abs(p.rot)).toBeGreaterThan(0);
      expect(Math.abs(p.rot)).toBeLessThanOrEqual(4);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(10_000);
    }
    // Une autre graine incline autrement (au moins une carte)
    const other = placeNewCards(full, 3, "1x1", 12);
    expect(other.map((p) => p.rot)).not.toEqual(pile.map((p) => p.rot));
  });

  it("largeur de départ bornée (cartes en trop d'un modèle)", () => {
    const [p] = placeNewCards([], 1, "3x4", 0, { maxW: 1500 });
    expect(p.w).toBe(1500);
    const [q] = placeNewCards([], 1, "3x4", 0, { maxW: 10 });
    expect(q.w).toBe(minCardWidth("3x4"));
  });

  it("ajout au-dessus des autres, sans doubler une carte déjà posée", () => {
    const comp: Composition = { format: "3x4", nodes: [{ kind: "card", cardId: "a", x: 2000, y: 2000, w: 2600, rot: 0, mount: "shadow" }] };
    const next = appendCards(comp, ["a", "b", "c", "b"], (i) => (i === 0 ? "kakejiku" : "shelf"), 5);
    expect(next.nodes.map((n) => (n.kind === "card" ? `${n.cardId}:${n.mount}` : ""))).toEqual(["a:shadow", "b:kakejiku", "c:shelf"]);
    expect(next.nodes[0]).toBe(comp.nodes[0]);
    expect(appendCards(comp, ["a"], "shadow")).toEqual(comp);
  });
});
