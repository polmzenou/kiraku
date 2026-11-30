// Image de partage d'une vitrine : montures des cartes et supports des ornements en SVG (dégradés, motifs, découpes),
// d'après free-mounts.css et free-ornaments.css. Chaque dessin est en unités du nœud (largeur 100) et se met à
// l'échelle ; il déborde de `pad` unités de chaque côté pour son ombre. Couleurs de Yoru, comme sur un décor. Ombres
// sans flou : deux copies sombres décalées sous la forme (un filtre de flou par nœud multipliait le temps de rendu).
// Les dessins ne dépendent que du style : gardés en mémoire une fois faits (quelques dizaines au plus).
import { MOUNTS, ORNAMENT_TONES, type MountId, type OrnamentStyle, type OrnamentTone, type SealStyle, type TextStyle, type WashiStyle } from "@/lib/showcase/free/ornaments";
import { WASHI_TILES, WASHI_UNIT } from "@/lib/showcase/free/washi-tiles";

/** Dessin prêt pour Satori : data URI et débordement (unités, de chaque côté) autour de la boîte du nœud. */
export type Art = { uri: string; pad: number };

/** Rayon des coins d'une fuda, en unités de sa largeur (OgFuda : largeur / 16). */
export const FUDA_RADIUS = 100 / 16;

const uri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

/** Document SVG couvrant [x0, y0] → [x0 + w, y0 + h] (unités), avec ses définitions. */
function svg(x0: number, y0: number, w: number, h: number, defs: string, body: string): string {
  const n = (v: number) => Number(v.toFixed(3));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(h)}" viewBox="${n(x0)} ${n(y0)} ${n(w)} ${n(h)}"><defs>${defs}</defs>${body}</svg>`;
}

/** Forme dessinée avec un remplissage donné (la même sert à l'ombre, en noir). */
type Shape = (fill: string) => string;

/** Ombre portée sans filtre : la forme en noir, décalée vers le bas, en deux couches de plus en plus légères. */
function drop(shape: Shape, dy: number, opacity: number): string {
  const layer = (k: number, o: number) => `<g transform="translate(0 ${Number((dy * k).toFixed(2))})" opacity="${Number(o.toFixed(3))}">${shape("#000")}</g>`;
  return layer(1, opacity * 0.45) + layer(0.45, opacity * 0.55);
}

const vgrad = (id: string, from: string, to: string) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;

const cache = new Map<string, Art | null>();

function memo(key: string, make: () => Art | null): Art | null {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key)!;
}

// --- Montures (unités : la carte fait 100 × 140, son coin haut gauche en 0, 0) ---

