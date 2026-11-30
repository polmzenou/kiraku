import { describe, expect, it } from "vitest";
import { maxCardWidth, minCardWidth } from "./formats";
import { ornamentsDefault } from "./ornaments";
import { acquiredLimits, compositionSchema, saveCompositionInputSchema, validateComposition, type CompositionInput, type CompositionLimits } from "./schema";

const limits = (over: Partial<CompositionLimits> = {}): CompositionLimits => ({
  formats: ["3x4", "1x1", "16x9"],
  maxCards: 20,
  maxOrnaments: 24,
  text: { enabled: true, maxLength: 32, allowed: true },
  blockedWords: [],
  ornaments: ornamentsDefault(),
  ...over,
});

type Node = CompositionInput["nodes"][number];
const card = (cardId: string, over: Partial<Extract<Node, { kind: "card" }>> = {}): Node => ({ kind: "card", cardId, x: 5000, y: 5000, w: 2600, rot: 0, mount: "shadow", ...over });
const text = (over: Partial<Extract<Node, { kind: "ornament" }>> = {}): Node => ({
  kind: "ornament",
  ornament: "TEXT",
  style: "text-dela-shu",
  text: "  Ma   vitrine ",
  x: 5000,
  y: 800,
  w: 4200,
  rot: 0,
  flip: false,
  ...over,
});
const input = (nodes: Node[], format = "3x4"): CompositionInput => ({ format, nodes });

describe("entrée de l'action « enregistrer la composition »", () => {
  it("schéma strict : champ inconnu, genre inconnu, bornes et entiers", () => {
    expect(compositionSchema.safeParse(input([card("a"), text()])).success).toBe(true);
    expect(compositionSchema.safeParse(input([{ ...card("a"), userCardId: "x" } as unknown as Node])).success).toBe(false);
    expect(compositionSchema.safeParse(input([{ ...card("a"), kind: "frame" } as unknown as Node])).success).toBe(false);
    expect(compositionSchema.safeParse(input([card("a", { x: 10_001 })])).success).toBe(false);
    expect(compositionSchema.safeParse(input([card("a", { rot: 12.5 })])).success).toBe(false);
    expect(compositionSchema.safeParse(input([card("a", { rot: 181 })])).success).toBe(false);
    expect(compositionSchema.safeParse(input([card("a;drop")])).success).toBe(false);
    expect(compositionSchema.safeParse(input([text({ style: "Text Dela" })])).success).toBe(false);
    expect(compositionSchema.safeParse({ format: "3x4", nodes: Array.from({ length: 69 }, (_, i) => card(`c${i}`)) }).success).toBe(false);
    expect(compositionSchema.safeParse(input([], "3/4")).success).toBe(false);
    expect(saveCompositionInputSchema.safeParse({ showcaseId: "s1", version: 3, composition: input([]) }).success).toBe(true);
    expect(saveCompositionInputSchema.safeParse({ showcaseId: "s1", version: -1, composition: input([]) }).success).toBe(false);
    expect(saveCompositionInputSchema.safeParse({ showcaseId: "s1", version: 0, composition: input([]), extra: 1 }).success).toBe(false);
  });
});

