import { describe, expect, it } from "vitest";
import { editorReducer, initEditor } from "./editor";
import { fieldBounds, fieldValue, parseField, withField } from "./inspector";
import type { Composition, FreeCardNode, FreeOrnamentNode } from "./model";
import { canvasTransform, fitView, visibleCenter, zoomAt } from "./viewport";

const card: FreeCardNode = { kind: "card", cardId: "a", x: 2550, y: 4000, w: 2600, rot: -12, mount: "shadow" };
const label: FreeOrnamentNode = { kind: "ornament", id: "t1", ornament: "TEXT", style: "text-dela-shu", text: "Kiraku", x: 5000, y: 900, w: 4200, rot: 0, flip: false };

describe("inspecteur : champs chiffrés", () => {
  it("valeurs affichées : % de la toile, degrés", () => {
    expect(fieldValue(card, "x")).toBe(25.5);
    expect(fieldValue(card, "y")).toBe(40);
    expect(fieldValue(card, "w")).toBe(26);
    expect(fieldValue(card, "rot")).toBe(-12);
    expect(fieldBounds(card, "w", "3x4")).toEqual({ min: 6, max: 95.23 });
    expect(fieldBounds(label, "rot", "1x1")).toEqual({ min: -180, max: 180 });
  });

  it("lecture tolérante : virgule, point, signes % et °, moins typographique ; refus du reste", () => {
    expect(parseField("12,5")).toBe(12.5);
    expect(parseField(" 12.5 % ")).toBe(12.5);
    expect(parseField("−15°")).toBe(-15);
    expect(parseField("+7")).toBe(7);
    expect(parseField(".5")).toBe(0.5);
    expect(parseField("")).toBeNull();
    expect(parseField("abc")).toBeNull();
    expect(parseField("1e5")).toBeNull();
    expect(parseField("12,5,3")).toBeNull();
  });

  it("nouvelle géométrie bornée, en un seul pas d'annulation", () => {
    expect(withField(card, 0, "x", 140, "3x4")).toEqual({ key: "card:a", x: 10_000, y: 4000, w: 2600, rot: -12 });
    expect(withField(card, 0, "w", 1, "3x4").w).toBe(600);
    expect(withField(card, 0, "rot", 190.4, "3x4").rot).toBe(-170);
    expect(withField(label, 1, "y", 12.345, "1x1")).toMatchObject({ key: "ornament:t1", y: 1235 });
    const comp: Composition = { format: "3x4", nodes: [card, label] };
    let s = initEditor(comp);
    s = editorReducer(s, { type: "commit", nodes: [withField(s.composition.nodes[0], 0, "y", 55, "3x4")] });
    expect(s.composition.nodes[0].y).toBe(5500);
    expect(s.past).toHaveLength(1);
  });
});

describe("centre visible de la toile", () => {
  it("vue ajustée : le centre de la toile ; zoomée dans un coin : ce coin, ramené dans la toile", () => {
    const viewport = { width: 375, height: 600 };
    const view = fitView(viewport, "3x4", 28);
    expect(visibleCenter(view, viewport, "3x4")).toEqual({ x: 5000, y: 5000 });
    const zoomed = zoomAt(view, 4, { x: canvasTransform(view, viewport, "3x4", 28).x, y: canvasTransform(view, viewport, "3x4", 28).y }, viewport, "3x4", 28);
    const c = visibleCenter(zoomed, viewport, "3x4");
    expect(c.x).toBeLessThan(5000);
    expect(c.y).toBeLessThan(5000);
    expect(c.x).toBeGreaterThanOrEqual(0);
  });
});
