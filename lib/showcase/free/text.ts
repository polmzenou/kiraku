// Vitrine libre : texte des étiquettes saisi par les joueurs (visible de tous, affiché tel quel par React, jamais
// en HTML). Une ligne, espaces resserrés, jeu de caractères latin couvert par les polices du site et de l'image de
// partage (sous-ensembles de app/fonts et server/og/fonts : U+0020–007E, U+00A0–00FF, Œ œ Ÿ ’ – — … · €). Les
// guillemets anglais, absents de Dela Gothic One, deviennent leurs équivalents. La liste de mots bloqués (réglage
// showcase.free.blockedWords) se compare sur une forme normalisée : sans accents, en minuscules, chiffres déguisés
// en lettres, répétitions et séparateurs retirés.
import { cleanPlainText } from "@/lib/text/plain";

/** Longueur maximale d'une étiquette en base (ShowcaseOrnament.text, VARCHAR(64)) : plafond du réglage. */
export const ORNAMENT_TEXT_MAX = 64;

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i));

/** Caractères qu'une étiquette peut contenir (sans le trait d'union conditionnel U+00AD, invisible). */
export const ORNAMENT_TEXT_CHARSET: ReadonlySet<string> = new Set([
  ...range(0x20, 0x7e),
  ...range(0xa1, 0xff).filter((c) => c !== "­"),
  ..."ŒœŸ’–—…·€",
]);

/** Équivalents des signes que les polices n'ont pas. */
const SUBSTITUTES: Record<string, string> = { " ": " ", " ": " ", "‘": "’", "“": '"', "”": '"', "„": '"', "‚": ",", "′": "'", "″": '"' };

export type CleanTextError = "EMPTY" | "TOO_LONG" | "CHARSET";
export type CleanTextResult = { ok: true; text: string } | { ok: false; error: CleanTextError; chars?: string[] };

/** Longueur en caractères (points de code), comme VARCHAR en base. */
export function textLength(text: string): number {
  return [...text].length;
}

/**
 * Étiquette prête à enregistrer : contrôles et marques d'orientation retirés (cleanPlainText), forme composée (NFC),
 * une seule ligne aux espaces resserrés, signes absents des polices remplacés. Erreur si elle est vide, trop longue
 * ou contient un caractère que les polices ne tracent pas (`chars` : lesquels, sans doublon).
 */
export function cleanOrnamentText(raw: string, maxLength: number): CleanTextResult {
  const text = [...cleanPlainText(raw).normalize("NFC")]
    .map((c) => SUBSTITUTES[c] ?? c)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length === 0) return { ok: false, error: "EMPTY" };
  const bad = [...new Set([...text].filter((c) => !ORNAMENT_TEXT_CHARSET.has(c)))];
  if (bad.length > 0) return { ok: false, error: "CHARSET", chars: bad };
  if (textLength(text) > maxLength) return { ok: false, error: "TOO_LONG" };
  return { ok: true, text };
}

// --- Mots bloqués ---

/** Lettres que les polices dessinent liées. */
const LIGATURES: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe" };
/** Chiffres qui déguisent une lettre. « 1 » se lit i ou l : les deux lectures sont essayées. */
const DIGITS: Record<string, string> = { "0": "o", "3": "e", "4": "a", "5": "s", "6": "g", "7": "t", "8": "b", "9": "g" };
/** Symboles qui déguisent une lettre ; ils servent aussi de ponctuation (« pute ! ») : les deux lectures sont essayées. */
const SYMBOLS: Record<string, string> = { "@": "a", $: "s", "€": "e", "!": "i", "|": "i", "+": "t", "£": "l", "¥": "y" };

/** Lecture d'une étiquette : chiffre 1 en i ou en l, symboles en lettres ou en séparateurs. */
export type MatchReading = { one: "i" | "l"; symbols: boolean };
const READINGS: readonly MatchReading[] = [
  { one: "i", symbols: true },
  { one: "l", symbols: true },
  { one: "i", symbols: false },
  { one: "l", symbols: false },
];

/** Lettres de base, minuscules, sans accents ; ce qui n'est pas une lettre devient un séparateur. */
function letters(text: string, reading: MatchReading): string {
  return [...text.toLowerCase().normalize("NFKD")]
    .map((c) => (c === "1" ? reading.one : (LIGATURES[c] ?? DIGITS[c] ?? (reading.symbols ? SYMBOLS[c] : undefined) ?? c)))
    .join("")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z]+/g, " ");
}

/** Lettres répétées réduites à une seule (« baaad » → « bad »). */
const squeeze = (s: string) => s.replace(/([a-z])\1+/g, "$1");

/**
 * Forme de comparaison : minuscules sans accents, chiffres et symboles déguisés en lettres (0 → o, 3 → e, 4 → a,
 * @ → a…), séparateurs retirés, répétitions réduites. « C0-NNN.a » → « cona ».
 */
export function normalizeForMatch(text: string, reading: MatchReading = READINGS[0]): string {
  return squeeze(letters(text, reading).replace(/ /g, ""));
}

/**
 * Mots de la forme de comparaison : séparés aux séparateurs, et les lettres isolées qui se suivent recollées
 * (« p u t e » → « pute ») pour qu'on ne contourne pas un mot entier en l'espaçant.
 */
function tokens(text: string, reading: MatchReading): string[] {
  const raw = letters(text, reading).split(" ").filter(Boolean);
  const out: string[] = [];
  let run = "";
  for (const t of raw) {
    if (t.length === 1) {
      run += t;
      continue;
    }
    if (run) out.push(run);
    run = "";
    out.push(t);
  }
  if (run) out.push(run);
  return out;
}

/** Mots et suites de mots voisins recollés, sous leur forme de comparaison (pour un mot bloqué en plusieurs mots). */
function wordForms(text: string, reading: MatchReading): Set<string> {
  const list = tokens(text, reading);
  const out = new Set<string>();
  for (let i = 0; i < list.length; i++) {
    let joined = "";
    for (let j = i; j < list.length; j++) {
      joined += list[j];
      out.add(squeeze(joined));
    }
  }
  return out;
}

export type BlockedWord = { word: string; whole: boolean; norm: string };

/**
 * Liste de l'admin prête à comparer : un mot préfixé par « = » ne bloque que le mot entier (« =con » laisse passer
 * « économie » et « dragon ») ; sans préfixe, toute étiquette qui le contient. Les entrées vides sont ignorées.
 */
export function parseBlockedWords(words: readonly string[]): BlockedWord[] {
  return words.flatMap((raw) => {
    const word = raw.trim();
    const whole = word.startsWith("=");
    const norm = normalizeForMatch(whole ? word.slice(1) : word);
    return norm ? [{ word, whole, norm }] : [];
  });
}

/** Premier mot bloqué que contient l'étiquette (l'entrée de l'admin, telle quelle), sinon null. */
export function blockedWordHit(text: string, words: readonly string[] | readonly BlockedWord[]): string | null {
  const list: BlockedWord[] = words.length > 0 && typeof words[0] === "string" ? parseBlockedWords(words as readonly string[]) : (words as BlockedWord[]);
  if (list.length === 0) return null;
  for (const reading of READINGS) {
    const joined = normalizeForMatch(text, reading);
    const parts = wordForms(text, reading);
    for (const w of list) {
      if (w.whole ? parts.has(w.norm) : joined.includes(w.norm)) return w.word;
    }
  }
  return null;
}
