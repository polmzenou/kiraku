import { describe, expect, it } from "vitest";
import { untradable } from "./view";

describe("carte d'un sélecteur de cession", () => {
  it("se choisit dès qu'un exemplaire en collection peut partir, même à côté de dormantes", () => {
    expect(untradable({ tradable: 1, dormant: 0 })).toBe(false);
    expect(untradable({ tradable: 1, dormant: 3 })).toBe(false);
  });

  it("assombrie quand la collection n'en a que des cartes Prestige dormantes", () => {
    expect(untradable({ tradable: 0, dormant: 1 })).toBe("dormant");
  });

  it("grisée quand aucun exemplaire n'est en collection (en vente, en combat, en expédition)", () => {
    expect(untradable({ tradable: 0, dormant: 0 })).toBe(true);
  });
});
