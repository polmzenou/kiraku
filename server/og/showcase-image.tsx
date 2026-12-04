/* eslint-disable @next/next/no-img-element -- rendu Satori (next/og), pas du DOM */
import "server-only";
import { ImageResponse } from "next/og";
import type { CSSProperties, ReactNode } from "react";
import { BASIS, CARD_RATIO } from "@/lib/showcase/free/formats";
import { MOUNTS, ORNAMENT_FONTS, ornamentStyle } from "@/lib/showcase/free/ornaments";
import { labelFit, labelWidthEm } from "@/lib/showcase/free/render";
import { WASHI_TILES } from "@/lib/showcase/free/washi-tiles";
import { ogCanvasRect, OG_SHOWCASE_SIZE, type OgCanvasRect, type OgScene, type OgSceneCard, type OgSceneOrnament } from "@/lib/showcase/og";
import { SHOWCASE_THEMES } from "@/lib/showcase/theme-registry";
import { loadSharp } from "../media/sharp";
import { localImage, ogFonts, ogSeal, remoteImage, type OgFont } from "./assets";
import { FONT, OG, OgFuda, Wordmark } from "./scene";
import { FUDA_RADIUS, mountArt, ornamentArt, sealInk, textColor } from "./showcase-art";

// Image de partage d'une vitrine (1200 × 630), palette Yoru : le décor de la vitrine (fond JPEG fait d'avance par
// scripts/vitrine-thumbs.mjs), sa toile au format choisi, et une légende (nom, propriétaire, cartes). Les nœuds sont
// dessinés dans l'ordre des plans, tournés autour de leur centre ; ce qui dépasse de la toile est coupé, comme sur le
// site. Satori : chaque bloc à plusieurs enfants est en flex, pas de z-index (l'ordre du document fait le plan).

/** Ressources d'un rendu, chargées par loadShowcaseAssets. */
export type ShowcaseImageAssets = {
  fonts: OgFont[];
  /** Sceau 気楽 de l'application. */
  seal: string;
  /** Fond du décor (null : Sans décor, ou fichier absent). */
  backdrop: string | null;
  /** Dos des cartes retournées (spoilers). */
  back: string | null;
  /** Illustrations par id de carte (les plus grandes cartes seulement). */
  images: ReadonlyMap<string, string>;
  /** Images des stickers prêts, par style. */
  stickers: ReadonlyMap<string, string>;
};

/** Textes de la légende, déjà traduits. `kicker` : « Vitrine de … » au-dessus du nom (null quand le titre le dit). */
export type ShowcaseImageLabels = { kicker: string | null; title: string; count: string };

/** Dos des cartes retournées dans les images de partage (scripts/vitrine-thumbs.mjs). */
export const OG_CARD_BACK = "/card-backs/og-standard-v1.jpg";
/** Largeur (px) en dessous de laquelle une fuda ne porte plus le bandeau de son nom (illisible). */
const NAME_MIN_WIDTH = 170;
/** Illustrations chargées à la fois. */
const IMAGE_CONCURRENCY = 4;
/** Délai d'une illustration, et de toutes : au-delà, les cartes restantes gardent leur papier (le rendu tient sa place). */
const IMAGE_TIMEOUT_MS = 2_500;
const IMAGES_TIMEOUT_MS = 4_000;
/** Largeur d'illustration au moins : une image plus étroite passe telle quelle, sans sharp. */
const MIN_IMAGE_WIDTH = 256;

/** Largeur (px) d'une carte dans l'image. */
const cardPx = (node: Pick<OgSceneCard, "w">, rect: OgCanvasRect) => (node.w / BASIS) * rect.width;

/** Largeur maximale de l'illustration d'une carte : sa taille dans l'image, arrondie à 64 px. */
export function illustrationWidth(px: number): number {
  return Math.max(MIN_IMAGE_WIDTH, Math.ceil(px / 64) * 64);
}

