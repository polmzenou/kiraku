import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WASHI_PATTERNS } from "./ornaments";
import { WASHI_TILES, WASHI_UNIT, washiTileSvg } from "./washi-tiles";

// Les motifs des rubans washi existent en deux copies : en masque CSS pour le site, en SVG pour l'image de partage.
const css = readFileSync("components/showcase/free-ornaments.css", "utf8");

function cssTile(pattern: string): { svg: string; w: number; h: number } | null {
  const block = new RegExp(`\\[data-pattern="${pattern}"\\] \\{\\s*--washi-mask: url\\("data:image/svg\\+xml,([^"]+)"\\);\\s*--washi-tile-w: ([\\d.]+);\\s*--washi-tile-h: ([\\d.]+);`).exec(css);
  return block ? { svg: decodeURIComponent(block[1]), w: Number(block[2]), h: Number(block[3]) } : null;
}

describe("tuiles des rubans washi", () => {
  it.each(WASHI_PATTERNS)("%s : même tuile que la feuille de style du site", (pattern) => {
    const tile = WASHI_TILES[pattern];
    expect(cssTile(pattern)).toEqual({ svg: washiTileSvg(tile), w: tile.w, h: tile.h });
  });

  it("même unité que --washi-unit", () => {
    expect(css).toContain(`--washi-unit: ${WASHI_UNIT * 100}cqw;`);
  });
});
