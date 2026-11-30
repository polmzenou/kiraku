// Vitrine libre : registre des ornements (textes, sceaux, rubans washi, stickers) et des montures de cartes. Sans
// Zod : importé côté client. Ce que le code sait dessiner est ici ; ce que l'admin propose aux joueurs (disponible,
// bientôt, masqué) se règle style par style (réglage showcase.free.ornaments). Un style `ready: false` n'a pas
// encore ses images : il reste « bientôt », quel que soit le réglage.
import { canvasIso, type FreeFormat } from "./formats";
import { THEME_STATUSES, type ShowcaseThemeId, type ThemeStatus } from "../theme-registry";

export const ORNAMENT_KINDS = ["TEXT", "SEAL", "WASHI", "STICKER"] as const;
export type OrnamentKind = (typeof ORNAMENT_KINDS)[number];

export function isOrnamentKind(value: unknown): value is OrnamentKind {
  return typeof value === "string" && (ORNAMENT_KINDS as readonly string[]).includes(value);
}

/** Genres qui portent un texte : une étiquette saisie, ou le kanji d'un sceau. */
export const KIND_HAS_TEXT: Record<OrnamentKind, boolean> = { TEXT: true, SEAL: true, WASHI: false, STICKER: false };

/** Identifiant d'un style, d'une monture : comme les thèmes (colonne VARCHAR(32)). */
export const STYLE_ID_PATTERN = /^[a-z0-9-]{1,32}$/;

/** Couleurs de la direction artistique, en Yoru et en Washi (image de partage : Yoru). */
export const ORNAMENT_TONES = {
  shu: { yoru: "#E0533F", washi: "#C8372D" },
  ai: { yoru: "#7FA3D1", washi: "#1E3557" },
  kin: { yoru: "#D9B556", washi: "#B08A2E" },
  hisui: { yoru: "#5BBF8B", washi: "#25673F" },
  sumi: { yoru: "#1F1B17", washi: "#1F1B17" },
  washi: { yoru: "#F1E9DA", washi: "#F3ECDF" },
} as const;
export type OrnamentTone = keyof typeof ORNAMENT_TONES;

/** Polices du site seulement (et de l'image de partage, server/og/fonts) : famille et graisse. */
export const ORNAMENT_FONTS = {
  dela: { family: "Dela Gothic One", weight: 400 },
  shippori: { family: "Shippori Mincho B1", weight: 800 },
  "zen-500": { family: "Zen Kaku Gothic New", weight: 500 },
  "zen-700": { family: "Zen Kaku Gothic New", weight: 700 },
} as const;
export type OrnamentFont = keyof typeof ORNAMENT_FONTS;

type StyleBase = {
  id: string;
  /** Largeur sur hauteur de la boîte de l'ornement. */
  ratio: number;
  /** Largeur : minimale, maximale et par défaut, en pb de la largeur de la toile. */
  minW: number;
  maxW: number;
  defaultW: number;
  /** Dessiné par le code (CSS, SVG, police) ou ses images existent. */
  ready: boolean;
};

export type TextStyle = StyleBase & {
  kind: "TEXT";
  font: OrnamentFont;
  tone: OrnamentTone;
  /** Support de l'étiquette : aucun (lettres seules, ombrées), papier washi, laque, ruban. */
  backing: "none" | "washi" | "lacquer" | "ribbon";
};

export type SealStyle = StyleBase & { kind: "SEAL"; shape: "round" | "square" | "oval"; tone: OrnamentTone };

export const WASHI_PATTERNS = ["asanoha", "seigaiha", "shippo", "ichimatsu", "yagasuri", "kikko", "uroko", "sakura"] as const;
export type WashiPattern = (typeof WASHI_PATTERNS)[number];

export type WashiStyle = StyleBase & { kind: "WASHI"; pattern: WashiPattern; tone: OrnamentTone };

export type StickerStyle = StyleBase & {
  kind: "STICKER";
  /** Images versionnées de public/vitrines/ornaments/sticker/ : WebP pour le site, PNG pour l'image de partage. */
  assets: { web: string; og: string };
};

export type OrnamentStyle = TextStyle | SealStyle | WashiStyle | StickerStyle;

const text = (id: string, font: OrnamentFont, tone: OrnamentTone, backing: TextStyle["backing"]): TextStyle => ({
  id,
  kind: "TEXT",
  font,
  tone,
  backing,
  ratio: 5,
  minW: 1200,
  maxW: 9000,
  defaultW: 4200,
  ready: true,
});

