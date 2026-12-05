import { describe, expect, it } from "vitest";
import { SETTING_DEFAULTS } from "@/lib/settings/defaults";
import { dailyBonusPct, dailyBonusSchema, dailyPlan, dailyRefId, dailyTiersSchema, dailyZeni, readDailyRef } from "./daily";

const BONUS = { first: 10, step: 5, max: 0 };

describe("cycle de la récompense quotidienne", () => {
  it("commence au jour 1 sans série, sans réclamation hier", () => {
    expect(dailyPlan({ today: null, yesterday: null }, 7)).toEqual({ day: 1, strike: 0, claimedToday: false });
  });

  it("avance d'un jour par jour d'affilée, dans la même série", () => {
    expect(dailyPlan({ today: null, yesterday: { day: 1, strike: 0 } }, 7)).toEqual({ day: 2, strike: 0, claimedToday: false });
    expect(dailyPlan({ today: null, yesterday: { day: 6, strike: 2 } }, 7)).toEqual({ day: 7, strike: 2, claimedToday: false });
  });

  it("après le dernier jour : une série de plus et retour au jour 1", () => {
    expect(dailyPlan({ today: null, yesterday: { day: 7, strike: 0 } }, 7)).toEqual({ day: 1, strike: 1, claimedToday: false });
    expect(dailyPlan({ today: null, yesterday: { day: 7, strike: 4 } }, 7)).toEqual({ day: 1, strike: 5, claimedToday: false });
    // Cycle raccourci dans l'admin : un jour au-delà du nouveau cycle le termine aussi
    expect(dailyPlan({ today: null, yesterday: { day: 6, strike: 1 } }, 5)).toEqual({ day: 1, strike: 2, claimedToday: false });
  });

  it("donne le jour pris aujourd'hui une fois réclamé", () => {
    expect(dailyPlan({ today: { day: 3, strike: 1 }, yesterday: { day: 2, strike: 1 } }, 7)).toEqual({ day: 3, strike: 1, claimedToday: true });
  });

  it("lit jour et série dans la référence du journal, les anciennes lignes comptant comme un jour 1 sans série", () => {
    const ref = dailyRefId("2026-12-05", { day: 3, strike: 2 });
    expect(ref).toBe("daily:2026-12-05:3:2");
    expect(readDailyRef(ref)).toEqual({ day: 3, strike: 2 });
    expect(readDailyRef("daily:2026-12-05:4")).toEqual({ day: 4, strike: 0 });
    expect(readDailyRef("daily:2026-12-05")).toEqual({ day: 1, strike: 0 });
    expect(readDailyRef("autre:chose")).toEqual({ day: 1, strike: 0 });
    expect(readDailyRef(null)).toEqual({ day: 1, strike: 0 });
  });
});

describe("bonus de série", () => {
  it("rien sans série, 10 % à la première, puis 5 % de plus à chaque série", () => {
    expect([0, 1, 2, 3, 4].map((s) => dailyBonusPct(s, BONUS))).toEqual([0, 10, 15, 20, 25]);
  });

  it("respecte le plafond quand il est posé", () => {
    expect(dailyBonusPct(20, { ...BONUS, max: 50 })).toBe(50);
  });

  it("s'applique aux Zeni du palier, arrondis à l'unité", () => {
    expect(dailyZeni(2_300, 0)).toBe(2_300);
    expect(dailyZeni(2_300, 10)).toBe(2_530);
    expect(dailyZeni(1_250, 15)).toBe(1_438);
  });
});

describe("réglages de la récompense quotidienne", () => {
  it("les sept jours par défaut : Tout anime, puis Rare, Épique et Légendaire", () => {
    const tiers = SETTING_DEFAULTS["daily.tiers"];
    expect(tiers.map((t) => t.zeni)).toEqual([100, 500, 1_000, 1_250, 1_500, 2_000, 2_300]);
    expect(tiers[4].boosters).toEqual([{ slug: "standard", count: 10 }, { slug: "rare", count: 2 }]);
    expect(tiers[6].boosters).toEqual([{ slug: "epique", count: 5 }, { slug: "legendaire", count: 2 }]);
    expect(dailyTiersSchema.safeParse(tiers).success).toBe(true);
    expect(dailyBonusSchema.safeParse(SETTING_DEFAULTS["daily.bonus"]).success).toBe(true);
  });

  it("exige des Zeni à chaque palier (la ligne du journal marque le jour), au moins un palier, un type par ligne", () => {
    expect(dailyTiersSchema.safeParse([{ zeni: 0, boosters: [] }]).success).toBe(false);
    expect(dailyTiersSchema.safeParse([]).success).toBe(false);
    expect(dailyTiersSchema.safeParse([{ zeni: 10, boosters: [{ slug: "rare", count: 1 }, { slug: "rare", count: 2 }] }]).success).toBe(false);
  });
});
