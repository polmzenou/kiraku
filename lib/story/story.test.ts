import { describe, expect, it } from "vitest";
import { enemyPlan, enemyRarities, teamRarities } from "./enemies";
import { nodeStates, validateGraph, worldCompleted, worldsOpen } from "./graph";
import { edgePath, edgeSamples, lanternAt } from "./path";
import { parseStoryContent, storyGraphInputSchema, validStoryImageUrl } from "./types";

// a → b → (c | d, exclusif) → e
const nodes = [
  { id: "a", exclusive: false },
  { id: "b", exclusive: true },
  { id: "c", exclusive: false },
  { id: "d", exclusive: false },
  { id: "e", exclusive: false },
];
const edges = [
  { from: "a", to: "b" },
  { from: "b", to: "c" },
  { from: "b", to: "d" },
  { from: "c", to: "e" },
  { from: "d", to: "e" },
];
const states = (done: string[], open = true) => Object.fromEntries(nodeStates(nodes, edges, new Set(done), open));

describe("déblocage des points", () => {
  it("le départ est ouvert, le reste verrouillé", () => {
    expect(states([])).toEqual({ a: "open", b: "locked", c: "locked", d: "locked", e: "locked" });
  });

  it("un point s'ouvre quand un prédécesseur est validé", () => {
    expect(states(["a"])).toMatchObject({ a: "done", b: "open", c: "locked" });
    expect(states(["a", "b"])).toMatchObject({ c: "open", d: "open" });
  });

  it("un embranchement exclusif ferme l'autre branche", () => {
    expect(states(["a", "b", "c"])).toMatchObject({ c: "done", d: "closed", e: "open" });
  });

  it("monde fermé : tout reste verrouillé", () => {
    expect(states([], false)).toMatchObject({ a: "locked" });
  });

  it("monde terminé au premier point d'arrivée validé, et le suivant s'ouvre", () => {
    expect(worldCompleted(nodes, edges, new Set(["a", "b", "c"]))).toBe(false);
    expect(worldCompleted(nodes, edges, new Set(["a", "b", "c", "e"]))).toBe(true);
    expect(worldCompleted([], [], new Set())).toBe(false);
    expect(worldsOpen([true, false, false])).toEqual([true, true, false]);
  });
});

describe("contrôle du graphe de l'éditeur", () => {
  const size = { width: 1000, height: 500 };
  const n = (key: string, x = 10, y = 10) => ({ key, x, y });
  const e = (from: string, to: string) => ({ from, to, waypoints: [] as [number, number][] });

  it("accepte un graphe valide", () => {
    expect(validateGraph([n("a"), n("b")], [e("a", "b")], size)).toBeNull();
  });

  it("refuse les erreurs", () => {
    expect(validateGraph([], [], size)).toBe("EMPTY");
    expect(validateGraph([n("a"), n("a")], [], size)).toBe("DUPLICATE_KEY");
    expect(validateGraph([n("a", 2000)], [], size)).toBe("OUT_OF_BOUNDS");
    expect(validateGraph([n("a")], [e("a", "z")], size)).toBe("UNKNOWN_NODE");
    expect(validateGraph([n("a")], [e("a", "a")], size)).toBe("SELF_LOOP");
    expect(validateGraph([n("a"), n("b")], [e("a", "b"), e("a", "b")], size)).toBe("DUPLICATE_EDGE");
    expect(validateGraph([n("a"), n("b"), n("c")], [e("a", "b"), e("b", "c"), e("c", "a")], size)).toBe("CYCLE");
  });

  it("le schéma refuse une clé ou un type inconnus", () => {
    const node = {
      key: "Mauvaise Clé",
      kind: "COMBAT",
      x: 1,
      y: 1,
      depth: 1,
      title: { fr: "A", en: "" },
      content: { lines: [], shots: [] },
      exclusive: false,
      enemyUniverseIds: [],
      enemyMaxRarity: null,
      bossCardIds: [],
      rewardZeni: 0,
      rewardBoosterTypeId: null,
      rewardBoosters: 0,
      rewardLotId: null,
    };
    expect(storyGraphInputSchema.safeParse({ worldId: "w", nodes: [node], edges: [] }).success).toBe(false);
    expect(storyGraphInputSchema.safeParse({ worldId: "w", nodes: [{ ...node, key: "depart" }], edges: [] }).success).toBe(true);
    expect(storyGraphInputSchema.safeParse({ worldId: "w", nodes: [{ ...node, key: "depart", kind: "SHOP" }], edges: [] }).success).toBe(false);
  });
});

