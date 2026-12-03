import { describe, expect, it } from "vitest";
import { gifFrameMs, mp4NeedsReencode, planGifFrames, targetSize } from "./kinema-video";

describe("boucle vidéo Kinema", () => {
  it("réduit à 540 px de large au plus, ratio gardé, côtés pairs", () => {
    expect(targetSize(1080, 1512)).toEqual({ width: 540, height: 756 });
    expect(targetSize(498, 281)).toEqual({ width: 498, height: 280 });
    expect(targetSize(401, 563)).toEqual({ width: 400, height: 562 });
    // Une source très haute est bornée par sa hauteur
    expect(targetSize(600, 2400)).toEqual({ width: 240, height: 960 });
    // Jamais agrandie
    expect(targetSize(320, 448)).toEqual({ width: 320, height: 448 });
    expect(() => targetSize(0, 100)).toThrow();
  });

  it("affiche les images trop brèves d'un GIF pendant 100 ms, comme les navigateurs", () => {
    expect(gifFrameMs(0)).toBe(100);
    expect(gifFrameMs(10)).toBe(100);
    expect(gifFrameMs(null)).toBe(100);
    expect(gifFrameMs(20)).toBe(20);
    expect(gifFrameMs(70)).toBe(70);
  });

  it("garde toutes les images d'un GIF à 10 i/s", () => {
    const plan = planGifFrames(Array(5).fill(100));
    expect(plan.map((f) => f.index)).toEqual([0, 1, 2, 3, 4]);
    expect(plan[3]).toEqual({ index: 3, timestamp: 0.3, duration: 0.1 });
  });

  it("fusionne les images au-delà de 24 i/s sans changer la durée totale", () => {
    const plan = planGifFrames(Array(60).fill(20)); // 50 i/s pendant 1,2 s
    const total = plan.reduce((sum, f) => sum + f.duration, 0);
    expect(total).toBeCloseTo(1.2, 6);
    expect(plan.length).toBeLessThanOrEqual(Math.ceil(1.2 * 24));
    // Horodatages croissants, sans trou
    plan.slice(1).forEach((f, i) => expect(f.timestamp).toBeCloseTo(plan[i].timestamp + plan[i].duration, 6));
  });

  it("coupe la boucle à 6 s", () => {
    const plan = planGifFrames(Array(100).fill(100));
    expect(plan).toHaveLength(60);
    const last = plan.at(-1)!;
    expect(last.timestamp + last.duration).toBeCloseTo(6, 6);
  });

  it("n'encode pas à nouveau un MP4 déjà léger", () => {
    expect(mp4NeedsReencode({ width: 540, height: 756, bytes: 900_000, seconds: 4 })).toBe(false);
    expect(mp4NeedsReencode({ width: 1080, height: 1512, bytes: 900_000, seconds: 4 })).toBe(true);
    expect(mp4NeedsReencode({ width: 540, height: 756, bytes: 3_000_000, seconds: 4 })).toBe(true);
    expect(mp4NeedsReencode({ width: 540, height: 756, bytes: 900_000, seconds: 9 })).toBe(true);
  });
});
