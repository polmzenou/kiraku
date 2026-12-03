// Règles de la boucle vidéo d'une carte Kinema, appliquées dans le navigateur de l'admin avant l'envoi : une carte ne
// s'affiche jamais au-delà de ~540 px de large, une boucle de quelques secondes suffit, et le joueur ne doit charger
// qu'environ 1 Mo. Fonctions pures, testées sans navigateur (components/admin/catalog/kinema-convert.ts les applique).

export const KINEMA_VIDEO = {
  /** Largeur maximale de la vidéo stockée (la grande fiche fait ~520 px de large). */
  maxWidth: 540,
  /** Hauteur maximale : une source très haute est réduite pour tenir dans une carte 5:7. */
  maxHeight: 960,
  /** Cadence maximale : au-delà, une boucle d'anime n'y gagne rien et pèse plus lourd. */
  maxFps: 24,
  /** Durée maximale de la boucle, en secondes (au-delà, la suite est coupée). */
  maxSeconds: 6,
  /** Débit visé à l'encodage, en bits par seconde (~0,9 Mo pour 6 s). */
  bitrate: 1_200_000,
  /** Un MP4 déjà léger est envoyé tel quel, sans réencodage. */
  keepAsIsBytes: 2 * 1024 * 1024,
} as const;

/** Taille de sortie : ratio gardé, dans les bornes, côtés pairs (exigés par l'encodeur H.264). */
export function targetSize(width: number, height: number, max = KINEMA_VIDEO): { width: number; height: number } {
  if (!(width > 0 && height > 0)) throw new Error("taille de vidéo invalide");
  const scale = Math.min(1, max.maxWidth / width, max.maxHeight / height);
  const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);
  return { width: even(width * scale), height: even(height * scale) };
}

/**
 * Durée d'affichage d'une image de GIF, en millisecondes. Les navigateurs affichent les images de 10 ms ou moins
 * pendant 100 ms (GIF mal réglés) : la vidéo fait de même, pour garder la vitesse que l'admin voit dans son navigateur.
 */
export function gifFrameMs(durationMs: number | null | undefined): number {
  return durationMs == null || !Number.isFinite(durationMs) || durationMs <= 10 ? 100 : durationMs;
}

export type PlannedFrame = { index: number; timestamp: number; duration: number };

/**
 * Images à encoder, à partir des durées (ms) des images du GIF : une image par créneau de 1/maxFps seconde au plus
 * (une image plus courte que le créneau est fusionnée dans la précédente, qui s'allonge d'autant), et rien après
 * maxSeconds. Horodatages et durées en secondes, comme mediabunny les attend.
 */
export function planGifFrames(durationsMs: readonly (number | null | undefined)[], opts: { maxFps: number; maxSeconds: number } = KINEMA_VIDEO): PlannedFrame[] {
  const slot = 1000 / opts.maxFps;
  const limit = opts.maxSeconds * 1000;
  const frames: { index: number; start: number; end: number }[] = [];
  let t = 0;
  for (let index = 0; index < durationsMs.length && t < limit; index++) {
    const start = t;
    const end = Math.min(limit, t + gifFrameMs(durationsMs[index]));
    t = end;
    const last = frames.at(-1);
    // Trop tôt après l'image gardée précédente : celle-ci reste affichée jusqu'à la fin de l'image fusionnée
    if (last && start - last.start < slot) last.end = end;
    else frames.push({ index, start, end });
  }
  return frames.map((f) => ({ index: f.index, timestamp: f.start / 1000, duration: (f.end - f.start) / 1000 }));
}

export type VideoFacts = { width: number; height: number; bytes: number; seconds: number };

/** Un MP4 déjà dans les bornes (taille d'image, poids, durée) part tel quel ; sinon il est réencodé. */
export function mp4NeedsReencode(v: VideoFacts, max = KINEMA_VIDEO): boolean {
  return v.width > max.maxWidth || v.height > max.maxHeight || v.bytes > max.keepAsIsBytes || v.seconds > max.maxSeconds + 0.05;
}
