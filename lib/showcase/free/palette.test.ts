import { describe, expect, it } from "vitest";
import { FREE_FORMATS } from "./formats";
import type { Composition } from "./model";
import { ornamentsDefault, ornamentStyle, ornamentWidthBounds, ORNAMENT_STYLES, stylesOf, TEXT_FAMILIES, textFamilyKey } from "./ornaments";
import { newOrnament, ornamentCount, paletteOf, STACK_STEP, textPalette } from "./palette";

const empty: Composition = { format: "3x4", nodes: [] };

describe("palette des ornements", () => {
  it("statuts par défaut : textes, sceaux et washi disponibles, stickers « bientôt » (sans images)", () => {
    const setting = ornamentsDefault();
    for (const kind of ["TEXT", "SEAL", "WASHI"] as const) expect(paletteOf(kind, setting).every((e) => e.available)).toBe(true);
    const stickers = paletteOf("STICKER", setting);
    expect(stickers.length).toBe(stylesOf("STICKER").length);
    expect(stickers.every((e) => !e.available)).toBe(true);
  });

  it("l'admin : un style masqué disparaît, « bientôt » le verrouille ; un sticker sans image n'est jamais disponible", () => {
    const setting = { ...ornamentsDefault(), "washi-asanoha": "HIDDEN" as const, "seal-maru-kin": "SOON" as const, "sticker-koi": "AVAILABLE" as const };
    expect(paletteOf("WASHI", setting).map((e) => e.style.id)).not.toContain("washi-asanoha");
    expect(paletteOf("SEAL", setting).find((e) => e.style.id === "seal-maru-kin")?.available).toBe(false);
    expect(paletteOf("STICKER", setting).find((e) => e.style.id === "sticker-koi")?.available).toBe(false);
  });

  it("familles d'étiquettes : chaque style de texte dans une seule famille, plusieurs couleurs par famille", () => {
    const all = TEXT_FAMILIES.flatMap((f) => f.styles.map((s) => s.id));
    expect(all.sort()).toEqual(stylesOf("TEXT").map((s) => s.id).sort());
    for (const f of TEXT_FAMILIES) for (const s of f.styles) expect(textFamilyKey(s)).toBe(f.key);
    expect(TEXT_FAMILIES.find((f) => f.key === "dela-none")!.styles.length).toBeGreaterThanOrEqual(3);
    // Une couleur par style dans une famille
    for (const f of TEXT_FAMILIES) expect(new Set(f.styles.map((s) => s.tone)).size).toBe(f.styles.length);
    const hidden = Object.fromEntries(TEXT_FAMILIES.find((f) => f.key === "zen-700-ribbon")!.styles.map((s) => [s.id, "HIDDEN" as const]));
    expect(textPalette({ ...ornamentsDefault(), ...hidden }).map((p) => p.family.key)).not.toContain("zen-700-ribbon");
  });

  it("nouvel ornement : centré au point, largeur par défaut bornée par le format, droit, sans miroir", () => {
    for (const format of FREE_FORMATS) {
      for (const style of ORNAMENT_STYLES) {
        const o = newOrnament(style, { x: 5000, y: 5000 }, { format, nodes: [] }, style.kind === "TEXT" ? "Kiraku" : undefined);
        const { minW, maxW } = ornamentWidthBounds(style, format);
        expect(o).toMatchObject({ kind: "ornament", ornament: style.kind, style: style.id, x: 5000, y: 5000, rot: 0, flip: false });
        expect(o.w).toBeGreaterThanOrEqual(minW);
        expect(o.w).toBeLessThanOrEqual(maxW);
      }
    }
    const seal = ornamentStyle("seal-maru-shu")!;
    expect(newOrnament(seal, { x: -40, y: 12_000 }, empty, "夢")).toMatchObject({ x: 0, y: 10_000, text: "夢" });
    expect("text" in newOrnament(ornamentStyle("washi-sakura")!, { x: 1, y: 1 }, empty)).toBe(false);
  });

  it("appuis répétés : chaque nouvel ornement se décale de celui déjà posé au même endroit", () => {
    const style = ornamentStyle("washi-kikko")!;
    let comp: Composition = empty;
    for (let i = 0; i < 3; i++) comp = { ...comp, nodes: [...comp.nodes, { ...newOrnament(style, { x: 5000, y: 5000 }, comp), id: `n${i}` }] };
    expect(comp.nodes.map((n) => n.x)).toEqual([5000, 5000 + STACK_STEP, 5000 + 2 * STACK_STEP]);
    expect(ornamentCount(comp)).toBe(3);
  });
});
