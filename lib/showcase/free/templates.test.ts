import { describe, expect, it } from "vitest";
import { LAYOUT_IDS, SHOWCASE_LAYOUTS } from "../layouts";
import { canvasIso, FREE_FORMATS, maxCardWidth, minCardWidth, type FreeFormat } from "./formats";
import { boundsOf, boxesCollide } from "./geometry";
import { importanceOrder, nodeBox, type FreeCardNode } from "./model";
import { themeMount } from "./ornaments";
import { layoutToComposition, layoutToFree } from "./templates";

const asCards = (slots: ReturnType<typeof layoutToFree>): FreeCardNode[] =>
  slots.map((s, i) => ({ kind: "card", cardId: `k${String(i).padStart(2, "0")}`, x: s.x, y: s.y, w: s.w, rot: s.rot, mount: "shadow" }));

const cases = LAYOUT_IDS.flatMap((id) => FREE_FORMATS.map((format) => [id, format] as const));

describe("modèles : les 16 dispositions en géométrie libre", () => {
  it.each(cases)("%s en %s : toutes les cartes dans la toile, aux largeurs du format", (id, format: FreeFormat) => {
    const n = SHOWCASE_LAYOUTS[id].capacity;
    const slots = layoutToFree(id, format, n);
    expect(slots).toHaveLength(n);
    const { w, h } = canvasIso(format);
    for (const s of slots) {
      expect(Number.isInteger(s.x) && Number.isInteger(s.y) && Number.isInteger(s.w) && Number.isInteger(s.rot)).toBe(true);
      expect(s.w).toBeGreaterThanOrEqual(minCardWidth(format));
      expect(s.w).toBeLessThanOrEqual(maxCardWidth(format));
      const r = boundsOf(nodeBox({ kind: "card", ...s }, format));
      expect(r.minX).toBeGreaterThanOrEqual(-1);
      expect(r.minY).toBeGreaterThanOrEqual(-1);
      expect(r.maxX).toBeLessThanOrEqual(w + 1);
      expect(r.maxY).toBeLessThanOrEqual(h + 1);
    }
  });

  it.each(cases)("%s en %s : vedettes les plus grandes, ordre des positions gardé par l'importance", (id, format: FreeFormat) => {
    const def = SHOWCASE_LAYOUTS[id];
    const slots = layoutToFree(id, format, def.capacity);
    const heroes = def.heroes;
    expect(slots.map((s, i) => [i, s.hero])).toEqual(slots.map((_, i) => [i, heroes.includes(i)]));
    const widest = Math.max(...slots.map((s) => s.w));
    for (const i of heroes) expect(slots[i].w).toBe(widest);
    const cards = asCards(slots);
    expect(importanceOrder(cards).map((c) => c.cardId)).toEqual(cards.map((c) => c.cardId));
  });

  const grids = cases.filter(([id]) => SHOWCASE_LAYOUTS[id].kind !== "fan");
  it.each(grids)("%s en %s : aucune carte n'en recouvre une autre", (id, format: FreeFormat) => {
    const cards = asCards(layoutToFree(id, format, SHOWCASE_LAYOUTS[id].capacity)).map((c) => nodeBox(c, format));
    for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) expect(boxesCollide(cards[i], cards[j]), `${i} et ${j}`).toBe(false);
  });

  it("une grille occupe la toile : la plus grande qui tient, centrée", () => {
    for (const format of FREE_FORMATS) {
      const slots = layoutToFree("GRID_3X2", format, 6);
      const rects = asCards(slots).map((c) => boundsOf(nodeBox(c, format)));
      const minX = Math.min(...rects.map((r) => r.minX));
      const maxX = Math.max(...rects.map((r) => r.maxX));
      const minY = Math.min(...rects.map((r) => r.minY));
      const maxY = Math.max(...rects.map((r) => r.maxY));
      const { w, h } = canvasIso(format);
      expect((minX + maxX) / 2).toBeCloseTo(w / 2, -1);
      expect((minY + maxY) / 2).toBeCloseTo(h / 2, -1);
      // Bornée par la largeur ou par la hauteur, à la marge près
      expect(Math.max(maxX - minX - (w - 600), maxY - minY - (h - 600))).toBeGreaterThan(-5);
    }
  });

  it("zones mobiles en portrait et en carré, zones du bureau en paysage (Triptyque)", () => {
    // Mobile : 3 rangées ; bureau : 2 rangées, les deux vedettes de part et d'autre
    const rowsOf = (format: FreeFormat) => new Set(layoutToFree("TRIPTYCH", format, 8).slice(2).map((s) => s.y)).size;
    expect(rowsOf("3x4")).toBe(2);
    expect(rowsOf("1x1")).toBe(2);
    const wide = layoutToFree("TRIPTYCH", "16x9", 8);
    expect(wide[0].x).toBeLessThan(wide[2].x);
    expect(wide[1].x).toBeGreaterThan(wide[4].x);
    expect(new Set(wide.slice(2).map((s) => s.y)).size).toBe(2);
    expect(wide[0].y).toBe(wide[1].y);
  });

  it("Éventail : tourné autour du pied comme le CSS, la vedette droite et devant", () => {
    for (const format of FREE_FORMATS) {
      const fan = layoutToFree("FAN", format, 5);
      expect(fan.map((s) => s.rot)).toEqual([0, -8, 8, -16, 16]);
      expect(fan[0].layer).toBeGreaterThan(Math.max(...fan.slice(1).map((s) => s.layer)));
      // Pieds sur un arc : les cartes extérieures descendent
      expect(fan[3].y).toBeGreaterThan(fan[1].y);
      expect(fan[1].y).toBeGreaterThan(fan[0].y);
      // Symétrique
      expect(fan[1].x + fan[2].x).toBeCloseTo(2 * fan[0].x, -1);
      expect(fan[1].y).toBe(fan[2].y);
    }
  });

  it("Frise : une grille rangée au nombre de cartes", () => {
    const five = layoutToFree("FRIEZE", "3x4", 5);
    expect(five).toHaveLength(5);
    expect(new Set(five.map((s) => s.w)).size).toBe(1);
    const twenty = layoutToFree("FRIEZE", "16x9", 20);
    expect(twenty).toHaveLength(20);
    expect(twenty[0].w).toBeLessThan(five[0].w);
  });

  it("moins de cartes que de cases : les premières cases ; plus : au-dessus, plus petites", () => {
    expect(layoutToFree("GRID_3X3", "1x1", 4)).toEqual(layoutToFree("GRID_3X3", "1x1", 9).slice(0, 4));
    expect(layoutToFree("SOLO", "3x4", 0)).toEqual([]);
    const slots = layoutToFree("DUO", "3x4", 5, 42);
    expect(slots).toHaveLength(5);
    const extra = slots.slice(2);
    for (const s of extra) {
      expect(s.hero).toBe(false);
      expect(s.layer).toBeGreaterThan(slots[0].layer);
      expect(s.w).toBeLessThan(slots[0].w);
    }
    expect(layoutToFree("DUO", "3x4", 5, 42)).toEqual(slots);
  });
});

