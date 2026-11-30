import { ornamentStyle, type OrnamentsSetting } from "@/lib/showcase/free/ornaments";
import type { SettingKey } from "./defaults";
import { changedSettingKeys, settingsSchemaFor, type SettingsOf } from "./form";

// Réglages de la vitrine libre (étape 19), formulaire « Vitrine libre » de /admin/vitrines : interrupteur, formats de
// la toile, plafonds, vitrine « pleine », étiquettes de texte (ouvertes, longueur, comptes inscrits, mots bloqués) et
// statut de chaque style d'ornement, comme les thèmes.

export const SHOWCASE_FREE_SETTING_KEYS = [
  "showcase.free.enabled",
  "showcase.free.formats",
  "showcase.free.maxCards",
  "showcase.free.fullAt",
  "showcase.free.maxOrnaments",
  "showcase.free.text.enabled",
  "showcase.free.text.maxLength",
  "showcase.free.text.registeredOnly",
  "showcase.free.blockedWords",
  "showcase.free.ornaments",
] as const satisfies readonly SettingKey[];

export type ShowcaseFreeSettingKey = (typeof SHOWCASE_FREE_SETTING_KEYS)[number];
export type ShowcaseFreeSettings = SettingsOf<ShowcaseFreeSettingKey>;

/** Une vitrine « pleine » doit pouvoir l'être : jamais plus de cartes que le plafond. */
export const showcaseFreeSettingsSchema = settingsSchemaFor(SHOWCASE_FREE_SETTING_KEYS).refine(
  (s) => s["showcase.free.fullAt"] <= s["showcase.free.maxCards"],
  { message: "Une vitrine pleine ne peut pas compter plus de cartes que le plafond" },
);

export function changedShowcaseFreeKeys(before: ShowcaseFreeSettings, after: ShowcaseFreeSettings): ShowcaseFreeSettingKey[] {
  return changedSettingKeys(SHOWCASE_FREE_SETTING_KEYS, before, after);
}

/**
 * Statuts tels qu'enregistrés : un style dont le code n'a pas encore les images (`ready: false`) n'est jamais
 * « disponible », il reste « bientôt » (comme Sans décor reste toujours disponible pour les thèmes). Un style inconnu
 * du code (retiré depuis) garde son statut, sans effet.
 */
export function normalizeOrnamentStatuses(setting: OrnamentsSetting): OrnamentsSetting {
  return Object.fromEntries(
    Object.entries(setting).map(([id, status]) => {
      const style = ornamentStyle(id);
      return [id, status === "AVAILABLE" && style !== undefined && !style.ready ? "SOON" : status];
    }),
  );
}

/** Mots bloqués sans doublon (même mot à la casse près), dans l'ordre de saisie. */
export function uniqueBlockedWords(words: readonly string[]): string[] {
  const seen = new Set<string>();
  return words.flatMap((raw) => {
    const word = raw.trim();
    const key = word.toLowerCase();
    if (!word || seen.has(key)) return [];
    seen.add(key);
    return [word];
  });
}

/** Zone de saisie des mots bloqués (un par ligne) vers la liste du réglage : lignes vides et doublons écartés. */
export function blockedWordsFromText(text: string): string[] {
  return uniqueBlockedWords(text.split(/\r?\n/));
}

export function blockedWordsToText(words: readonly string[]): string {
  return words.join("\n");
}
