import { describe, expect, it } from "vitest";
import { parseSetting, SETTING_DEFAULTS, SETTING_SCHEMAS, type SettingKey } from "./defaults";
import { LEGACY_TECHNIQUES, NEW_TECHNIQUES } from "@/lib/battle/types";
import { collectionSettingsSchema } from "./collection-form";

const keys = Object.keys(SETTING_SCHEMAS) as SettingKey[];

describe("réglages de jeu", () => {
  it.each(keys)("la valeur par défaut de %s passe son schéma", (key) => {
    expect(SETTING_SCHEMAS[key].safeParse(SETTING_DEFAULTS[key]).success).toBe(true);
  });

  it("utilise la valeur stockée si elle est valide", () => {
    expect(parseSetting("economy.startingZeni", 800)).toBe(800);
  });

  it("fuseau du jeu : un fuseau connu passe, un inconnu retombe sur le défaut, même relu", () => {
    for (let i = 0; i < 2; i++) {
      expect(parseSetting("game.timeZone", "America/New_York")).toBe("America/New_York");
      expect(parseSetting("game.timeZone", "Mars/Olympus")).toBe("Europe/Paris");
    }
  });

  it("retombe sur la valeur par défaut si elle est absente ou invalide", () => {
    expect(parseSetting("economy.startingZeni", undefined)).toBe(500);
    expect(parseSetting("booster.maxStock", -3)).toBe(10);
    expect(parseSetting("ambassador.maxStock", undefined)).toBe(15);
    expect(parseSetting("ambassador.weeklyBoosterSlug", "Tout anime")).toBe("standard");
    expect(parseSetting("booster.intervalMinutes", "10")).toBe(10);
  });
});

describe("réglages du combat qui gagnent des champs avec le jeu", () => {
  const OLD_KEYWORDS = { poisonPct: 12, poisonTurns: 3, ripostePct: 40, lastWillHealPct: 25, revivePct: 30 };
  const OLD_TECHNIQUES = Object.fromEntries(LEGACY_TECHNIQUES.map((t) => [t, { cost: 4, value: 77 }]));

  it("une valeur enregistrée avant les nouveaux passifs garde les réglages de l'admin", () => {
    const parsed = parseSetting("battle.keywordValues", OLD_KEYWORDS);
    expect(parsed).toMatchObject(OLD_KEYWORDS);
    expect(parsed.lifestealPct).toBe(SETTING_DEFAULTS["battle.keywordValues"].lifestealPct);
    expect(parsed.channelOrbs).toBe(SETTING_DEFAULTS["battle.keywordValues"].channelOrbs);
  });

  it("une valeur enregistrée avant les nouvelles techniques garde les réglages de l'admin", () => {
    const parsed = parseSetting("battle.techniques", OLD_TECHNIQUES);
    for (const t of LEGACY_TECHNIQUES) expect(parsed[t]).toEqual({ cost: 4, value: 77 });
    for (const t of NEW_TECHNIQUES) expect(parsed[t]).toEqual(SETTING_DEFAULTS["battle.techniques"][t]);
  });

  it("une valeur complète n'est pas touchée", () => {
    const stored = { ...SETTING_DEFAULTS["battle.keywordValues"], armorPct: 33 };
    expect(parseSetting("battle.keywordValues", stored)).toEqual(stored);
  });

  it("un champ invalide fait toujours retomber sur les défauts, comme une valeur qui n'est pas un objet", () => {
    expect(parseSetting("battle.keywordValues", { ...OLD_KEYWORDS, poisonPct: 999 })).toEqual(SETTING_DEFAULTS["battle.keywordValues"]);
    for (const raw of [null, "x", 3, []]) expect(parseSetting("battle.techniques", raw)).toEqual(SETTING_DEFAULTS["battle.techniques"]);
  });

  it("les autres réglages ne sont pas complétés : un objet partiel reste invalide", () => {
    expect(parseSetting("battle.orbs", { start: 9 })).toEqual(SETTING_DEFAULTS["battle.orbs"]);
  });

  it("prix de l'atelier : une capacité ajoutée plus tard prend son prix par défaut sans effacer ceux de l'admin", () => {
    const defaults = SETTING_DEFAULTS["battle.abilityPrices"];
    const parsed = parseSetting("battle.abilityPrices", { keywords: { FLURRY: 9_999 }, techniques: { KONSHIN: 1_234 } });
    expect(parsed.keywords).toEqual({ ...defaults.keywords, FLURRY: 9_999 });
    expect(parsed.techniques).toEqual({ ...defaults.techniques, KONSHIN: 1_234 });
    // Un groupe absent reprend tous ses défauts
    expect(parseSetting("battle.abilityPrices", { keywords: { TAUNT: 50 } }).techniques).toEqual(defaults.techniques);
  });

  it("les défauts du combat suivent l'ordre de leur schéma : une sauvegarde de l'admin ne réécrit pas un réglage inchangé", () => {
    for (const key of Object.keys(SETTING_DEFAULTS).filter((k) => k.startsWith("battle.")) as SettingKey[]) {
      expect(JSON.stringify(SETTING_SCHEMAS[key].parse(SETTING_DEFAULTS[key])), key).toBe(JSON.stringify(SETTING_DEFAULTS[key]));
    }
  });

  it("prix de l'atelier : un prix nul ou invalide fait retomber sur les défauts", () => {
    const defaults = SETTING_DEFAULTS["battle.abilityPrices"];
    expect(parseSetting("battle.abilityPrices", { keywords: { FLURRY: 0 } })).toEqual(defaults);
    expect(parseSetting("battle.abilityPrices", { keywords: "x" })).toEqual(defaults);
    for (const raw of [null, 3, []]) expect(parseSetting("battle.abilityPrices", raw)).toEqual(defaults);
  });
});

