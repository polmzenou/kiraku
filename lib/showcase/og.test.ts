import { describe, expect, it } from "vitest";
import { FREE_FORMATS } from "./free/formats";
import { fixedScene, freeScene, OG_FIXED_FORMAT, OG_ILLUSTRATED_CARDS, OG_SHOWCASE_SIZE, ogCanvasRect, sceneKeyInput, type OgCardInfo, type OgFreeCardInput, type OgOrnamentInput, type OgScene } from "./og";

const info = (i: number, over: Partial<OgCardInfo> = {}): OgCardInfo => ({
  cardId: `c${String(i).padStart(2, "0")}`,
  name: `Carte ${i}`,
  rarity: "RARE",
  frame: "#557ca5",
  gold: false,
  spoiler: false,
  imageUrl: `https://s4.anilist.co/file/anilistcdn/character/large/b${i}.jpg`,
  ...over,
});
const card = (i: number, z: number, w = 1500, over: Partial<OgCardInfo> = {}): OgFreeCardInput => ({ ...info(i, over), x: 1000 + i * 400, y: 5000, w, rot: 0, z, mount: "shadow" });
const orn = (z: number, over: Partial<OgOrnamentInput> = {}): OgOrnamentInput => ({
  id: `o${z}`,
  kind: "TEXT",
  style: "text-dela-shu",
  text: "Mes favoris",
  x: 5000,
  y: 900,
  w: 4200,
  rot: 0,
  flip: false,
  z,
  ...over,
});
const head = { theme: "tokonoma" as const, name: "Mes légendes", owner: "Tristren" };

describe("image de partage d'une vitrine : la scène", () => {
  it("vitrine libre : nœuds dans l'ordre des plans, cartes d'abord à plan égal", () => {
    const scene = freeScene(head, "3x4", [card(1, 3), card(2, 1)], [orn(2), orn(1, { id: "a" })]);
    expect(scene.nodes.map((n) => (n.kind === "card" ? n.cardId : `o:${n.text}`))).toEqual(["c02", "o:Mes favoris", "o:Mes favoris", "c01"]);
    expect(scene.count).toBe(2);
    expect(scene.format).toBe("3x4");
  });

  it("ne garde que les ornements dessinables : style connu, sticker prêt, étiquette non vide, kanji des sceaux", () => {
    const scene = freeScene(head, "1x1", [card(1, 1)], [
      orn(2, { style: "inconnu" }),
      orn(3, { kind: "SEAL", style: "text-dela-shu" }),
      orn(4, { kind: "STICKER", style: "sticker-daruma", text: null }),
      orn(5, { text: "🔥🔥" }),
      orn(6, { kind: "SEAL", style: "seal-maru-shu", text: "愛" }),
      orn(7, { kind: "SEAL", style: "seal-kaku-sumi", text: "犬" }),
      orn(8, { kind: "WASHI", style: "washi-asanoha", text: null }),
      orn(9, { text: "Été 🌸 Gojō" }),
    ]);
    const ornaments = scene.nodes.filter((n) => n.kind === "ornament");
    expect(ornaments.map((o) => [o.style, o.text])).toEqual([
      ["seal-maru-shu", "愛"],
      ["seal-kaku-sumi", null],
      ["washi-asanoha", null],
      ["text-dela-shu", "Été Gojo"],
    ]);
  });

  it("illustre les 12 plus grandes cartes, jamais une carte spoil ni une carte sans image", () => {
    const cards = Array.from({ length: 20 }, (_, i) => card(i, i + 1, 3000 - i * 100, { spoiler: i === 1, imageUrl: i === 2 ? null : info(i).imageUrl }));
    const scene = freeScene(head, "16x9", cards, []);
    const illustrated = scene.nodes.flatMap((n) => (n.kind === "card" && n.illustrated ? [n.cardId] : []));
    expect(illustrated).toHaveLength(OG_ILLUSTRATED_CARDS - 2);
    expect(illustrated).not.toContain("c01");
    expect(illustrated).not.toContain("c02");
    expect(illustrated).not.toContain("c12");
    expect(illustrated).toContain("c11");
  });

  it("noms réduits aux caractères des polices de l'image", () => {
    const scene = freeScene({ ...head, name: "🔥" }, "3x4", [card(1, 1, 1500, { name: "Satoru Gojō" })], []);
    expect(scene.name).toBeNull();
    expect(scene.nodes[0]).toMatchObject({ kind: "card", name: "Satoru Gojo" });
  });

  it("vitrine figée : convertie en 16:9 avec les montures de son décor, cases vides sautées", () => {
    const scene = fixedScene({ ...head, theme: "ema" }, "FEATURED_4", [info(1), null, info(3), info(4), null]);
    expect(scene.format).toBe(OG_FIXED_FORMAT);
    expect(scene.count).toBe(3);
    const cards = scene.nodes.filter((n) => n.kind === "card");
    expect(cards.map((c) => c.mount)).toEqual(["ema", "ema", "ema"]);
    // La vedette (position 1) reste la plus grande
    const hero = cards.find((c) => c.cardId === "c01")!;
    expect(Math.max(...cards.map((c) => c.w))).toBe(hero.w);
    const alcove = fixedScene(head, "FEATURED_4", [info(1), info(2)]);
    expect(alcove.nodes.map((n) => n.kind === "card" && [n.cardId, n.mount])).toEqual([
      ["c01", "kakejiku"],
      ["c02", "shelf"],
    ]);
  });
});

