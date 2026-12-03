import { describe, expect, it } from "vitest";
import { drawBoosters, GuaranteeEmptyError, type DrawRules } from "./draw";
import { DEFAULT_RULES, fakePool, NO_BONUS } from "./fixtures";
import { seededRng } from "./rng";
import { cardsWithFreeSerial, specialGrantSchema, specialKindOf } from "./special";

// Boosters prestige / gravés : don (schéma), cartes qui peuvent porter la gravure promise, tirage restreint.

const E = "EPIC";
const RULES: DrawRules = { ...DEFAULT_RULES, ...NO_BONUS, slotFloors: [E, E, E, E] };
const BONUSES = { golden: false, drop: false, pity: false, pityReset: false };
const base = { slug: "garanti-xr", username: "Kiraku", quantity: 1, heritage: 0, engraving: null, reason: "Test", message: "" };

describe("specialGrantSchema", () => {
  it("demande un prestige ou une gravure", () => {
    expect(specialGrantSchema.safeParse(base).success).toBe(false);
    expect(specialGrantSchema.safeParse({ ...base, heritage: 3 }).success).toBe(true);
    expect(specialGrantSchema.safeParse({ ...base, engraving: { printing: 1, serial: null } }).success).toBe(true);
    expect(specialGrantSchema.safeParse({ ...base, heritage: 5, engraving: { printing: 2, serial: 7 } }).success).toBe(true);
  });

  it("borne le prestige (0 à 5), le tirage (1 à 999) et le numéro (1 à 10 000)", () => {
    expect(specialGrantSchema.safeParse({ ...base, heritage: 6 }).success).toBe(false);
    expect(specialGrantSchema.safeParse({ ...base, heritage: -1, engraving: { printing: 1, serial: null } }).success).toBe(false);
    expect(specialGrantSchema.safeParse({ ...base, engraving: { printing: 1000, serial: null } }).success).toBe(false);
    expect(specialGrantSchema.safeParse({ ...base, engraving: { printing: 1, serial: 0 } }).success).toBe(false);
    expect(specialGrantSchema.safeParse({ ...base, engraving: { printing: 1, serial: 10_001 } }).success).toBe(false);
    expect(specialGrantSchema.safeParse({ ...base, heritage: 1, extra: true }).success).toBe(false);
  });
});

describe("specialKindOf", () => {
  it("prestige, gravé, ou les deux", () => {
    expect(specialKindOf({ heritage: 2, printing: null })).toBe("heritage");
    expect(specialKindOf({ heritage: 0, printing: 1 })).toBe("engraved");
    expect(specialKindOf({ heritage: 4, printing: 1 })).toBe("both");
  });
});

describe("cardsWithFreeSerial", () => {
  const ids = ["a", "b", "c", "d"];
  const counters = [
    { cardId: "a", size: 25, taken: [7, 8] }, // n°7 déjà sorti
    { cardId: "b", size: 5, taken: [] }, // tirage trop petit pour le n°7
    { cardId: "c", size: 2, taken: [1, 2] }, // tirage épuisé
  ];

  it("numéro choisi : tirage jamais ouvert (taille du réglage) ou numéro libre dans la taille", () => {
    expect(cardsWithFreeSerial(ids, { printing: 1, serial: 7 }, counters, () => 25)).toEqual(["d"]);
    expect(cardsWithFreeSerial(ids, { printing: 1, serial: 3 }, counters, () => 25)).toEqual(["a", "b", "d"]);
    // Un tirage neuf trop petit pour le numéro ne le porte pas non plus
    expect(cardsWithFreeSerial(ids, { printing: 1, serial: 7 }, counters, () => 5)).toEqual([]);
  });

  it("numéro au hasard : tout tirage qui n'est pas épuisé", () => {
    expect(cardsWithFreeSerial(ids, { printing: 1, serial: null }, counters, () => 25)).toEqual(["a", "b", "d"]);
  });
});

describe("tirage restreint de la carte garantie (guaranteedIds)", () => {
  it("la dernière carte est toujours prise parmi les cartes permises", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const [booster] = drawBoosters(seededRng(seed), {
        pool: fakePool(), rules: RULES, state: { pityCount: 0, standardCount: 0 }, count: 1, bonuses: BONUSES, guaranteed: "XR", guaranteedIds: ["XR-3", "XR-8"],
      }).boosters;
      expect(["XR-3", "XR-8"]).toContain(booster.cards.at(-1)!.cardId);
      expect(booster.cards.at(-1)!.rarity).toBe("XR");
    }
  });

  it("aucune carte permise dans la rareté : GuaranteeEmptyError", () => {
    expect(() =>
      drawBoosters(seededRng(1), {
        pool: fakePool(), rules: RULES, state: { pityCount: 0, standardCount: 0 }, count: 1, bonuses: BONUSES, guaranteed: "XR", guaranteedIds: ["GOLD-1"],
      }),
    ).toThrow(GuaranteeEmptyError);
  });
});
