// Vitrine libre : formats de la toile (registre extensible, sans Zod : importé côté client).
// Géométrie en points de base (pb) de 0 à 10 000 de la toile, sur chaque axe : x en pb de sa largeur, y en pb
// de sa hauteur. Une carte est décrite par son centre et sa largeur ; sa hauteur se déduit du format 5:7 de la
// carte et du rapport de la toile. Ajouter un format (ex. 4x5) : une entrée ici, rien en base (CHECK par motif).

/** Points de base de la toile sur chaque axe. */
export const BASIS = 10_000;

/** Hauteur d'une carte sur sa largeur (fuda 5:7). */
export const CARD_RATIO = 7 / 5;

export const FREE_FORMATS = ["3x4", "1x1", "16x9"] as const;
export type FreeFormat = (typeof FREE_FORMATS)[number];

export const DEFAULT_FREE_FORMAT: FreeFormat = "3x4";

export type FormatDef = {
  /** Proportions de la toile (largeur, hauteur). */
  w: number;
  h: number;
  /** Orientation : les modèles de grille prennent les zones mobiles en portrait et carré, celles du bureau en paysage. */
  orientation: "portrait" | "square" | "landscape";
  /** Largeur d'une carte : minimale, par défaut (carte ajoutée), en pb de la largeur de la toile. */
  minCardW: number;
  defaultCardW: number;
};

export const FORMAT_DEFS: Record<FreeFormat, FormatDef> = {
  "3x4": { w: 3, h: 4, orientation: "portrait", minCardW: 600, defaultCardW: 2600 },
  "1x1": { w: 1, h: 1, orientation: "square", minCardW: 600, defaultCardW: 2200 },
  "16x9": { w: 16, h: 9, orientation: "landscape", minCardW: 600, defaultCardW: 1400 },
};

export function isFreeFormat(value: unknown): value is FreeFormat {
  return typeof value === "string" && (FREE_FORMATS as readonly string[]).includes(value);
}

/** Largeur sur hauteur de la toile. */
export function formatRatio(format: FreeFormat): number {
  const def = FORMAT_DEFS[format];
  return def.w / def.h;
}

/**
 * Taille de la toile en unités isotropes : l'unité est le point de base de la largeur, la même sur les deux axes
 * (une rotation y reste une rotation). Largeur BASIS, hauteur BASIS / rapport.
 */
export function canvasIso(format: FreeFormat): { w: number; h: number } {
  return { w: BASIS, h: BASIS / formatRatio(format) };
}

/** Hauteur d'une carte de largeur `w`, en pb de la hauteur de la toile. */
export function cardHeightPb(w: number, format: FreeFormat): number {
  return w * CARD_RATIO * formatRatio(format);
}

/** Largeur maximale d'une carte : sa hauteur ne dépasse pas celle de la toile, ni sa largeur celle de la toile. */
export function maxCardWidth(format: FreeFormat): number {
  return Math.min(BASIS, Math.floor(BASIS / (CARD_RATIO * formatRatio(format))));
}

export function minCardWidth(format: FreeFormat): number {
  return FORMAT_DEFS[format].minCardW;
}

export function defaultCardWidth(format: FreeFormat): number {
  return Math.min(maxCardWidth(format), FORMAT_DEFS[format].defaultCardW);
}

/** Largeur ramenée aux bornes du format, entière. */
export function clampCardWidth(w: number, format: FreeFormat): number {
  return Math.round(Math.min(maxCardWidth(format), Math.max(minCardWidth(format), w)));
}

// --- Taille de rendu d'une carte ---

/**
 * Scènes de référence (px) : téléphone de 375 px (PageShell px-4, scène 3:4, marges de la scène avec décor) et
 * ordinateur (colonne de 1 200 px, scène 16:9). La toile tient dans l'intérieur de la scène, centrée.
 */
export const REFERENCE_STAGES = {
  phone: { width: 343, aspect: 3 / 4, padX: 14, padY: 18, viewport: 375 },
  desktop: { width: 1168, aspect: 16 / 9, padX: 28, padY: 28, viewport: 1200 },
} as const;
export type ReferenceDevice = keyof typeof REFERENCE_STAGES;

/** Taille (px) de la toile dans la scène de référence. */
export function referenceCanvas(format: FreeFormat, device: ReferenceDevice): { width: number; height: number } {
  const stage = REFERENCE_STAGES[device];
  const innerW = stage.width - 2 * stage.padX;
  const innerH = stage.width / stage.aspect - 2 * stage.padY;
  const ratio = formatRatio(format);
  const width = Math.min(innerW, innerH * ratio);
  return { width, height: width / ratio };
}

/** Largeur (px) d'une carte de largeur `w` sur la toile de référence. */
export function referenceCardPx(w: number, format: FreeFormat, device: ReferenceDevice): number {
  return (w / BASIS) * referenceCanvas(format, device).width;
}

/** Paliers de la face d'une fuda (container queries de components/fuda/FudaFace.css). */
export const FUDA_TIERS = { silhouetteMax: 79, band: 140, detail: 220 } as const;

export type FudaSize = "sm" | "md" | "lg";

/**
 * Taille de la fuda (cadre et papier de components/fuda/Fuda.tsx) et attribut `sizes` de son image, d'après sa
 * largeur sur les toiles de référence : grande quand elle montre le détail sur ordinateur et au moins le bandeau
 * sur téléphone, moyenne quand elle montre le bandeau sur ordinateur sans être une silhouette sur téléphone,
 * petite sinon. Le contenu de la face suit de toute façon la largeur réelle.
 */
export function freeCardSizing(w: number, format: FreeFormat): { size: FudaSize; sizes: string } {
  const phone = referenceCardPx(w, format, "phone");
  const desktop = referenceCardPx(w, format, "desktop");
  const size: FudaSize =
    desktop >= FUDA_TIERS.detail && phone >= FUDA_TIERS.band ? "lg" : desktop >= FUDA_TIERS.band && phone > FUDA_TIERS.silhouetteMax ? "md" : "sm";
  const vw = Math.max(1, Math.round((phone / REFERENCE_STAGES.phone.viewport) * 100));
  return { size, sizes: `(min-width: 768px) ${Math.max(1, Math.round(desktop))}px, ${vw}vw` };
}