const seal = (id: string, shape: SealStyle["shape"], tone: OrnamentTone): SealStyle => ({
  id,
  kind: "SEAL",
  shape,
  tone,
  ratio: shape === "oval" ? 0.75 : 1,
  minW: 500,
  maxW: 3200,
  defaultW: 1100,
  ready: true,
});

const washi = (pattern: WashiPattern, tone: OrnamentTone): WashiStyle => ({
  id: `washi-${pattern}`,
  kind: "WASHI",
  pattern,
  tone,
  ratio: 4,
  minW: 800,
  maxW: 7000,
  defaultW: 2400,
  ready: true,
});

/** Version des images de stickers : à relever quand une image change (cache d'une semaine). */
const STICKER_VERSION = 1;

const sticker = (motif: string): StickerStyle => ({
  id: `sticker-${motif}`,
  kind: "STICKER",
  ratio: 1,
  minW: 600,
  maxW: 4000,
  defaultW: 1600,
  // Images pas encore générées : « bientôt » (mise en service : deploy/README.md, « Stickers (plus tard) »)
  ready: false,
  assets: {
    web: `/vitrines/ornaments/sticker/${motif}-v${STICKER_VERSION}.webp`,
    og: `/vitrines/ornaments/sticker/${motif}-v${STICKER_VERSION}.png`,
  },
});

export const ORNAMENT_STYLES: readonly OrnamentStyle[] = [
  // Étiquettes de texte : titres en Dela, mincho sur washi ou laque, gothique sur ruban ou sur washi. Une famille
  // (police et support, TEXT_FAMILIES) a une couleur par style.
  text("text-dela-shu", "dela", "shu", "none"),
  text("text-dela-kin", "dela", "kin", "none"),
  text("text-dela-ai", "dela", "ai", "none"),
  text("text-dela-hisui", "dela", "hisui", "none"),
  text("text-mincho-washi", "shippori", "sumi", "washi"),
  text("text-mincho-shu", "shippori", "shu", "washi"),
  text("text-mincho-urushi", "shippori", "kin", "lacquer"),
  text("text-zen-ribbon", "zen-700", "washi", "ribbon"),
  text("text-zen-ai", "zen-500", "ai", "washi"),
  text("text-zen-sumi", "zen-500", "sumi", "washi"),
  text("text-zen-hisui", "zen-500", "hisui", "washi"),
  // Sceaux : rond, carré, ovale ; vermillon, or ou encre
  seal("seal-maru-shu", "round", "shu"),
  seal("seal-kaku-shu", "square", "shu"),
  seal("seal-daen-shu", "oval", "shu"),
  seal("seal-maru-kin", "round", "kin"),
  seal("seal-kaku-sumi", "square", "sumi"),
  // Rubans washi : huit motifs traditionnels dessinés en SVG
  washi("asanoha", "shu"),
  washi("seigaiha", "ai"),
  washi("shippo", "kin"),
  washi("ichimatsu", "sumi"),
  washi("yagasuri", "ai"),
  washi("kikko", "hisui"),
  washi("uroko", "kin"),
  washi("sakura", "shu"),
  // Stickers : motifs originaux, images à générer
  sticker("daruma"),
  sticker("koi"),
  sticker("orizuru"),
  sticker("chochin"),
  sticker("kitsune"),
  sticker("fuji"),
  sticker("uchiwa"),
  sticker("hanabi"),
  sticker("omamori"),
  sticker("onigiri"),
];

const STYLE_BY_ID = new Map(ORNAMENT_STYLES.map((s) => [s.id, s]));

export const ORNAMENT_STYLE_IDS: readonly string[] = ORNAMENT_STYLES.map((s) => s.id);

export function ornamentStyle(id: string): OrnamentStyle | undefined {
  return STYLE_BY_ID.get(id);
}

/** Style de ce genre, ou undefined (style inconnu ou d'un autre genre). */
export function styleOfKind(kind: OrnamentKind, id: string): OrnamentStyle | undefined {
  const style = STYLE_BY_ID.get(id);
  return style?.kind === kind ? style : undefined;
}

export function stylesOf(kind: OrnamentKind): OrnamentStyle[] {
  return ORNAMENT_STYLES.filter((s) => s.kind === kind);
}

