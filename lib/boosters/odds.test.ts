import { describe, expect, it } from "vitest";
import { RARITIES, VARIANT_RARITIES, type Rarity } from "@/lib/catalog/rarity";
import { BOOSTER_SEEDS } from "@/prisma/seed/booster-types";
import { apocalypseSparedShare } from "./draw";
import { DEFAULT_RULES, DEFAULT_RUIN, NO_BONUS } from "./fixtures";
import {
  atLeastOdds,
  boosterChances,
  dropRates,
  featuredBoosterChance,
  longRunMythicRate,
  mythicsPerDay,
  resolveRarity,
  sealedOdds,
  slotDistribution,
  type PoolCounts,
} from "./odds";
import { effectiveSlotFloors } from "./types";

const rates = DEFAULT_RULES.rates;
const pct = (p: number) => p * 100;

// Tableau « Composition par type » du plan : Épique+, Légendaire+, Mythique par booster (en %).
// Standard Légendaire+ : 2,147 % exactement (le plan affichait 2,2 %, arrondi corrigé).
const PLAN_TABLE: [string, Rarity[], number, number, number][] = [
  ["Standard C · C · U+ · R+", ["COMMON", "COMMON", "UNCOMMON", "RARE"], 18.4, 2.15, 0.31],
  ["Rare R+ ×4", ["RARE", "RARE", "RARE", "RARE"], 40.4, 5.3, 0.77],
  ["Épique R+ · R+ · E+ · E+", ["RARE", "RARE", "EPIC", "EPIC"], 100, 23.1, 3.5],
  ["Légendaire E+ ×3 · L+", ["EPIC", "EPIC", "EPIC", "LEGENDARY"], 100, 100, 18.3],
  ["Mythique E+ ×3 · M", ["EPIC", "EPIC", "EPIC", "MYTHIC"], 100, 100, 100],
];

/** Écart toléré : une demi-unité de la dernière décimale affichée dans le plan. */
const halfUnit = (shown: number) => (Math.abs(shown * 10 - Math.round(shown * 10)) < 1e-9 ? 0.05 : 0.005);

