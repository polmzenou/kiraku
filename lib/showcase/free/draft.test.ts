import { describe, expect, it } from "vitest";
import type { ShowcaseCard } from "@/lib/collection/view";
import { DRAFT_PREFIX, DRAFT_TTL_MS, draftKey, parseDraft, serializeDraft, staleDraftKeys } from "./draft";
import type { Composition } from "./model";

const view = (cardId: string): ShowcaseCard => ({
  cardId,
  anilistId: 1,
  position: 1,
  name: `Carte ${cardId}`,
  nameNative: null,
  imageUrl: `https://s4.anilist.co/${cardId}.png`,
  rank: 1,
  rarity: "RARE",
  power: 10,
  ki: 10,
  appearance: {},
  series: "Série",
  spoiler: false,
});

const comp: Composition = {
  format: "3x4",
  nodes: [
    { kind: "card", cardId: "a", x: 2000, y: 3000, w: 2600, rot: 5, mount: "kakejiku" },
    { kind: "ornament", id: "new-1", ornament: "SEAL", style: "seal-maru-shu", text: "愛", x: 8000, y: 2000, w: 1100, rot: 0, flip: false },
    { kind: "card", cardId: "b", x: 6000, y: 7000, w: 2000, rot: 0, mount: "shadow" },
  ],
};
const views = new Map([
  ["a", view("a")],
  ["b", view("b")],
]);
const NOW = 1_800_000_000_000;

describe("brouillon du compositeur", () => {
  it("clé par vitrine", () => {
    expect(draftKey("abc")).toBe(`${DRAFT_PREFIX}abc`);
  });

  it("aller-retour : composition, version, vues des cartes posées seulement", () => {
    const raw = serializeDraft(comp, 7, new Map([...views, ["z", view("z")]]), NOW);
    const draft = parseDraft(raw, NOW + 1000)!;
    expect(draft.version).toBe(7);
    expect(draft.savedAt).toBe(NOW);
    expect(draft.composition).toEqual(comp);
    expect(Object.keys(draft.cards).sort()).toEqual(["a", "b"]);
  });

  it("illisible, d'une autre version du format ou trop vieux : rien", () => {
    expect(parseDraft(null, NOW)).toBeNull();
    expect(parseDraft("{", NOW)).toBeNull();
    expect(parseDraft(JSON.stringify({ v: 2 }), NOW)).toBeNull();
    const raw = serializeDraft(comp, 1, views, NOW);
    expect(parseDraft(raw, NOW + DRAFT_TTL_MS + 1)).toBeNull();
    expect(parseDraft(raw, NOW + DRAFT_TTL_MS - 1)).not.toBeNull();
    const badFormat = JSON.parse(raw);
    badFormat.composition.format = "4x5x";
    expect(parseDraft(JSON.stringify(badFormat), NOW)).toBeNull();
  });

  it("nœuds invalides et cartes sans vue écartés, géométrie ramenée aux bornes", () => {
    const data = JSON.parse(serializeDraft(comp, 3, views, NOW));
    data.composition.nodes.push({ kind: "card", cardId: "ghost", x: 1, y: 1, w: 2000, rot: 0, mount: "shadow" });
    data.composition.nodes.push({ kind: "card", cardId: "a b", x: 1, y: 1, w: 2000, rot: 0, mount: "shadow" });
    data.composition.nodes.push({ kind: "card", cardId: "c", x: 1, y: 1, w: 2000, rot: 0, mount: "cadre-doré" });
    data.composition.nodes.push({ kind: "ornament", ornament: "LASER", style: "x", x: 1, y: 1, w: 1, rot: 0, flip: false });
    data.composition.nodes.push("nimporte");
    data.composition.nodes[0].x = 14_000.7;
    data.cards.b = { cardId: "autre", name: "B" };
    const draft = parseDraft(JSON.stringify(data), NOW)!;
    expect(draft.composition.nodes.map((n) => (n.kind === "card" ? n.cardId : n.ornament))).toEqual(["a", "SEAL"]);
    expect(draft.composition.nodes[0].x).toBe(10_000);
  });

  it("brouillons à effacer : illisibles ou expirés, jamais les autres clés", () => {
    const fresh = serializeDraft(comp, 1, views, NOW);
    const old = serializeDraft(comp, 1, views, NOW - DRAFT_TTL_MS - 5);
    const keys = staleDraftKeys(
      [
        [draftKey("fresh"), fresh],
        [draftKey("old"), old],
        [draftKey("broken"), "oups"],
        ["kiraku:theme", "washi"],
      ],
      NOW,
    );
    expect(keys).toEqual([draftKey("old"), draftKey("broken")]);
  });
});
