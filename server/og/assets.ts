import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { GOLD_TONE } from "@/lib/og/gold";
import { imageWidth } from "@/lib/og/image-size";
import { loadSharp } from "@/server/media/sharp";

// Ressources des images de partage : polices TrueType (scripts/og-fonts.mts), sceau 気楽, et images
// distantes (avatar Discord, illustrations) téléchargées ici puis passées à Satori en data URI.

export type OgFont = { name: string; data: Buffer; weight: 400 | 500 | 700 | 800; style: "normal" };

const FONT_FILES = [
  { name: "Dela Gothic One", file: "dela-gothic-one-400-latin.ttf", weight: 400 },
  { name: "Shippori Mincho B1", file: "shippori-mincho-b1-800-latin.ttf", weight: 800 },
  { name: "Zen Kaku Gothic New", file: "zen-kaku-gothic-new-500-latin.ttf", weight: 500 },
  { name: "Zen Kaku Gothic New", file: "zen-kaku-gothic-new-700-latin.ttf", weight: 700 },
  { name: "Yuji Syuku", file: "yuji-syuku-og.ttf", weight: 400 },
] as const;

let fonts: Promise<OgFont[]> | null = null;

/** Polices lues une fois par instance. */
export function ogFonts(): Promise<OgFont[]> {
  fonts ??= Promise.all(
    FONT_FILES.map(async (f) => ({
      name: f.name,
      weight: f.weight,
      style: "normal" as const,
      data: await readFile(join(process.cwd(), "server/og/fonts", f.file)),
    })),
  ).catch((e) => {
    fonts = null;
    throw e;
  });
  return fonts;
}

let seal: Promise<string> | null = null;

/** Sceau 気楽 de l'application (icône 512). */
export function ogSeal(): Promise<string> {
  seal ??= readFile(join(process.cwd(), "public/icons/icon-512.png")).then((b) => `data:image/png;base64,${b.toString("base64")}`);
  return seal;
}

/** Hôtes d'images connus (ceux de next.config.ts) : jamais d'URL arbitraire téléchargée par le serveur. */
function allowedHost(hostname: string): boolean {
  return hostname === "s4.anilist.co" || hostname === "cdn.discordapp.com" || hostname === process.env.BLOB_PUBLIC_HOST;
}

const MAX_BYTES = 3 * 1024 * 1024;
const TYPES = new Set(["image/png", "image/jpeg", "image/gif"]);
/** Formats convertis en PNG par sharp : les créations originales sont enregistrées en WebP (éditeur du catalogue). */
const CONVERTED = new Set(["image/webp"]);
/** Largeur maximale d'une illustration passée à Satori (les fuda des images font au plus ~400 px). */
const MAX_WIDTH = 640;

/**
 * Réglages d'une illustration : teinte Gold, largeur maximale, JPEG plutôt que PNG pour une image sans transparence,
 * et orientation de la carte (miroir, rotation en degrés : cadrage de l'éditeur du catalogue, lib/catalog/framing.ts).
 */
export type ImageOptions = { gold?: boolean; maxWidth?: number; jpeg?: boolean; mirror?: boolean; rotate?: number };

/**
 * Illustration retravaillée pour Satori : WebP converti en PNG, réduite à `maxWidth`, et teinte Gold du site appliquée
 * si demandé (Satori ignore les filtres CSS). Un JPEG, PNG ou GIF assez étroit (largeur lue dans son en-tête) passe tel
 * quel, sans sharp. `jpeg` : une image retravaillée sans transparence sort en JPEG (cinq à dix fois plus léger qu'en
 * PNG dans la data URI et pour le moteur de rendu). Null si sharp manque et que le format l'exige.
 */
export async function processImage(body: Buffer, type: string, opts: ImageOptions = {}): Promise<{ body: Buffer; type: string } | null> {
  const maxWidth = opts.maxWidth ?? MAX_WIDTH;
  const width = imageWidth(body, type);
  const tooWide = width !== null && width > maxWidth;
  if (!opts.gold && !opts.mirror && !opts.rotate && !CONVERTED.has(type) && !tooWide) return { body, type };
  const sharp = await loadSharp();
  if (!sharp) return CONVERTED.has(type) ? null : { body, type };
  let image = sharp(body).rotate().resize({ width: maxWidth, withoutEnlargement: true });
  if (opts.gold) image = image.recomb(GOLD_TONE.matrix.map((row) => [...row]) as [[number, number, number], [number, number, number], [number, number, number]]).linear(GOLD_TONE.slope, GOLD_TONE.intercept);
  if (opts.mirror) image = image.flop();
  // Une seule rotation par passe sharp (la première suit l'EXIF) : l'angle de la carte passe dans une seconde, coins
  // transparents, donc jamais en JPEG
  if (opts.rotate) image = sharp(await image.png().toBuffer()).rotate(opts.rotate, { background: { r: 0, g: 0, b: 0, alpha: 0 } });
  if (opts.jpeg && !opts.rotate && !(await image.metadata()).hasAlpha) return { body: await image.jpeg({ quality: 82 }).toBuffer(), type: "image/jpeg" };
  return { body: await image.png().toBuffer(), type: "image/png" };
}

const locals = new Map<string, Promise<string | null>>();

/**
 * Image du dossier public en data URI pour Satori (décors du parrainage…), gardée en mémoire : un WebP est converti
 * en PNG par sharp (Satori ne le lit pas) et réduit à `maxWidth`. null si le fichier ou sharp manque.
 */
export function localImage(publicPath: string, maxWidth = 1200): Promise<string | null> {
  let image = locals.get(publicPath);
  if (!image) {
    image = (async () => {
      const body = await readFile(join(process.cwd(), "public", publicPath.replace(/^\/+/, "")));
      if (/\.webp$/i.test(publicPath)) {
        const sharp = await loadSharp();
        if (!sharp) return null;
        const png = await sharp(body).resize({ width: maxWidth, withoutEnlargement: true }).png().toBuffer();
        return `data:image/png;base64,${png.toString("base64")}`;
      }
      return `data:${/\.jpe?g$/i.test(publicPath) ? "image/jpeg" : "image/png"};base64,${body.toString("base64")}`;
    })().catch(() => null);
    locals.set(publicPath, image);
  }
  return image;
}

/**
 * Image distante en data URI, ou null (hôte inconnu, format que Satori ne lit pas, délai dépassé).
 * Les avatars Discord sont demandés en PNG : Satori ne décode pas le WebP. `opts.maxWidth` : largeur au-delà de
 * laquelle l'image est réduite (taille de la fuda qui l'affiche ; 640 px par défaut).
 */
export async function remoteImage(raw: string | null | undefined, timeoutMs = 3_000, opts: ImageOptions = {}): Promise<string | null> {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !allowedHost(url.hostname)) return null;
  if (url.hostname === "cdn.discordapp.com") {
    url.pathname = url.pathname.replace(/\.(webp|gif)$/, ".png");
    url.searchParams.set("size", "256");
  }
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
    const type = res.headers.get("content-type")?.split(";")[0].trim() ?? "";
    if (!res.ok || !(TYPES.has(type) || CONVERTED.has(type))) return null;
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > MAX_BYTES) return null;
    const image = await processImage(body, type, opts);
    return image ? `data:${image.type};base64,${image.body.toString("base64")}` : null;
  } catch {
    return null;
  }
}