describe("contenu et images", () => {
  it("un contenu invalide devient vide", () => {
    expect(parseStoryContent({ lines: "?" })).toEqual({ lines: [], shots: [] });
    expect(parseStoryContent(null)).toEqual({ lines: [], shots: [] });
  });

  it("images : hôte du stockage et dossier story/ seulement", () => {
    expect(validStoryImageUrl("https://blob.example/story/a.webp", "blob.example")).toBe(true);
    expect(validStoryImageUrl("https://blob.example/news/a.webp", "blob.example")).toBe(false);
    expect(validStoryImageUrl("https://evil.example/story/a.webp", "blob.example")).toBe(false);
    expect(validStoryImageUrl("http://blob.example/story/a.webp", "blob.example")).toBe(false);
    expect(validStoryImageUrl("https://blob.example/story/a.webp", undefined)).toBe(false);
  });
});

describe("tracé d'une arête", () => {
  it("passe par les deux bouts et les points de courbe", () => {
    const samples = edgeSamples({ x: 0, y: 0, depth: 1 }, { x: 100, y: 0, depth: 0.5 }, [[50, 40]]);
    expect(samples[0]).toMatchObject({ x: 0, y: 0, at: 0 });
    expect(samples.at(-1)).toMatchObject({ x: 100, y: 0, at: 1 });
    expect(samples.some((s) => Math.abs(s.x - 50) < 1 && Math.abs(s.y - 40) < 1)).toBe(true);
    expect(edgePath(samples).startsWith("M0 0")).toBe(true);
    expect(lanternAt(samples, 1)).toMatchObject({ x: 100, y: 0 });
  });
});

describe("ennemis", () => {
  const order = ["COMMON", "RARE", "EPIC", "LEGENDARY", "MYTHIC"];
  const never = () => 99;

  it("réglages du point prioritaires, élite et boss plus précis", () => {
    const world = { enemyUniverseIds: ["u1"], enemyMinRarity: "RARE", enemyMaxRarity: "LEGENDARY", botMistakePct: 40 };
    expect(enemyPlan("COMBAT", world, { enemyUniverseIds: [], enemyMaxRarity: null }, 20)).toMatchObject({ universeIds: ["u1"], maxRarity: "LEGENDARY", mistakePct: 40 });
    expect(enemyPlan("ELITE", world, { enemyUniverseIds: ["u2"], enemyMaxRarity: "EPIC" }, 20)).toMatchObject({ universeIds: ["u2"], maxRarity: "EPIC", mistakePct: 20 });
    expect(enemyPlan("BOSS", { ...world, botMistakePct: null }, { enemyUniverseIds: [], enemyMaxRarity: null, bossCardIds: ["c1", "c2", "c3"] }, 20)).toMatchObject({
      fixedCardIds: ["c1", "c2", "c3"],
      mistakePct: 5,
    });
  });

  it("raretés bornées par la fourchette du monde", () => {
    const plan = { minRarity: "RARE", maxRarity: "EPIC" };
    expect(enemyRarities(["COMMON", "EPIC", "MYTHIC"], { ...plan, kind: "COMBAT" }, order, never, 0)).toEqual(["RARE", "EPIC", "EPIC"]);
    expect(enemyRarities(["COMMON", "RARE", "EPIC"], { ...plan, kind: "ELITE" }, order, never, 0)).toEqual(["RARE", "EPIC", "EPIC"]);
    expect(enemyRarities(["COMMON", "COMMON", "COMMON"], { minRarity: null, maxRarity: "LEGENDARY", kind: "BOSS" }, order, never, 0)).toEqual([
      "LEGENDARY",
      "LEGENDARY",
      "LEGENDARY",
    ]);
  });

  it("équipe du joueur : la même fourchette que les ennemis", () => {
    expect(teamRarities({ minRarity: null, maxRarity: null }, order)).toBeNull();
    expect(teamRarities({ minRarity: null, maxRarity: "EPIC" }, order)).toEqual(["COMMON", "RARE", "EPIC"]);
    expect(teamRarities({ minRarity: "LEGENDARY", maxRarity: null }, order)).toEqual(["LEGENDARY", "MYTHIC"]);
    expect(teamRarities({ minRarity: "RARE", maxRarity: "LEGENDARY" }, order)).toEqual(["RARE", "EPIC", "LEGENDARY"]);
    // Borne inconnue (rareté supprimée) : ignorée, comme pour les ennemis
    expect(teamRarities({ minRarity: "GONE", maxRarity: "RARE" }, order)).toEqual(["COMMON", "RARE"]);
    expect(teamRarities({ minRarity: "GONE", maxRarity: "GONE" }, order)).toBeNull();
    // Fourchette vide (min au-dessus du max) : aucune carte permise
    expect(teamRarities({ minRarity: "MYTHIC", maxRarity: "RARE" }, order)).toEqual([]);
    // Black Rare au même rang que Mythique : l'ordre du registre départage (Mythique, rareté de base, d'abord)
    const withBr = ["MYTHIC", "BR", "GOLD"];
    expect(teamRarities({ minRarity: null, maxRarity: "BR" }, withBr)).toEqual(["MYTHIC", "BR"]);
    expect(teamRarities({ minRarity: null, maxRarity: "MYTHIC" }, withBr)).toEqual(["MYTHIC"]);
  });
});
