import { describe, expect, it } from "vitest";
import { BASIS, canvasIso, FREE_FORMATS, maxCardWidth, minCardWidth, type FreeFormat } from "./formats";
import { boundsOf } from "./geometry";
import {
  compositionInput,
  compositionKey,
  fromRows,
  importanceOrder,
  NEW_ORNAMENT_PREFIX,
  nodeBox,
  nodeKey,
  normalizeComposition,
  refitFormat,
  toRows,
  type Composition,
  type FreeCardNode,
  type FreeOrnamentNode,
} from "./model";

const card = (cardId: string, x: number, y: number, w: number, rot = 0): FreeCardNode => ({ kind: "card", cardId, x, y, w, rot, mount: "shadow" });
const label = (over: Partial<FreeOrnamentNode> = {}): FreeOrnamentNode => ({
  kind: "ornament",
  id: "orn1",
  ornament: "TEXT",
  style: "text-dela-shu",
  text: "Mes favoris",
  x: 5000,
  y: 900,
  w: 4200,
  rot: -4,
  flip: false,
  ...over,
});

const sample: Composition = {
  format: "3x4",
  nodes: [card("a", 2500, 3000, 2600), label(), card("b", 7500, 3000, 3200, 8), card("c", 5000, 7600, 2600, -12)],
};

describe("composition de la vitrine libre", () => {
  it("ordre d'importance : la plus large, puis de haut en bas, de gauche à droite, puis l'id", () => {
    const order = importanceOrder([card("z", 100, 100, 1000), card("y", 500, 50, 1000), card("x", 50, 50, 1000), card("w", 9000, 9000, 3000), card("v", 50, 50, 1000)]);
    expect(order.map((c) => c.cardId)).toEqual(["w", "v", "x", "y", "z"]);
  });

  it("lignes de la base : z = ordre des plans (partagé), position = importance", () => {
    const rows = toRows(sample);
    expect(rows.format).toBe("3x4");
    expect(rows.items.map((i) => [i.cardId, i.z, i.position])).toEqual([
      ["a", 1, 2],
      ["b", 3, 1],
      ["c", 4, 3],
    ]);
    expect(rows.ornaments).toEqual([{ id: "orn1", kind: "TEXT", style: "text-dela-shu", text: "Mes favoris", x: 5000, y: 900, w: 4200, rot: -4, z: 2, flip: false }]);
    // Un nouvel ornement n'a pas d'id ; un ruban n'a pas de texte
    const fresh = toRows({ format: "1x1", nodes: [label({ id: undefined, ornament: "WASHI", style: "washi-asanoha", text: undefined })] });
    expect(fresh.ornaments[0]).not.toHaveProperty("id");
    expect(fresh.ornaments[0].text).toBeNull();
  });

  it("aller-retour par la base, dans l'ordre des plans", () => {
    const rows = toRows(sample);
    const back = fromRows(
      "3x4",
      // Lues dans le désordre, comme le rendrait la base
      [...rows.items].reverse(),
      rows.ornaments.map((o) => ({ ...o, id: o.id! })),
    );
    expect(back.missing).toEqual([]);
    expect(back.composition).toEqual(sample);
  });

  it("lecture tolérante : monture inconnue, genre inconnu, cartes sans géométrie à placer", () => {
    const { composition, missing } = fromRows(
      "1x1",
      [
        { cardId: "a", position: 2, x: 1000, y: 1000, w: 2000, rot: 0, z: 2, mount: "disparue" },
        { cardId: "b", position: 3, x: null, y: null, w: null, rot: null, z: null, mount: null },
        { cardId: "c", position: 1, x: null, y: null, w: null, rot: null, z: null, mount: null },
      ],
      [
        { id: "o1", kind: "FRAME", style: "x", text: null, x: 0, y: 0, w: 1000, rot: 0, z: 1, flip: false },
        { id: "o2", kind: "SEAL", style: "seal-maru-shu", text: "愛", x: 9000, y: 9000, w: 1000, rot: 0, z: 2, flip: true },
      ],
    );
    expect(composition.nodes.map((n) => nodeKey(n))).toEqual(["card:a", "ornament:o2"]);
    expect(composition.nodes[0]).toMatchObject({ mount: "shadow" });
    expect(composition.nodes[1]).toMatchObject({ text: "愛", flip: true });
    expect(missing).toEqual(["c", "b"]);
  });

  it("entrée de l'action : les ids locaux des nouveaux ornements sont retirés", () => {
    const comp: Composition = { format: "3x4", nodes: [label({ id: `${NEW_ORNAMENT_PREFIX}3` }), label({ id: "ckabc" })] };
    const input = compositionInput(comp);
    expect(input.nodes[0]).not.toHaveProperty("id");
    expect(input.nodes[1]).toMatchObject({ id: "ckabc" });
    // L'original n'est pas modifié
    expect(comp.nodes[0]).toMatchObject({ id: `${NEW_ORNAMENT_PREFIX}3` });
  });

  it("normalisation : entiers bornés, une carte en double garde son plan le plus haut", () => {
    const comp = normalizeComposition({ format: "16x9", nodes: [card("a", -10, 10_500.4, 99_999, 190.6), card("b", 1, 1, 1), card("a", 4000, 5000, 1000)] });
    expect(comp.nodes).toEqual([
      card("b", 1, 1, minCardWidth("16x9")),
      card("a", 4000, 5000, 1000),
    ]);
    const clamped = normalizeComposition({ format: "16x9", nodes: [card("a", -10, 10_500.4, 99_999, 190.6)] }).nodes[0];
    expect(clamped).toEqual(card("a", 0, BASIS, maxCardWidth("16x9"), -169));
  });

  it("empreinte : stable, sensible au contenu visible, pas aux ids des ornements", () => {
    const key = compositionKey(sample);
    expect(compositionKey(structuredClone(sample))).toBe(key);
    expect(compositionKey({ ...sample, nodes: sample.nodes.map((n) => (n.kind === "ornament" ? { ...n, id: "autre" } : n)) })).toBe(key);
    expect(compositionKey({ ...sample, format: "1x1" })).not.toBe(key);
    expect(compositionKey({ ...sample, nodes: [...sample.nodes].reverse() })).not.toBe(key);
    expect(compositionKey({ ...sample, nodes: sample.nodes.map((n) => (n.kind === "ornament" ? { ...n, text: "Autre" } : n)) })).not.toBe(key);
    // Un « ; » dans une étiquette ne se confond pas avec un séparateur
    const a = compositionKey({ format: "1x1", nodes: [label({ text: "a;c:x" })] });
    const b = compositionKey({ format: "1x1", nodes: [label({ text: "a" })] });
    expect(a).not.toBe(b);
  });
});

