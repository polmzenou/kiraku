import { describe, expect, it } from "vitest";
import { coinCount, coinPath, countUp, LAND_OFFSET, landsAt } from "./zeni-flight";

const FROM = { x: 180, y: 620 };
const TO = { x: 310, y: 28 };

describe("nombre de pièces", () => {
  it("grandit avec le gain, entre 4 et 10", () => {
    expect(coinCount(10, "full")).toBe(4);
    expect(coinCount(100, "full")).toBe(7);
    expect(coinCount(2_300, "full")).toBe(10);
    expect(coinCount(1_000_000, "full")).toBe(10);
    const counts = [10, 100, 500, 1_000, 2_300].map((z) => coinCount(z, "full"));
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
  });

  it("4 au plus en effets allégés, aucune sans gain", () => {
    expect(coinCount(2_300, "lite")).toBe(4);
    expect(coinCount(0, "full")).toBe(0);
    expect(coinCount(-5, "full")).toBe(0);
  });
});

describe("trajectoire d'une pièce", () => {
  it("part du bouton, touche le solde de l'en-tête puis s'y fond", () => {
    const { frames } = coinPath(2, 7, FROM, TO);
    expect(frames[0]).toMatchObject({ x: FROM.x, y: FROM.y, opacity: 0, offset: 0 });
    expect(frames.find((f) => f.offset === LAND_OFFSET)).toMatchObject({ x: TO.x, y: TO.y, opacity: 1 });
    expect(frames.at(-1)).toMatchObject({ x: TO.x, y: TO.y, opacity: 0, offset: 1 });
  });

  it("images clés dans l'ordre, sans hasard", () => {
    const path = coinPath(3, 7, FROM, TO);
    const offsets = path.frames.map((f) => f.offset);
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
    expect(coinPath(3, 7, FROM, TO)).toEqual(path);
  });

  it("pièces décalées dans le temps, en éventail des deux côtés", () => {
    const paths = Array.from({ length: 7 }, (_, i) => coinPath(i, 7, FROM, TO));
    const delays = paths.map((p) => p.delay);
    expect(new Set(delays).size).toBe(7);
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    const burstX = paths.map((p) => p.frames[1].x);
    expect(Math.min(...burstX)).toBeLessThan(FROM.x);
    expect(Math.max(...burstX)).toBeGreaterThan(FROM.x);
    // La gerbe monte : chaque pièce jaillit au-dessus du bouton
    for (const p of paths) expect(p.frames[1].y).toBeLessThan(FROM.y);
    expect(landsAt(paths[0])).toBeLessThan(landsAt(paths[6]));
  });

  it("une seule pièce jaillit droit vers le haut", () => {
    const [, burst] = coinPath(0, 1, FROM, TO).frames;
    expect(burst.x).toBeCloseTo(FROM.x);
    expect(burst.y).toBeLessThan(FROM.y);
  });
});

describe("montée du solde", () => {
  it("part de l'ancien solde, monte sans redescendre et finit sur le nouveau", () => {
    const steps = Array.from({ length: 21 }, (_, k) => countUp(1_200, 3_500, k / 20));
    expect(steps[0]).toBe(1_200);
    expect(steps.at(-1)).toBe(3_500);
    for (let k = 1; k < steps.length; k++) expect(steps[k]).toBeGreaterThanOrEqual(steps[k - 1]);
    expect(steps.every(Number.isInteger)).toBe(true);
  });

  it("borne la progression", () => {
    expect(countUp(10, 20, -1)).toBe(10);
    expect(countUp(10, 20, 2)).toBe(20);
  });
});