function mountSvg(mount: MountId): Art | null {
  const m = MOUNTS[mount];
  const pad = 6;
  const x0 = -m.l * 100 - pad;
  const y0 = -m.t * 100 - pad;
  const w = 100 * (1 + m.l + m.r) + 2 * pad;
  const h = 140 + 100 * (m.t + m.b) + 2 * pad;
  const R = FUDA_RADIUS;
  const doc = (defs: string, body: string): Art => ({ uri: uri(svg(x0, y0, w, h, defs, body)), pad });
  switch (mount) {
    case "shadow":
      // L'ombre est celle de la fuda elle-même
      return null;
    case "urushi-box": {
      const box: Shape = (f) => `<rect x="-9" y="-9" width="118" height="158" rx="${R + 4}" fill="${f}"/>`;
      return doc(
        vgrad("lq", "#8f2119", "#5e110b") +
          `<radialGradient id="hl" cx="50%" cy="0%" r="70%" fx="50%" fy="0%"><stop offset="0" stop-color="rgb(255,160,130)" stop-opacity="0.18"/><stop offset="1" stop-color="rgb(255,160,130)" stop-opacity="0"/></radialGradient>`,
        drop(box, 2.4, 0.45) +
          box("url(#lq)") +
          box("url(#hl)") +
          `<rect x="-8.775" y="-8.775" width="117.55" height="157.55" rx="${R + 3.8}" fill="none" stroke="rgb(217,181,86)" stroke-opacity="0.5" stroke-width="0.45"/>` +
          `<rect x="-2" y="-2" width="104" height="144" rx="${R + 1}" fill="none" stroke="#000" stroke-opacity="0.35" stroke-width="2.4"/>`,
      );
    }
    case "byobu-mat": {
      const mat: Shape = (f) => `<rect x="-8" y="-8" width="116" height="156" rx="${R + 3.5}" fill="${f}"/>`;
      return doc(
        `<linearGradient id="bg" x1="0.3" y1="0" x2="0.7" y2="1"><stop offset="0" stop-color="#2a1d15"/><stop offset="1" stop-color="#110a07"/></linearGradient>`,
        drop(mat, 3, 0.5) +
          mat("url(#bg)") +
          `<rect x="-8" y="-8" width="116" height="156" rx="${R + 3.5}" fill="none" stroke="rgb(217,181,86)" stroke-opacity="0.62" stroke-width="0.9"/>` +
          `<rect x="-7.5" y="-7.5" width="115" height="1" fill="rgb(255,236,190)" fill-opacity="0.1"/>` +
          `<rect x="-4" y="-4" width="108" height="148" rx="${R + 1.5}" fill="none" stroke="rgb(217,181,86)" stroke-opacity="0.42" stroke-width="0.6"/>`,
      );
    }
    case "gold-leaf": {
      const leaf: Shape = (f) => `<rect x="-5" y="-5" width="110" height="150" rx="${R + 2.5}" fill="${f}"/>`;
      return doc(
        `<linearGradient id="au" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4de95"/><stop offset="0.38" stop-color="#c9a24a"/><stop offset="0.52" stop-color="#f1d684"/><stop offset="0.78" stop-color="#b98f33"/><stop offset="1" stop-color="#e9cd7c"/></linearGradient>` +
          `<pattern id="lf" width="16" height="16" patternUnits="userSpaceOnUse" x="-5" y="-5"><path d="M0 0H16M0 0V16" stroke="rgb(120,84,20)" stroke-opacity="0.16" stroke-width="0.6"/></pattern>`,
        drop(leaf, 2, 0.45) +
          leaf("url(#au)") +
          leaf("url(#lf)") +
          `<rect x="-4.85" y="-4.85" width="109.7" height="149.7" rx="${R + 2.4}" fill="none" stroke="rgb(255,244,205)" stroke-opacity="0.35" stroke-width="0.3"/>` +
          `<rect x="-0.7" y="-0.7" width="101.4" height="141.4" rx="${R + 0.7}" fill="#3a2a10"/>`,
      );
    }
    case "shikishi": {
      const board: Shape = (f) => `<rect x="-10" y="-12" width="120" height="164" rx="1.2" fill="${f}"/>`;
      return doc(
        vgrad("pp", "#f6efdf", "#e9ddc4") +
          `<pattern id="fl" width="13" height="11" patternUnits="userSpaceOnUse"><circle cx="3.9" cy="4.4" r="0.55" fill="rgb(201,162,74)" fill-opacity="0.4"/><circle cx="9.5" cy="8.6" r="0.45" fill="rgb(201,162,74)" fill-opacity="0.3"/></pattern>`,
        drop(board, 2.2, 0.42) +
          board("url(#pp)") +
          board("url(#fl)") +
          `<rect x="-9.6" y="-11.6" width="119.2" height="163.2" rx="1" fill="none" stroke="#c4a052" stroke-width="0.8"/>` +
          `<rect x="-9" y="-11" width="118" height="162" rx="0.8" fill="none" stroke="rgb(90,62,20)" stroke-opacity="0.22" stroke-width="0.4"/>`,
      );
    }
    case "shelf": {
      const plank: Shape = (f) => `<rect x="-6" y="140.6" width="112" height="7" rx="0.6" fill="${f}"/>`;
      return doc(
        vgrad("wd", "#b0855b", "#74492c") +
          `<linearGradient id="lt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgb(255,228,186)" stop-opacity="0.32"/><stop offset="0.17" stop-color="rgb(255,228,186)" stop-opacity="0"/></linearGradient>` +
          `<pattern id="gr" width="14" height="7" patternUnits="userSpaceOnUse" x="-6"><rect width="0.4" height="7" fill="rgb(60,35,15)" fill-opacity="0.14"/></pattern>` +
          `<radialGradient id="ct"><stop offset="0" stop-color="#000" stop-opacity="0.5"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>`,
        drop(plank, 2.4, 0.45) + plank("url(#wd)") + plank("url(#gr)") + plank("url(#lt)") + `<ellipse cx="50" cy="140.3" rx="40" ry="1.5" fill="url(#ct)"/>`,
      );
    }
    case "kakejiku": {
      // Cordon, baguette, brocart, rouleau lesté, papier et bandes dorées (free-mounts.css)
      const top = -32;
      const bottom = 182;
      const brocade: Shape = (f) => `<rect x="-7" y="${top + 11.6}" width="114" height="${bottom - 5 - (top + 11.6)}" fill="${f}"/>`;
      const roller: Shape = (f) => `<rect x="-10" y="${bottom - 5}" width="120" height="5" rx="0.6" fill="${f}"/>`;
      const hatch = (id: string, angle: number, opacity: number) =>
        `<pattern id="${id}" width="3.4" height="3.4" patternUnits="userSpaceOnUse" patternTransform="rotate(${angle})"><rect width="0.45" height="3.4" fill="rgb(217,181,86)" fill-opacity="${opacity}"/></pattern>`;
      return doc(
        vgrad("br", "#2a3f66", "#1e3557") + vgrad("bg", "#5a4330", "#1c130c") + vgrad("rl", "#3a281b", "#0e0906") + vgrad("iv", "#f6eedc", "#c9bb9c") + vgrad("gb", "#e9cf7f", "#b8902f") + hatch("h1", 45, 0.28) + hatch("h2", -45, 0.2),
        drop((f) => brocade(f) + roller(f), 2, 0.45) +
          `<path d="M20 ${top + 9} L50 ${top + 1.4} L80 ${top + 9}" fill="none" stroke="#c9a25a" stroke-width="0.7"/>` +
          brocade("url(#br)") +
          brocade("url(#h1)") +
          brocade("url(#h2)") +
          `<rect x="-7" y="${top + 9}" width="114" height="2.6" rx="0.4" fill="url(#bg)"/>` +
          roller("url(#rl)") +
          `<rect x="-10" y="${bottom - 5}" width="3.2" height="5" fill="url(#iv)"/><rect x="106.8" y="${bottom - 5}" width="3.2" height="5" fill="url(#iv)"/>` +
          `<circle cx="50" cy="${top + 2}" r="1.3" fill="#b8912f"/><circle cx="50" cy="${top + 2}" r="0.6" fill="#f0d98c"/>` +
          `<rect x="-3.5" y="-8" width="107" height="156" fill="#efe6d3" stroke="rgb(10,18,34)" stroke-opacity="0.35" stroke-width="0.25"/>` +
          `<rect x="-3.5" y="-8" width="107" height="2.2" fill="url(#gb)"/><rect x="-3.5" y="145.8" width="107" height="2.2" fill="url(#gb)"/>`,
      );
    }
    case "ema": {
      // Tablette au toit pointu (à 9 unités du haut), deux trous, clou d'or et cordon rouge
      const t = -21;
      const roof = t + 173 * 0.08;
      const tablet: Shape = (f) => `<path d="M50 ${t} L112 ${roof} L112 152 L-12 152 L-12 ${roof} Z" fill="${f}"/>`;
      return doc(
        vgrad("wd", "#c39566", "#9a6c44") +
          `<linearGradient id="lt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgb(255,232,196)" stop-opacity="0.2"/><stop offset="0.3" stop-color="rgb(255,232,196)" stop-opacity="0"/></linearGradient>` +
          `<pattern id="gr" width="6" height="10" patternUnits="userSpaceOnUse" x="-12"><rect width="0.4" height="10" fill="rgb(70,40,18)" fill-opacity="0.13"/></pattern>`,
        drop(tablet, 2, 0.45) +
          tablet("url(#wd)") +
          tablet("url(#gr)") +
          `<path d="M50 ${t} L112 ${roof} L112 152 L-12 152 L-12 ${roof} Z" fill="url(#lt)" stroke="rgb(70,40,18)" stroke-opacity="0.35" stroke-width="0.6"/>` +
          `<circle cx="35.2" cy="${t + 5.5}" r="0.8" fill="#2a1a0e"/><circle cx="64.8" cy="${t + 5.5}" r="0.8" fill="#2a1a0e"/>` +
          `<path d="M35.2 ${t + 5.5} L50 -27.8 L64.8 ${t + 5.5}" fill="none" stroke="#c8372d" stroke-width="0.8" stroke-linejoin="round"/>` +
          `<circle cx="50" cy="-27.8" r="1.7" fill="#8a6a1f"/><circle cx="50" cy="-27.8" r="1.4" fill="#d9b556"/><circle cx="50" cy="-27.8" r="0.6" fill="#f6e3a1"/>`,
      );
    }
  }
}

