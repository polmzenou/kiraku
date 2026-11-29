import { describe, expect, it } from "vitest";
import { canvasIso } from "./formats";
import { pinchTransform } from "./geometry";
import { canvasToScreen, clampView, fitScale, fitView, MAX_ZOOM, MIN_ZOOM, panBy, pinchView, screenToCanvas, zoomAt, zoomOf } from "./viewport";

const phone = { width: 375, height: 600 };

describe("vue de la toile", () => {
  it("vue ajustée : toute la toile visible et centrée", () => {
    const v = fitView(phone, "3x4");
    const { w, h } = canvasIso("3x4");
    expect(v.scale).toBeCloseTo(Math.min((375 - 32) / w, (600 - 32) / h));
    const tl = canvasToScreen(v, { x: 0, y: 0 });
    const br = canvasToScreen(v, { x: w, y: h });
    expect(tl.x + br.x).toBeCloseTo(375);
    expect(tl.y + br.y).toBeCloseTo(600);
    expect(zoomOf(v, phone, "3x4")).toBeCloseTo(1);
  });

  it("écran ↔ toile : aller-retour", () => {
    const v = { scale: 0.05, ox: 12, oy: -30 };
    const p = { x: 123, y: 456 };
    const back = canvasToScreen(v, screenToCanvas(v, p));
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });

  it("zoom autour d'un point : il reste sous le doigt, dans les bornes", () => {
    const v = fitView(phone, "1x1");
    const anchor = { x: 100, y: 250 };
    const under = screenToCanvas(v, anchor);
    const z = zoomAt(v, 2, anchor, phone, "1x1");
    expect(zoomOf(z, phone, "1x1")).toBeCloseTo(2);
    const again = canvasToScreen(z, under);
    expect(again.x).toBeCloseTo(anchor.x);
    expect(again.y).toBeCloseTo(anchor.y);
    expect(zoomOf(zoomAt(v, 100, anchor, phone, "1x1"), phone, "1x1")).toBeCloseTo(MAX_ZOOM);
    expect(zoomOf(zoomAt(v, 0.01, anchor, phone, "1x1"), phone, "1x1")).toBeCloseTo(MIN_ZOOM);
  });

  it("déplacement borné : le centre de la toile reste dans le cadre", () => {
    const v = zoomAt(fitView(phone, "16x9"), 3, { x: 187, y: 300 }, phone, "16x9");
    const far = panBy(v, 100_000, -100_000, phone, "16x9");
    const center = canvasToScreen(far, { x: canvasIso("16x9").w / 2, y: canvasIso("16x9").h / 2 });
    expect(center.x).toBeLessThanOrEqual(375 + 1e-6);
    expect(center.y).toBeGreaterThanOrEqual(-1e-6);
    expect(panBy(v, 10, 0, phone, "16x9").ox).toBeCloseTo(v.ox + 10);
  });

  it("deux doigts : échelle et translation, jamais de rotation de la vue", () => {
    const v = fitView(phone, "3x4");
    const p = pinchTransform(
      [
        { x: 150, y: 300 },
        { x: 250, y: 300 },
      ],
      [
        { x: 120, y: 320 },
        { x: 320, y: 320 },
      ],
    );
    const z = pinchView(v, p, phone, "3x4");
    expect(z.scale).toBeCloseTo(v.scale * 2);
    // Le point sous le milieu des doigts suit le milieu
    const under = screenToCanvas(v, { x: 200, y: 300 });
    const after = canvasToScreen(z, under);
    expect(after.x).toBeCloseTo(220);
    expect(after.y).toBeCloseTo(320);
  });

  it("vue hors bornes ramenée", () => {
    const fit = fitScale(phone, "3x4");
    const v = clampView({ scale: fit * 50, ox: 0, oy: 0 }, phone, "3x4");
    expect(v.scale).toBeCloseTo(fit * MAX_ZOOM);
  });
});
