import { describe, expect, it } from "vitest";
import {
  angleFromCenter,
  applyPinch,
  boundsOf,
  boxesCollide,
  clampCenter,
  cornerOf,
  corners,
  fromIso,
  normalizeAngle,
  overlapArea,
  pinchTransform,
  pointInBox,
  resizeFromCorner,
  rotate,
  snapAngle,
  toIso,
  type Box,
  type Corner,
} from "./geometry";

const box = (over: Partial<Box> = {}): Box => ({ cx: 0, cy: 0, w: 100, h: 140, rot: 0, ...over });
const close = (a: { x: number; y: number }, b: { x: number; y: number }, digits = 6) => {
  expect(a.x).toBeCloseTo(b.x, digits);
  expect(a.y).toBeCloseTo(b.y, digits);
};

describe("géométrie de la vitrine libre", () => {
  it("unités isotropes : aller-retour, et le y d'une toile 3:4 s'allonge", () => {
    for (const format of ["3x4", "1x1", "16x9"] as const) {
      const p = { x: 1234, y: 8765 };
      close(fromIso(format, toIso(format, p)), p);
    }
    expect(toIso("3x4", { x: 0, y: 7500 }).y).toBeCloseTo(10_000);
    expect(toIso("16x9", { x: 0, y: 10_000 }).y).toBeCloseTo(5625);
  });

  it("angles ramenés dans ]-180, 180], sans -0", () => {
    expect(normalizeAngle(190)).toBe(-170);
    expect(normalizeAngle(-180)).toBe(180);
    expect(normalizeAngle(540)).toBe(180);
    expect(Object.is(normalizeAngle(-360), 0)).toBe(true);
    expect(normalizeAngle(-45)).toBe(-45);
  });

  it("rotation : identités (360°, inverse, composition)", () => {
    const v = { x: 3, y: -7 };
    close(rotate(v, 360), v);
    close(rotate(rotate(v, 37), -37), v);
    close(rotate(rotate(v, 20), 25), rotate(v, 45));
    // Sens horaire avec y vers le bas, comme rotate() en CSS : le haut part vers la droite
    close(rotate({ x: 0, y: -1 }, 90), { x: 1, y: 0 });
  });

  it("coins : sans rotation, puis un quart de tour échange largeur et hauteur de la boîte englobante", () => {
    const b = box({ cx: 50, cy: 70 });
    expect(corners(b).map((p) => [p.x, p.y])).toEqual([
      [0, 0],
      [100, 0],
      [100, 140],
      [0, 140],
    ]);
    const r = boundsOf(box({ rot: 90 }));
    expect(r.maxX - r.minX).toBeCloseTo(140);
    expect(r.maxY - r.minY).toBeCloseTo(100);
    const d = boundsOf(box({ rot: 45 }));
    expect(d.maxX - d.minX).toBeCloseTo((100 + 140) / Math.SQRT2);
  });

  it("point dans une boîte pivotée", () => {
    const b = box({ rot: 45 });
    expect(pointInBox({ x: 0, y: 0 }, b)).toBe(true);
    // Coin de la boîte englobante, hors de la carte tournée
    const r = boundsOf(b);
    expect(pointInBox({ x: r.maxX - 1, y: r.maxY - 1 }, b)).toBe(false);
    for (const c of corners(b)) expect(pointInBox(c, b)).toBe(true);
  });

  it("collision par axes séparateurs : se toucher n'est pas se recouvrir, une boîte tournée peut passer à côté", () => {
    expect(boxesCollide(box(), box({ cx: 99 }))).toBe(true);
    expect(boxesCollide(box(), box({ cx: 100 }))).toBe(false);
    expect(boxesCollide(box(), box({ cx: 101 }))).toBe(false);
    // Deux losanges dont les boîtes englobantes se recouvrent mais pas les cartes
    const a = box({ w: 100, h: 100, rot: 45 });
    const b = box({ w: 100, h: 100, rot: 45, cx: 100, cy: 100 });
    const ra = boundsOf(a);
    const rb = boundsOf(b);
    expect(ra.maxX > rb.minX && ra.maxY > rb.minY).toBe(true);
    expect(boxesCollide(a, b)).toBe(false);
  });

  it("aire du recouvrement", () => {
    expect(overlapArea(box(), box({ cx: 50 }))).toBeCloseTo(50 * 140);
    expect(overlapArea(box(), box({ cx: 200 }))).toBe(0);
    expect(overlapArea(box(), box())).toBeCloseTo(100 * 140);
    // Même carte tournée sur elle-même : recouvrement partiel, symétrique
    const ab = overlapArea(box(), box({ rot: 30 }));
    expect(ab).toBeGreaterThan(0);
    expect(ab).toBeLessThan(100 * 140);
    expect(overlapArea(box({ rot: 30 }), box())).toBeCloseTo(ab);
  });

  it("centre ramené dans la toile, sans effet sur un centre déjà dedans (idempotent)", () => {
    expect(clampCenter({ x: -5, y: 12_000 })).toEqual({ x: 0, y: 10_000 });
    const p = { x: 4000, y: 9999 };
    expect(clampCenter(p)).toEqual(p);
    expect(clampCenter(clampCenter({ x: 20_000, y: -1 }))).toEqual(clampCenter({ x: 20_000, y: -1 }));
  });

  it("aimantation de l'angle à 3° près, sinon angle entier", () => {
    expect(snapAngle(2.4)).toBe(0);
    expect(snapAngle(-13)).toBe(-15);
    expect(snapAngle(47.9)).toBe(45);
    expect(snapAngle(88)).toBe(90);
    expect(snapAngle(178)).toBe(180);
    expect(snapAngle(-179)).toBe(180);
    expect(snapAngle(30.4)).toBe(30);
    expect(snapAngle(-21.6)).toBe(-22);
    expect(snapAngle(5, 1)).toBe(5);
  });

  it("angle de la poignée de rotation : 0 au-dessus, 90 à droite", () => {
    expect(angleFromCenter({ x: 0, y: 0 }, { x: 0, y: -10 })).toBeCloseTo(0);
    expect(angleFromCenter({ x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(90);
    expect(angleFromCenter({ x: 0, y: 0 }, { x: -10, y: 0 })).toBeCloseTo(-90);
  });

  describe("redimensionnement par un coin", () => {
    const bounds = { minW: 10, maxW: 1000 };
    const opposite: Record<Corner, Corner> = { nw: "se", ne: "sw", se: "nw", sw: "ne" };

    it.each([0, 30, -75, 160])("rapport gardé et coin opposé immobile, rotation %i°", (rot) => {
      const b = box({ cx: 300, cy: 200, rot });
      for (const corner of ["nw", "ne", "se", "sw"] as Corner[]) {
        const anchor = cornerOf(b, opposite[corner]);
        // Le coin tiré là où il serait à l'échelle 1,5
        const target = cornerOf({ ...b, cx: anchor.x + (b.cx - anchor.x) * 1.5, cy: anchor.y + (b.cy - anchor.y) * 1.5, w: 150, h: 210 }, corner);
        const r = resizeFromCorner(b, corner, target, bounds);
        expect(r.w).toBeCloseTo(150);
        expect(r.h / r.w).toBeCloseTo(1.4);
        expect(r.rot).toBe(rot);
        close(cornerOf(r, opposite[corner]), anchor);
        close(cornerOf(r, corner), target);
      }
    });

    it("le pointeur hors de la diagonale est projeté dessus", () => {
      const b = box({ cx: 50, cy: 70 });
      // Pointeur à droite du coin se : seule la composante sur la diagonale compte
      const r = resizeFromCorner(b, "se", { x: 200, y: 140 }, bounds);
      expect(r.w).toBeCloseTo((200 * 1 + 140 * 1.4) / (1 + 1.4 * 1.4));
      close(cornerOf(r, "nw"), { x: 0, y: 0 });
    });

    it("depuis le centre : le centre ne bouge pas", () => {
      const b = box({ cx: 10, cy: 20, rot: 40 });
      const target = cornerOf({ ...b, w: 50, h: 70 }, "ne");
      const r = resizeFromCorner(b, "ne", target, { ...bounds, fromCenter: true });
      expect(r.w).toBeCloseTo(50);
      expect([r.cx, r.cy]).toEqual([10, 20]);
    });

    it("bornes et jamais de retournement", () => {
      const b = box({ cx: 50, cy: 70 });
      const past = resizeFromCorner(b, "se", { x: -500, y: -500 }, bounds);
      expect(past.w).toBe(10);
      close(cornerOf(past, "nw"), { x: 0, y: 0 });
      expect(resizeFromCorner(b, "se", { x: 9000, y: 9000 }, bounds).w).toBe(1000);
    });
  });

  describe("deux doigts", () => {
    it("échelle, rotation et translation du milieu", () => {
      const p = pinchTransform(
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        [
          { x: 10, y: 10 },
          { x: 10, y: 210 },
        ],
      );
      expect(p.scale).toBeCloseTo(2);
      expect(p.rotation).toBeCloseTo(90);
      expect(p.origin).toEqual({ x: 50, y: 0 });
      expect(p.translation).toEqual({ x: -40, y: 110 });
    });

    it("doigts confondus : rien ne bouge d'échelle ni de rotation", () => {
      const p = pinchTransform(
        [
          { x: 5, y: 5 },
          { x: 5, y: 5 },
        ],
        [
          { x: 8, y: 9 },
          { x: 8, y: 9 },
        ],
      );
      expect(p.scale).toBe(1);
      expect(p.rotation).toBe(0);
    });

    it("la carte suit les doigts : le point sous le doigt reste sous le doigt", () => {
      const b = box({ cx: 100, cy: 100, rot: 10 });
      const start: [{ x: number; y: number }, { x: number; y: number }] = [
        { x: 80, y: 100 },
        { x: 120, y: 100 },
      ];
      const now: [{ x: number; y: number }, { x: number; y: number }] = [
        { x: 200, y: 180 },
        { x: 200, y: 240 },
      ];
      const p = pinchTransform(start, now);
      const r = applyPinch(b, p);
      expect(r.w).toBeCloseTo(150);
      expect(r.rot).toBeCloseTo(100);
      // Le premier doigt était à (-20, 0) du centre, dans le repère de la carte avant rotation de 10°
      const local = rotate({ x: start[0].x - b.cx, y: start[0].y - b.cy }, -b.rot);
      const after = rotate({ x: local.x * 1.5, y: local.y * 1.5 }, r.rot);
      close({ x: r.cx + after.x, y: r.cy + after.y }, now[0]);
    });

    it("bornée : l'échelle appliquée suit la borne", () => {
      const b = box({ cx: 0, cy: 0 });
      const p = pinchTransform(
        [
          { x: -10, y: 0 },
          { x: 10, y: 0 },
        ],
        [
          { x: -100, y: 0 },
          { x: 100, y: 0 },
        ],
      );
      const r = applyPinch(b, p, { minW: 10, maxW: 300 });
      expect(r.w).toBe(300);
      expect(r.h).toBeCloseTo(420);
    });
  });
});
