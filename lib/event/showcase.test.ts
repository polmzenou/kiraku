import { describe, expect, it } from "vitest";
import type { CardView } from "@/lib/boosters/view";
import type { Composition } from "@/lib/showcase/free/model";
import {
  entryComposition,
  entryFallbackComposition,
  entryFreeView,
  entrySlots,
  entrySnapshot,
  pageOf,
  parseEntryCards,
  parseEntryComposition,
  rankEntries,
  seededOrder,
  showcaseEventPhase,
  voteError,
  withoutEntryLabel,
} from "./showcase";

const START = "2026-12-01T18:00:00.000Z";
const END = "2026-12-08T18:00:00.000Z";

describe("phase de l'event vitrines", () => {
  it("à venir, en cours puis terminé, fin exclue", () => {
    expect(showcaseEventPhase(START, END, Date.parse(START) - 1)).toBe("upcoming");
    expect(showcaseEventPhase(START, END, Date.parse(START))).toBe("live");
    expect(showcaseEventPhase(START, END, Date.parse(END) - 1)).toBe("live");
    expect(showcaseEventPhase(START, END, Date.parse(END))).toBe("ended");
  });
  it("pas de phase sans fenêtre valide", () => {
    expect(showcaseEventPhase(END, START, Date.parse(START))).toBeNull();
    expect(showcaseEventPhase("n'importe quoi", END, 0)).toBeNull();
  });
});

describe("photo de la vitrine engagée", () => {
  it("garde les cases de la disposition, une carte par case, triées", () => {
    const result = entrySnapshot(
      [{ position: 3, cardId: "c" }, { position: 1, cardId: "a" }, { position: 1, cardId: "doublon" }, { position: 9, cardId: "hors-grille" }],
      "GRID_3X2",
      1,
    );
    expect(result).toEqual({ ok: true, cards: [{ position: 1, cardId: "a" }, { position: 3, cardId: "c" }] });
  });
  it("refuse une vitrine sous le minimum, et toujours une vitrine vide", () => {
    expect(entrySnapshot([{ position: 1, cardId: "a" }], "GRID_3X2", 2)).toEqual({ ok: false, error: "TOO_FEW_CARDS" });
    expect(entrySnapshot([], "GRID_3X2", 0)).toEqual({ ok: false, error: "TOO_FEW_CARDS" });
  });
  it("relit les cartes enregistrées et remplit les cases", () => {
    const cards = parseEntryCards([{ position: 2, cardId: "b" }, { position: 1, cardId: "a" }]);
    expect(entrySlots(cards, "GRID_3X2", (id) => (id === "a" ? "A" : undefined))).toEqual(["A", null, null, null, null, null]);
    expect(parseEntryCards("cassé")).toEqual([]);
    expect(parseEntryCards([{ position: 0, cardId: "a" }])).toEqual([]);
  });
});

