import { describe, expect, it } from "vitest";
import { FREE_LIVE_CARDS, canvasRatio, isLiveCard, labelFit, labelWidthEm, mountVars, nodeVars, pbToPercent } from "./render";
import { MOUNTS, ORNAMENT_STYLES, type TextStyle } from "./ornaments";

const textStyles = ORNAMENT_STYLES.filter((s): s is TextStyle => s.kind === "TEXT");

describe("rendu d'une vitrine libre", () => {
  it("positions en % de la toile, rotation en degrés entiers, plan en z-index", () => {
    expect(pbToPercent(2500)).toBe("25%");
    expect(pbToPercent(2533)).toBe("25.33%");
    expect(pbToPercent(10_000)).toBe("100%");
    expect(nodeVars({ x: 5000, y: 1234, w: 2600, rot: -12.4, z: 7 })).toEqual({ "--x": "50%", "--y": "12.34%", "--w": "26%", "--rot": "-12deg", "--z": 7 });
  });

  it("format de la toile pour aspect-ratio", () => {
    expect(canvasRatio("3x4")).toBe("3 / 4");
    expect(canvasRatio("1x1")).toBe("1 / 1");
    expect(canvasRatio("16x9")).toBe("16 / 9");
  });

  it("les plus grandes cartes seulement restent vivantes", () => {
    expect(FREE_LIVE_CARDS).toBe(2);
    expect([1, 2, 3, 20].map(isLiveCard)).toEqual([true, true, false, false]);
    expect(isLiveCard(0)).toBe(false);
  });

  it("marges des montures reprises du registre", () => {
    expect(mountVars("kakejiku")).toEqual({ "--m-t": MOUNTS.kakejiku.t, "--m-r": MOUNTS.kakejiku.r, "--m-b": MOUNTS.kakejiku.b, "--m-l": MOUNTS.kakejiku.l });
    expect(mountVars("shadow")).toEqual({ "--m-t": 0, "--m-r": 0, "--m-b": 0, "--m-l": 0 });
  });

  it("étiquette sur une ligne : lettres à la hauteur de l'étiquette quand le texte est court, réduites quand il est long", () => {
    for (const style of textStyles) {
      const short = labelFit(style, "Kiraku");
      const long = labelFit(style, "Une très longue étiquette de vitrine !");
      expect(short.fontSize).toBeLessThanOrEqual(100 / style.ratio);
      expect(long.fontSize).toBeLessThan(short.fontSize);
      // Le texte long tient dans la largeur, marges comprises
      expect(long.fontSize * labelWidthEm(style.font, "Une très longue étiquette de vitrine !")).toBeLessThanOrEqual(100 - 2 * long.padX);
      expect(long.padX).toBe(short.padX);
    }
    // Les points de code comptent, pas les unités UTF-16 : une lettre accentuée vaut sa lettre
    const style = textStyles[0];
    expect(labelFit(style, "Éé".repeat(10))).toEqual(labelFit(style, "Ee".repeat(10)));
    // Texte vide : traité comme un caractère, sans division par zéro
    expect(Number.isFinite(labelFit(style, "").fontSize)).toBe(true);
  });

  it("largeur estimée d'après les polices réelles (mesures de Chrome : jamais en dessous, au plus 15 % au-dessus)", () => {
    const measured: [Parameters<typeof labelWidthEm>[0], string, number][] = [
      ["dela", "Dela vermillon", 8.33],
      ["dela", "TOP 3 ÉQUIPE", 9.2],
      ["dela", "Kawaii ! ♥ 2026", 8.9],
      ["shippori", "Mes reines du shōnen", 10.71],
      ["shippori", "Équipe de rêve !", 8.02],
      ["zen-500", "Mes reines du shōnen", 9.42],
      ["zen-500", "MMMMWWWW", 6.44],
      ["zen-700", "Équipe de rêve !", 7.14],
    ];
    for (const [font, text, real] of measured) {
      const estimate = labelWidthEm(font, text);
      expect(estimate, `${font} « ${text} »`).toBeGreaterThanOrEqual(real);
      expect(estimate, `${font} « ${text} »`).toBeLessThan(real * 1.15);
    }
  });
});