describe("changement de format", () => {
  const within = (comp: Composition, tol = 2) => {
    const { w, h } = canvasIso(comp.format);
    for (const n of comp.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.x).toBeLessThanOrEqual(BASIS);
      expect(n.y).toBeGreaterThanOrEqual(0);
      expect(n.y).toBeLessThanOrEqual(BASIS);
      const r = boundsOf(nodeBox(n, comp.format));
      // Une carte ramenée à la largeur minimale peut avoir grandi un peu
      if (n.kind !== "card" || n.w > minCardWidth(comp.format)) {
        expect(r.minX).toBeGreaterThanOrEqual(-tol);
        expect(r.maxX).toBeLessThanOrEqual(w + tol);
        expect(r.minY).toBeGreaterThanOrEqual(-tol);
        expect(r.maxY).toBeLessThanOrEqual(h + tol);
      }
    }
  };

  const pairs = FREE_FORMATS.flatMap((a) => FREE_FORMATS.filter((b) => b !== a).map((b) => [a, b] as const));
  // Tient dans les trois formats
  const small: Composition["nodes"] = [card("a", 2500, 3000, 1200), label({ y: 1500 }), card("b", 7500, 3000, 1500, 8), card("c", 5000, 7600, 1200, -12)];

  it.each(pairs)("%s → %s : tout reste dans la toile, dans le même ordre, aux largeurs du format", (from: FreeFormat, to: FreeFormat) => {
    const start = { format: from, nodes: small };
    within(start);
    const comp = refitFormat(start, to);
    expect(comp.format).toBe(to);
    expect(comp.nodes.map((n) => nodeKey(n))).toEqual(small.map((n) => nodeKey(n)));
    for (const n of comp.nodes) {
      expect(Number.isInteger(n.x) && Number.isInteger(n.y) && Number.isInteger(n.w) && Number.isInteger(n.rot)).toBe(true);
      if (n.kind === "card") {
        expect(n.w).toBeGreaterThanOrEqual(minCardWidth(to));
        expect(n.w).toBeLessThanOrEqual(maxCardWidth(to));
      }
    }
    within(comp);
  });

  it("jamais agrandie, et les proportions entre cartes sont gardées", () => {
    const portrait = normalizeComposition(sample);
    const wide = refitFormat(portrait, "16x9");
    const [a, b] = [wide.nodes[0], wide.nodes[2]];
    expect(b.w / a.w).toBeCloseTo(3200 / 2600, 1);
    expect(a.w).toBeLessThan(2600);
    // Paysage vers carré : la largeur suffit, rien ne rétrécit
    const square = refitFormat({ format: "16x9", nodes: [card("a", 3000, 5000, 1500), card("b", 7000, 5000, 1500)] }, "1x1");
    expect(square.nodes.map((n) => n.w)).toEqual([1500, 1500]);
  });

  it("même format : seulement normalisée", () => {
    expect(refitFormat(sample, "3x4")).toEqual(normalizeComposition(sample));
    expect(refitFormat({ format: "3x4", nodes: [] }, "16x9")).toEqual({ format: "16x9", nodes: [] });
  });
});