describe("photo d'une vitrine libre engagée", () => {
  it("cartes par ordre d'importance, renumérotées sans trou, jusqu'à 20 ; cases du même ordre à la relecture", () => {
    const items = [{ position: 4, cardId: "d" }, { position: 1, cardId: "a" }, { position: 2, cardId: "b" }, { position: 21, cardId: "trop" }];
    const snap = entrySnapshot(items, "FREE", 3);
    expect(snap).toEqual({ ok: true, cards: [{ position: 1, cardId: "a" }, { position: 2, cardId: "b" }, { position: 3, cardId: "d" }] });
    // Forme stricte de l'ancien code : relisible telle quelle
    expect(parseEntryCards(snap.ok ? snap.cards : null)).toHaveLength(3);
    expect(entrySnapshot(items, "FREE", 4)).toEqual({ ok: false, error: "TOO_FEW_CARDS" });
    // Une carte que le catalogue ne connaît plus est écartée, sans case vide
    expect(entrySlots(snap.ok ? snap.cards : [], "FREE", (id) => (id === "b" ? undefined : id.toUpperCase()))).toEqual(["A", "D"]);
  });

  const composition: Composition = {
    format: "16x9",
    nodes: [
      { kind: "ornament", id: "o1", ornament: "WASHI", style: "washi-asanoha", x: 5000, y: 1000, w: 3000, rot: -4, flip: false },
      { kind: "card", cardId: "petite", x: 2000, y: 5000, w: 1200, rot: 0, mount: "shadow" },
      { kind: "card", cardId: "grande", x: 6000, y: 5000, w: 2400, rot: 8, mount: "gold-leaf" },
      { kind: "ornament", id: "o2", ornament: "TEXT", style: "text-dela-shu", text: "Mes reines", x: 5000, y: 9000, w: 4000, rot: 0, flip: false },
    ],
  };

  it("composition écrite puis relue à l'identique ; absente pour une vitrine figée", () => {
    const stored = JSON.parse(JSON.stringify(entryComposition(composition)));
    expect(stored.v).toBe(1);
    expect(parseEntryComposition(stored)).toEqual({ composition, error: null });
    expect(parseEntryComposition(null)).toEqual({ composition: null, error: null });
    expect(parseEntryComposition(undefined)).toEqual({ composition: null, error: null });
  });

  it("lecture tolérante : clés inconnues ignorées, monture et format inconnus ramenés, nœuds illisibles écartés et signalés", () => {
    const stored = JSON.parse(JSON.stringify(entryComposition(composition)));
    stored.v = 9;
    stored.later = { anything: true };
    stored.nodes[1].glow = "rose";
    stored.nodes[2].mount = "cadre-futur";
    stored.nodes.push({ kind: "ornament", ornament: "HOLOGRAM", style: "holo", x: 1, y: 1, w: 1, rot: 0 });
    stored.nodes.push({ kind: "card", cardId: "cassée", x: "milieu" });
    stored.nodes.push("n'importe quoi");
    const read = parseEntryComposition(stored);
    expect(read.composition?.nodes).toHaveLength(4);
    expect(read.composition?.nodes[1]).toEqual(composition.nodes[1]);
    expect(read.composition?.nodes[2]).toMatchObject({ cardId: "grande", mount: "shadow" });
    expect(read.error).toContain("3 nœud(s)");
    const otherFormat = parseEntryComposition({ ...stored, format: "4x5" });
    expect(otherFormat.composition?.format).toBe("3x4");
    expect(otherFormat.error).toContain("4x5");
  });

  it("composition illisible : aucune (l'entrée garde ses cartes), avec la raison", () => {
    for (const broken of ["texte", 42, [], { format: "3x4" }, { format: "3x4", nodes: "x" }]) {
      const read = parseEntryComposition(broken);
      expect(read.composition).toBeNull();
      expect(read.error).toMatch(/illisible/);
    }
  });

  it("vue de la galerie : cartes du catalogue par importance, plans gardés, étiquettes retirées si l'admin les a coupées", () => {
    const view = (id: string): CardView => ({
      cardId: id, anilistId: 1, name: id, nameNative: null, imageUrl: "", rank: 1, rarity: "COMMON", power: 1, ki: 1, appearance: {}, series: "Série", spoiler: false,
    });
    const views = new Map([["petite", view("petite")], ["grande", view("grande")]]);
    const shown = entryFreeView(composition, views, true);
    expect(shown.format).toBe("16x9");
    expect(shown.cards.map((c) => [c.cardId, c.position, c.z, c.mount])).toEqual([
      ["grande", 1, 3, "gold-leaf"],
      ["petite", 2, 2, "shadow"],
    ]);
    expect(shown.ornaments.map((o) => [o.id, o.z, o.text])).toEqual([
      ["o1", 1, null],
      ["o2", 4, "Mes reines"],
    ]);
    const hidden = entryFreeView(composition, new Map([["petite", view("petite")]]), false);
    expect(hidden.cards.map((c) => c.cardId)).toEqual(["petite"]);
    expect(hidden.ornaments.map((o) => o.kind)).toEqual(["WASHI"]);
  });

  it("étiquette retirée par l'équipe : même id ou même texte écartés, le reste gardé tel quel", () => {
    const stored = JSON.parse(JSON.stringify(entryComposition(composition)));
    stored.later = { anything: true };
    // Photographiée avant une retouche (même id, ancien texte), puis la même reposée sous un autre id
    stored.nodes.push({ kind: "ornament", id: "o9", ornament: "TEXT", style: "text-zen-ai", text: " Vilain ", x: 1000, y: 1000, w: 2000, rot: 0, flip: false });
    stored.nodes.push({ kind: "ornament", id: "o8", ornament: "SEAL", style: "seal-maru-shu", text: "Vilain", x: 1000, y: 2000, w: 900, rot: 0 });
    const out = withoutEntryLabel(stored, { id: "o2", text: "Vilain" });
    expect(out?.removed).toBe(2);
    expect(out?.value.later).toEqual({ anything: true });
    expect(out?.value.v).toBe(1);
    expect((out?.value.nodes as { id?: string; cardId?: string }[]).map((n) => n.id ?? n.cardId)).toEqual(["o1", "petite", "grande", "o8"]);
    // Relue comme avant, sans l'étiquette
    expect(parseEntryComposition(out?.value).composition?.nodes.filter((n) => n.kind === "ornament" && n.ornament === "TEXT")).toEqual([]);
    // Rien à retirer, ou valeur illisible : laissée telle quelle
    expect(withoutEntryLabel(stored, { id: "absent", text: "Autre chose" })).toBeNull();
    for (const value of [null, "texte", 42, [], { format: "3x4" }, { format: "3x4", nodes: "x" }]) expect(withoutEntryLabel(value, { id: "o2", text: "Mes reines" })).toBeNull();
  });

  it("composition illisible : les cartes de l'entrée en grille, par importance, dans la toile", () => {
    const card = (id: string, position: number) => ({
      cardId: id, anilistId: 1, position, name: id, nameNative: null, imageUrl: "", rank: 1, rarity: "COMMON", power: 1, ki: 1, appearance: {}, series: "Série", spoiler: false,
    });
    const fallback = entryFallbackComposition([card("b", 2), null, card("a", 1), card("c", 3)]);
    expect(fallback.format).toBe("3x4");
    expect(fallback.ornaments).toEqual([]);
    expect(fallback.cards.map((c) => [c.cardId, c.position, c.z, c.mount])).toEqual([
      ["a", 1, 1, "shadow"],
      ["b", 2, 2, "shadow"],
      ["c", 3, 3, "shadow"],
    ]);
    for (const c of fallback.cards) {
      expect(c.x).toBeGreaterThan(0);
      expect(c.x).toBeLessThan(10_000);
      expect(c.y).toBeGreaterThan(0);
      expect(c.y).toBeLessThan(10_000);
    }
    // Même largeur pour toutes : une grille rangée
    expect(new Set(fallback.cards.map((c) => c.w)).size).toBe(1);
    expect(entryFallbackComposition([]).cards).toEqual([]);
  });
});