describe("validation de la composition", () => {
  it("rend les lignes canoniques : texte nettoyé, z et position calculés, nouvel ornement sans id", () => {
    const r = validateComposition(input([card("a"), text({ id: "inconnu" }), card("b", { w: 3000, x: 2000 })]), limits());
    if (!r.ok) throw new Error(r.error);
    expect(r.rows.items.map((i) => [i.cardId, i.z, i.position])).toEqual([
      ["a", 1, 2],
      ["b", 3, 1],
    ]);
    expect(r.rows.ornaments).toEqual([{ kind: "TEXT", style: "text-dela-shu", text: "Ma vitrine", x: 5000, y: 800, w: 4200, rot: 0, z: 2, flip: false }]);
    expect(r.textChanged).toEqual([true]);
  });

  it("format : connu du code et ouvert par l'admin", () => {
    expect(validateComposition(input([], "4x5"), limits())).toEqual({ ok: false, error: "FORMAT" });
    expect(validateComposition(input([], "16x9"), limits({ formats: ["3x4"] }))).toEqual({ ok: false, error: "FORMAT" });
    expect(validateComposition(input([], "16x9"), limits())).toMatchObject({ ok: true });
  });

  it("nombre de cartes et d'ornements (réglage, et plafond du code)", () => {
    expect(validateComposition(input([card("a"), card("b")]), limits({ maxCards: 1 }))).toEqual({ ok: false, error: "TOO_MANY_CARDS" });
    const many = Array.from({ length: 21 }, (_, i) => card(`c${i}`, { w: 600 }));
    expect(validateComposition(input(many), limits({ maxCards: 99 }))).toEqual({ ok: false, error: "TOO_MANY_CARDS" });
    expect(validateComposition(input([text(), text()]), limits({ maxOrnaments: 1 }))).toEqual({ ok: false, error: "TOO_MANY_ORNAMENTS" });
    expect(validateComposition(input([]), limits())).toMatchObject({ ok: true });
  });

  it("une carte une seule fois, une monture connue, une largeur du format", () => {
    expect(validateComposition(input([card("a"), card("a", { x: 100 })]), limits())).toEqual({ ok: false, error: "DUPLICATE_CARD", index: 1 });
    expect(validateComposition(input([card("a", { mount: "cadre-dore" })]), limits())).toEqual({ ok: false, error: "MOUNT", index: 0 });
    expect(validateComposition(input([card("a", { w: minCardWidth("16x9") - 1 })], "16x9"), limits())).toEqual({ ok: false, error: "BOUNDS", index: 0 });
    expect(validateComposition(input([card("a", { w: maxCardWidth("16x9") + 1 })], "16x9"), limits())).toEqual({ ok: false, error: "BOUNDS", index: 0 });
    expect(validateComposition(input([card("a", { w: maxCardWidth("16x9") })], "16x9"), limits())).toMatchObject({ ok: true });
  });

  it("styles : du bon genre, disponibles, aux bornes du style", () => {
    expect(validateComposition(input([text({ style: "seal-maru-shu" })]), limits())).toEqual({ ok: false, error: "STYLE", index: 0 });
    const washi = text({ ornament: "WASHI", style: "washi-seigaiha", text: undefined, w: 2400 });
    expect(validateComposition(input([washi]), limits())).toMatchObject({ ok: true });
    expect(validateComposition(input([washi]), limits({ ornaments: { "washi-seigaiha": "HIDDEN" } }))).toEqual({ ok: false, error: "STYLE_UNAVAILABLE", index: 0 });
    // Sticker sans ses images : jamais disponible
    const sticker = text({ ornament: "STICKER", style: "sticker-daruma", text: undefined, w: 1600 });
    expect(validateComposition(input([sticker]), limits({ ornaments: { "sticker-daruma": "AVAILABLE" } }))).toEqual({ ok: false, error: "STYLE_UNAVAILABLE", index: 0 });
    expect(validateComposition(input([{ ...washi, w: 100 } as Node]), limits())).toEqual({ ok: false, error: "BOUNDS", index: 0 });
  });

  it("texte : obligatoire pour une étiquette ou un sceau, interdit ailleurs", () => {
    expect(validateComposition(input([text({ text: undefined })]), limits())).toEqual({ ok: false, error: "TEXT_MISSING", index: 0 });
    const washi = text({ ornament: "WASHI", style: "washi-seigaiha", text: "coucou", w: 2400 });
    expect(validateComposition(input([washi]), limits())).toEqual({ ok: false, error: "TEXT_UNEXPECTED", index: 0 });
  });

  it("sceaux : un kanji de la liste seulement", () => {
    const seal = (t: string) => text({ ornament: "SEAL", style: "seal-maru-shu", text: t, w: 1100 });
    expect(validateComposition(input([seal("愛")]), limits())).toMatchObject({ ok: true });
    expect(validateComposition(input([seal("愛")]), limits({ text: { enabled: false, maxLength: 32, allowed: false } }))).toMatchObject({ ok: true });
    for (const t of ["A", "愛夢", "罵", ""]) expect(validateComposition(input([seal(t)]), limits())).toEqual({ ok: false, error: "SEAL_KANJI", index: 0 });
  });

  it("étiquettes : coupées, réservées aux inscrits, bornées, dans le jeu de caractères, sans mot bloqué", () => {
    expect(validateComposition(input([text()]), limits({ text: { enabled: false, maxLength: 32, allowed: true } }))).toEqual({ ok: false, error: "TEXT_DISABLED", index: 0 });
    expect(validateComposition(input([text()]), limits({ text: { enabled: true, maxLength: 32, allowed: false } }))).toEqual({ ok: false, error: "TEXT_GUEST", index: 0 });
    expect(validateComposition(input([text({ text: "   " })]), limits())).toEqual({ ok: false, error: "TEXT_EMPTY", index: 0 });
    expect(validateComposition(input([text({ text: "x".repeat(11) })]), limits({ text: { enabled: true, maxLength: 10, allowed: true } }))).toEqual({
      ok: false,
      error: "TEXT_TOO_LONG",
      index: 0,
    });
    // Le réglage ne dépasse jamais la colonne de la base
    expect(validateComposition(input([text({ text: "x".repeat(65) })]), limits({ text: { enabled: true, maxLength: 500, allowed: true } }))).toMatchObject({
      ok: false,
      error: "TEXT_TOO_LONG",
    });
    expect(validateComposition(input([text({ text: "仲間" })]), limits())).toEqual({ ok: false, error: "TEXT_CHARSET", index: 0 });
    expect(validateComposition(input([text({ text: "Gros C0NNARD" })]), limits({ blockedWords: ["connard"] }))).toEqual({ ok: false, error: "TEXT_BLOCKED", index: 0 });
    expect(validateComposition(input([text({ text: "Économie" })]), limits({ blockedWords: ["=con"] }))).toMatchObject({ ok: true });
  });

  it("ornement déjà enregistré et inchangé : gardé même si l'admin a fermé son style ou coupé les étiquettes", () => {
    const existing = new Map([["o1", { style: "text-dela-shu", text: "Ma vitrine" }]]);
    const kept = text({ id: "o1", text: "Ma vitrine" });
    const strict = limits({ text: { enabled: false, maxLength: 32, allowed: false }, ornaments: { "text-dela-shu": "HIDDEN" } });
    const r = validateComposition(input([kept]), strict, existing);
    if (!r.ok) throw new Error(r.error);
    expect(r.rows.ornaments[0]).toMatchObject({ id: "o1", text: "Ma vitrine" });
    expect(r.textChanged).toEqual([false]);
    // Texte modifié : toutes les règles
    expect(validateComposition(input([text({ id: "o1", text: "Autre" })]), strict, existing)).toMatchObject({ ok: false, error: "TEXT_DISABLED" });
    // Style changé : le nouveau style doit être disponible
    expect(validateComposition(input([text({ id: "o1", style: "text-dela-kin", text: "Ma vitrine" })]), strict, existing)).toMatchObject({ ok: true });
    expect(validateComposition(input([text({ id: "o1", style: "text-dela-kin", text: "Ma vitrine" })]), limits({ ornaments: { "text-dela-kin": "SOON" } }), existing)).toMatchObject({
      ok: false,
      error: "STYLE_UNAVAILABLE",
    });
    // Même id deux fois
    expect(validateComposition(input([kept, kept]), limits(), existing)).toEqual({ ok: false, error: "DUPLICATE_ORNAMENT", index: 1 });
  });

  it("texte modifié ou nouveau : signalé pour la modération ; même texte réécrit au même : inchangé", () => {
    const existing = new Map([["o1", { style: "text-dela-shu", text: "Ma vitrine" }]]);
    const r = validateComposition(input([text({ id: "o1", text: "  Ma vitrine  " }), text({ text: "Nouveau" })]), limits(), existing);
    if (!r.ok) throw new Error(r.error);
    expect(r.textChanged).toEqual([false, true]);
  });
});

