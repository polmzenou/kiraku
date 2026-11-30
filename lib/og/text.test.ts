import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OG_TEXT_CHARSET, ogText } from "./text";

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i));

describe("texte des images de partage", () => {
  it("garde le texte latin des polices tel quel", () => {
    expect(ogText("Mes légendes · Été 2026 « top » — 100 €")).toBe("Mes légendes · Été 2026 « top » — 100 €");
    expect(ogText("Cœur d’Œdipe")).toBe("Cœur d’Œdipe");
  });

  it("retire l'accent d'une lettre absente des polices", () => {
    expect(ogText("Satoru Gojō")).toBe("Satoru Gojo");
    expect(ogText("Ryūko Matoi")).toBe("Ryuko Matoi");
  });

  it("remplace le reste par des espaces resserrés, et rend vide un texte sans rien de lisible", () => {
    expect(ogText("Ma team 🔥 炎 !")).toBe("Ma team !");
    expect(ogText("五条悟")).toBe("");
    expect(ogText("  a\t\nb  ")).toBe("a b");
  });

  it("couvre exactement les sous-ensembles latins de scripts/og-fonts.mts", () => {
    const script = readFileSync("scripts/og-fonts.mts", "utf8");
    const line = /const LATIN = `\$\{range\(0x20, 0x7e\)\}\$\{range\(0xa0, 0xff\)\}([^`]*)`/.exec(script);
    expect(line).not.toBeNull();
    const latin = new Set([...range(0x20, 0x7e), ...range(0xa0, 0xff), ...line![1]]);
    expect([...OG_TEXT_CHARSET].sort()).toEqual([...latin].sort());
    expect(OG_TEXT_CHARSET.has("\u0080")).toBe(false);
  });
});