describe("image de partage d'une vitrine : l'empreinte", () => {
  const base = (): OgScene => freeScene(head, "3x4", [card(1, 1), card(2, 2)], [orn(3)]);
  const key = (scene: OgScene) => sceneKeyInput(scene, "/vitrines/tokonoma/og-v2.jpg");

  it("stable pour un même contenu", () => {
    expect(key(base())).toBe(key(base()));
  });

  it("change avec le texte ou le style d'une étiquette (retrait par l'équipe, modification)", () => {
    expect(key(freeScene(head, "3x4", [card(1, 1), card(2, 2)], [orn(3, { text: "Autre" })]))).not.toBe(key(base()));
    expect(key(freeScene(head, "3x4", [card(1, 1), card(2, 2)], [orn(3, { style: "text-dela-kin" })]))).not.toBe(key(base()));
    expect(key(freeScene(head, "3x4", [card(1, 1), card(2, 2)], []))).not.toBe(key(base()));
  });

  it("change quand une carte part (marché, échange) sans que la version de la vitrine bouge", () => {
    expect(key(freeScene(head, "3x4", [card(1, 1)], [orn(3)]))).not.toBe(key(base()));
  });

  it("change avec le décor, son fond, le nom, le propriétaire, la rareté ou le dos d'une carte", () => {
    const k = key(base());
    expect(key({ ...base(), theme: "gold" })).not.toBe(k);
    expect(sceneKeyInput(base(), "/vitrines/tokonoma/og-v3.jpg")).not.toBe(k);
    expect(key({ ...base(), name: "Autre" })).not.toBe(k);
    expect(key({ ...base(), owner: "Fyxio" })).not.toBe(k);
    expect(key(freeScene(head, "3x4", [card(1, 1, 1500, { rarity: "EPIC" }), card(2, 2)], [orn(3)]))).not.toBe(k);
    expect(key(freeScene(head, "3x4", [card(1, 1, 1500, { spoiler: true }), card(2, 2)], [orn(3)]))).not.toBe(k);
  });
});

describe("image de partage d'une vitrine : la mise en page", () => {
  it.each(FREE_FORMATS)("%s : toile au format, dans l'image", (format) => {
    const rect = ogCanvasRect(format);
    const { width: W, height: H } = OG_SHOWCASE_SIZE;
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(W);
    expect(rect.y + rect.height).toBeLessThanOrEqual(H);
    const [w, h] = format.split("x").map(Number);
    expect(rect.width / rect.height).toBeCloseTo(w / h, 6);
  });

  it("légende à gauche en portrait et en carré, en bas en paysage", () => {
    expect(ogCanvasRect("3x4").caption).toBe("side");
    expect(ogCanvasRect("1x1").caption).toBe("side");
    expect(ogCanvasRect("16x9").caption).toBe("bottom");
    // La légende de gauche a sa place
    expect(ogCanvasRect("1x1").x).toBeGreaterThan(500);
  });
});
