import { describe, expect, it } from "vitest";
import { canRedo, canUndo, editorReducer, HISTORY_LIMIT, initEditor, isDirty, MERGE_WINDOW_MS, type EditorAction, type EditorState } from "./editor";
import { NEW_ORNAMENT_PREFIX, nodeKey, type Composition, type FreeCardNode, type FreeOrnamentNode } from "./model";

const card = (cardId: string, x: number, y: number, w = 2000): FreeCardNode => ({ kind: "card", cardId, x, y, w, rot: 0, mount: "shadow" });
const start: Composition = { format: "3x4", nodes: [card("a", 2000, 2000), card("b", 6000, 2000), card("c", 4000, 7000)] };
const run = (state: EditorState, ...actions: EditorAction[]) => actions.reduce(editorReducer, state);
const keys = (s: EditorState) => s.composition.nodes.map((n, i) => nodeKey(n, i));
const washi: Omit<FreeOrnamentNode, "id"> = { kind: "ornament", ornament: "WASHI", style: "washi-asanoha", x: 5000, y: 5000, w: 2400, rot: -10, flip: false };

describe("réducteur de l'éditeur", () => {
  it("départ : propre, sans historique ; un ornement sans id reçoit un id local", () => {
    const s = initEditor({ format: "1x1", nodes: [{ ...washi }] });
    expect(isDirty(s)).toBe(false);
    expect(canUndo(s) || canRedo(s)).toBe(false);
    expect(s.composition.nodes[0]).toMatchObject({ id: `${NEW_ORNAMENT_PREFIX}1` });
  });

  it("sélection : remplacer, ajouter, basculer, tout, rien ; une clé inconnue est ignorée", () => {
    const s = initEditor(start);
    expect(run(s, { type: "select", keys: ["card:a", "card:z"] }).selection).toEqual(["card:a"]);
    expect(run(s, { type: "select", keys: ["card:a"] }, { type: "select", keys: ["card:b"], mode: "add" }).selection).toEqual(["card:a", "card:b"]);
    expect(run(s, { type: "select", keys: ["card:a", "card:b"] }, { type: "select", keys: ["card:a"], mode: "toggle" }).selection).toEqual(["card:b"]);
    expect(run(s, { type: "selectAll" }).selection).toEqual(["card:a", "card:b", "card:c"]);
    expect(run(s, { type: "selectAll" }, { type: "deselect" }).selection).toEqual([]);
  });

  it("petits pas du clavier regroupés en un seul pas d'annulation, tant qu'ils se suivent", () => {
    let s = run(initEditor(start), { type: "select", keys: ["card:a"] });
    for (let i = 0; i < 10; i++) s = editorReducer(s, { type: "nudge", dx: 50, dy: 0, at: 1000 + i * 100 });
    expect(s.composition.nodes[0].x).toBe(2500);
    expect(s.past).toHaveLength(1);
    // Après une pause, un nouveau pas
    s = editorReducer(s, { type: "nudge", dx: 50, dy: 0, at: 1900 + MERGE_WINDOW_MS + 1 });
    expect(s.past).toHaveLength(2);
    // Un autre genre de pas (rotation) ne se fond pas dans les déplacements
    s = editorReducer(s, { type: "rotate", delta: 15, at: 3000 });
    s = editorReducer(s, { type: "rotate", delta: 15, at: 3100 });
    expect(s.past).toHaveLength(3);
    expect(s.composition.nodes[0].rot).toBe(30);
    s = run(s, { type: "undo" });
    expect(s.composition.nodes[0].rot).toBe(0);
    expect(s.composition.nodes[0].x).toBe(2550);
    s = run(s, { type: "undo" }, { type: "undo" });
    expect(s.composition).toEqual(initEditor(start).composition);
    expect(isDirty(s)).toBe(false);
  });

  it("changer de sélection coupe le regroupement", () => {
    let s = run(initEditor(start), { type: "select", keys: ["card:a"] }, { type: "nudge", dx: 10, dy: 0, at: 0 });
    s = run(s, { type: "select", keys: ["card:b"] }, { type: "nudge", dx: 10, dy: 0, at: 10 });
    expect(s.past).toHaveLength(2);
  });

  it("taille au clavier bornée par le format, rotation dans ]-180, 180]", () => {
    let s = run(initEditor(start), { type: "select", keys: ["card:a"] });
    for (let i = 0; i < 30; i++) s = editorReducer(s, { type: "scale", factor: 1.2, at: i });
    expect(s.composition.nodes[0].w).toBe(9523);
    s = run(s, { type: "rotate", delta: 200, at: 99_999 });
    expect(s.composition.nodes[0].rot).toBe(-160);
  });

  it("fin d'un geste : un pas, valeurs bornées ; un geste qui ne change rien n'ajoute pas de pas", () => {
    let s = run(initEditor(start), { type: "commit", nodes: [{ key: "card:b", x: 12_000, y: 3000.4, w: 3000, rot: 12 }] });
    expect(s.composition.nodes[1]).toEqual({ ...card("b", 10_000, 3000, 3000), rot: 12 });
    expect(s.past).toHaveLength(1);
    s = run(s, { type: "commit", nodes: [{ key: "card:b", x: 10_000, y: 3000, w: 3000, rot: 12 }] });
    expect(s.past).toHaveLength(1);
  });

  it("ajout de cartes au-dessus, sélectionnées, sans doublon", () => {
    const s = run(initEditor(start), { type: "addCards", cardIds: ["d", "a", "e"], mount: "shelf" });
    expect(keys(s)).toEqual(["card:a", "card:b", "card:c", "card:d", "card:e"]);
    expect(s.selection).toEqual(["card:d", "card:e"]);
    expect(s.composition.nodes.slice(3).every((n) => n.kind === "card" && n.mount === "shelf")).toBe(true);
  });

  it("ornements : ajout avec un id local, modification, retrait", () => {
    let s = run(initEditor(start), { type: "addOrnament", node: washi }, { type: "addOrnament", node: { ...washi, ornament: "TEXT", style: "text-dela-shu", text: "Salut" } });
    expect(keys(s).slice(3)).toEqual([`ornament:${NEW_ORNAMENT_PREFIX}1`, `ornament:${NEW_ORNAMENT_PREFIX}2`]);
    expect(s.selection).toEqual([`ornament:${NEW_ORNAMENT_PREFIX}2`]);
    s = run(s, { type: "updateOrnament", key: `ornament:${NEW_ORNAMENT_PREFIX}1`, patch: { flip: true, style: "washi-sakura" } });
    expect(s.composition.nodes[3]).toMatchObject({ flip: true, style: "washi-sakura" });
    s = run(s, { type: "remove" });
    expect(keys(s)).toHaveLength(4);
    expect(s.selection).toEqual([]);
  });

  it("montures des cartes sélectionnées seulement", () => {
    const s = run(initEditor(start), { type: "select", keys: ["card:b"] }, { type: "setMount", mount: "kakejiku" });
    expect(s.composition.nodes.map((n) => (n.kind === "card" ? n.mount : ""))).toEqual(["shadow", "kakejiku", "shadow"]);
  });

  it("plans : avancer, reculer, premier et arrière-plan", () => {
    const s = run(initEditor(start), { type: "select", keys: ["card:a"] });
    expect(keys(run(s, { type: "reorder", to: "forward" }))).toEqual(["card:b", "card:a", "card:c"]);
    expect(keys(run(s, { type: "reorder", to: "front" }))).toEqual(["card:b", "card:c", "card:a"]);
    const c = run(initEditor(start), { type: "select", keys: ["card:c"] });
    expect(keys(run(c, { type: "reorder", to: "backward" }))).toEqual(["card:a", "card:c", "card:b"]);
    expect(keys(run(c, { type: "reorder", to: "back" }))).toEqual(["card:c", "card:a", "card:b"]);
    // Déjà devant : rien ne change, aucun pas
    expect(run(c, { type: "reorder", to: "front" }).past).toHaveLength(0);
  });

  it("remplacement (modèle, rangement, format) : un seul pas", () => {
    const next: Composition = { format: "16x9", nodes: [card("a", 1000, 1000, 1000)] };
    const s = run(initEditor(start), { type: "select", keys: ["card:b"] }, { type: "replace", composition: next });
    expect(s.composition.format).toBe("16x9");
    expect(s.selection).toEqual([]);
    expect(run(s, { type: "undo" }).composition.format).toBe("3x4");
  });

  it("annuler et rétablir ; un nouveau changement efface ce qui pouvait être rétabli", () => {
    let s = run(initEditor(start), { type: "select", keys: ["card:a"] }, { type: "remove" });
    s = run(s, { type: "undo" });
    expect(keys(s)).toHaveLength(3);
    expect(canRedo(s)).toBe(true);
    s = run(s, { type: "redo" });
    expect(keys(s)).toHaveLength(2);
    s = run(s, { type: "undo" }, { type: "select", keys: ["card:b"] }, { type: "remove" });
    expect(canRedo(s)).toBe(false);
    expect(run(s, { type: "redo" })).toBe(s);
    expect(run(initEditor(start), { type: "undo" }).past).toHaveLength(0);
  });

  it("historique limité à 100 pas", () => {
    let s = run(initEditor(start), { type: "select", keys: ["card:a"] });
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) s = editorReducer(s, { type: "commit", nodes: [{ key: "card:a", x: 100 + i, y: 2000, w: 2000, rot: 0 }] });
    expect(s.past).toHaveLength(HISTORY_LIMIT);
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) s = editorReducer(s, { type: "undo" });
    expect(s.composition.nodes[0].x).toBe(100 + 19);
  });

  it("enregistrée : la version du serveur devient la base, ids réels, sélection suivie ; rechargée : historique vidé", () => {
    let s = run(initEditor(start), { type: "addOrnament", node: washi });
    expect(isDirty(s)).toBe(true);
    const server: Composition = { format: "3x4", nodes: [...s.composition.nodes.slice(0, 3), { ...washi, id: "ckreal" }] };
    s = run(s, { type: "saved", composition: server });
    expect(isDirty(s)).toBe(false);
    expect(s.selection).toEqual(["ornament:ckreal"]);
    expect(canUndo(s)).toBe(true);
    s = run(s, { type: "load", composition: start });
    expect(canUndo(s)).toBe(false);
    expect(isDirty(s)).toBe(false);
  });
});

