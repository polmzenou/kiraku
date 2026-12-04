export const CARD_IMAGE_LIMIT = 4 * 1024 * 1024;
export const CARD_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export function imageSignature(bytes: Uint8Array): string | null {
  if (bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && [137,80,78,71,13,10,26,10].every((n, i) => bytes[i] === n)) return "image/png";
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  if (bytes.length >= 16 && ascii(0,4) === "RIFF" && ascii(8,12) === "WEBP") return "image/webp";
  return null;
}
/** Vidéo d'une carte Kinema : un MP4 déjà converti dans le navigateur de l'admin (boucle muette, quelques secondes). */
export const CARD_VIDEO_LIMIT = 8 * 1024 * 1024;
export const CARD_VIDEO_TYPES = ["video/mp4"];
/** Marques ISO BMFF d'un MP4 lisible partout (boîte `ftyp` en tête du fichier). */
const MP4_BRANDS = ["isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V "];
export function videoSignature(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  return ascii(4, 8) === "ftyp" && MP4_BRANDS.includes(ascii(8, 12)) ? "video/mp4" : null;
}
/**
 * Médias d'une apparence : l'image détourée vient des mêmes hôtes que l'image d'une carte (next/image plante sur les
 * autres) ; la vidéo Kinema, de notre stockage seulement, en MP4.
 */
export function validAppearanceMedia(appearance: { cutoutUrl?: string; videoUrl?: string }, blobHost?: string): boolean {
  return (!appearance.cutoutUrl || validCardImageUrl(appearance.cutoutUrl, blobHost))
    && (!appearance.videoUrl || validCardVideoUrl(appearance.videoUrl, blobHost));
}
export function validCardVideoUrl(raw: string, blobHost?: string): boolean {
  try { const u = new URL(raw); return u.protocol === "https:" && !u.username && !u.password && !u.port && !u.search && !u.hash &&
    Boolean(blobHost && u.hostname === blobHost && u.pathname.startsWith("/cards/") && u.pathname.endsWith(".mp4")); }
  catch { return false; }
}
export function validCardImageUrl(raw: string, blobHost?: string): boolean {
  try { const u = new URL(raw); return u.protocol === "https:" && !u.username && !u.password && !u.port &&
    (u.hostname === "s4.anilist.co" || Boolean(blobHost && u.hostname === blobHost && u.pathname.startsWith("/cards/"))); }
  catch { return false; }
}
