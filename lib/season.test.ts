import { describe, expect, it } from "vitest";
import { decorSeason } from "./season";

// Bonnet de Noël sur le logo : tout décembre à l'heure de Paris en automatique, ou forcé par l'admin.

describe("décor de saison", () => {
  const paris = "Europe/Paris";

  it("auto : de minuit le 1er décembre à minuit le 1er janvier, heure de Paris", () => {
    expect(decorSeason(new Date("2026-11-30T22:59:59Z"), paris, "auto")).toBeNull();
    expect(decorSeason(new Date("2026-11-30T23:00:00Z"), paris, "auto")).toBe("noel");
    expect(decorSeason(new Date("2026-12-31T22:59:59Z"), paris, "auto")).toBe("noel");
    expect(decorSeason(new Date("2026-12-31T23:00:00Z"), paris, "auto")).toBeNull();
  });

  it("on et off passent outre la date", () => {
    expect(decorSeason(new Date("2026-07-14T12:00:00Z"), paris, "on")).toBe("noel");
    expect(decorSeason(new Date("2026-12-24T12:00:00Z"), paris, "off")).toBeNull();
  });
});