/** Monture d'une carte (null : l'ombre de la fuda suffit). */
export function mountArt(mount: MountId): Art | null {
  return memo(`mount:${mount}`, () => mountSvg(mount));
}

// --- Ornements (unités : largeur 100, hauteur 100 / ratio) ---

const TONE = (tone: OrnamentTone) => ORNAMENT_TONES[tone].yoru;
/** Encres sombres sur un support de papier clair (free-ornaments.css, data-backing="washi"). */
const PAPER_INK: Partial<Record<OrnamentTone, string>> = { shu: "#c8372d", ai: "#1e3557", kin: "#8a6a1f", hisui: "#25673f" };

/** Couleur des lettres d'une étiquette. */
export function textColor(style: TextStyle): string {
  return style.backing === "washi" ? (PAPER_INK[style.tone] ?? TONE(style.tone)) : TONE(style.tone);
}

/** Encre du kanji d'un sceau : papier, ou brun sombre sur l'or. */
export function sealInk(style: SealStyle): string {
  return style.tone === "kin" ? "#2a1d0c" : "#f6efe2";
}

/** Polygone en % (x, y) mis à l'échelle de la boîte, retourné horizontalement si `flip`. */
function polygon(points: readonly (readonly [number, number])[], w: number, h: number, flip: boolean): string {
  return points.map(([x, y]) => `${Number((((flip ? 100 - x : x) / 100) * w).toFixed(2))},${Number(((y / 100) * h).toFixed(2))}`).join(" ");
}

