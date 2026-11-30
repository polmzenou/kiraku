// Vitrine libre : valeurs de rendu de la toile (scène, « Voir en grand », vignette, compositeur), sans React ni base.
// Un nœud se place par son centre : left/top = centre en % de la toile, width = largeur en % de sa largeur, rotation
// en degrés autour du centre, z-index = plan (partagé entre cartes et ornements). La hauteur suit le format de la carte
// (5:7) ou du style de l'ornement (aspect-ratio), donc celui de la toile : la géométrie reste celle du compositeur.
import { BASIS, FORMAT_DEFS, type FreeFormat } from "./formats";
import { MOUNTS, type MountId, type OrnamentFont, type TextStyle } from "./ornaments";

/**
 * Cartes vivantes au plus (illustration spectrale en WebGL, reflets animés) dans une vitrine libre : les plus
 * grandes. Les autres sont figées (`still`) : le navigateur limite les contextes WebGL (lib/fx/gl-budget.ts).
 */
export const FREE_LIVE_CARDS = 2;

/** Carte vivante : parmi les FREE_LIVE_CARDS plus grandes (position = rang d'importance, 1 = la plus grande). */
export function isLiveCard(position: number): boolean {
  return position >= 1 && position <= FREE_LIVE_CARDS;
}

/** Format de la toile pour `aspect-ratio`. */
export function canvasRatio(format: FreeFormat): string {
  const def = FORMAT_DEFS[format];
  return `${def.w} / ${def.h}`;
}

/** Points de base en pourcentage (2 décimales au plus). */
export function pbToPercent(pb: number): string {
  return `${Math.round(pb) / (BASIS / 100)}%`;
}

/** Variables CSS d'un nœud placé (showcase.css : .vt-fnode, .vt-forn). */
export type NodeVars = { "--x": string; "--y": string; "--w": string; "--rot": string; "--z": number };

export function nodeVars(node: { x: number; y: number; w: number; rot: number; z: number }): NodeVars {
  return { "--x": pbToPercent(node.x), "--y": pbToPercent(node.y), "--w": pbToPercent(node.w), "--rot": `${Math.round(node.rot)}deg`, "--z": node.z };
}

/** Marges de la monture autour de la carte, en fraction de sa largeur (free-mounts.css : --m-t, --m-r, --m-b, --m-l). */
export function mountVars(mount: MountId): { "--m-t": number; "--m-r": number; "--m-b": number; "--m-l": number } {
  const m = MOUNTS[mount];
  return { "--m-t": m.t, "--m-r": m.r, "--m-b": m.b, "--m-l": m.l };
}

// --- Étiquettes de texte ---

/**
 * Avance d'un caractère, en em, par classe et par police : mesurée sur les polices du site (Dela Gothic One, Shippori
 * Mincho B1 800, Zen Kaku Gothic New 500 et 700), arrondie vers le haut. Étroits : i, l, ponctuation, espace ; larges :
 * M, W ; puis capitales, chiffres, et le reste (minuscules, accents, signes).
 */
const CHAR_EM: Record<OrnamentFont, { narrow: number; wide: number; upper: number; digit: number; other: number }> = {
  dela: { narrow: 0.36, wide: 1.1, upper: 0.92, digit: 0.84, other: 0.7 },
  shippori: { narrow: 0.34, wide: 1.04, upper: 0.79, digit: 0.66, other: 0.6 },
  "zen-500": { narrow: 0.27, wide: 0.83, upper: 0.65, digit: 0.49, other: 0.53 },
  "zen-700": { narrow: 0.27, wide: 0.83, upper: 0.65, digit: 0.49, other: 0.53 },
};
const NARROW = new Set([..." .,:;!'’|ilIjft()[]-"]);
const WIDE = new Set([..."MWmw@%&ÆŒæœ"]);
/** Marge de sécurité sur la largeur estimée : une étiquette trop large serait coupée. */
const WIDTH_SAFETY = 1.05;

/** Largeur estimée d'un texte sur une ligne, en em. */
export function labelWidthEm(font: OrnamentFont, text: string): number {
  const em = CHAR_EM[font];
  let width = 0;
  for (const ch of text) {
    if (NARROW.has(ch)) width += em.narrow;
    else if (WIDE.has(ch)) width += em.wide;
    else if (ch >= "0" && ch <= "9") width += em.digit;
    else if (ch !== ch.toLowerCase()) width += em.upper;
    else width += em.other;
  }
  return width * WIDTH_SAFETY;
}

/** Marge intérieure de chaque support, de chaque côté, en % de la largeur de l'étiquette (ruban : ses pointes). */
const BACKING_PAD: Record<TextStyle["backing"], number> = { none: 2, washi: 7, lacquer: 7, ribbon: 13 };
/** Hauteur de la ligne au plus, en part de la hauteur de l'étiquette. */
const BACKING_LINE: Record<TextStyle["backing"], number> = { none: 0.74, washi: 0.56, lacquer: 0.56, ribbon: 0.54 };

/**
 * Étiquette sur une seule ligne : taille des lettres en % de la largeur de l'étiquette (unités cqw de son conteneur),
 * la plus grande que sa hauteur permet, réduite pour qu'un texte long tienne en largeur ; et sa marge intérieure.
 * Même calcul pour l'image de partage : la taille suit la largeur de l'étiquette, jamais l'écran.
 */
export function labelFit(style: Pick<TextStyle, "font" | "backing" | "ratio">, text: string): { fontSize: number; padX: number } {
  const padX = BACKING_PAD[style.backing];
  const byHeight = (100 / style.ratio) * BACKING_LINE[style.backing];
  const byWidth = (100 - 2 * padX) / Math.max(CHAR_EM[style.font].other, labelWidthEm(style.font, text));
  // Arrondi vers le bas : jamais plus large que la place
  return { fontSize: Math.floor(Math.min(byHeight, byWidth) * 100) / 100, padX };
}