describe("réglages des vitrines", () => {
  it("borne le nombre de vitrines par joueur", () => {
    expect(parseSetting("showcase.maxPerPlayer", 10)).toBe(10);
    for (const n of [0, 1.5, 21]) expect(SETTING_SCHEMAS["showcase.maxPerPlayer"].safeParse(n).success).toBe(false);
  });

  it("garde les thèmes réglés et refuse un statut inconnu", () => {
    const themes = { ...SETTING_DEFAULTS["showcase.themes"], eclat: { status: "AVAILABLE", condition: { type: "RARITY_OWNED", rarity: "VR", n: 1 } } };
    expect(parseSetting("showcase.themes", themes)).toEqual(themes);
    expect(parseSetting("showcase.themes", { eclat: { status: "OPEN", condition: { type: "ALWAYS" } } })).toEqual(SETTING_DEFAULTS["showcase.themes"]);
  });

  it("vitrine libre : coupée par défaut, trois formats, 20 cartes, 24 ornements, pleine à 6, texte de 32 signes pour les inscrits", () => {
    expect(SETTING_DEFAULTS["showcase.free.enabled"]).toBe(false);
    expect(SETTING_DEFAULTS["showcase.free.formats"]).toEqual(["3x4", "1x1", "16x9"]);
    expect(SETTING_DEFAULTS["showcase.free.maxCards"]).toBe(20);
    expect(SETTING_DEFAULTS["showcase.free.fullAt"]).toBe(6);
    expect(SETTING_DEFAULTS["showcase.free.maxOrnaments"]).toBe(24);
    expect(SETTING_DEFAULTS["showcase.free.text.enabled"]).toBe(true);
    expect(SETTING_DEFAULTS["showcase.free.text.maxLength"]).toBe(32);
    expect(SETTING_DEFAULTS["showcase.free.text.registeredOnly"]).toBe(true);
    expect(SETTING_DEFAULTS["showcase.free.blockedWords"]).toEqual([]);
    // Stickers sans images : « bientôt » ; styles dessinés par le code : disponibles
    expect(SETTING_DEFAULTS["showcase.free.ornaments"]["sticker-daruma"]).toBe("SOON");
    expect(SETTING_DEFAULTS["showcase.free.ornaments"]["washi-seigaiha"]).toBe("AVAILABLE");
  });

  it("vitrine libre : bornes des réglages", () => {
    expect(parseSetting("showcase.free.maxCards", 21)).toBe(20);
    expect(parseSetting("showcase.free.maxCards", 8)).toBe(8);
    expect(parseSetting("showcase.free.maxOrnaments", 0)).toBe(0);
    expect(parseSetting("showcase.free.maxOrnaments", 49)).toBe(24);
    expect(parseSetting("showcase.free.text.maxLength", 65)).toBe(32);
    expect(parseSetting("showcase.free.text.maxLength", 64)).toBe(64);
    expect(parseSetting("showcase.free.formats", ["16x9"])).toEqual(["16x9"]);
    for (const bad of [[], ["4x5"], ["3x4", "3x4"]]) expect(parseSetting("showcase.free.formats", bad)).toEqual(["3x4", "1x1", "16x9"]);
    expect(parseSetting("showcase.free.blockedWords", ["  =con ", "abc"])).toEqual(["=con", "abc"]);
    expect(parseSetting("showcase.free.blockedWords", ["", "abc"])).toEqual([]);
    expect(parseSetting("showcase.free.ornaments", { "washi-seigaiha": "HIDDEN", "ancien-style": "SOON" })).toEqual({ "washi-seigaiha": "HIDDEN", "ancien-style": "SOON" });
    expect(parseSetting("showcase.free.ornaments", { "washi-seigaiha": "OPEN" })).toEqual(SETTING_DEFAULTS["showcase.free.ornaments"]);
  });

  it("le formulaire Collection ne contient plus que le recyclage", () => {
    expect(collectionSettingsSchema.safeParse({ "collection.recycleValues": SETTING_DEFAULTS["collection.recycleValues"] }).success).toBe(true);
  });
});

