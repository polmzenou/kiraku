import { describe, expect, it } from "vitest";
import { copyLabel } from "./copy-label";

describe("exemplaire spécial annoncé sur Discord", () => {
  it("un exemplaire ordinaire n'a pas d'étiquette", () => {
    expect(copyLabel(null)).toBeNull();
    expect(copyLabel({ heritage: 0, printing: null, serial: null })).toBeNull();
  });

  it("une carte Prestige dit son niveau, avec le vocabulaire du joueur", () => {
    expect(copyLabel({ heritage: 3, printing: null, serial: null })).toBe("Carte Prestige, niveau 3");
  });

  it("une gravée garde son numéro ; avec un niveau, elle reste une gravée", () => {
    expect(copyLabel({ heritage: 0, printing: 1, serial: 17, size: 25, seal: "初摺" })).toBe("Gravée 初摺 n° 17 / 25");
    expect(copyLabel({ heritage: 2, printing: 1, serial: 17, size: 25, seal: "初摺" })).toBe("Gravée 初摺 n° 17 / 25 · niveau 2");
    expect(copyLabel({ heritage: 0, printing: 1, serial: 4 })).toBe("Gravée n° 4");
  });
});
