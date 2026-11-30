// Largeur d'une image lue dans son en-tête (PNG, JPEG, GIF), sans la décoder : les images de partage ne passent une
// illustration par sharp que si elle doit être convertie, teintée ou réduite (server/og/assets.ts).

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Largeur en pixels, ou null (format inconnu, en-tête illisible). */
export function imageWidth(body: Uint8Array, type: string): number | null {
  if (type === "image/png") {
    // Signature (8 octets), longueur et type du premier bloc (IHDR), puis largeur sur 4 octets
    if (body.length < 24 || body[0] !== 0x89 || body[1] !== 0x50 || body[12] !== 0x49 || body[13] !== 0x48) return null;
    return ((body[16] << 24) | (body[17] << 16) | (body[18] << 8) | body[19]) >>> 0;
  }
  if (type === "image/gif") {
    if (body.length < 10 || body[0] !== 0x47 || body[1] !== 0x49 || body[2] !== 0x46) return null;
    return body[6] | (body[7] << 8);
  }
  if (type === "image/jpeg") {
    if (body.length < 4 || body[0] !== 0xff || body[1] !== 0xd8) return null;
    // Segments jusqu'au premier « début de trame » (SOFn), qui porte la hauteur puis la largeur
    let i = 2;
    while (i + 9 < body.length) {
      if (body[i] !== 0xff) return null;
      const marker = body[i + 1];
      if (marker === 0xff) {
        i += 1;
        continue;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        i += 2;
        continue;
      }
      if (SOF.has(marker)) return (body[i + 7] << 8) | body[i + 8];
      i += 2 + ((body[i + 2] << 8) | body[i + 3]);
    }
    return null;
  }
  return null;
}
