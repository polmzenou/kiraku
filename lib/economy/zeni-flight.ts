// Vol des pièces de Zeni (réclamation d'une mission ou de la récompense quotidienne) : combien de pièces, leur
// trajectoire du bouton jusqu'au solde de l'en-tête, et la montée du chiffre. Calculs purs, sans hasard ni DOM ;
// le lanceur (components/economy/zeni-flight.ts) les joue en Web Animations.

export type Point = { x: number; y: number };

/** Une image clé : centre de la pièce (repère de la fenêtre), échelle, rotation (degrés), opacité, place dans le vol. */
export type CoinFrame = { x: number; y: number; scale: number; rotate: number; opacity: number; offset: number };

export type CoinPath = { frames: CoinFrame[]; delay: number; duration: number };

/** Écart entre deux départs de pièces (ms). */
export const COIN_STAGGER = 55;
/** Durée du vol d'une pièce (ms), gerbe comprise. */
export const COIN_DURATION = 900;
/** Fin de la gerbe autour du bouton, en part du vol. */
const BURST_END = 0.22;
/** Arrivée sur la pièce de l'en-tête, en part du vol ; le reste, la pièce s'y fond. */
export const LAND_OFFSET = 0.94;

/** Plus le gain est gros, plus il y a de pièces : 4 à 10, 4 au plus en effets allégés. */
export function coinCount(amount: number, level: "full" | "lite"): number {
  if (!(amount > 0)) return 0;
  const n = Math.min(10, Math.max(4, Math.round(1 + Math.log10(amount) * 3)));
  return level === "lite" ? Math.min(n, 4) : n;
}

/**
 * Trajectoire de la pièce i sur n : une gerbe en éventail vers le haut autour du bouton, puis une courbe (Bézier
 * quadratique, de part et d'autre selon la pièce) qui accélère jusqu'à la pièce de l'en-tête, où elle se fond.
 */
export function coinPath(i: number, n: number, from: Point, to: Point): CoinPath {
  const side = i % 2 === 0 ? 1 : -1;
  // Éventail de 140° centré vers le haut
  const angle = ((n > 1 ? i / (n - 1) - 0.5 : 0) * 140 - 90) * (Math.PI / 180);
  const radius = 30 + ((i * 37) % 16);
  const burst = { x: from.x + Math.cos(angle) * radius, y: from.y + Math.sin(angle) * radius };

  // Point de contrôle : milieu du trajet, écarté perpendiculairement (un côté sur deux)
  const dx = to.x - burst.x;
  const dy = to.y - burst.y;
  const length = Math.hypot(dx, dy) || 1;
  const bend = (60 + ((i * 23) % 40)) * side;
  const control = { x: (burst.x + to.x) / 2 + (-dy / length) * bend, y: (burst.y + to.y) / 2 + (dx / length) * bend };
  const bezier = (t: number): Point => ({
    x: (1 - t) ** 2 * burst.x + 2 * (1 - t) * t * control.x + t ** 2 * to.x,
    y: (1 - t) ** 2 * burst.y + 2 * (1 - t) * t * control.y + t ** 2 * to.y,
  });

  const spin = side * (200 + (i % 4) * 25);
  const frames: CoinFrame[] = [
    { ...from, scale: 0.4, rotate: 0, opacity: 0, offset: 0 },
    { ...burst, scale: 1, rotate: spin * 0.15, opacity: 1, offset: BURST_END },
  ];
  // Accélère vers l'en-tête : la part t du trajet est atteinte au temps t^(1/1.5) de la courbe
  for (const t of [0.25, 0.5, 0.75]) {
    frames.push({ ...bezier(t), scale: 1 - t * 0.3, rotate: spin * (0.15 + t * 0.85), opacity: 1, offset: BURST_END + (LAND_OFFSET - BURST_END) * t ** (1 / 1.5) });
  }
  frames.push({ ...to, scale: 0.65, rotate: spin, opacity: 1, offset: LAND_OFFSET });
  frames.push({ ...to, scale: 0.45, rotate: spin, opacity: 0, offset: 1 });

  return { frames, delay: i * COIN_STAGGER, duration: COIN_DURATION + (i % 3) * 40 };
}

/** Moment (ms depuis le lancer) où la pièce touche le solde. */
export const landsAt = (path: CoinPath) => path.delay + path.duration * LAND_OFFSET;

/** Chiffre du solde pendant sa montée (ease-out), entier, égal à `to` au bout. */
export function countUp(from: number, to: number, progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  if (p === 1) return to;
  return Math.round(from + (to - from) * (1 - (1 - p) ** 3));
}
