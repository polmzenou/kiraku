import "server-only";
import { CARD_IMAGE_LIMIT, CARD_IMAGE_TYPES, imageSignature } from "@/lib/catalog/media";
import { loadSharp } from "./sharp";

// Téléversements de l'admin (images des cartes, bannières Nouveautés, vidéos Kinema) : lecture bornée du corps,
// contrôle du type et de la signature, puis, pour les images, WebP redimensionné par sharp.

/** Fichier du champ « file » d'un envoi multipart, contrôlé : limite, types annoncés acceptés et signature des octets. */
export type UploadRule = { limit: number; types: readonly string[]; signature: (bytes: Uint8Array) => string | null };
export type MediaUpload<E extends string> =
  | { ok: true; bytes: Uint8Array; type: string; size: number }
  | { ok: false; status: 400 | 413 | 500; error: E | "UPLOAD_FAILED" };

/**
 * Le corps est lu par morceaux et borné avant l'analyse, requêtes découpées comprises ; le type annoncé doit
 * correspondre à la signature du fichier. `invalid` et `tooLarge` sont les codes d'erreur renvoyés au client.
 */
export async function readUpload<E extends string>(request: Request, rule: UploadRule, invalid: E, tooLarge: E): Promise<MediaUpload<E>> {
  const { limit } = rule;
  const length = Number(request.headers.get("content-length"));
  if (length > limit + 20_000) return { ok: false, status: 413, error: tooLarge };
  const reader = request.body?.getReader();
  if (!reader) return { ok: false, status: 400, error: invalid };
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit + 20_000) {
      await reader.cancel();
      return { ok: false, status: 413, error: tooLarge };
    }
    chunks.push(value);
  }
  try {
    const form = await new Response(Buffer.concat(chunks), { headers: { "content-type": request.headers.get("content-type") || "" } }).formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0 || file.size > limit || !rule.types.includes(file.type)) return { ok: false, status: 400, error: invalid };
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (rule.signature(bytes) !== file.type) return { ok: false, status: 400, error: invalid };
    return { ok: true, bytes, type: file.type, size: file.size };
  } catch (error) {
    console.error("[upload] corps illisible", error);
    return { ok: false, status: 500, error: "UPLOAD_FAILED" };
  }
}

export type ImageUpload = MediaUpload<"IMAGE_INVALID" | "IMAGE_TOO_LARGE">;

/** Image du champ « file » d'un envoi multipart (JPEG, PNG ou WebP). */
export function readImageUpload(request: Request, limit = CARD_IMAGE_LIMIT): Promise<ImageUpload> {
  return readUpload(request, { limit, types: CARD_IMAGE_TYPES, signature: imageSignature }, "IMAGE_INVALID", "IMAGE_TOO_LARGE");
}

/** WebP orienté, sans métadonnées, au plus `width` px de large. Sans sharp (binaire absent), l'original est gardé. */
export async function optimizeImage(bytes: Uint8Array, type: string, width: number): Promise<{ data: Buffer; type: string; extension: string }> {
  try {
    const sharp = await loadSharp();
    if (!sharp) throw new Error("sharp indisponible");
    const data = await sharp(bytes, { limitInputPixels: 40_000_000 }).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
    return { data, type: "image/webp", extension: "webp" };
  } catch (error) {
    console.error("[image-upload] optimisation impossible, original gardé", error);
    return { data: Buffer.from(bytes), type, extension: type === "image/jpeg" ? "jpg" : type === "image/png" ? "png" : "webp" };
  }
}
