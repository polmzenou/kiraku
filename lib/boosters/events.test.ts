import { describe, expect, it } from "vitest";
import { BASE_DEFINITIONS, orderedKeys } from "@/lib/catalog/definitions";
import { isEventRarity } from "@/lib/catalog/rarity";
import { computePoolCards } from "@/server/boosters/type-store";
import { stillDrawable } from "./drawable";
import { drawBoosters, featuredFromPool, groupByRarity, poolCounts, resetsMythicPity } from "./draw";
import { DEFAULT_RULES, NO_BONUS } from "./fixtures";
import { admitsRarity, awaitsEventCards, drawFeaturedIds, parseRateOverrides, withOverrides } from "./events";
import { rarityBoosterChance } from "./odds";
import { filterContext, type PoolCandidate } from "./pool-filter";
import { seededRng } from "./rng";

const order = orderedKeys(BASE_DEFINITIONS);
const rates = Object.fromEntries(order.map((r) => [r, DEFAULT_RULES.rates[r] ?? 0]));
const all = order.map((rarity) => ({ id: rarity, rarity, origin: "CUSTOM", anilistId: null,
  boosterIds: ["standard"], variantOfId: rarity === "NOEL" ? "COMMON" : null, boosterExclusive: false,
  seriesAnilistId: null, mediaType: "CUSTOM", genres: [], tags: [], year: null, season: null, seasonYear: null,
  studio: null, gender: null, role: null, birthMonth: null, birthDay: null })) satisfies PoolCandidate[];
const ctx = filterContext(new Date("2026-12-10T12:00:00Z"), "Europe/Paris");
const base = { id: "standard", filter: {}, includeCustom: true, featuredCardIds: ["NOEL", "HALLOWEEN"] };

describe("cartes des fêtes : isolation et pitié", () => {
  it("refuse les fêtes par défaut, même cochées, vedettes ou liées à une carte de base", () => {
    expect(computePoolCards(base, all, ctx).some((c) => isEventRarity(c.rarity))).toBe(false);
    expect(admitsRarity("NOEL", {})).toBe(false);
    expect(admitsRarity("RARE", {})).toBe(true);
    const card = { ...all.find((c) => c.rarity === "NOEL")!, status: "PUBLISHED", dropWeight: 1 };
    expect(stillDrawable(card, { rarity: "NOEL", weight: 1 }, { typeId: "standard", includeCustom: true, inPool: () => true })).toBe(false);
    expect(stillDrawable(card, { rarity: "NOEL", weight: 1 }, { typeId: "standard", includeCustom: true, inPool: () => true, rateOverrides: { NOEL: 165 } })).toBe(true);
  });

  it("ignore les surcharges invalides et conserve l'ordre du registre", () => {
    expect(parseRateOverrides({ NOEL: 165, HALLOWEEN: -1, PAQUES: 1.5, MYTHIC: 900 })).toEqual({ NOEL: 165 });
    expect(Object.keys(withOverrides(rates, { NOEL: 165 }))).toEqual(order);
    expect(withOverrides(rates, {}).NOEL).toBe(0);
    expect(awaitsEventCards({ NOEL: 165 }, { COMMON: 10, NOEL: 0 })).toBe(true);
    expect(awaitsEventCards({ NOEL: 165 }, { NOEL: 1 })).toBe(false);
  });

  it("10 000 Standards ne donnent aucune carte de fête ; Noël est à environ 2 % avant pitié", () => {
    const pool = groupByRarity(computePoolCards(base, all, ctx));
    const normal = drawBoosters(seededRng(42), { pool, rules: { ...DEFAULT_RULES, ...NO_BONUS, rates, rarities: order }, state: { pityCount: 0, standardCount: 0 }, count: 10_000 });
    expect(normal.boosters.flatMap((b) => b.cards).some((c) => isEventRarity(c.rarity))).toBe(false);
    const festivePool = groupByRarity(computePoolCards({ ...base, rateOverrides: { NOEL: 165 } }, all, ctx));
    const rules = { ...DEFAULT_RULES, ...NO_BONUS, rates: withOverrides(rates, { NOEL: 165 }), rarities: order };
    const expected = rarityBoosterChance(rules.rates, rules.slotFloors, ["NOEL"], poolCounts(festivePool));
    expect(expected).toBeGreaterThan(.018);
    expect(expected).toBeLessThan(.023);
    const sampled = drawBoosters(seededRng(7), { pool: festivePool, rules, state: { pityCount: 0, standardCount: 0 }, count: 10_000 });
    const frequency = sampled.boosters.filter((b) => b.cards.some((c) => c.rarity === "NOEL")).length / 10_000;
    expect(Math.abs(frequency - expected)).toBeLessThan(.005);
    expect(sampled.boosters.flatMap((b) => b.cards).some((c) => c.rarity === "HALLOWEEN" || c.rarity === "PAQUES")).toBe(false);
  });

  it("garantit la fête au 60e sachet et préserve la pitié Mythique, y compris si les deux tombent ensemble", () => {
    const overrides = { NOEL: 165 };
    const pool = groupByRarity(computePoolCards({ ...base, rateOverrides: overrides }, all, ctx));
    const featured = featuredFromPool(drawFeaturedIds([], overrides, pool), pool, { rate: 0, pityThreshold: 60 });
    const rules = { ...DEFAULT_RULES, ...NO_BONUS, rates: withOverrides(rates, overrides), rarities: order };
    const result = drawBoosters(() => 0, { pool, rules, featured, state: { pityCount: 0, standardCount: 0 }, count: 120 });
    expect(result.boosters.flatMap((b, i) => b.featuredHit ? [i + 1] : [])).toEqual([60, 120]);
    expect(result.state.pityCount).toBe(120);
    const together = drawBoosters(() => 0, { pool, rules, featured, state: { pityCount: rules.pityThreshold - 1, standardCount: 0, featuredCount: 59 }, count: 1 });
    expect(together.boosters[0]).toMatchObject({ pityTriggered: true, featuredPityTriggered: true });
    expect(together.boosters[0].cards.map((c) => c.rarity)).toEqual(["COMMON", "COMMON", "NOEL", "MYTHIC"]);
  });

  it("une carte de fête ne remet jamais la pitié Mythique à zéro, même rangée au-dessus de la Mythique", () => {
    const overrides = { NOEL: 165 };
    const pool = groupByRarity(computePoolCards({ ...base, rateOverrides: overrides }, all, ctx));
    // L'admin range Noël au-dessus de toutes les raretés : la règle ne dépend pas de l'ordre du registre
    const above = [...order.filter((r) => r !== "NOEL"), "NOEL"];
    const featured = featuredFromPool(drawFeaturedIds([], overrides, pool), pool, { rate: 0, pityThreshold: 10 });
    const rules = { ...DEFAULT_RULES, ...NO_BONUS, rates: withOverrides(rates, overrides), rarities: above };
    const result = drawBoosters(() => 0, { pool, rules, featured, state: { pityCount: 0, standardCount: 0 }, count: 30 });
    expect(result.boosters.filter((b) => b.featuredHit).length).toBeGreaterThan(0);
    expect(result.state.pityCount).toBe(30);
    expect(resetsMythicPity("NOEL", above)).toBe(false);
    expect(resetsMythicPity("MYTHIC", above)).toBe(true);
  });
});