/** Famille d'étiquettes : une police sur un support ; ses styles en sont les couleurs, dans l'ordre du registre. */
export type TextFamily = { key: string; font: OrnamentFont; backing: TextStyle["backing"]; styles: readonly TextStyle[] };

/** Clé de la famille d'un style d'étiquette (traductions : vitrine libre, choix du style). */
export function textFamilyKey(style: Pick<TextStyle, "font" | "backing">): string {
  return `${style.font}-${style.backing}`;
}

/** Familles d'étiquettes, dans l'ordre du registre. */
export const TEXT_FAMILIES: readonly TextFamily[] = (() => {
  const out = new Map<string, TextFamily>();
  for (const s of ORNAMENT_STYLES) {
    if (s.kind !== "TEXT") continue;
    const key = textFamilyKey(s);
    const family = out.get(key);
    out.set(key, family ? { ...family, styles: [...family.styles, s] } : { key, font: s.font, backing: s.backing, styles: [s] });
  }
  return [...out.values()];
})();

/** Bornes de largeur d'un style dans ce format : sa hauteur ne dépasse jamais celle de la toile. */
export function ornamentWidthBounds(style: OrnamentStyle, format: FreeFormat): { minW: number; maxW: number } {
  const maxW = Math.min(style.maxW, Math.floor(canvasIso(format).h * style.ratio));
  return { minW: Math.min(style.minW, maxW), maxW };
}

// --- Statut réglé par l'admin ---

export type OrnamentStatus = ThemeStatus;
export const ORNAMENT_STATUSES = THEME_STATUSES;
/** Statut de chaque style (réglage showcase.free.ornaments) ; un style absent prend son statut par défaut. */
export type OrnamentsSetting = Record<string, OrnamentStatus>;

export function defaultOrnamentStatus(style: OrnamentStyle): OrnamentStatus {
  return style.ready ? "AVAILABLE" : "SOON";
}

/** Valeur par défaut du réglage : chaque style prêt est disponible, les autres « bientôt ». */
export function ornamentsDefault(): OrnamentsSetting {
  return Object.fromEntries(ORNAMENT_STYLES.map((s) => [s.id, defaultOrnamentStatus(s)]));
}

/** Statut proposé au joueur : celui de l'admin, jamais « disponible » pour un style sans ses images. */
export function ornamentStatus(setting: OrnamentsSetting, style: OrnamentStyle): OrnamentStatus {
  const status = setting[style.id] ?? defaultOrnamentStatus(style);
  return status === "AVAILABLE" && !style.ready ? "SOON" : status;
}

// --- Montures des cartes ---

/**
 * Montures : ce qui entoure la carte, marges en fraction de sa largeur (haut, droite, bas, gauche). Ombre : rien
 * autour. Rouleau (kakejiku) : baguettes et tissu au-dessus et au-dessous. Étagère : planche sous la carte.
 */
export const MOUNTS = {
  shadow: { t: 0, r: 0, b: 0, l: 0 },
  "urushi-box": { t: 0.09, r: 0.09, b: 0.09, l: 0.09 },
  "byobu-mat": { t: 0.12, r: 0.12, b: 0.12, l: 0.12 },
  kakejiku: { t: 0.32, r: 0.1, b: 0.42, l: 0.1 },
  ema: { t: 0.3, r: 0.12, b: 0.12, l: 0.12 },
  shikishi: { t: 0.12, r: 0.1, b: 0.12, l: 0.1 },
  shelf: { t: 0, r: 0.06, b: 0.14, l: 0.06 },
  "gold-leaf": { t: 0.05, r: 0.05, b: 0.05, l: 0.05 },
} as const satisfies Record<string, { t: number; r: number; b: number; l: number }>;
export type MountId = keyof typeof MOUNTS;
export const MOUNT_IDS = Object.keys(MOUNTS) as MountId[];
export const DEFAULT_MOUNT: MountId = "shadow";

export function isMountId(value: unknown): value is MountId {
  return typeof value === "string" && Object.hasOwn(MOUNTS, value);
}

