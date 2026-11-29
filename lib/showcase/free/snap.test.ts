import { describe, expect, it } from "vitest";
import type { Rect } from "./geometry";
import { snapMove, snapWidth, type SnapInput } from "./snap";

const rect = (minX: number, minY: number, w: number, h: number): Rect => ({ minX, minY, maxX: minX + w, maxY: minY + h });
const canvas = { w: 10_000, h: 13_333 };
// Zoom : 0,03 px par unité, seuil de 6 px = 200 unités
const base = (over: Partial<SnapInput>): SnapInput => ({ moving: rect(0, 0, 1000, 1400), others: [], canvas, pxPerUnit: 0.03, grid: false, ...over });

describe("aimantation d'un déplacement", () => {
  it("rien à portée : aucun décalage, aucun guide", () => {
    expect(snapMove(base({ moving: rect(3333, 3000, 1000, 1400) }))).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  it("bord gauche sur le bord droit d'un voisin, centres alignés, avec leurs guides", () => {
    const other = rect(1000, 3000, 1000, 1400);
    const r = snapMove(base({ moving: rect(2120, 3090, 1000, 1400), others: [other] }));
    expect(r.dx).toBeCloseTo(-120);
    expect(r.dy).toBeCloseTo(-90);
    expect(r.guides).toContainEqual(expect.objectContaining({ kind: "line", axis: "x", pos: 2000, source: "edge" }));
    expect(r.guides).toContainEqual(expect.objectContaining({ kind: "line", axis: "y", pos: 3700, source: "center" }));
  });

  it("le seuil suit le zoom : même écart à l'écran, même aimant", () => {
    const other = rect(1000, 3000, 1000, 1400);
    const moving = rect(2300, 7000, 1000, 1400);
    // 300 unités : hors de portée à 0,03 px/unité (9 px), à portée à 0,015 px/unité (4,5 px)
    expect(snapMove(base({ moving, others: [other] })).dx).toBe(0);
    expect(snapMove(base({ moving, others: [other], pxPerUnit: 0.015 })).dx).toBeCloseTo(-300);
    expect(snapMove(base({ moving, others: [other], pxPerUnit: 0.015, thresholdPx: 2 })).dx).toBe(0);
  });

  it("axes et bords de la toile", () => {
    const r = snapMove(base({ moving: rect(4400, 6000, 1000, 1400) }));
    // Centre 4900 → axe vertical 5000
    expect(r.dx).toBeCloseTo(100);
    expect(r.guides).toContainEqual(expect.objectContaining({ kind: "line", axis: "x", pos: 5000, source: "canvas" }));
    expect(snapMove(base({ moving: rect(80, 13_333 - 1400 - 50, 1000, 1400) }))).toMatchObject({ dx: -80, dy: 50 });
  });

  it("le plus proche l'emporte", () => {
    const r = snapMove(base({ moving: rect(2970, 9000, 1000, 1400), others: [rect(1000, 1000, 2000, 500), rect(1000, 3000, 1900, 500)] }));
    // Bord gauche en 2970 : 3000 (à 30) plutôt que 2900 (à 70)
    expect(r.dx).toBeCloseTo(30);
  });

  it("grille de 5 % seulement sans autre aimant à portée", () => {
    const moving = rect(1530, 6000, 1000, 1400);
    expect(snapMove(base({ moving })).dx).toBe(0);
    expect(snapMove(base({ moving, grid: true })).dx).toBeCloseTo(-30);
    // Un voisin à portée passe avant la grille
    expect(snapMove(base({ moving, grid: true, others: [rect(0, 0, 1580, 400)] })).dx).toBeCloseTo(50);
  });

  it("espacements égaux : au milieu de deux voisins", () => {
    const left = rect(1000, 5000, 1000, 1400);
    const right = rect(5000, 5000, 1000, 1400);
    // Place libre entre 2000 et 5000, carte de 1000 : écart de 1000 de chaque côté → bord gauche en 3000
    const r = snapMove(base({ moving: rect(3080, 5200, 1000, 1400), others: [left, right] }));
    expect(r.dx).toBeCloseTo(-80);
    const gaps = r.guides.filter((g) => g.kind === "gap");
    expect(gaps).toHaveLength(2);
    for (const g of gaps) if (g.kind === "gap") expect(g.to - g.from).toBeCloseTo(1000);
  });

  it("espacements égaux : même écart que deux voisins de la rangée", () => {
    const a = rect(500, 5000, 1000, 1400);
    const b = rect(2300, 5000, 1000, 1400);
    // Écart a-b de 800 ; la carte qu'on pose à droite de b se cale à 800 de lui
    const r = snapMove(base({ moving: rect(4180, 5100, 1000, 1400), others: [a, b], spacing: true }));
    expect(r.dx).toBeCloseTo(-80);
    expect(r.guides.filter((g) => g.kind === "gap")).toHaveLength(2);
    // Sans espacements : l'axe de la toile (bord droit à 180 de 5000) reprend la main
    expect(snapMove(base({ moving: rect(4180, 5100, 1000, 1400), others: [a, b], spacing: false })).dx).toBeCloseTo(-180);
  });

  it("déterministe", () => {
    const input = base({ moving: rect(2120, 3090, 1000, 1400), others: [rect(1000, 3000, 1000, 1400), rect(7000, 100, 500, 700)], grid: true });
    expect(snapMove(input)).toEqual(snapMove(structuredClone(input)));
  });
});

describe("aimantation d'une largeur", () => {
  it("même largeur qu'un voisin à portée, sinon inchangée", () => {
    // 120 unités : hors de portée à 0,06 px/unité (7,2 px), à portée à 0,03 (3,6 px)
    expect(snapWidth(2480, [2600, 1500], 0.06)).toEqual({ w: 2480, matched: null });
    expect(snapWidth(2480, [2600, 1500], 0.03)).toEqual({ w: 2600, matched: 2600 });
    expect(snapWidth(1550, [2600, 1500, 1580], 0.03)).toEqual({ w: 1580, matched: 1580 });
  });
});