describe("réducteur de l'éditeur : outils du compositeur v2", () => {
  const row: Composition = { format: "3x4", nodes: [card("a", 2000, 2000), card("b", 5000, 3000, 2400), card("c", 8000, 2500, 1600)] };

  it("verrou : sans pas d'annulation ; flèches, taille, rotation et gestes ignorent le nœud verrouillé", () => {
    let s = run(initEditor(row), { type: "lock", keys: ["card:a"], locked: true }, { type: "select", keys: ["card:a", "card:b"] });
    expect(s.locked).toEqual(["card:a"]);
    expect(canUndo(s)).toBe(false);
    expect(isDirty(s)).toBe(false);
    s = run(s, { type: "nudge", dx: 100, dy: 0, at: 0 }, { type: "rotate", delta: 15, at: 5000 }, { type: "scale", factor: 1.1, at: 9000 });
    expect(s.composition.nodes[0]).toMatchObject({ x: 2000, rot: 0, w: 2000 });
    expect(s.composition.nodes[1]).toMatchObject({ x: 5100, rot: 15 });
    s = run(s, { type: "commit", nodes: [{ key: "card:a", x: 9000, y: 9000, w: 3000, rot: 40 }] });
    expect(s.composition.nodes[0]).toMatchObject({ x: 2000, y: 2000 });
    // Seul verrouillé de la sélection : rien ne bouge, aucun pas
    const only = run(initEditor(row), { type: "lock", keys: ["card:a"], locked: true }, { type: "select", keys: ["card:a"] });
    expect(run(only, { type: "nudge", dx: 50, dy: 0, at: 0 })).toBe(only);
    // Déverrouillé : il bouge de nouveau
    s = run(s, { type: "lock", keys: ["card:a"], locked: false }, { type: "select", keys: ["card:a"] }, { type: "nudge", dx: 100, dy: 0, at: 99_000 });
    expect(s.composition.nodes[0].x).toBe(2100);
  });

  it("verrou : retirer, changer le plan ou la monture restent possibles ; les verrous suivent l'enregistrement", () => {
    let s = run(initEditor(row), { type: "addOrnament", node: washi });
    const key = s.selection[0];
    s = run(s, { type: "lock", keys: [key], locked: true }, { type: "reorder", to: "back" });
    expect(nodeKey(s.composition.nodes[0], 0)).toBe(key);
    const server: Composition = { format: "3x4", nodes: [{ ...washi, id: "ckreal" }, ...row.nodes] };
    s = run(s, { type: "saved", composition: server });
    expect(s.locked).toEqual(["ornament:ckreal"]);
    s = run(s, { type: "select", keys: ["ornament:ckreal"] }, { type: "remove" });
    expect(keys(s)).toEqual(["card:a", "card:b", "card:c"]);
  });

  it("aligner : sur la sélection (deux ou plus), sur la toile pour un seul nœud ; un seul pas ; le verrouillé sert de repère", () => {
    let s = run(initEditor(row), { type: "selectAll" }, { type: "align", mode: "top" });
    const tops = s.composition.nodes.map((n) => n.y - (n.w * 1.4 * 0.75) / 2);
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2);
    expect(s.past).toHaveLength(1);
    s = run(s, { type: "undo" });
    expect(s.composition).toEqual(initEditor(row).composition);
    // Un seul nœud : centré sur la toile
    s = run(initEditor(row), { type: "select", keys: ["card:a"] }, { type: "align", mode: "centerX" });
    expect(s.composition.nodes[0].x).toBe(5000);
    // Verrouillé : il ne bouge pas, les autres s'alignent sur la boîte commune qu'il élargit
    s = run(initEditor(row), { type: "lock", keys: ["card:a"], locked: true }, { type: "selectAll" }, { type: "align", mode: "left" });
    expect(s.composition.nodes[0].x).toBe(2000);
    expect(s.composition.nodes[1].x).toBe(2000 - 1000 + 1200);
  });

  it("répartir (trois ou plus) et même taille, chacun en un pas", () => {
    const uneven: Composition = { format: "3x4", nodes: [card("a", 1500, 5000, 1000), card("b", 3000, 5000, 1000), card("c", 8500, 5000, 1000)] };
    let s = run(initEditor(uneven), { type: "selectAll" }, { type: "distribute", axis: "x" });
    expect(s.composition.nodes.map((n) => n.x)).toEqual([1500, 5000, 8500]);
    expect(s.past).toHaveLength(1);
    // Deux nœuds : rien à répartir, aucun pas
    const two = run(initEditor(uneven), { type: "select", keys: ["card:a", "card:b"] });
    expect(run(two, { type: "distribute", axis: "x" }).past).toHaveLength(0);
    s = run(initEditor(row), { type: "selectAll" }, { type: "sameSize" });
    expect(s.composition.nodes.map((n) => n.w)).toEqual([2400, 2400, 2400]);
  });

  it("miroir des ornements sélectionnés (les cartes l'ignorent) ; plan choisi", () => {
    let s = run(initEditor(row), { type: "addOrnament", node: washi });
    const key = s.selection[0];
    s = run(s, { type: "select", keys: [key, "card:a"] }, { type: "flip" });
    expect(s.composition.nodes[3]).toMatchObject({ flip: true });
    s = run(s, { type: "flip" });
    expect(s.composition.nodes[3]).toMatchObject({ flip: false });
    const cardsOnly = run(initEditor(row), { type: "select", keys: ["card:a"] });
    expect(run(cardsOnly, { type: "flip" })).toBe(cardsOnly);
    s = run(s, { type: "setPlane", key, plane: 1 });
    expect(keys(s)[0]).toBe(key);
    s = run(s, { type: "setPlane", key: "card:a", plane: 99 });
    expect(keys(s).at(-1)).toBe("card:a");
  });
});
