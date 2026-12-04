// Content-Security-Policy stricte avec nonce (section « Sécurité applicative » du plan).

import { ADS_CSP, adsEnabled } from "./ads/config";

export const IMAGE_HOSTS = ["https://s4.anilist.co", "https://cdn.discordapp.com"] as const;

/** Stockage Blob public des médias de cartes (images téléversées, vidéos Kinema), s'il est configuré et bien formé. */
function blobOrigin(): string[] {
  const host = process.env.BLOB_PUBLIC_HOST;
  return host && /^[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/.test(host) ? [`https://${host}`] : [];
}

export function buildCsp(nonce: string, isDev: boolean): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(isDev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", `'nonce-${nonce}'`],
    "style-src-elem": ["'self'", `'nonce-${nonce}'`],
    // Motion et les composants utilisent des attributs style ; les balises restent protégées.
    "style-src-attr": ["'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", ...IMAGE_HOSTS, ...blobOrigin()],
    // Vidéos : fonds de thème servis par le site, boucles des cartes Kinema sur le stockage, aperçu local dans l'admin (blob:)
    "media-src": ["'self'", "blob:", ...blobOrigin()],
    "font-src": ["'self'"],
    // Ably : temps réel (WebSocket, et repli HTTP vers ses hôtes de secours) ; ably-js v2 passe par *.ably.net
    "connect-src": ["'self'", "wss://*.ably.net", "https://*.ably.net", "wss://*.ably.io", "https://*.ably.io", "https://*.ably-realtime.com", "wss://*.ably-realtime.com"],
    // service worker du Web Push (public/sw.js)
    "worker-src": ["'self'"],
    "manifest-src": ["'self'"],
    "form-action": ["'self'", "https://discord.com"],
    "frame-ancestors": ["'none'"],
    "base-uri": ["'self'"],
    "object-src": ["'none'"],
  };
  if (adsEnabled()) {
    // Annonces AdSense : uniquement les domaines Google listés dans lib/ads/config.ts
    directives["frame-src"] = ["'self'", ...ADS_CSP["frame-src"]];
    directives["img-src"].push(...ADS_CSP["img-src"]);
    directives["connect-src"].push(...ADS_CSP["connect-src"]);
  }
  const parts = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  if (!isDev) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