/** Tâches `run` sur `items`, `limit` à la fois. */
async function pool<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await run(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * Ressources de la scène : polices, sceau, fond du décor et dos des cartes (JPEG lus sur disque, gardés en mémoire),
 * illustrations des cartes illustrées (réduites à leur taille dans l'image), images des stickers prêts.
 */
export async function loadShowcaseAssets(scene: OgScene): Promise<ShowcaseImageAssets> {
  const rect = ogCanvasRect(scene.format);
  const media = SHOWCASE_THEMES[scene.theme].media;
  const cards = scene.nodes.filter((n): n is OgSceneCard => n.kind === "card");
  const stickerStyles = [...new Set(scene.nodes.flatMap((n) => (n.kind === "ornament" && n.ornament === "STICKER" ? [n.style] : [])))];
  const images = new Map<string, string>();
  const deadline = Date.now() + IMAGES_TIMEOUT_MS;
  const [fonts, seal, backdrop, back, stickers] = await Promise.all([
    ogFonts(),
    ogSeal(),
    media ? localImage(media.og) : null,
    cards.some((c) => c.spoiler) ? localImage(OG_CARD_BACK) : null,
    Promise.all(
      stickerStyles.map(async (id) => {
        const style = ornamentStyle(id);
        return style?.kind === "STICKER" && style.ready ? ([id, await localImage(style.assets.og, 512)] as const) : null;
      }),
    ),
    pool(
      cards.filter((c) => c.illustrated),
      IMAGE_CONCURRENCY,
      async (c) => {
        const left = Math.min(IMAGE_TIMEOUT_MS, deadline - Date.now());
        if (left < 200) return;
        const image = await remoteImage(c.imageUrl, left, { gold: c.gold, mirror: c.mirror, rotate: c.rotate, maxWidth: illustrationWidth(cardPx(c, rect)), jpeg: true });
        if (image) images.set(c.cardId, image);
      },
    ),
  ]);
  return {
    fonts,
    seal,
    backdrop,
    back,
    images,
    stickers: new Map(stickers.flatMap((s) => (s && s[1] ? [[s[0], s[1]] as const] : []))),
  };
}

// --- Cartes et ornements ---

/**
 * Ombre d'une fuda à sa taille (free-mounts.css : monture « ombre »), sans flou : une plaque sombre un peu plus large,
 * décalée vers le bas. Une ombre floue (box-shadow) est un filtre par carte pour le moteur SVG.
 */
function FudaShadow({ w, h, radius }: { w: number; h: number; radius: number }) {
  const spread = 0.012 * w;
  return (
    <div
      style={{
        position: "absolute",
        left: -spread,
        top: 0.02 * w - spread,
        width: w + 2 * spread,
        height: h + 2 * spread,
        display: "flex",
        borderRadius: radius + spread,
        background: "rgba(0,0,0,0.34)",
      }}
    />
  );
}

function CardNode({ node, rect, assets }: { node: OgSceneCard; rect: OgCanvasRect; assets: ShowcaseImageAssets }) {
  const w = cardPx(node, rect);
  const h = Math.round(w * CARD_RATIO);
  const unit = w / 100;
  const art = mountArt(node.mount);
  const m = MOUNTS[node.mount];
  const radius = FUDA_RADIUS * unit;
  return (
    <div
      style={{
        position: "absolute",
        left: (node.x / BASIS) * rect.width - w / 2,
        top: (node.y / BASIS) * rect.height - h / 2,
        width: w,
        height: h,
        display: "flex",
        ...(node.rot ? { transform: `rotate(${node.rot}deg)` } : {}),
      }}
    >
      {art && (
        <img
          src={art.uri}
          alt=""
          width={(100 * (1 + m.l + m.r) + 2 * art.pad) * unit}
          height={(140 + 100 * (m.t + m.b) + 2 * art.pad) * unit}
          style={{ position: "absolute", left: (-m.l * 100 - art.pad) * unit, top: (-m.t * 100 - art.pad) * unit }}
        />
      )}
      <FudaShadow w={w} h={h} radius={radius} />
      {node.spoiler ? (
        // Carte spoil : de dos, jamais son illustration (l'image circule hors du jeu, sans le mode spoiler de qui la voit)
        assets.back ? (
          <img src={assets.back} alt="" width={w} height={h} style={{ position: "absolute", left: 0, top: 0, borderRadius: radius }} />
        ) : (
          <div style={{ position: "absolute", left: 0, top: 0, width: w, height: h, display: "flex", borderRadius: radius, background: "#0d0b09", border: `${Math.max(1, unit)}px solid ${OG.kin}` }} />
        )
      ) : (
        <OgFuda
          card={{ name: node.name, rarity: node.rarity, frame: node.frame, image: node.illustrated ? (assets.images.get(node.cardId) ?? null) : null }}
          width={w}
          compact={w < NAME_MIN_WIDTH}
          blur={false}
          style={{ left: 0, top: 0 }}
        />
      )}
    </div>
  );
}

function OrnamentNode({ node, rect, assets }: { node: OgSceneOrnament; rect: OgCanvasRect; assets: ShowcaseImageAssets }) {
  const style = ornamentStyle(node.style);
  if (!style || style.kind !== node.ornament) return null;
  const w = (node.w / BASIS) * rect.width;
  const h = w / style.ratio;
  const unit = w / 100;
  const art = ornamentArt(style, node.flip);
  let content: ReactNode = null;
  if (style.kind === "TEXT" && node.text) {
    const fit = labelFit(style, node.text);
    const font = ORNAMENT_FONTS[style.font];
    const size = (fit.fontSize / 100) * w;
    content = (
      <div
        style={{
          display: "flex",
          maxWidth: w,
          overflow: "hidden",
          padding: `0 ${(fit.padX / 100) * w}px`,
          whiteSpace: "nowrap",
          fontFamily: font.family,
          fontWeight: font.weight,
          fontSize: size,
          lineHeight: 1.15,
          color: textColor(style),
          ...(style.backing === "none" ? { textShadow: `0 ${0.06 * size}px ${0.18 * size}px rgba(0,0,0,0.55)` } : {}),
        }}
      >
        {node.text}
      </div>
    );
  } else if (style.kind === "SEAL" && node.text) {
    content = <div style={{ display: "flex", fontFamily: FONT.seal, fontSize: 0.58 * w, lineHeight: 1, color: sealInk(style) }}>{node.text}</div>;
  } else if (style.kind === "STICKER") {
    const src = assets.stickers.get(style.id);
    if (!src) return null;
    content = <img src={src} alt="" width={w} height={h} style={node.flip ? { transform: "scaleX(-1)" } : undefined} />;
  }
  return (
    <div
      style={{
        position: "absolute",
        left: (node.x / BASIS) * rect.width - w / 2,
        top: (node.y / BASIS) * rect.height - h / 2,
        width: w,
        height: h,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        ...(node.rot ? { transform: `rotate(${node.rot}deg)` } : {}),
      }}
    >
      {art && (
        <img
          src={art.uri}
          alt=""
          width={(100 + 2 * art.pad) * unit}
          height={(100 / style.ratio + 2 * art.pad) * unit}
          style={{ position: "absolute", left: -art.pad * unit, top: -art.pad * unit }}
        />
      )}
      {content}
    </div>
  );
}

// --- Légende ---

/** Taille du titre (Dela Gothic One) : la plus grande qui tient en `lines` lignes de `width` px. */
export function titleSize(text: string, width: number, lines: number, sizes: readonly number[]): number {
  const em = labelWidthEm("dela", text);
  // Retours à la ligne entre les mots : une ligne remplie aux trois quarts en moyenne
  return sizes.find((s) => em * s <= width * (lines === 1 ? 1 : lines * 0.78)) ?? sizes[sizes.length - 1];
}

function CountChip({ children, size }: { children: ReactNode; size: number }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        alignSelf: "flex-start",
        flexShrink: 0,
        padding: `${size * 0.3}px ${size * 0.8}px`,
        borderRadius: 999,
        border: "2px solid rgba(217,181,86,0.7)",
        background: "rgba(21,18,15,0.72)",
        color: OG.kin,
        fontSize: size,
        fontWeight: 700,
      }}
    >
      {children}
    </div>
  );
}