describe("vote", () => {
  const now = new Date("2026-12-02T12:00:00Z");
  const base = {
    enabled: true,
    phase: "live" as const,
    edition: "vitrines-1",
    entry: { edition: "vitrines-1", userId: "auteur" },
    voterId: "votant",
    voter: { createdAt: new Date("2026-12-02T11:00:00Z"), registeredAt: null },
    minAccountAgeHours: 0,
    now,
  };
  it("autorise un vote pour la vitrine d'un autre pendant l'event", () => {
    expect(voteError(base)).toBeNull();
  });
  it("refuse un compte inscrit depuis moins que l'ancienneté réglée, comptée depuis l'inscription", () => {
    expect(voteError({ ...base, minAccountAgeHours: 48 })).toBe("TOO_NEW");
    // Invité créé il y a longtemps, inscrit il y a une heure : encore trop récent
    expect(voteError({ ...base, minAccountAgeHours: 48, voter: { createdAt: new Date("2026-10-01T00:00:00Z"), registeredAt: new Date("2026-12-02T11:00:00Z") } })).toBe("TOO_NEW");
    expect(voteError({ ...base, minAccountAgeHours: 48, voter: { createdAt: new Date("2026-11-30T12:00:00Z"), registeredAt: null } })).toBeNull();
    // Hors période, l'event fermé passe avant
    expect(voteError({ ...base, minAccountAgeHours: 48, phase: "ended" })).toBe("CLOSED");
  });
  it("refuse sa propre vitrine, une autre édition, et hors de la période", () => {
    expect(voteError({ ...base, voterId: "auteur" })).toBe("OWN_ENTRY");
    expect(voteError({ ...base, entry: { edition: "vitrines-0", userId: "auteur" } })).toBe("NOT_FOUND");
    expect(voteError({ ...base, entry: null })).toBe("NOT_FOUND");
    expect(voteError({ ...base, phase: "ended" })).toBe("CLOSED");
    expect(voteError({ ...base, phase: "upcoming" })).toBe("CLOSED");
    expect(voteError({ ...base, enabled: false })).toBe("CLOSED");
  });
});

describe("classement", () => {
  it("trie par votes, puis par score atteint le plus tôt, puis par inscription", () => {
    const ranked = rankEntries([
      { entryId: "tardif", votes: 5, lastVoteAt: 300, createdAt: 1 },
      { entryId: "zero", votes: 0, lastVoteAt: null, createdAt: 0 },
      { entryId: "premier", votes: 7, lastVoteAt: 900, createdAt: 5 },
      { entryId: "rapide", votes: 5, lastVoteAt: 200, createdAt: 9 },
      { entryId: "zero-tard", votes: 0, lastVoteAt: null, createdAt: 4 },
    ]);
    expect(ranked.map((r) => [r.entryId, r.rank])).toEqual([["premier", 1], ["rapide", 2], ["tardif", 3], ["zero", 4], ["zero-tard", 5]]);
  });
});

describe("galerie", () => {
  const ids = Array.from({ length: 30 }, (_, i) => `e${i}`);
  it("mélange de façon stable, sans perdre ni doubler d'inscription", () => {
    const a = seededOrder(ids, "joueur:vitrines-1");
    expect(seededOrder([...ids].reverse(), "joueur:vitrines-1")).toEqual(a);
    expect([...a].sort()).toEqual([...ids].sort());
    expect(seededOrder(ids, "autre:vitrines-1")).not.toEqual(a);
  });
  it("borne la page demandée", () => {
    expect(pageOf(ids, 2, 12)).toEqual({ items: ids.slice(12, 24), page: 2, pages: 3 });
    expect(pageOf(ids, 99, 12).page).toBe(3);
    expect(pageOf(ids, -4, 12).page).toBe(1);
    expect(pageOf([], 1, 12)).toEqual({ items: [], page: 1, pages: 1 });
  });
});
