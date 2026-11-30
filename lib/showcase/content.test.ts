import { describe, expect, it } from "vitest";
import type { ShowcaseCard } from "../collection/view";
import { provisionalLayout, slotsView } from "./content";
import { SHOWCASE_LAYOUTS } from "./layouts";

const card = (id: string, position: number): ShowcaseCard => ({
  cardId: id,
  anilistId: 1,
  position,
  name: id,
  nameNative: null,
  imageUrl: "",
  rank: 1,
  rarity: "COMMON",
  power: 1,
  ki: 1,
  appearance: {},
  series: "Série",
  spoiler: false,
});

describe("rendu provisoire d'une vitrine libre", () => {
  it("la plus petite grille figée qui contient ses cartes, la Frise au-delà de 12", () => {
    for (let n = 0; n <= 20; n++) {
      const def = SHOWCASE_LAYOUTS[provisionalLayout(n)];
      expect(def.kind === "fan").toBe(false);
      expect(def.capacity).toBeGreaterThanOrEqual(n);
    }
    expect([1, 2, 3, 5, 7, 9, 10, 13].map(provisionalLayout)).toEqual(["SOLO", "DUO", "GRID_2X2", "GRID_3X2", "GRID_4X2", "GRID_3X3", "GRID_4X3", "FRIEZE"]);
  });

  it("cartes par ordre d'importance, cases restantes vides ; une vitrine figée rend ses propres cases", () => {
    const free = slotsView({ kind: "free", cards: [card("b", 2), card("a", 1), card("c", 3)] });
    expect(free.layout).toBe("GRID_2X2");
    expect(free.cards.map((c) => c?.cardId ?? null)).toEqual(["a", "b", "c", null]);
    const frieze = slotsView({ kind: "free", cards: Array.from({ length: 14 }, (_, i) => card(`c${i}`, i + 1)) });
    expect(frieze).toMatchObject({ layout: "FRIEZE" });
    expect(frieze.cards).toHaveLength(14);
    const fixed = [card("a", 1), null];
    expect(slotsView({ kind: "slots", layout: "DUO", cards: fixed })).toEqual({ layout: "DUO", cards: fixed });
  });
});