describe("réglages du catalogue", () => {
  it("refuse des seuils de rareté qui ne sont pas croissants", () => {
    const bad = { mythic: 1000, legendary: 300, epic: 2500, rare: 5000, uncommon: 7500 };
    expect(parseSetting("catalog.rarityThresholds", bad)).toEqual(SETTING_DEFAULTS["catalog.rarityThresholds"]);
  });

  it("accepte une politique de rareté connue seulement", () => {
    expect(parseSetting("catalog.rarityPolicy", "LIVE")).toBe("LIVE");
    expect(parseSetting("catalog.rarityPolicy", "AUTRE")).toBe("FROZEN");
  });
});

describe("réglages des boosters", () => {
  const rates = SETTING_DEFAULTS["booster.rates"];

  it("refuse des parts négatives, décimales ou toutes nulles", () => {
    expect(parseSetting("booster.rates", { ...rates, MYTHIC: -1 })).toEqual(rates);
    expect(parseSetting("booster.rates", { ...rates, EPIC: 1.5 })).toEqual(rates);
    const zero = { COMMON: 0, UNCOMMON: 0, RARE: 0, EPIC: 0, LEGENDARY: 0, MYTHIC: 0 };
    expect(parseSetting("booster.rates", zero)).toEqual(rates);
  });

  it("accepte des parts valides", () => {
    const custom = { ...rates, MYTHIC: 50 };
    expect(parseSetting("booster.rates", custom)).toEqual(custom);
  });

  it("borne les emplacements entre 1 et 10 raretés connues", () => {
    const floors = SETTING_DEFAULTS["booster.slotFloors"];
    expect(parseSetting("booster.slotFloors", [])).toEqual(floors);
    expect(parseSetting("booster.slotFloors", Array(11).fill("COMMON"))).toEqual(floors);
    expect(parseSetting("booster.slotFloors", ["COMMON", "SHINY"])).toEqual(["COMMON", "SHINY"]);
    expect(parseSetting("booster.slotFloors", ["COMMON", "bad key"])).toEqual(floors);
    expect(parseSetting("booster.slotFloors", ["RARE"])).toEqual(["RARE"]);
  });

  it("accepte 0 pour désactiver le doré et le divin", () => {
    expect(parseSetting("booster.goldenEvery", 0)).toBe(0);
    expect(parseSetting("booster.divineOdds", 0)).toBe(0);
    expect(parseSetting("booster.pityThreshold", 0)).toBe(250);
  });
});
