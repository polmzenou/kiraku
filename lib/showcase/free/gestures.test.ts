import { describe, expect, it } from "vitest";
import { canvasIso, maxCardWidth, minCardWidth } from "./formats";
import { boundsOf, cornerOf, type Box } from "./geometry";
import {
  DRAG_SLOP,
  geometryOf,
  handleLayout,
  HANDLE_ZONE,
  isDrag,
  keyCommand,
  lassoKeys,
  moveSelection,
  NUDGE_STEP,
  NUDGE_STEP_LARGE,
  otherRects,
  otherWidths,
  pinchNodes,
  rectOf,
  resizeNode,
  rotateNode,
  ROTATE_STEP,
  type KeyLike,
} from "./gestures";
import { nodeBox, type Composition, type FreeCardNode } from "./model";

const card = (cardId: string, x: number, y: number, w = 2000, rot = 0, mount: FreeCardNode["mount"] = "shadow"): FreeCardNode => ({
  kind: "card",
  cardId,
  x,
  y,
  w,
  rot,
  mount,
});
const comp: Composition = { format: "1x1", nodes: [card("a", 2000, 2000), card("b", 7000, 2000), card("c", 5000, 7500, 3000)] };
const snapOff = { magnet: false, grid: false, pxPerUnit: 0.05 };
const snapOn = { magnet: true, grid: true, pxPerUnit: 0.05 };

describe("seuils et poignées", () => {
  it("un appui devient un glissé au-delà de 6 px", () => {
    expect(isDrag(3, 4)).toBe(false);
    expect(isDrag(DRAG_SLOP, 0)).toBe(false);
    expect(isDrag(5, 5)).toBe(true);
  });

  it("poignées d'une grande carte sur ses coins, sorties d'une petite carte", () => {
    expect(handleLayout(200, 280).offset).toBe(0);
    const small = handleLayout(40, 56);
    expect(small.offset).toBeGreaterThan(0);
    // Le milieu de la petite carte reste à attraper : chaque zone en couvre au plus le quart de chaque côté
    expect(HANDLE_ZONE / 2 - small.offset).toBeLessThanOrEqual(40 / 4 + 1e-9);
    expect(small.rotate).toBeGreaterThan(handleLayout(200, 280).rotate);
    expect(handleLayout(0, 0).offset).toBe(HANDLE_ZONE / 2);
  });
});

describe("déplacement", () => {
  const moving = [nodeBox(comp.nodes[0], "1x1")];
  it("sans aimant : le décalage du pointeur", () => {
    expect(moveSelection(moving, [], { x: 123, y: -45 }, "1x1", snapOff)).toEqual({ dx: 123, dy: -45, guides: [] });
  });

  it("aimanté au centre de la toile, avec son guide", () => {
    // Centre de la carte à 4 990 : à 10 unités (0,5 px) de l'axe vertical de la toile
    const r = moveSelection(moving, [], { x: 2990, y: 0 }, "1x1", snapOn);
    expect(r.dx).toBeCloseTo(3000);
    expect(r.guides.some((g) => g.kind === "line" && g.axis === "x" && g.pos === 5000)).toBe(true);
  });

  it("aimanté au bord d'une autre carte", () => {
    const others = otherRects(comp, new Set(["card:a"]));
    const bRect = boundsOf(nodeBox(comp.nodes[1], "1x1"));
    const aRect = boundsOf(moving[0]);
    // Le bord droit de a à 40 unités du bord gauche de b (2 px au zoom 0,05)
    const r = moveSelection(moving, others, { x: bRect.minX - aRect.maxX - 40, y: 0 }, "1x1", { ...snapOn, grid: false });
    expect(aRect.maxX + r.dx).toBeCloseTo(bRect.minX);
  });

  it("Maj : seulement le long de l'axe dominant", () => {
    const r = moveSelection(moving, [], { x: 800, y: 120 }, "1x1", snapOff, true);
    expect(r).toEqual({ dx: 800, dy: 0, guides: [] });
    const v = moveSelection(moving, [], { x: 50, y: -900 }, "1x1", snapOff, true);
    expect(v.dx).toBe(0);
    expect(v.dy).toBe(-900);
  });

  it("le centre de chaque carte reste dans la toile", () => {
    const { w, h } = canvasIso("1x1");
    const group = [nodeBox(comp.nodes[0], "1x1"), nodeBox(comp.nodes[1], "1x1")];
    const r = moveSelection(group, [], { x: 9000, y: -9000 }, "1x1", snapOff);
    expect(Math.max(...group.map((b) => b.cx + r.dx))).toBeCloseTo(w);
    expect(Math.min(...group.map((b) => b.cy + r.dy))).toBeCloseTo(0);
    expect(h).toBe(w);
  });
});