/**
 * Habillage d'une carte de vitrine FIGÉE tel que son décor le dessine sur le site (theme-mounts.css) : Alcôve
 * (rouleau pour la vedette, étagère pour les autres), Mur des vœux (ema), Coffret laqué (boîte), Paravent d'or
 * (passe-partout) ; les autres décors n'habillent pas leurs cartes : une ombre. Sert seulement à l'image de partage
 * d'une vitrine figée. Une vitrine libre ne reçoit jamais de monture d'office (passage en libre, ajout d'une carte,
 * modèles) : DEFAULT_MOUNT, le joueur choisit la sienne carte par carte.
 */
export function themeMount(theme: ShowcaseThemeId | string, hero: boolean): MountId {
  switch (theme) {
    case "tokonoma":
      return hero ? "kakejiku" : "shelf";
    case "ema":
      return "ema";
    case "urushi":
      return "urushi-box";
    case "byobu":
      return "byobu-mat";
    default:
      return DEFAULT_MOUNT;
  }
}

// --- Kanji des sceaux ---

/**
 * Kanji proposés sur un sceau (un par sceau), tracés en Yuji Syuku : tous dans lib/seal-glyphs.ts. `key` nomme
 * leur sens dans les traductions (vitrine libre, choix du kanji). Motifs choisis pour une vitrine : sentiments,
 * vertus, créatures, nature.
 */
export const SEAL_ORNAMENT_KANJI = [
  { kanji: "愛", key: "love" }, // amour
  { kanji: "夢", key: "dream" }, // rêve
  { kanji: "心", key: "heart" }, // cœur
  { kanji: "魂", key: "soul" }, // âme
  { kanji: "力", key: "strength" }, // force
  { kanji: "勇", key: "courage" }, // courage
  { kanji: "誠", key: "sincerity" }, // sincérité
  { kanji: "義", key: "justice" }, // droiture
  { kanji: "絆", key: "bond" }, // lien
  { kanji: "友", key: "friend" }, // ami
  { kanji: "縁", key: "fate" }, // lien du destin
  { kanji: "運", key: "luck" }, // chance
  { kanji: "福", key: "fortune" }, // bonne fortune
  { kanji: "幸", key: "happiness" }, // bonheur
  { kanji: "祝", key: "celebration" }, // fête
  { kanji: "和", key: "harmony" }, // harmonie
  { kanji: "静", key: "calm" }, // calme
  { kanji: "道", key: "way" }, // voie
  { kanji: "武", key: "martial" }, // art martial
  { kanji: "侍", key: "samurai" }, // samouraï
  { kanji: "忍", key: "ninja" }, // endurance, ninja
  { kanji: "剣", key: "sword" }, // épée
  { kanji: "龍", key: "dragon" }, // dragon
  { kanji: "虎", key: "tiger" }, // tigre
  { kanji: "鬼", key: "oni" }, // démon
  { kanji: "狐", key: "fox" }, // renard
  { kanji: "猫", key: "cat" }, // chat
  { kanji: "鶴", key: "crane" }, // grue
  { kanji: "神", key: "god" }, // divinité
  { kanji: "天", key: "heaven" }, // ciel
  { kanji: "空", key: "sky" }, // ciel, vide
  { kanji: "月", key: "moon" }, // lune
  { kanji: "星", key: "star" }, // étoile
  { kanji: "光", key: "light" }, // lumière
  { kanji: "闇", key: "darkness" }, // ténèbres
  { kanji: "炎", key: "flame" }, // flamme
  { kanji: "水", key: "water" }, // eau
  { kanji: "風", key: "wind" }, // vent
  { kanji: "雷", key: "thunder" }, // tonnerre
  { kanji: "雪", key: "snow" }, // neige
  { kanji: "花", key: "flower" }, // fleur
  { kanji: "桜", key: "sakura" }, // cerisier
  { kanji: "美", key: "beauty" }, // beauté
  { kanji: "王", key: "king" }, // roi
  { kanji: "姫", key: "princess" }, // princesse
  { kanji: "推", key: "oshi" }, // favori
  { kanji: "極", key: "ultimate" }, // ultime
  { kanji: "永", key: "eternity" }, // éternité
  { kanji: "宝", key: "treasure" }, // trésor
  { kanji: "春", key: "spring" }, // printemps
] as const satisfies readonly { kanji: string; key: string }[];

const SEAL_KANJI_SET: ReadonlySet<string> = new Set(SEAL_ORNAMENT_KANJI.map((k) => k.kanji));

export function isSealKanji(value: string): boolean {
  return SEAL_KANJI_SET.has(value);
}
