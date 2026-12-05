import { describe, expect, it } from "vitest";
import { appearanceSchema, parseAppearance, resolveAppearance } from "./appearance";
import { applyGesture, artStyle, artTransform, clampFraming, orientTransform, wrapRotation } from "./framing";

describe("cadrage des illustrations", () => {
  it("sans réglage nouveau, la même transformation qu'avant", () => {
    expect(artTransform({ focalX: 50, focalY: 0, zoom: 1 })).toBe("scale(1)");
    expect(artStyle({ focalX: 30, focalY: 10, zoom: 1.5 })).toEqual({ objectPosition: "30% 10%", transform: "scale(1.5)", transformOrigin: "30% 10%" });
  });
  it("déplacement, rotation puis zoom en miroir, dans cet ordre", () => {
    expect(artTransform({ focalX: 50, focalY: 0, zoom: 2, mirror: true, rotate: -15, panX: 10, panY: -5 })).toBe("translate(10%, -5%) rotate(-15deg) scale(-2, 2)");
    expect(artTransform({ focalX: 50, focalY: 0, zoom: 1, mirror: true })).toBe("scale(-1, 1)");
  });
  it("orientation seule pour les recadrages du combat", () => {
    expect(orientTransform({})).toBeUndefined();
    expect(orientTransform({ mirror: true, rotate: 90 })).toBe("rotate(90deg) scaleX(-1)");
  });
  it("rotation ramenée entre -180 et 180", () => {
    expect(wrapRotation(270)).toBe(-90);
    expect(wrapRotation(-270)).toBe(90);
    expect(wrapRotation(180)).toBe(180);
    expect(wrapRotation(-180)).toBe(-180);
    expect(wrapRotation(450)).toBe(90);
  });
  it("bornes du schéma après un geste", () => {
    expect(clampFraming({ zoom: 9, panX: 250, panY: -250, rotate: 190 })).toEqual({ zoom: 4, panX: 100, panY: -100, rotate: -170 });
    expect(clampFraming({ zoom: 0.1 })).toEqual({ zoom: 0.5 });
  });
  it("un geste s'ajoute au cadrage en % du cadre de l'image", () => {
    const next = applyGesture({ panX: 5, zoom: 2 }, { dx: 50, dy: -20, scale: 1.5, angle: 10 }, { width: 200, height: 100 });
    expect(next).toMatchObject({ panX: 30, panY: -20, zoom: 3, rotate: 10 });
  });
});

describe("apparence : nouvelles clés du cadrage", () => {
  it("les nouvelles clés passent, et une carte sans elles ne change pas", () => {
    expect(parseAppearance({ mirror: true, rotate: -45, panX: 12.5, panY: -3, zoom: 0.5 })).toEqual({ mirror: true, rotate: -45, panX: 12.5, panY: -3, zoom: 0.5 });
    expect(resolveAppearance(undefined, { zoom: 1.2 })).toMatchObject({ zoom: 1.2, mirror: false, rotate: 0, panX: 0, panY: 0 });
  });
  it("refuse les valeurs hors bornes", () => {
    expect(appearanceSchema.safeParse({ rotate: 200 }).success).toBe(false);
    expect(appearanceSchema.safeParse({ panX: -101 }).success).toBe(false);
    expect(appearanceSchema.safeParse({ zoom: 4.5 }).success).toBe(false);
    expect(appearanceSchema.safeParse({ zoom: 0.4 }).success).toBe(false);
  });
});