function SideCaption({ rect, labels, seal }: { rect: OgCanvasRect; labels: ShowcaseImageLabels; seal: string }) {
  const left = 64;
  const width = rect.x - left - 44;
  const size = titleSize(labels.title, width, 3, [64, 56, 50, 44, 38, 32]);
  return (
    <div style={{ position: "absolute", left, top: 0, width, height: OG_SHOWCASE_SIZE.height - 14, display: "flex", flexDirection: "column", justifyContent: "center", gap: 30 }}>
      <Wordmark seal={seal} size={56} />
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {labels.kicker && <div style={{ display: "flex", color: OG.kin, fontSize: 26, fontWeight: 700, lineHeight: 1.2 }}>{labels.kicker}</div>}
        <div style={{ display: "flex", fontFamily: FONT.heading, fontSize: size, lineHeight: 1.14, color: OG.text, letterSpacing: -0.5 }}>{labels.title}</div>
      </div>
      <CountChip size={24}>{labels.count}</CountChip>
    </div>
  );
}

function BottomCaption({ rect, labels, seal }: { rect: OgCanvasRect; labels: ShowcaseImageLabels; seal: string }) {
  const top = rect.y + rect.height + 10;
  const height = OG_SHOWCASE_SIZE.height - 14 - top;
  const width = OG_SHOWCASE_SIZE.width - 2 * 44;
  const size = titleSize(labels.title, width - 470, 1, [34, 30, 26, 22]);
  return (
    <div style={{ position: "absolute", left: 44, top, width, height, display: "flex", alignItems: "center", gap: 22 }}>
      <img src={seal} alt="" width={48} height={48} style={{ borderRadius: 9, boxShadow: "0 6px 18px rgba(0,0,0,0.45)" }} />
      <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0, gap: 2 }}>
        {labels.kicker && <div style={{ display: "flex", color: OG.kin, fontSize: 19, fontWeight: 700, lineHeight: 1.2 }}>{labels.kicker}</div>}
        <div style={{ display: "flex", fontFamily: FONT.heading, fontSize: size, lineHeight: 1.15, color: OG.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {labels.title}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", alignSelf: "center" }}>
        <CountChip size={21}>{labels.count}</CountChip>
      </div>
      <div style={{ display: "flex", fontFamily: FONT.title, fontWeight: 800, fontSize: 30, color: OG.text, letterSpacing: -0.5 }}>Kiraku</div>
    </div>
  );
}