const WASHI_PAPER_EDGE = [[0.6, 2], [99.2, 0], [100, 24], [99.3, 52], [100, 78], [99.4, 100], [0.4, 98], [0, 74], [0.7, 47], [0, 20]] as const;
const RIBBON_EDGE = [[0, 0], [100, 0], [95.5, 50], [100, 100], [0, 100], [4.5, 50]] as const;
const WASHI_TAPE_EDGE = [
  [1, 0], [99, 0], [100, 9], [98.6, 21], [99.7, 33], [98.4, 46], [99.8, 58], [98.7, 71], [99.6, 84], [98.8, 100],
  [1.2, 100], [0.2, 88], [1.5, 75], [0.3, 62], [1.4, 50], [0.2, 37], [1.3, 25], [0.1, 12],
] as const;

function textBacking(style: TextStyle, flip: boolean): Art | null {
  const h = 100 / style.ratio;
  const pad = 3;
  const doc = (defs: string, shape: Shape, fill: string, over = ""): Art => ({
    uri: uri(svg(-pad, -pad, 100 + 2 * pad, h + 2 * pad, defs, drop(shape, 0.9, 0.34) + shape(fill) + over)),
    pad,
  });
  switch (style.backing) {
    case "none":
      return null;
    case "washi": {
      const paper: Shape = (f) => `<polygon points="${polygon(WASHI_PAPER_EDGE, 100, h, flip)}" fill="${f}"/>`;
      return doc(
        `<pattern id="fb" width="2.3" height="40" patternUnits="userSpaceOnUse" patternTransform="rotate(10)"><rect width="0.3" height="40" fill="rgb(120,100,70)" fill-opacity="0.06"/></pattern>`,
        paper,
        "#f3ecdf",
        paper("url(#fb)"),
      );
    }
    case "lacquer": {
      const plate: Shape = (f) => `<rect width="100" height="${h}" rx="2.4" fill="${f}"/>`;
      return doc(
        vgrad("lq", "#2c0f0b", "#120504") +
          `<radialGradient id="hl" cx="50%" cy="0%" r="60%"><stop offset="0" stop-color="rgb(255,140,110)" stop-opacity="0.14"/><stop offset="1" stop-color="rgb(255,140,110)" stop-opacity="0"/></radialGradient>`,
        plate,
        "url(#lq)",
        plate("url(#hl)") + `<rect x="0.225" y="0.225" width="99.55" height="${h - 0.45}" rx="2.2" fill="none" stroke="rgb(217,181,86)" stroke-opacity="0.6" stroke-width="0.45"/>`,
      );
    }
    case "ribbon": {
      const ribbon: Shape = (f) => `<polygon points="${polygon(RIBBON_EDGE, 100, h, flip)}" fill="${f}"/>`;
      return doc(
        vgrad("rb", "#d4473a", "#a92a20"),
        ribbon,
        "url(#rb)",
        `<rect x="4" y="0" width="92" height="0.7" fill="#fff" fill-opacity="0.18"/><rect x="4" y="${h - 0.7}" width="92" height="0.7" fill="#000" fill-opacity="0.2"/>`,
      );
    }
  }
}

