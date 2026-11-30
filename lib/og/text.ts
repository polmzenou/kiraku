// Texte des images de partage (Satori, next/og) : seulement les caractères des polices de server/og/fonts, les
// sous-ensembles latins de scripts/og-fonts.mts. Un caractère absent ferait charger par next/og une police de Google
// Fonts (ou un emoji) au moment du rendu : une requête réseau et de la mémoire pour chaque image. Les lettres
// accentuées absentes perdent leur accent (ō → o), les autres caractères deviennent des espaces.

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i));

/** Caractères tracés par les polices latines des images de partage (même liste que scripts/og-fonts.mts). */
export const OG_TEXT_CHARSET: ReadonlySet<string> = new Set([...range(0x20, 0x7e), ...range(0xa0, 0xff), ..."ŒœŸ’‘“”«»–—…·€ "]);

/** Texte prêt pour une image de partage : caractères couverts seulement, espaces resserrés ; vide s'il ne reste rien. */
export function ogText(raw: string): string {
  let out = "";
  for (const ch of raw.normalize("NFC")) {
    if (OG_TEXT_CHARSET.has(ch)) {
      out += ch;
      continue;
    }
    // Lettre accentuée hors des polices : sa lettre de base, si elle y est
    const base = ch.normalize("NFD").replace(/\p{M}+/gu, "");
    out += base !== "" && base !== ch && [...base].every((c) => OG_TEXT_CHARSET.has(c)) ? base : " ";
  }
  return out.replace(/\s+/g, " ").trim();
}