// --- Image ---

const LAYER: CSSProperties = { position: "absolute", top: 0, left: 0, width: OG_SHOWCASE_SIZE.width, height: OG_SHOWCASE_SIZE.height, display: "flex" };

let night: string | null = null;

/** Vagues seigaiha en filets kin sur toute l'image, en motif SVG (la tuile des rubans washi, agrandie). */
function seigaihaUri(): string {
  if (!night) {
    const tile = WASHI_TILES.seigaiha;
    // Tuile de 20 unités agrandie 4,4 fois (écailles de 44 px, comme le fond des autres images) ; filet de 1,6 px
    const body = tile.body.replaceAll("#000", OG.kin).replace("stroke-width='1.2'", "stroke-width='0.36'");
    const { width, height } = OG_SHOWCASE_SIZE;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><pattern id="s" width="${tile.w}" height="${tile.h}" patternUnits="userSpaceOnUse" patternTransform="scale(4.4)">${body}</pattern></defs><rect width="${width}" height="${height}" fill="url(#s)"/></svg>`;
    night = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  }
  return night;
}

/**
 * Fond de l'image : le décor (son image fixe) ou, sans décor, la nuit Yoru aux vagues seigaiha et halos kin et shu ;
 * assombri du côté de la légende. Dessiné une fois dessous, puis dans les bandes autour de la toile (TileBands).
 */
function Scenery({ backdrop, caption }: { backdrop: string | null; caption: OgCanvasRect["caption"] }) {
  const shade =
    caption === "side"
      ? "linear-gradient(90deg, rgba(21,18,15,0.94) 0%, rgba(21,18,15,0.82) 32%, rgba(21,18,15,0.3) 56%, rgba(21,18,15,0) 70%)"
      : "linear-gradient(0deg, rgba(21,18,15,0.95) 0%, rgba(21,18,15,0.78) 15%, rgba(21,18,15,0) 30%)";
  return (
    <div style={{ ...LAYER, background: OG.bg }}>
      {backdrop ? (
        <img src={backdrop} alt="" width={OG_SHOWCASE_SIZE.width} height={OG_SHOWCASE_SIZE.height} style={{ position: "absolute", top: 0, left: 0 }} />
      ) : (
        <>
          <img src={seigaihaUri()} alt="" width={OG_SHOWCASE_SIZE.width} height={OG_SHOWCASE_SIZE.height} style={{ position: "absolute", top: 0, left: 0, opacity: 0.11 }} />
          <div style={{ ...LAYER, backgroundImage: "radial-gradient(circle at 82% 30%, rgba(217,181,86,0.16), transparent 46%)" }} />
          <div style={{ ...LAYER, backgroundImage: "radial-gradient(circle at 6% 104%, rgba(200,55,45,0.32), transparent 42%)" }} />
        </>
      )}
      <div style={{ ...LAYER, backgroundImage: shade }} />
    </div>
  );
}

/**
 * Bords coupés de la toile, comme sur le site : ce qui dépasse est recouvert par le fond, redessiné dans les quatre bandes
 * autour d'elle. Une toile en `overflow: hidden` ferait poser par Satori un masque sur chacun de ses éléments (170 pour
 * 20 cartes), que le moteur SVG calcule chacun sur toute l'image : plus d'une seconde de rendu.
 */
function TileBands({ rect, scenery }: { rect: OgCanvasRect; scenery: ReactNode }) {
  const { width: W, height: H } = OG_SHOWCASE_SIZE;
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const bands = [
    { x: 0, y: 0, w: W, h: rect.y },
    { x: 0, y: bottom, w: W, h: H - bottom },
    { x: 0, y: rect.y, w: rect.x, h: rect.height },
    { x: right, y: rect.y, w: W - right, h: rect.height },
  ].filter((b) => b.w > 0 && b.h > 0);
  return (
    <>
      {bands.map((b, i) => (
        <div key={i} style={{ position: "absolute", left: b.x, top: b.y, width: b.w, height: b.h, display: "flex", overflow: "hidden" }}>
          <div style={{ position: "absolute", left: -b.x, top: -b.y, width: W, height: H, display: "flex" }}>{scenery}</div>
        </div>
      ))}
    </>
  );
}

/** Arbre Satori de l'image de partage d'une vitrine. */
export function ShowcaseImage({ scene, labels, assets }: { scene: OgScene; labels: ShowcaseImageLabels; assets: ShowcaseImageAssets }) {
  const rect = ogCanvasRect(scene.format);
  const scenery = <Scenery backdrop={assets.backdrop} caption={rect.caption} />;
  const box: CSSProperties = { position: "absolute", left: rect.x, top: rect.y, width: rect.width, height: rect.height, display: "flex" };
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", background: OG.bg, color: OG.text, fontFamily: FONT.body }}>
      {scenery}
      {/* Sans décor : la toile se détache du fond de nuit, comme sur le site sans scène */}
      {!assets.backdrop && <div style={{ ...box, borderRadius: 6, background: "rgba(34,29,24,0.78)", border: `1px solid ${OG.border}` }} />}
      <div style={box}>
        {scene.nodes.map((node, i) =>
          node.kind === "card" ? <CardNode key={i} node={node} rect={rect} assets={assets} /> : <OrnamentNode key={i} node={node} rect={rect} assets={assets} />,
        )}
      </div>
      <TileBands rect={rect} scenery={scenery} />
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 12, display: "flex", background: OG.shuButton }} />
      <div style={{ position: "absolute", left: 0, right: 0, bottom: 12, height: 2, display: "flex", background: OG.kin, opacity: 0.6 }} />
      {rect.caption === "side" ? <SideCaption rect={rect} labels={labels} seal={assets.seal} /> : <BottomCaption rect={rect} labels={labels} seal={assets.seal} />}
    </div>
  );
}

/**
 * PNG de l'image de partage. next/og dessine le SVG de Satori avec sharp (librsvg) quand il est installé, resvg sinon :
 * sharp est d'abord réglé pour un petit serveur (server/media/sharp.ts : sans cache d'opérations, un thread), au cas où
 * rien ne l'aurait encore chargé dans ce processus.
 */
export async function renderShowcaseImage(scene: OgScene, labels: ShowcaseImageLabels, assets: ShowcaseImageAssets): Promise<Uint8Array<ArrayBuffer>> {
  await loadSharp();
  const response = new ImageResponse(<ShowcaseImage scene={scene} labels={labels} assets={assets} />, { ...OG_SHOWCASE_SIZE, fonts: assets.fonts });
  return new Uint8Array(await response.arrayBuffer());
}