describe("vitrine figée convertie en composition libre", () => {
  it("chaque carte à sa position, cases vides sautées, sans monture", () => {
    const comp = layoutToComposition("FEATURED_4", "3x4", ["a", null, "b", "c", null]);
    const places = layoutToFree("FEATURED_4", "3x4", 5, 0, () => "shadow");
    expect(comp.nodes.map((n) => (n.kind === "card" ? [n.cardId, n.x, n.y, n.w, n.mount] : null))).toEqual([
      ["a", places[0].x, places[0].y, places[0].w, "shadow"],
      ["b", places[2].x, places[2].y, places[2].w, "shadow"],
      ["c", places[3].x, places[3].y, places[3].w, "shadow"],
    ]);
  });

  it("image de partage d'une vitrine figée : habillage du décor, vedette au rouleau", () => {
    const comp = layoutToComposition("FEATURED_4", "3x4", ["a", null, "b", "c", null], { mountOf: (hero) => themeMount("tokonoma", hero) });
    // Places calculées avec les montures du décor (rouleau de la vedette, étagères)
    const places = layoutToFree("FEATURED_4", "3x4", 5, 0, (hero) => (hero ? "kakejiku" : "shelf"));
    expect(comp.format).toBe("3x4");
    expect(comp.nodes.map((n) => (n.kind === "card" ? [n.cardId, n.x, n.y, n.w, n.mount] : null))).toEqual([
      ["a", places[0].x, places[0].y, places[0].w, "kakejiku"],
      ["b", places[2].x, places[2].y, places[2].w, "shelf"],
      ["c", places[3].x, places[3].y, places[3].w, "shelf"],
    ]);
  });

  it("Éventail : la vedette passe au premier plan (dernier nœud)", () => {
    const comp = layoutToComposition("FAN", "16x9", ["hero", "l1", "r1", "l2", "r2"], { mountOf: (hero) => themeMount("ema", hero) });
    expect(comp.nodes.map((n) => (n.kind === "card" ? n.cardId : "")).at(-1)).toBe("hero");
    expect(comp.nodes.every((n) => n.kind === "card" && n.mount === "ema")).toBe(true);
  });

  it("Frise : les cartes à la suite, une carte en double n'est posée qu'une fois", () => {
    const comp = layoutToComposition("FRIEZE", "1x1", [null, "a", "b", "a", null, "c"]);
    expect(comp.nodes.map((n) => (n.kind === "card" ? n.cardId : ""))).toEqual(["a", "b", "c"]);
    expect(comp.nodes.every((n) => n.kind === "card" && n.mount === "shadow")).toBe(true);
  });
});
