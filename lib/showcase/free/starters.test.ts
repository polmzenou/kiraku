import { describe, expect, it } from "vitest";
import { LAYOUT_IDS } from "../layouts";
import { ARRANGEMENTS } from "./arrange";
import { editorReducer, initEditor } from "./editor";
import { FREE_FORMATS } from "./formats";
import { nodeKey, type Composition, type FreeCardNode, type FreeOrnamentNode } from "./model";
import { compositionInput } from "./model";
import { compositionSchema } from "./schema";
import { applyStarter, cardsByImportance, type Starter } from "./starters";

const card = (cardId: string, x: number, y: number, w: number): FreeCardNode => ({ kind: "card", cardId, x, y, w, rot: 0, mount: "shadow" });
const seal: FreeOrnamentNode = { kind: "ornament", id: "s1", ornament: "SEAL", style: "seal-maru-shu", text: "夢", x: 9000, y: 900, w: 1100, rot: 0, flip: false };
const washi: FreeOrnamentNode = { kind: "ornament", id: "w1", ornament: "WASHI", style: "washi-asanoha", x: 3000, y: 3000, w: 2400, rot: -8, flip: true };
// Importance : b (la plus large), puis a, c, d
const comp: Composition = {
  format: "3x4",
  nodes: [seal, card("a", 2000, 2000, 2000), card("b", 6000, 6000, 3000), washi, card("c", 3000, 8000, 1500), card("d", 8000, 8000, 1500)],
};
const starters: Starter[] = [...LAYOUT_IDS.map((id) => ({ type: "layout" as const, id })), ...ARRANGEMENTS.map((id) => ({ type: "arrange" as const, id }))];

describe("modèles appliqués au compositeur", () => {
  it("cartes par ordre d'importance", () => {
    expect(cardsByImportance(comp)).toEqual(["b", "a", "c", "d"]);
  });

  it("chaque modèle garde les cartes, le format et les ornements (au-dessus, inchangés), dans la toile", () => {
    for (const format of FREE_FORMATS) {
      const base = { ...comp, format };
      for (const s of starters) {
        const out = applyStarter(base, s, "tokonoma");
        expect(out.format).toBe(format);
        const cards = out.nodes.filter((n) => n.kind === "card");
        expect(cards.map((c) => (c as FreeCardNode).cardId).sort()).toEqual(["a", "b", "c", "d"]);
        expect(out.nodes.slice(-2)).toEqual([seal, washi]);
        for (const n of cards) {
          expect(n.x).toBeGreaterThanOrEqual(0);
          expect(n.x).toBeLessThanOrEqual(10_000);
          expect(Object.keys(n).sort()).toEqual(["cardId", "kind", "mount", "rot", "w", "x", "y"]);
        }
        // Rien de plus que le schéma de l'action (pas de champ du modèle qui traîne)
        expect(compositionSchema.safeParse(compositionInput(out)).success).toBe(true);
      }
    }
  });

  it("montures du décor : la carte mise en avant prend celle de la vedette", () => {
    const out = applyStarter(comp, { type: "arrange", id: "grid" }, "tokonoma");
    const byId = new Map(out.nodes.flatMap((n) => (n.kind === "card" ? [[n.cardId, n.mount] as const] : [])));
    expect(byId.get("b")).toBe("kakejiku");
    expect(byId.get("a")).toBe("shelf");
    const solo = applyStarter(comp, { type: "layout", id: "SOLO" }, "ema");
    expect(solo.nodes.filter((n) => n.kind === "card").every((n) => n.kind === "card" && n.mount === "ema")).toBe(true);
  });

  it("la carte mise en avant reste la plus grande dans une disposition à vedette", () => {
    const out = applyStarter(comp, { type: "layout", id: "FEATURED_4" }, "none");
    const b = out.nodes.find((n) => n.kind === "card" && n.cardId === "b")!;
    for (const n of out.nodes) if (n.kind === "card" && n.cardId !== "b") expect(n.w).toBeLessThan(b.w);
  });

  it("sans carte : rien ne change", () => {
    const empty: Composition = { format: "1x1", nodes: [seal] };
    expect(applyStarter(empty, { type: "arrange", id: "spiral" }, "gold")).toBe(empty);
  });

  it("déterministe, et un seul pas d'annulation dans l'éditeur", () => {
    const s: Starter = { type: "arrange", id: "collage" };
    expect(applyStarter(comp, s, "gold")).toEqual(applyStarter(comp, s, "gold"));
    let state = initEditor(comp);
    const before = state.composition;
    state = editorReducer(state, { type: "replace", composition: applyStarter(state.composition, s, "gold") });
    expect(state.past).toHaveLength(1);
    expect(state.composition.nodes.map((n, i) => nodeKey(n, i)).slice(-2)).toEqual(["ornament:s1", "ornament:w1"]);
    state = editorReducer(state, { type: "undo" });
    expect(state.composition).toEqual(before);
  });
});