describe("limites acquises", () => {
  it("ce qu'une vitrine a déjà reste permis quand l'admin resserre les réglages", () => {
    const tight = limits({ formats: ["1x1"], maxCards: 4, maxOrnaments: 2 });
    const rules = acquiredLimits(tight, { format: "16x9", cards: 6, ornaments: 3 });
    expect(rules).toMatchObject({ formats: ["1x1", "16x9"], maxCards: 6, maxOrnaments: 3 });
    const nodes = [...["a", "b", "c", "d", "e", "f"].map((id, i) => card(id, { x: 800 + i * 1400, w: 1200 })), text(), text({ y: 2000 }), text({ y: 3000 })];
    expect(validateComposition(input(nodes, "16x9"), tight)).toMatchObject({ ok: false, error: "FORMAT" });
    expect(validateComposition(input(nodes, "16x9"), rules)).toMatchObject({ ok: true });
    // Rien au-delà de ce qu'elle avait
    expect(validateComposition(input([...nodes, card("g", { w: 1200 })], "16x9"), rules)).toMatchObject({ ok: false, error: "TOO_MANY_CARDS" });
  });

  it("réglages plus larges que la vitrine : inchangés ; format déjà proposé : pas en double", () => {
    expect(acquiredLimits(limits(), { format: "3x4", cards: 2, ornaments: 0 })).toEqual(limits());
    expect(acquiredLimits(limits(), { format: null, cards: 0, ornaments: 0 }).formats).toEqual(["3x4", "1x1", "16x9"]);
  });
});
