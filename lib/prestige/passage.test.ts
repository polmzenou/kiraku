import { describe, expect, it } from "vitest";
import { activePreselection, canUpgrade, selectionProblem, type PassageSelection } from "./passage";

const SLOTS = { upgradeSlots: 3, activeSlots: 2 };
const sel = (over: Partial<PassageSelection> = {}): PassageSelection => ({ upgradeCopyIds: [], upgradeCardIds: [], activeCopyIds: [], activeCardIds: [], ...over });

describe("choix d'un passage", () => {
  it("un choix vide ou dans les places passe", () => {
    expect(selectionProblem(sel(), SLOTS)).toBeNull();
    expect(selectionProblem(sel({ upgradeCopyIds: ["u1"], upgradeCardIds: ["c1", "c2"], activeCopyIds: ["u1"], activeCardIds: ["c2"] }), SLOTS)).toBeNull();
  });

  it("trop d'améliorations ou un doublon : UPGRADE_INVALID, sans rien à décocher", () => {
    expect(selectionProblem(sel({ upgradeCopyIds: ["u1", "u2"], upgradeCardIds: ["c1", "c2"] }), SLOTS)).toEqual({ code: "UPGRADE_INVALID", cardIds: [], copyIds: [] });
    expect(selectionProblem(sel({ upgradeCopyIds: ["u1", "u1"] }), SLOTS)?.code).toBe("UPGRADE_INVALID");
    expect(selectionProblem(sel({ upgradeCardIds: ["c1", "c1"] }), SLOTS)?.code).toBe("UPGRADE_INVALID");
  });

  it("trop d'actives ou un doublon : ACTIVE_INVALID", () => {
    const upgradeCardIds = ["c1", "c2"];
    expect(selectionProblem(sel({ upgradeCardIds, activeCopyIds: ["u1"], activeCardIds: ["c1", "c2"] }), SLOTS)).toEqual({ code: "ACTIVE_INVALID", cardIds: [], copyIds: [] });
    expect(selectionProblem(sel({ activeCopyIds: ["u1", "u1"] }), SLOTS)?.code).toBe("ACTIVE_INVALID");
    expect(selectionProblem(sel({ upgradeCardIds, activeCardIds: ["c1", "c1"] }), SLOTS)?.code).toBe("ACTIVE_INVALID");
    // Aucune place d'active : la moindre active est de trop
    expect(selectionProblem(sel({ activeCopyIds: ["u1"] }), { upgradeSlots: 3, activeSlots: 0 })?.code).toBe("ACTIVE_INVALID");
  });

  it("une active désignée par sa carte doit être cochée à l'amélioration : la carte est nommée pour être décochée", () => {
    expect(selectionProblem(sel({ upgradeCardIds: ["c1"], activeCardIds: ["c1", "c9"] }), SLOTS)).toEqual({ code: "ACTIVE_INVALID", cardIds: ["c9"], copyIds: [] });
  });

  it("les améliorations sont vérifiées avant les actives", () => {
    expect(selectionProblem(sel({ upgradeCardIds: ["c1", "c1"], activeCardIds: ["c9"] }), SLOTS)?.code).toBe("UPGRADE_INVALID");
  });
});

describe("amélioration d'un exemplaire", () => {
  it("monte jusqu'au niveau maximum, jamais au-delà", () => {
    expect(canUpgrade({ heritage: 0 }, { heritageMax: 5 })).toBe(true);
    expect(canUpgrade({ heritage: 4 }, { heritageMax: 5 })).toBe(true);
    expect(canUpgrade({ heritage: 5 }, { heritageMax: 5 })).toBe(false);
  });

  it("un plafond abaissé arrête la progression ; le réglage ne dépasse jamais cinq", () => {
    expect(canUpgrade({ heritage: 3 }, { heritageMax: 3 })).toBe(false);
    expect(canUpgrade({ heritage: 4 }, { heritageMax: 3 })).toBe(false);
    expect(canUpgrade({ heritage: 5 }, { heritageMax: 9 })).toBe(false);
  });
});

describe("actives proposées", () => {
  it("les actives actuelles d'abord, puis les nouvelles cartes Prestige", () => {
    expect(activePreselection(["u1", "u2"], ["c1", "c2"], 3)).toEqual({ copyIds: ["u1", "u2"], cardIds: ["c1"] });
    expect(activePreselection([], ["c1", "c2"], 20)).toEqual({ copyIds: [], cardIds: ["c1", "c2"] });
  });

  it("jamais plus que les places, sans doublon", () => {
    expect(activePreselection(["u1", "u2", "u3"], ["c1"], 2)).toEqual({ copyIds: ["u1", "u2"], cardIds: [] });
    expect(activePreselection(["u1", "u1"], ["c1", "c1"], 5)).toEqual({ copyIds: ["u1"], cardIds: ["c1"] });
    expect(activePreselection(["u1"], ["c1"], 0)).toEqual({ copyIds: [], cardIds: [] });
  });
});