describe("coin, rotation, pincement", () => {
  const box: Box = nodeBox(card("x", 5000, 5000, 2000), "3x4");
  const bounds = { minW: minCardWidth("3x4"), maxW: maxCardWidth("3x4") };

  it("le coin opposé reste immobile, le rapport 5:7 est gardé", () => {
    const anchor = cornerOf(box, "nw");
    const se = cornerOf(box, "se");
    const { box: next } = resizeNode(box, "se", { x: se.x + 500, y: se.y + 700 }, bounds, { format: "3x4" });
    expect(next.w).toBeCloseTo(2500);
    expect(next.h / next.w).toBeCloseTo(1.4);
    const a = cornerOf(next, "nw");
    expect(a.x).toBeCloseTo(anchor.x);
    expect(a.y).toBeCloseTo(anchor.y);
  });

  it("Alt : depuis le centre ; largeur bornée par le format", () => {
    const se = cornerOf(box, "se");
    const { box: centered } = resizeNode(box, "se", { x: se.x + 500, y: se.y + 700 }, bounds, { format: "3x4", fromCenter: true });
    expect(centered.cx).toBeCloseTo(box.cx);
    expect(centered.w).toBeCloseTo(3000);
    const { box: tiny } = resizeNode(box, "se", { x: box.cx - 5000, y: box.cy - 5000 }, bounds, { format: "3x4" });
    expect(tiny.w).toBe(bounds.minW);
  });

  it("largeur aimantée à celle d'une autre carte", () => {
    const se = cornerOf(box, "se");
    const r = resizeNode(box, "se", { x: se.x + 980, y: se.y + 1372 }, bounds, {
      format: "3x4",
      otherWidths: [3000],
      snap: { magnet: true, grid: false, pxPerUnit: 0.1 },
    });
    expect(r.matched).toBe(3000);
    expect(r.box.w).toBeCloseTo(3000);
  });

  it("rotation par la poignée : aimantée à 0, 15, 45, 90 ; Maj par pas de 15°", () => {
    const c = { x: 0, y: 0 };
    const top = { x: 0, y: -100 };
    expect(rotateNode(0, c, top, { x: 100, y: 0 }, { magnet: true })).toBe(90);
    expect(rotateNode(0, c, top, { x: 100, y: -97 }, { magnet: false })).toBe(46);
    expect(rotateNode(0, c, top, { x: 100, y: -97 }, { magnet: true })).toBe(45);
    expect(rotateNode(10, c, top, { x: 100, y: -97 }, { magnet: false, step15: true })).toBe(60);
    expect(rotateNode(170, c, top, { x: 100, y: -100 }, { magnet: false })).toBe(-145);
  });

  it("pincement : agrandit et tourne autour du milieu des doigts, borné", () => {
    const start: [{ x: number; y: number }, { x: number; y: number }] = [
      { x: 4000, y: 6000 },
      { x: 6000, y: 6000 },
    ];
    const [next] = pinchNodes([box], [bounds], start, [{ x: 3500, y: 6000 }, { x: 6500, y: 6000 }], "3x4");
    expect(next.w).toBeCloseTo(3000);
    expect(next.cx).toBeCloseTo(box.cx);
    const [turned] = pinchNodes([box], [bounds], start, [{ x: 5000, y: 5000 }, { x: 5000, y: 7000 }], "3x4");
    expect(turned.rot).toBe(90);
    const [huge] = pinchNodes([box], [bounds], start, [{ x: 0, y: 6000 }, { x: 10_000, y: 6000 }], "3x4");
    expect(huge.w).toBe(bounds.maxW);
  });

  it("géométrie entière, centre dans la toile, en pb", () => {
    expect(geometryOf("card:x", { cx: -20, cy: 5000.6, w: 2000.4, h: 0, rot: 181.2 }, "16x9")).toEqual({
      key: "card:x",
      x: 0,
      y: 8890,
      w: 2000,
      rot: -179,
    });
  });
});

