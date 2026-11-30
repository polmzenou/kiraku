import { describe, expect, it } from "vitest";
import { arrange, ARRANGEMENTS, bestGridColumns } from "./arrange";
import { canvasIso, FREE_FORMATS, maxCardWidth, minCardWidth } from "./formats";
import { boundsOf, boxesCollide } from "./geometry";
import { nodeBox } from "./model";

const counts = Array.from({ length: 20 }, (_, i) => i + 1);
const cases = ARRANGEMENTS.flatMap((id) => FREE_FORMATS.map((format) => [id, format] as const));

describe("rangements automatiques", () => {
  it.each(cases)("%s en %s, de 1 à 20 cartes : une place par carte, dans la toile, déterministe", (id, format) => {
    const { w, h } = canvasIso(format);
    for (const n of counts) {
      const slots = arrange(id, n, format, 9);
      expect(slots).toHaveLength(n);
      expect(arrange(id, n, format, 9)).toEqual(slots);
      for (const s of slots) {
        expect(Number.isInteger(s.x) && Number.isInteger(s.y) && Number.isInteger(s.w) && Number.isInteger(s.rot)).toBe(true);
        expect(s.w).toBeGreaterThanOrEqual(minCardWidth(format));
        expect(s.w).toBeLessThanOrEqual(maxCardWidth(format));
        expect(s.rot).toBeGreaterThanOrEqual(-180);
        expect(s.rot).toBeLessThanOrEqual(180);
        // Une carte ramenée à la largeur minimale peut déborder un peu de la marge, jamais de la toile
        const r = boundsOf(nodeBox({ kind: "card", ...s }, format));
        const tol = s.w === minCardWidth(format) ? 400 : 1;
        expect(r.minX).toBeGreaterThanOrEqual(-tol);
        expect(r.minY).toBeGreaterThanOrEqual(-tol);
        expect(r.maxX).toBeLessThanOrEqual(w + tol);
        expect(r.maxY).toBeLessThanOrEqual(h + tol);
      }
    }
  });

  it.each(FREE_FORMATS.flatMap((f) => (["grid", "pyramid"] as const).map((id) => [id, f] as const)))(
    "%s en %s : aucune carte n'en recouvre une autre",
    (id, format) => {
      for (const n of counts) {
        const boxes = arrange(id, n, format).map((s) => nodeBox({ kind: "card", ...s }, format));
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(boxesCollide(boxes[i], boxes[j]), `${n} : ${i}/${j}`).toBe(false);
      }
    },
  );

  it("grille : des cartes de même taille, aussi grandes que possible, dans l'ordre de lecture", () => {
    expect(bestGridColumns(1, "3x4")).toBe(1);
    expect(bestGridColumns(4, "16x9")).toBe(4);
    expect(bestGridColumns(12, "16x9")).toBeGreaterThan(bestGridColumns(12, "3x4"));
    const slots = arrange("grid", 7, "1x1");
    expect(new Set(slots.map((s) => s.w)).size).toBe(1);
    for (let i = 1; i < slots.length; i++) {
      const before = slots[i - 1];
      expect(slots[i].y > before.y || (slots[i].y === before.y && slots[i].x > before.x)).toBe(true);
    }
  });

  it("pyramide : une carte en haut, puis deux, puis trois", () => {
    const s = arrange("pyramid", 6, "3x4");
    expect(s[0].y).toBeLessThan(s[1].y);
    expect(s[1].y).toBe(s[2].y);
    expect(s[3].y).toBe(s[5].y);
    expect(s[0].x).toBeCloseTo(s[4].x, -1);
  });

  it("éventail : la première carte droite au centre et devant, les autres de part et d'autre, en retrait", () => {
    const s = arrange("fan", 5, "16x9");
    expect(s[0].rot).toBe(0);
    expect(s[0].layer).toBeGreaterThan(Math.max(...s.slice(1).map((x) => x.layer)));
    expect(s[1].rot).toBe(-s[2].rot);
    expect(s[1].x).toBeLessThan(s[0].x);
    expect(s[2].x).toBeGreaterThan(s[0].x);
    expect(Math.abs(s[3].rot)).toBeGreaterThan(Math.abs(s[1].rot));
    // Nombre pair : pas de carte tout à fait au centre, les deux du milieu inclinées en miroir
    const even = arrange("fan", 4, "3x4");
    expect(even[0].rot).toBe(-even[1].rot);
  });

  it("collage : la première carte plus grande et devant ; une autre graine, un autre collage", () => {
    const s = arrange("collage", 8, "1x1", 1);
    expect(s[0].w).toBeGreaterThan(Math.max(...s.slice(1).map((x) => x.w)));
    expect(s[0].layer).toBeGreaterThan(Math.max(...s.slice(1).map((x) => x.layer)));
    expect(arrange("collage", 8, "1x1", 2)).not.toEqual(s);
    expect(s.some((x) => x.rot !== 0)).toBe(true);
  });

  it("spirale : la première carte au centre, la plus grande, et les suivantes de plus en plus petites", () => {
    const s = arrange("spiral", 10, "1x1");
    expect(s[0].x).toBeGreaterThan(2000);
    expect(s[0].x).toBeLessThan(8000);
    for (let i = 1; i < s.length; i++) expect(s[i].w).toBeLessThanOrEqual(s[i - 1].w);
  });

  it("zéro carte : aucune place", () => {
    for (const id of ARRANGEMENTS) expect(arrange(id, 0, "3x4")).toEqual([]);
  });
});
