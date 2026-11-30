import { describe, expect, it } from "vitest";
import { parseShowcaseTextsPage, removeShowcaseTextSchema, SHOWCASE_TEXTS_MAX_PAGE } from "./showcase-texts";

describe("modération des étiquettes : URL et entrée de l'action", () => {
  it("page lue dans l'URL : entier borné, 0 sinon", () => {
    expect(parseShowcaseTextsPage(undefined)).toBe(0);
    expect(parseShowcaseTextsPage("3")).toBe(3);
    expect(parseShowcaseTextsPage(["2", "5"])).toBe(2);
    for (const bad of ["-1", "1.5", "abc", "", "99999"]) expect(parseShowcaseTextsPage(bad)).toBe(0);
    expect(parseShowcaseTextsPage("9999")).toBe(SHOWCASE_TEXTS_MAX_PAGE);
  });

  it("retrait : un id d'ornement et le texte lu, rien d'autre", () => {
    expect(removeShowcaseTextSchema.safeParse({ ornamentId: "cmabc123", text: "Mes reines" }).success).toBe(true);
    for (const bad of [
      { ornamentId: "cmabc123" },
      { ornamentId: "", text: "x" },
      { ornamentId: "id avec espace", text: "x" },
      { ornamentId: "cmabc123", text: "" },
      { ornamentId: "cmabc123", text: "a".repeat(65) },
      { ornamentId: "cmabc123", text: "x", userId: "autre" },
    ]) {
      expect(removeShowcaseTextSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});