describe("chances par booster (tableau du plan)", () => {
  it.each(PLAN_TABLE)("%s", (_name, floors, epic, legendary, mythic) => {
    const odds = atLeastOdds(rates, floors);
    expect(Math.abs(pct(odds.EPIC) - epic)).toBeLessThan(halfUnit(epic));
    expect(Math.abs(pct(odds.LEGENDARY) - legendary)).toBeLessThan(halfUnit(legendary));
    expect(Math.abs(pct(odds.MYTHIC) - mythic)).toBeLessThan(halfUnit(mythic));
  });

  it("un emplacement sans plancher suit les parts de la section Raretés", () => {
    const slot = slotDistribution(rates, "COMMON");
    expect(pct(slot.MYTHIC + slot.AR + slot.GOLD)).toBeCloseTo(0.025, 3);
    expect(pct(slot.MYTHIC)).toBeCloseTo(0.015, 3);
    expect(pct(slot.COMMON)).toBeCloseTo(62.016, 2);
    expect(Object.values(slot).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });
});

describe("taux de Mythique sur le long terme", () => {
  it("prend en compte un plancher doré au-dessus de Mythique", () => {
    const rarities = [...RARITIES, "CELESTIAL"];
    const rules = { ...DEFAULT_RULES, rarities, rates: { ...rates, CELESTIAL: 0 }, goldenEvery: 1, goldenFloor: "CELESTIAL", divineOdds: 0, apocalypseOdds: 0 };
    expect(longRunMythicRate(rules)).toBeCloseTo(1, 12);
  });
  it("sans bonus ni pitié atteignable, égal à la chance d'un booster normal", () => {
    const rules = { ...DEFAULT_RULES, ...NO_BONUS, pityThreshold: 10_000 };
    expect(longRunMythicRate(rules)).toBeCloseTo(atLeastOdds(rates, rules.slotFloors).MYTHIC, 6);
  });

  it("la pitié seule borne l'écart : pitié à 1 = une Mythique à chaque booster", () => {
    expect(longRunMythicRate({ ...DEFAULT_RULES, divineOdds: 0, apocalypseOdds: 0, pityThreshold: 1 })).toBeCloseTo(1, 12);
  });

  it("pitié seule : écart moyen ~175 boosters, une Mythique tous les ~1,2 jour (chiffres du plan)", () => {
    const { meanGap, mythicRate } = boosterChances({ ...DEFAULT_RULES, ...NO_BONUS });
    expect(meanGap).toBeGreaterThan(170);
    expect(meanGap).toBeLessThan(180);
    expect(1 / mythicsPerDay(mythicRate, 10)).toBeCloseTo(1.2, 1);
  });

  it("le doré et les sachets scellés rapprochent encore les Mythiques", () => {
    const withBonus = boosterChances(DEFAULT_RULES).meanGap;
    const pityOnly = boosterChances({ ...DEFAULT_RULES, ...NO_BONUS }).meanGap;
    expect(withBonus).toBeLessThan(pityOnly);
    expect(withBonus).toBeGreaterThan(130);
  });
});

describe("sachets scellés", () => {
  it("sans doré : chaque booster se transforme avec la chance réglée (Divin d'abord)", () => {
    const { divin, apocalypse } = dropRates({ divineOdds: 4000, apocalypseOdds: 2000, goldenEvery: 0 });
    expect(divin).toBeCloseTo(1 / 4000, 15);
    expect(apocalypse).toBeCloseTo((1 - 1 / 4000) / 2000, 15);
  });

  it("un booster doré ne se transforme pas : un peu moins de chutes avec le doré", () => {
    const withGolden = dropRates({ divineOdds: 4000, apocalypseOdds: 2000, goldenEvery: 10 });
    expect(withGolden.divin).toBeLessThan(1 / 4000);
    expect(withGolden.divin).toBeGreaterThan(0.89 / 4000);
    expect(dropRates({ divineOdds: 4000, apocalypseOdds: 2000, goldenEvery: 1 })).toEqual({ divin: 0, apocalypse: 0 });
    expect(dropRates({ divineOdds: 0, apocalypseOdds: 0, goldenEvery: 10 })).toEqual({ divin: 0, apocalypse: 0 });
  });

  it("équilibre annoncé : ~2,14 contenus divins pour 4 000 boosters sans doré, ~1,93 avec (contre 2 avec l'ancien divin)", () => {
    const share = apocalypseSparedShare(DEFAULT_RULES.apocalypseWinRate, DEFAULT_RULES.apocalypseKarma);
    const divine = (rules: { divineOdds: number; apocalypseOdds: number; goldenEvery: number }) => {
      const { divin, apocalypse } = dropRates(rules);
      return 4000 * (divin + apocalypse * share);
    };
    expect(divine({ ...DEFAULT_RULES, goldenEvery: 0 })).toBeCloseTo(2.14, 2);
    expect(divine(DEFAULT_RULES)).toBeCloseTo(1.93, 2);
  });
});

// Tableau publié de chaque type de départ (en %, arrondi tel qu'affiché) : si un taux, un plancher
// ou un seed dérive, ce test casse. null = seuil non publié.
const SEED_TABLE: Record<string, { epic: number | null; legendary: number | null; mythic: number; rare?: number }> = {
  standard: { epic: 18.4, legendary: 2.15, mythic: 0.31 },
  pochibukuro: { rare: 42.7, epic: 5.7, legendary: 0.64, mythic: 0.09 },
  jubako: { epic: 100, legendary: 19.2, mythic: 2.9 },
  rare: { epic: 40.4, legendary: 5.3, mythic: 0.77 },
  epique: { epic: 100, legendary: 23.1, mythic: 3.5 },
  legendaire: { epic: 100, legendary: 100, mythic: 18.3 },
  mythique: { epic: 100, legendary: 100, mythic: 100 },
};

describe("chances de chaque type de départ (sur le catalogue complet)", () => {
  const floorsOf = (slug: string) =>
    effectiveSlotFloors(BOOSTER_SEEDS.find((s) => s.slug === slug)!.slotFloors ?? [], DEFAULT_RULES.slotFloors);

  it.each(Object.entries(SEED_TABLE))("%s", (slug, expected) => {
    const odds = atLeastOdds(rates, floorsOf(slug));
    if (expected.rare !== undefined) expect(Math.abs(pct(odds.RARE) - expected.rare)).toBeLessThan(halfUnit(expected.rare));
    if (expected.epic !== null) expect(Math.abs(pct(odds.EPIC) - expected.epic)).toBeLessThan(halfUnit(expected.epic));
    if (expected.legendary !== null) {
      expect(Math.abs(pct(odds.LEGENDARY) - expected.legendary)).toBeLessThan(halfUnit(expected.legendary));
    }
    expect(Math.abs(pct(odds.MYTHIC) - expected.mythic)).toBeLessThan(halfUnit(expected.mythic));
  });

  it("Jūbako : 20 cartes, dont une Épique garantie", () => {
    const floors = floorsOf("jubako");
    expect(floors).toHaveLength(20);
    expect(floors.filter((f) => f === "EPIC")).toHaveLength(1);
  });

  it("les boosters filtrés gardent la composition standard", () => {
    for (const s of BOOSTER_SEEDS.filter((x) => x.kind === "FILTERED")) {
      expect(floorsOf(s.slug)).toEqual(DEFAULT_RULES.slotFloors);
    }
  });
});

const counts = (over: Partial<Record<Rarity, number>> = {}): PoolCounts =>
  ({ ...Object.fromEntries([...RARITIES, ...VARIANT_RARITIES].map((r) => [r, 100])), ...over }) as PoolCounts;
const NO_VARIANTS = Object.fromEntries(VARIANT_RARITIES.map((r) => [r, 0]));

describe("pools troués : les chances suivent le repli du tirage", () => {
  it("un palier vide descend au palier inférieur, puis remonte", () => {
    expect(resolveRarity("MYTHIC", counts({ MYTHIC: 0 }))).toBe("LEGENDARY");
    expect(resolveRarity("MYTHIC", counts({ MYTHIC: 0, LEGENDARY: 0 }))).toBe("EPIC");
    expect(resolveRarity("COMMON", counts({ COMMON: 0 }))).toBe("UNCOMMON");
  });

  it("sans Mythique dans le pool (Josei), la part Mythique passe en Légendaire", () => {
    const full = slotDistribution(rates, "COMMON");
    const noTop = counts({ ...NO_VARIANTS, MYTHIC: 0 });
    const holed = slotDistribution(rates, "COMMON", noTop);
    expect(holed.MYTHIC).toBe(0);
    expect(holed.LEGENDARY).toBeCloseTo(full.LEGENDARY + full.MYTHIC + full.AR + full.GOLD, 12);
    expect(Object.values(holed).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(atLeastOdds(rates, DEFAULT_RULES.slotFloors, noTop).MYTHIC).toBe(0);
  });

  it("sans aucune variante publiée, leurs tirages retombent sur Mythique", () => {
    const full = slotDistribution(rates, "COMMON");
    const holed = slotDistribution(rates, "COMMON", counts(NO_VARIANTS));
    expect(holed.AR + holed.GOLD).toBe(0);
    expect(holed.MYTHIC).toBeCloseTo(full.MYTHIC + full.AR + full.GOLD, 12);
    expect(atLeastOdds(rates, DEFAULT_RULES.slotFloors, counts(NO_VARIANTS)).MYTHIC).toBeCloseTo(atLeastOdds(rates, DEFAULT_RULES.slotFloors).MYTHIC, 12);
  });

  it("BR, VR, MR et XR au poids 0 et sans carte : les chances ne bougent pas", () => {
    const today = counts({ BR: 0, VR: 0, MR: 0, XR: 0 });
    expect(atLeastOdds(rates, DEFAULT_RULES.slotFloors, today)).toEqual(atLeastOdds(rates, DEFAULT_RULES.slotFloors));
    expect(slotDistribution(rates, "COMMON", today)).toEqual(slotDistribution(rates, "COMMON"));
  });

  it("une rareté sans carte retombe sur son rang : BR sur Mythique, VR sur AR, MR sur Gold, Esprit sur MR, Kinema sur Esprit, XR sur Kinema", () => {
    expect(resolveRarity("BR", counts({ BR: 0 }))).toBe("MYTHIC");
    expect(resolveRarity("VR", counts({ VR: 0 }))).toBe("AR");
    expect(resolveRarity("MR", counts({ MR: 0 }))).toBe("GOLD");
    expect(resolveRarity("SR", counts({ SR: 0 }))).toBe("MR");
    expect(resolveRarity("KR", counts({ KR: 0 }))).toBe("SR");
    expect(resolveRarity("XR", counts({ XR: 0 }))).toBe("KR");
    expect(resolveRarity("XR", counts({ XR: 0, KR: 0 }))).toBe("SR");
    expect(resolveRarity("XR", counts({ XR: 0, KR: 0, SR: 0 }))).toBe("MR");
  });

  it("un pool complet donne les mêmes chances que sans pool", () => {
    expect(atLeastOdds(rates, DEFAULT_RULES.slotFloors, counts())).toEqual(atLeastOdds(rates, DEFAULT_RULES.slotFloors));
  });
});

describe("chances vedette (bannière)", () => {
  const featured = counts({ COMMON: 0, UNCOMMON: 0, RARE: 0, EPIC: 0, LEGENDARY: 0, MYTHIC: 1 });

  it("une Mythique vedette à 50 % : la moitié des Mythiques, plus sa part du pool", () => {
    const pool = counts({ ...NO_VARIANTS, MYTHIC: 200 }); // Variantes vides : repli sur Mythique
    const p = featuredBoosterChance(rates, DEFAULT_RULES.slotFloors, { rate: 5000, featured, counts: pool });
    const mythic = atLeastOdds(rates, DEFAULT_RULES.slotFloors).MYTHIC;
    // ≈ P(Mythique) × (50 % + 50 % × 1/200)
    expect(p).toBeCloseTo(mythic * (0.5 + 0.5 / 200), 5);
  });

  it("taux vedette nul : seulement la part de la vedette dans le pool", () => {
    const pool = counts({ ...NO_VARIANTS, MYTHIC: 200 }); // Variantes vides : repli sur Mythique
    const p = featuredBoosterChance(rates, DEFAULT_RULES.slotFloors, { rate: 0, featured, counts: pool });
    expect(p).toBeCloseTo(atLeastOdds(rates, DEFAULT_RULES.slotFloors).MYTHIC / 200, 6);
  });
});

describe("chances d'un sachet scellé (fiche admin)", () => {
  const pool = counts(NO_VARIANTS);

  it("Divin : planchers divins, une Mythique à coup sûr, quels que soient les planchers du type", () => {
    const own = { ...DEFAULT_RULES, slotFloors: ["COMMON", "COMMON", "COMMON", "COMMON", "COMMON"] as Rarity[] };
    const { atLeast, divineFloors, sparedShare } = sealedOdds("divin", own, DEFAULT_RUIN, pool);
    expect(divineFloors).toEqual(["EPIC", "EPIC", "EPIC", "EPIC", "MYTHIC"]);
    expect(atLeast.EPIC).toBeCloseTo(1, 12);
    expect(atLeast.MYTHIC).toBeCloseTo(1, 12);
    expect(sparedShare).toBeNull();
  });

  it("Apocalyptique : Mythique seulement épargné (karma compris), jamais au-dessus du plafond une fois ruiné", () => {
    const { atLeast, sparedShare } = sealedOdds("apocalypse", DEFAULT_RULES, DEFAULT_RUIN, pool);
    const share = apocalypseSparedShare(DEFAULT_RULES.apocalypseWinRate, DEFAULT_RULES.apocalypseKarma);
    expect(sparedShare).toBeCloseTo(share, 12);
    expect(atLeast.MYTHIC).toBeCloseTo(share, 12);
    expect(atLeast.RARE).toBeCloseTo(share, 12);
    // Les planchers de ruine comptent une Peu commune : toujours au moins une
    expect(atLeast.UNCOMMON).toBeCloseTo(1, 12);
  });

  it("Apocalyptique toujours ruiné : les chances de la ruine seule", () => {
    const { atLeast } = sealedOdds("apocalypse", { ...DEFAULT_RULES, apocalypseWinRate: 0, apocalypseKarma: 0 }, DEFAULT_RUIN, pool);
    expect(atLeast.RARE).toBe(0);
    expect(atLeast.MYTHIC).toBe(0);
    expect(atLeast.COMMON).toBeCloseTo(1, 12);
  });
});