function sealArt(style: SealStyle, flip: boolean): Art {
  const h = 100 / style.ratio;
  const pad = 4;
  const tone = TONE(style.tone);
  const ink = sealInk(style);
  const shape = (inset: number, attrs: string) =>
    style.shape === "square"
      ? `<rect x="${inset}" y="${inset}" width="${100 - 2 * inset}" height="${h - 2 * inset}" rx="${Math.max(0, 7 - inset)}" ${attrs}/>`
      : `<ellipse cx="50" cy="${h / 2}" rx="${50 - inset}" ry="${h / 2 - inset}" ${attrs}/>`;
  return {
    uri: uri(
      svg(
        -pad,
        -pad,
        100 + 2 * pad,
        h + 2 * pad,
        `<radialGradient id="hl" cx="${flip ? 68 : 32}%" cy="28%" r="55%"><stop offset="0" stop-color="#fff" stop-opacity="0.14"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`,
        drop((f) => shape(0, `fill="${f}"`), 1.6, 0.4) + shape(0, `fill="${tone}"`) + shape(0, `fill="url(#hl)"`) + shape(6, `fill="none" stroke="${ink}" stroke-width="2"`),
      ),
    ),
    pad,
  };
}

/** Mélange de deux couleurs #rrggbb (part `k` de la première), comme color-mix. */
function mix(a: string, b: string, k: number): string {
  const ch = (c: string, i: number) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
  return `#${[0, 1, 2].map((i) => Math.round(ch(a, i) * k + ch(b, i) * (1 - k)).toString(16).padStart(2, "0")).join("")}`;
}

function washiArt(style: WashiStyle, flip: boolean): Art {
  const h = 100 / style.ratio;
  const pad = 3;
  const tone = TONE(style.tone);
  const tile = WASHI_TILES[style.pattern];
  const scale = WASHI_UNIT * 100;
  const edge = polygon(WASHI_TAPE_EDGE, 100, h, flip);
  const tape: Shape = (f) => `<polygon points="${edge}" fill="${f}"/>`;
  // Encre de la tuile : noire dans le masque du site, à la couleur du ruban ici
  const body = tile.body.replaceAll("#000", tone);
  const mirror = flip ? "translate(100 0) scale(-1 1) " : "";
  return {
    uri: uri(
      svg(
        -pad,
        -pad,
        100 + 2 * pad,
        h + 2 * pad,
        `<pattern id="pt" width="${tile.w}" height="${tile.h}" patternUnits="userSpaceOnUse" patternTransform="${mirror}scale(${scale})"><g fill="${tone}">${body}</g></pattern>` +
          `<clipPath id="cl"><polygon points="${edge}"/></clipPath>`,
        `<g opacity="0.88">${drop(tape, 0.6, 0.25)}${tape(mix(tone, "#f4eddf", 0.16))}<rect width="100" height="${h}" fill="url(#pt)" opacity="0.85" clip-path="url(#cl)"/></g>`,
      ),
    ),
    pad,
  };
}

/** Support d'un ornement (étiquette, sceau, ruban) ; null pour une étiquette sans support et pour les stickers. */
export function ornamentArt(style: OrnamentStyle, flip: boolean): Art | null {
  return memo(`${style.id}:${flip ? 1 : 0}`, () => {
    switch (style.kind) {
      case "TEXT":
        return textBacking(style, flip);
      case "SEAL":
        return sealArt(style, flip);
      case "WASHI":
        return washiArt(style, flip);
      case "STICKER":
        return null;
    }
  });
}
