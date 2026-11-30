import { describe, expect, it } from "vitest";
import type { FreeComposition, FreeShowcaseCard } from "../content";
import { compositionOf, contentOf, previewFrame, viewsOf } from "./composer";
import { editorReducer, initEditor } from "./editor";
import { defaultCardWidth, referenceCanvas } from "./formats";
import { appendCardsAt } from "./placement";

const card = (id: string, position: number, z: number, w: number, extra: Partial<FreeShowcaseCard> = {}): FreeShowcaseCard => ({
  cardId: id,
  anilistId: 1,
  position,
  name: `Carte ${id}`,
  nameNative: null,
  imageUrl: `https://s4.anilist.co/${id}.png`,
  rank: 1,
  rarity: "EPIC",
  power: 1,
  ki: 1,
  appearance: {},
  series: "Série",
  spoiler: false,
  x: 5000,
  y: 5000,
  w,
  rot: 0,
  z,
  mount: "shadow",
  ...extra,
});

const content: FreeComposition = {
  format: "1x1",
  // Par importance : la plus large d'abord
  cards: [card("big", 1, 3, 4000), card("small", 2, 1, 1500, { x: 2000, y: 2000 })],
  ornaments: [{ id: "o1", kind: "SEAL", style: "seal-maru-shu", text: "夢", x: 8000, y: 8000, w: 1000, rot: 10, z: 2, flip: true }],
};

describe("contenu du serveur et composition de l'éditeur", () => {
  it("nœuds dans l'ordre des plans, cartes et ornements mêlés", () => {
    const comp = compositionOf(content);
    expect(comp.nodes.map((n) => (n.kind === "card" ? n.cardId : n.id))).toEqual(["small", "o1", "big"]);
    expect(comp.nodes[1]).toEqual({ kind: "ornament", id: "o1", ornament: "SEAL", style: "seal-maru-shu", text: "夢", x: 8000, y: 8000, w: 1000, rot: 10, flip: true });
  });

  it("retour au contenu : cartes par importance, plans recalculés, vues reprises", () => {
    const back = contentOf(compositionOf(content), viewsOf(content));
    expect(back.cards.map((c) => [c.cardId, c.position, c.z])).toEqual([
      ["big", 1, 3],
      ["small", 2, 1],
    ]);
    expect(back.ornaments.map((o) => [o.id, o.z])).toEqual([["o1", 2]]);
    expect(back.cards[1].name).toBe("Carte small");
  });

  it("une carte agrandie devient la plus importante ; une carte sans vue n'est pas dessinée", () => {
    let s = initEditor(compositionOf(content));
    s = editorReducer(s, { type: "select", keys: ["card:small"] });
    s = editorReducer(s, { type: "commit", nodes: [{ key: "card:small", x: 2000, y: 2000, w: 5000, rot: 0 }] });
    const views = viewsOf(content);
    expect(contentOf(s.composition, views).cards.map((c) => c.cardId)).toEqual(["small", "big"]);
    views.delete("big");
    expect(contentOf(s.composition, views).cards.map((c) => c.cardId)).toEqual(["small"]);
  });
});

describe("cartes déposées sur la toile", () => {
  it("au point du dépôt, à la largeur par défaut, au-dessus et sélectionnées", () => {
    let s = initEditor(compositionOf(content));
    s = editorReducer(s, { type: "addCards", cardIds: ["n1"], mount: "ema", at: { x: 3000, y: 7000 } });
    const added = s.composition.nodes.at(-1)!;
    expect(added).toMatchObject({ kind: "card", cardId: "n1", x: 3000, y: 7000, w: defaultCardWidth("1x1"), rot: 0, mount: "ema" });
    expect(s.selection).toEqual(["card:n1"]);
    expect(s.past).toHaveLength(1);
  });

  it("plusieurs cartes en escalier, sans doubler une carte posée, centre dans la toile", () => {
    const comp = appendCardsAt(compositionOf(content), ["big", "p", "q"], "shadow", { x: 9900, y: 9900 });
    const added = comp.nodes.slice(3);
    expect(added.map((n) => (n.kind === "card" ? n.cardId : ""))).toEqual(["p", "q"]);
    expect(added[1].x).toBe(10_000);
  });
});

describe("cadre de l'aperçu visiteur", () => {
  it("avec un décor : la scène de référence, la toile centrée comme sur la page", () => {
    const phone = previewFrame("16x9", "phone", true);
    expect(phone.stage.width).toBe(343);
    expect(phone.stage.height).toBeCloseTo(343 * (4 / 3));
    expect(phone.canvas.width).toBeCloseTo(referenceCanvas("16x9", "phone").width);
    expect(phone.canvas.left).toBeCloseTo((343 - phone.canvas.width) / 2);
    expect(phone.canvas.top).toBeCloseTo((phone.stage.height - phone.canvas.height) / 2);
    const desk = previewFrame("3x4", "desktop", true);
    expect(desk.stage.height).toBeCloseTo(1168 * (9 / 16));
    expect(desk.canvas.height).toBeLessThan(desk.stage.height);
  });

  it("sans décor : la scène prend le format de la toile", () => {
    const f = previewFrame("1x1", "phone", false);
    expect(f.stage).toEqual({ width: 343, height: 343 });
    expect(f.canvas).toMatchObject({ left: 0, top: 0, width: 343 });
    const d = previewFrame("3x4", "desktop", false);
    expect(d.stage.height).toBeCloseTo(1168 * (9 / 16));
    expect(d.stage.width / d.stage.height).toBeCloseTo(3 / 4);
  });
});
