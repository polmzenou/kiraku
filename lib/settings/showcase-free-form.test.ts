import { describe, expect, it } from "vitest";
import { ORNAMENT_STYLES } from "@/lib/showcase/free/ornaments";
import { SETTING_DEFAULTS } from "./defaults";
import {
  blockedWordsFromText,
  blockedWordsToText,
  changedShowcaseFreeKeys,
  normalizeOrnamentStatuses,
  SHOWCASE_FREE_SETTING_KEYS,
  showcaseFreeSettingsSchema,
  uniqueBlockedWords,
  type ShowcaseFreeSettings,
} from "./showcase-free-form";

const defaults = Object.fromEntries(SHOWCASE_FREE_SETTING_KEYS.map((k) => [k, SETTING_DEFAULTS[k]])) as ShowcaseFreeSettings;

describe("formulaire de la vitrine libre", () => {
  it("couvre tous les réglages showcase.free.* et accepte leurs valeurs par défaut", () => {
    const all = Object.keys(SETTING_DEFAULTS).filter((k) => k.startsWith("showcase.free."));
    expect([...SHOWCASE_FREE_SETTING_KEYS].sort()).toEqual(all.sort());
    expect(showcaseFreeSettingsSchema.safeParse(defaults).success).toBe(true);
  });

  it("refuse une vitrine « pleine » au-delà du plafond de cartes, aucun format, un statut inconnu", () => {
    expect(showcaseFreeSettingsSchema.safeParse({ ...defaults, "showcase.free.maxCards": 5, "showcase.free.fullAt": 6 }).success).toBe(false);
    expect(showcaseFreeSettingsSchema.safeParse({ ...defaults, "showcase.free.maxCards": 6, "showcase.free.fullAt": 6 }).success).toBe(true);
    expect(showcaseFreeSettingsSchema.safeParse({ ...defaults, "showcase.free.formats": [] }).success).toBe(false);
    expect(showcaseFreeSettingsSchema.safeParse({ ...defaults, "showcase.free.ornaments": { "text-dela-shu": "LATER" } }).success).toBe(false);
    expect(showcaseFreeSettingsSchema.safeParse({ ...defaults, "showcase.free.blockedWords": ["a".repeat(65)] }).success).toBe(false);
  });

  it("ne relit que les réglages modifiés", () => {
    expect(changedShowcaseFreeKeys(defaults, { ...defaults })).toEqual([]);
    const ornaments = { ...defaults["showcase.free.ornaments"], "washi-sakura": "HIDDEN" as const };
    expect(changedShowcaseFreeKeys(defaults, { ...defaults, "showcase.free.enabled": true, "showcase.free.ornaments": ornaments })).toEqual([
      "showcase.free.enabled",
      "showcase.free.ornaments",
    ]);
  });

  it("garde « bientôt » un style sans ses images, laisse les autres tels quels", () => {
    const sticker = ORNAMENT_STYLES.find((s) => !s.ready)!;
    const ready = ORNAMENT_STYLES.find((s) => s.ready)!;
    expect(
      normalizeOrnamentStatuses({ [sticker.id]: "AVAILABLE", [ready.id]: "HIDDEN", "style-retire": "AVAILABLE" }),
    ).toEqual({ [sticker.id]: "SOON", [ready.id]: "HIDDEN", "style-retire": "AVAILABLE" });
    expect(normalizeOrnamentStatuses({ [sticker.id]: "HIDDEN" })).toEqual({ [sticker.id]: "HIDDEN" });
    // Les valeurs par défaut sont déjà normalisées
    expect(normalizeOrnamentStatuses(defaults["showcase.free.ornaments"])).toEqual(defaults["showcase.free.ornaments"]);
  });

  it("lit les mots bloqués ligne par ligne, sans vide ni doublon", () => {
    expect(blockedWordsFromText("  idiot \n\n=con\r\nIDIOT\n  \nnul")).toEqual(["idiot", "=con", "nul"]);
    expect(blockedWordsFromText("")).toEqual([]);
    expect(uniqueBlockedWords(["a", " a ", "B", "b"])).toEqual(["a", "B"]);
    expect(blockedWordsFromText(blockedWordsToText(["idiot", "=con"]))).toEqual(["idiot", "=con"]);
  });
});