describe("lasso et aimants", () => {
  it("le lasso prend les nœuds qu'il touche, monture comprise", () => {
    expect(lassoKeys(comp, rectOf({ x: 0, y: 0 }, { x: 4000, y: 3000 }))).toEqual(["card:a"]);
    expect(lassoKeys(comp, rectOf({ x: 9000, y: 9000 }, { x: 0, y: 0 }))).toEqual(["card:a", "card:b", "card:c"]);
    const scrolled: Composition = { format: "1x1", nodes: [card("k", 5000, 5000, 2000, 0, "kakejiku")] };
    // Juste au-dessus de la carte, sur son rouleau
    expect(lassoKeys(scrolled, rectOf({ x: 4900, y: 3300 }, { x: 5100, y: 3500 }))).toEqual(["card:k"]);
    expect(lassoKeys(comp, rectOf({ x: 0, y: 0 }, { x: 9000, y: 9000 }), (n) => n.kind !== "card")).toEqual([]);
  });

  it("largeurs des autres cartes, sans la sélection ni doublon", () => {
    expect(otherWidths(comp, new Set(["card:c"]), "card")).toEqual([2000]);
    expect(otherRects(comp, new Set(["card:a", "card:b"]))).toHaveLength(1);
  });
});

describe("raccourcis clavier", () => {
  const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key: k, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...mods });
  it("flèches, taille, rotation, plans, retrait", () => {
    expect(keyCommand(key("ArrowLeft"))).toEqual({ type: "nudge", dx: -NUDGE_STEP, dy: 0 });
    expect(keyCommand(key("ArrowDown", { shiftKey: true }))).toEqual({ type: "nudge", dx: 0, dy: NUDGE_STEP_LARGE });
    expect(keyCommand(key("+"))).toMatchObject({ type: "scale" });
    expect((keyCommand(key("-")) as { factor: number }).factor).toBeLessThan(1);
    expect(keyCommand(key("]"))).toEqual({ type: "rotate", delta: ROTATE_STEP });
    expect(keyCommand(key("{", { shiftKey: true }))).toEqual({ type: "rotate", delta: -1 });
    expect(keyCommand(key("PageUp"))).toEqual({ type: "reorder", to: "forward" });
    expect(keyCommand(key("PageDown", { shiftKey: true }))).toEqual({ type: "reorder", to: "back" });
    expect(keyCommand(key("Delete"))).toEqual({ type: "remove" });
    expect(keyCommand(key("Escape"))).toEqual({ type: "escape" });
    expect(keyCommand(key("a"))).toBeNull();
  });

  it("Ctrl ou Cmd : annuler, rétablir, enregistrer, tout sélectionner", () => {
    expect(keyCommand(key("z", { ctrlKey: true }))).toEqual({ type: "undo" });
    expect(keyCommand(key("Z", { metaKey: true, shiftKey: true }))).toEqual({ type: "redo" });
    expect(keyCommand(key("y", { ctrlKey: true }))).toEqual({ type: "redo" });
    expect(keyCommand(key("s", { metaKey: true }))).toEqual({ type: "save" });
    expect(keyCommand(key("a", { ctrlKey: true }))).toEqual({ type: "selectAll" });
    expect(keyCommand(key("ArrowLeft", { altKey: true }))).toBeNull();
  });
});
