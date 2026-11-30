import { describe, expect, it } from "vitest";
import { blockedWordHit, cleanOrnamentText, normalizeForMatch, ORNAMENT_TEXT_CHARSET, parseBlockedWords, textLength } from "./text";

describe("étiquettes de texte", () => {
  it("une ligne, espaces resserrés, contrôles et marques d'orientation retirés", () => {
    expect(cleanOrnamentText("  Ma\n\n  vitrine\t préférée ", 32)).toEqual({ ok: true, text: "Ma vitrine préférée" });
    expect(cleanOrnamentText("Go‮joh​n", 32)).toEqual({ ok: true, text: "Gojohn" });
    expect(cleanOrnamentText("Café noir", 32)).toEqual({ ok: true, text: "Café noir" });
  });

  it("forme composée : un accent décomposé compte pour un caractère", () => {
    const r = cleanOrnamentText("Amélie", 32);
    expect(r).toEqual({ ok: true, text: "Amélie" });
    expect(textLength("Amélie")).toBe(6);
  });

  it("guillemets anglais remplacés par ceux que les polices tracent", () => {
    expect(cleanOrnamentText("“Nakama” ‘oui’", 32)).toEqual({ ok: true, text: '"Nakama" ’oui’' });
    expect(cleanOrnamentText("« Plus ultra ! » — Œuvre… 10 €", 32)).toMatchObject({ ok: true });
  });

  it("vide, trop longue ou hors du jeu de caractères des polices", () => {
    expect(cleanOrnamentText("   \n ", 32)).toEqual({ ok: false, error: "EMPTY" });
    expect(cleanOrnamentText("a".repeat(33), 32)).toEqual({ ok: false, error: "TOO_LONG" });
    expect(cleanOrnamentText("a".repeat(32), 32)).toMatchObject({ ok: true });
    expect(cleanOrnamentText("Nakama 仲間", 32)).toEqual({ ok: false, error: "CHARSET", chars: ["仲", "間"] });
    expect(cleanOrnamentText("Привет", 32)).toMatchObject({ ok: false, error: "CHARSET" });
    expect(cleanOrnamentText("Top 🔥🔥", 32)).toEqual({ ok: false, error: "CHARSET", chars: ["🔥"] });
    // Trait d'union conditionnel invisible : refusé
    expect(cleanOrnamentText("a­b", 32)).toMatchObject({ ok: false, error: "CHARSET" });
  });

  it("jeu de caractères : latin de base et Latin-1, ligatures françaises, ponctuation typographique", () => {
    for (const c of "AZaz09 !?.,;:'\"()-_/&@#%+=éèêëàâäôöûüùçÉÈÀÇÆæÿŸŒœ’–—…·€«»¡¿ñÑßØø°") expect(ORNAMENT_TEXT_CHARSET.has(c), c).toBe(true);
    for (const c of "“”‘­ \n\t仲") expect(ORNAMENT_TEXT_CHARSET.has(c), JSON.stringify(c)).toBe(false);
  });
});

describe("mots bloqués", () => {
  it("forme de comparaison : accents, majuscules, chiffres déguisés, répétitions, séparateurs", () => {
    expect(normalizeForMatch("Éléphant")).toBe("elephant");
    expect(normalizeForMatch("C0-NNN.a")).toBe("cona");
    expect(normalizeForMatch("B4@AAAD")).toBe("bad");
    // Symboles lus comme des lettres : « !! » devient « ii »
    expect(normalizeForMatch("B4@AAAD !!")).toBe("badi");
    expect(normalizeForMatch("Œuvre")).toBe("oeuvre");
    expect(normalizeForMatch("k1ll")).toBe("kil");
    expect(normalizeForMatch("k1ll", { one: "l", symbols: true })).toBe("kl");
    expect(normalizeForMatch("$up€r")).toBe("super");
    expect(normalizeForMatch("$up€r", { one: "i", symbols: false })).toBe("upr");
  });

  it("sous-chaîne par défaut, même déguisée", () => {
    const words = ["connard"];
    for (const t of ["Gros connard", "C0NNARD", "c.o.n.n.a.r.d", "connnnaaard", "c o n n a r d", "Côñnàrd", "xXconnardXx"]) {
      expect(blockedWordHit(t, words), t).toBe("connard");
    }
    expect(blockedWordHit("Mes cartes préférées", words)).toBeNull();
  });

  it("« = » : mot entier seulement, sans faux positifs", () => {
    const words = ["=con", "=pute"];
    for (const t of ["Économie", "Dragon", "Conte de fées", "Député", "Reputé", "Computer", "Nippon"]) expect(blockedWordHit(t, words), t).toBeNull();
    expect(blockedWordHit("Gros con", words)).toBe("=con");
    expect(blockedWordHit("C.O.N", words)).toBe("=con");
    expect(blockedWordHit("c 0 n", words)).toBe("=con");
    expect(blockedWordHit("p u t e", words)).toBe("=pute");
    expect(blockedWordHit("PUTE !", words)).toBe("=pute");
    expect(blockedWordHit("Pùùùte", words)).toBe("=pute");
  });

  it("sans « = », une sous-chaîne courte attrape aussi des mots innocents : d'où le mot entier", () => {
    expect(blockedWordHit("Député", ["pute"])).toBe("pute");
    expect(blockedWordHit("Député", ["=pute"])).toBeNull();
  });

  it("chiffre 1 lu i ou l", () => {
    expect(blockedWordHit("KI11ER", ["killer"])).toBe("killer");
    expect(blockedWordHit("1diot", ["idiot"])).toBe("idiot");
  });

  it("mot entier en plusieurs mots, et mot entier collé à d'autres lettres", () => {
    expect(blockedWordHit("Joyeux bon  noël", ["=bon noel"])).toBe("=bon noel");
    expect(blockedWordHit("bonbon noël", ["=bon noel"])).toBeNull();
    expect(blockedWordHit("deconnecte", ["=con"])).toBeNull();
  });

  it("liste de l'admin : entrées vides ignorées, entrée renvoyée telle quelle", () => {
    expect(parseBlockedWords(["", "  ", "=", "Abc", "=Mot entier"])).toEqual([
      { word: "Abc", whole: false, norm: "abc" },
      { word: "=Mot entier", whole: true, norm: "motentier" },
    ]);
    expect(blockedWordHit("rien", [])).toBeNull();
    expect(blockedWordHit("ABC", parseBlockedWords(["Abc"]))).toBe("Abc");
  });
});
