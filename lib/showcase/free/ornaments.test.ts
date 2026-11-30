import { describe, expect, it } from "vitest";
import { THEME_IDS } from "../theme-registry";
import { FREE_FORMATS, canvasIso } from "./formats";
import {
  DEFAULT_MOUNT,
  isMountId,
  isOrnamentKind,
  isSealKanji,
  MOUNT_IDS,
  MOUNTS,
  ORNAMENT_FONTS,
  ORNAMENT_KINDS,
  ORNAMENT_STYLES,
  ORNAMENT_TONES,
  ornamentsDefault,
  ornamentStatus,
  ornamentStyle,
  ornamentWidthBounds,
  SEAL_ORNAMENT_KANJI,
  STYLE_ID_PATTERN,
  styleOfKind,
  stylesOf,
  WASHI_PATTERNS,
  themeMount,
} from "./ornaments";

describe("registre des ornements", () => {
  it("quatre genres, chacun avec ses styles aux ids uniques et bien formés", () => {
    expect(ORNAMENT_KINDS).toEqual(["TEXT", "SEAL", "WASHI", "STICKER"]);
    expect(isOrnamentKind("SEAL")).toBe(true);
    expect(isOrnamentKind("FRAME")).toBe(false);
    const ids = ORNAMENT_STYLES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of ORNAMENT_STYLES) {
      expect(s.id).toMatch(STYLE_ID_PATTERN);
      expect(s.ratio).toBeGreaterThan(0);
      expect(s.minW).toBeGreaterThan(0);
      expect(s.minW).toBeLessThanOrEqual(s.defaultW);
      expect(s.defaultW).toBeLessThanOrEqual(s.maxW);
      expect(ornamentStyle(s.id)).toBe(s);
    }
    for (const kind of ORNAMENT_KINDS) expect(stylesOf(kind).length).toBeGreaterThan(0);
  });

  it("textes : seulement les polices du site et les couleurs de la direction artistique", () => {
    const fonts = Object.values(ORNAMENT_FONTS).map((f) => `${f.family} ${f.weight}`);
    expect(fonts.sort()).toEqual(["Dela Gothic One 400", "Shippori Mincho B1 800", "Zen Kaku Gothic New 500", "Zen Kaku Gothic New 700"]);
    for (const s of stylesOf("TEXT")) {
      if (s.kind !== "TEXT") throw new Error("texte attendu");
      expect(Object.keys(ORNAMENT_FONTS)).toContain(s.font);
      expect(Object.keys(ORNAMENT_TONES)).toContain(s.tone);
    }
    expect(ORNAMENT_TONES.shu).toEqual({ yoru: "#E0533F", washi: "#C8372D" });
  });

  it("les huit motifs washi, dessinés par le code", () => {
    expect(WASHI_PATTERNS).toEqual(["asanoha", "seigaiha", "shippo", "ichimatsu", "yagasuri", "kikko", "uroko", "sakura"]);
    expect(stylesOf("WASHI").map((s) => s.id)).toEqual(WASHI_PATTERNS.map((p) => `washi-${p}`));
    expect(stylesOf("WASHI").every((s) => s.ready)).toBe(true);
  });

  it("stickers : bientôt, avec leurs images versionnées (WebP pour le site, PNG pour l'image de partage)", () => {
    for (const s of stylesOf("STICKER")) {
      if (s.kind !== "STICKER") throw new Error("sticker attendu");
      expect(s.ready).toBe(false);
      expect(s.assets.web).toMatch(/^\/vitrines\/ornaments\/sticker\/[a-z0-9-]+-v\d+\.webp$/);
      expect(s.assets.og).toBe(s.assets.web.replace(/\.webp$/, ".png"));
    }
  });

  it("un style se cherche dans son genre", () => {
    expect(styleOfKind("SEAL", "seal-maru-shu")?.kind).toBe("SEAL");
    expect(styleOfKind("TEXT", "seal-maru-shu")).toBeUndefined();
    expect(styleOfKind("WASHI", "inconnu")).toBeUndefined();
  });

  it.each(FREE_FORMATS)("%s : un ornement ne dépasse jamais la hauteur de la toile", (format) => {
    for (const s of ORNAMENT_STYLES) {
      const { minW, maxW } = ornamentWidthBounds(s, format);
      expect(minW).toBeLessThanOrEqual(maxW);
      expect(maxW / s.ratio).toBeLessThanOrEqual(canvasIso(format).h + 1e-9);
    }
  });

  it("statut : défaut selon les images, l'admin choisit, jamais disponible sans images", () => {
    const defaults = ornamentsDefault();
    const sticker = stylesOf("STICKER")[0];
    const washi = stylesOf("WASHI")[0];
    expect(defaults[sticker.id]).toBe("SOON");
    expect(defaults[washi.id]).toBe("AVAILABLE");
    expect(ornamentStatus({}, washi)).toBe("AVAILABLE");
    expect(ornamentStatus({ [washi.id]: "HIDDEN" }, washi)).toBe("HIDDEN");
    expect(ornamentStatus({ [sticker.id]: "AVAILABLE" }, sticker)).toBe("SOON");
    expect(ornamentStatus({ [sticker.id]: "HIDDEN" }, sticker)).toBe("HIDDEN");
  });
});

describe("montures", () => {
  it("huit montures, marges positives ; l'ombre n'ajoute rien", () => {
    expect(MOUNT_IDS).toEqual(["shadow", "urushi-box", "byobu-mat", "kakejiku", "ema", "shikishi", "shelf", "gold-leaf"]);
    for (const id of MOUNT_IDS) {
      expect(id).toMatch(STYLE_ID_PATTERN);
      for (const m of Object.values(MOUNTS[id])) expect(m).toBeGreaterThanOrEqual(0);
    }
    expect(MOUNTS.shadow).toEqual({ t: 0, r: 0, b: 0, l: 0 });
    expect(isMountId("kakejiku")).toBe(true);
    expect(isMountId("toString")).toBe(false);
  });

  it("habillage d'une vitrine figée selon le décor (image de partage), aucun pour Gold et les autres", () => {
    expect(DEFAULT_MOUNT).toBe("shadow");
    expect(themeMount("tokonoma", true)).toBe("kakejiku");
    expect(themeMount("tokonoma", false)).toBe("shelf");
    expect(themeMount("ema", false)).toBe("ema");
    expect(themeMount("urushi", true)).toBe("urushi-box");
    expect(themeMount("byobu", false)).toBe("byobu-mat");
    for (const theme of ["gold", "black-edition", "eclat", "none", "inconnu"]) expect(themeMount(theme, true)).toBe("shadow");
    for (const theme of THEME_IDS) expect(isMountId(themeMount(theme, false))).toBe(true);
  });
});

describe("kanji des sceaux", () => {
  it("une cinquantaine de kanji uniques, un caractère chacun, et des clés de sens uniques", () => {
    expect(SEAL_ORNAMENT_KANJI.length).toBeGreaterThanOrEqual(45);
    expect(SEAL_ORNAMENT_KANJI.length).toBeLessThanOrEqual(60);
    const kanji = SEAL_ORNAMENT_KANJI.map((k) => k.kanji);
    expect(new Set(kanji).size).toBe(kanji.length);
    const keys = SEAL_ORNAMENT_KANJI.map((k) => k.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of SEAL_ORNAMENT_KANJI) {
      expect([...k.kanji]).toHaveLength(1);
      expect(k.key).toMatch(/^[a-z]+$/);
      expect(isSealKanji(k.kanji)).toBe(true);
    }
    expect(isSealKanji("A")).toBe(false);
    expect(isSealKanji("愛夢")).toBe(false);
  });
});
