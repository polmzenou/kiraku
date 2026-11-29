import { describe, expect, it } from "vitest";
import {
  BASIS,
  canvasIso,
  cardHeightPb,
  clampCardWidth,
  DEFAULT_FREE_FORMAT,
  defaultCardWidth,
  FORMAT_DEFS,
  formatRatio,
  FREE_FORMATS,
  freeCardSizing,
  FUDA_TIERS,
  isFreeFormat,
  maxCardWidth,
  minCardWidth,
  referenceCanvas,
  referenceCardPx,
} from "./formats";

describe("formats de la toile", () => {
  it("trois formats, reconnus ; le défaut en fait partie", () => {
    expect(FREE_FORMATS).toEqual(["3x4", "1x1", "16x9"]);
    expect(FREE_FORMATS).toContain(DEFAULT_FREE_FORMAT);
    expect(isFreeFormat("1x1")).toBe(true);
    expect(isFreeFormat("4x5")).toBe(false);
    expect(isFreeFormat(3)).toBe(false);
    // Identifiant au motif de la contrainte en base (format ~ '^[1-9][0-9]?x[1-9][0-9]?$')
    for (const f of FREE_FORMATS) expect(f).toMatch(/^[1-9][0-9]?x[1-9][0-9]?$/);
  });

  it("rapports et toile isotrope", () => {
    expect(formatRatio("3x4")).toBeCloseTo(0.75);
    expect(formatRatio("16x9")).toBeCloseTo(16 / 9);
    expect(canvasIso("1x1")).toEqual({ w: BASIS, h: BASIS });
    expect(canvasIso("3x4").h).toBeCloseTo(13_333.33, 1);
  });

  it.each(FREE_FORMATS)("%s : la plus grande carte tient en hauteur, la plus petite et celle par défaut sont dans les bornes", (format) => {
    const max = maxCardWidth(format);
    expect(max).toBeLessThanOrEqual(BASIS);
    expect(cardHeightPb(max, format)).toBeLessThanOrEqual(BASIS);
    // Un point de plus et elle dépasserait (sauf si c'est déjà toute la largeur)
    if (max < BASIS) expect(cardHeightPb(max + 1, format)).toBeGreaterThan(BASIS);
    expect(minCardWidth(format)).toBeGreaterThanOrEqual(500);
    expect(minCardWidth(format)).toBeLessThanOrEqual(700);
    expect(defaultCardWidth(format)).toBeGreaterThan(minCardWidth(format));
    expect(defaultCardWidth(format)).toBeLessThanOrEqual(max);
    expect(clampCardWidth(1, format)).toBe(minCardWidth(format));
    expect(clampCardWidth(99_999, format)).toBe(max);
    expect(clampCardWidth(2000.6, format)).toBe(2001);
  });

  it("orientation : portrait, carré, paysage", () => {
    expect(FORMAT_DEFS["3x4"].orientation).toBe("portrait");
    expect(FORMAT_DEFS["1x1"].orientation).toBe("square");
    expect(FORMAT_DEFS["16x9"].orientation).toBe("landscape");
  });

  it("toiles de référence : 315 px de large au téléphone en 3:4, la toile paysage tient en hauteur sur ordinateur", () => {
    expect(referenceCanvas("3x4", "phone").width).toBeCloseTo(315);
    expect(referenceCanvas("16x9", "phone").width).toBeCloseTo(315);
    const desk = referenceCanvas("16x9", "desktop");
    expect(desk.height).toBeCloseTo(1168 * (9 / 16) - 56);
    expect(referenceCanvas("3x4", "desktop").width).toBeLessThan(desk.width);
  });

  describe("taille de la fuda selon sa largeur", () => {
    it.each(FREE_FORMATS)("%s : cohérente avec les paliers de la face sur les deux toiles de référence", (format) => {
      for (let w = minCardWidth(format); w <= maxCardWidth(format); w += 50) {
        const { size } = freeCardSizing(w, format);
        const phone = referenceCardPx(w, format, "phone");
        const desktop = referenceCardPx(w, format, "desktop");
        if (size === "lg") expect(desktop >= FUDA_TIERS.detail && phone >= FUDA_TIERS.band).toBe(true);
        if (size === "md") expect(desktop >= FUDA_TIERS.band && phone > FUDA_TIERS.silhouetteMax).toBe(true);
        // Une silhouette au téléphone n'a jamais le grand cadre
        if (phone <= FUDA_TIERS.silhouetteMax) expect(size).toBe("sm");
      }
    });

    it("croissante avec la largeur", () => {
      const order = { sm: 0, md: 1, lg: 2 };
      for (const format of FREE_FORMATS) {
        let last = 0;
        for (let w = minCardWidth(format); w <= maxCardWidth(format); w += 25) {
          const rank = order[freeCardSizing(w, format).size];
          expect(rank).toBeGreaterThanOrEqual(last);
          last = rank;
        }
      }
    });

    it("exemples et attribut sizes", () => {
      expect(freeCardSizing(600, "16x9").size).toBe("sm");
      expect(freeCardSizing(5000, "3x4").size).toBe("lg");
      expect(freeCardSizing(3500, "3x4").size).toBe("md");
      const { sizes } = freeCardSizing(5000, "3x4");
      expect(sizes).toMatch(/^\(min-width: 768px\) \d+px, \d+vw$/);
      expect(sizes).toBe(`(min-width: 768px) ${Math.round(referenceCardPx(5000, "3x4", "desktop"))}px, 42vw`);
    });
  });
});
