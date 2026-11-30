import { describe, expect, it } from "vitest";
import type { ShowcaseCard } from "../collection/view";
import { stageCards, type StageContent } from "./content";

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

describe("contenu d'une scène de vitrine", () => {
  it("cartes montrées : les cases remplies d'une vitrine figée, toutes les cartes d'une vitrine libre", () => {
    const slots: StageContent = { kind: "slots", layout: "DUO", cards: [null, card("a", 2)] };
    expect(stageCards(slots).map((c) => c.cardId)).toEqual(["a"]);
    const free: StageContent = {
      kind: "free",
      format: "1x1",
      cards: [{ ...card("b", 1), x: 5000, y: 5000, w: 3000, rot: 0, z: 1, mount: "shadow" }],
      ornaments: [],
    };
    expect(stageCards(free).map((c) => c.cardId)).toEqual(["b"]);
  });
});
