// Budget de vidéos de fuda qui jouent en même temps (cartes Kinema) : chaque lecture décode une vidéo, et une
// vitrine pleine de Kinema ferait chauffer un téléphone. Au-delà du budget, la carte garde son image fixe.

export const VIDEO_BUDGET = 3;
let used = 0;

/** Réserve une place ; renvoie de quoi la rendre (une seule fois), ou null si le budget est plein. */
export function acquireVideo(max = VIDEO_BUDGET): (() => void) | null {
  if (used >= max) return null;
  used++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    used--;
  };
}

/** Places prises (tests). */
export function videosPlaying(): number {
  return used;
}
