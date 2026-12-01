// Compte à rebours du stock gratuit (ou de l'Encens) arrivé à zéro : quand redemander la page au serveur, qui
// recalcule tout. Plusieurs comptes à rebours sur la même échéance (panneau, vitrine, récap) ne demandent qu'un seul
// rendu serveur ; si le serveur renvoie encore la même échéance (horloge de l'appareil en avance), nouvel essai un
// peu plus tard, trois fois au plus. Fonction pure, appelée par useBoosterCountdown.

/** Attente entre deux essais pour une même échéance. */
export const COUNTDOWN_RETRY_MS = 15_000;
/** Essais au plus pour une même échéance. */
export const COUNTDOWN_MAX_REFRESHES = 3;

/** Rafraîchissements déjà demandés pour une échéance : le dernier (heure de l'appareil, ms) et leur nombre. */
export type RefreshSeen = { at: number; count: number };

/**
 * Faut-il redemander la page maintenant ? Non si les essais sont épuisés ou si le dernier date de moins de 15 s,
 * ni tant que l'onglet est caché (on attend son retour).
 */
export function countdownRefreshDue(seen: RefreshSeen | undefined, now: number, visible: boolean): boolean {
  if (seen && (seen.count >= COUNTDOWN_MAX_REFRESHES || now - seen.at < COUNTDOWN_RETRY_MS)) return false;
  return visible;
}

// Écran qui attend que le serveur franchisse une échéance (expédition rentrée, fin du repos, nouveau jour) : la page
// est redemandée tant que le serveur renvoie le même état, vite au début puis une fois par minute (horloge de
// l'appareil en avance, clôture en échec retentée par le serveur, onglet resté ouvert).

/** Attentes successives avant chaque nouvel essai ; la dernière se répète tant que l'écran attend. */
export const DEADLINE_RETRY_MS = [1_500, 5_000, 15_000, 30_000, 60_000] as const;

/** Attente avant l'essai n° `attempt` (0 = le premier, juste après l'échéance). */
export function deadlineRetryDelay(attempt: number): number {
  const i = Math.min(Math.max(0, Math.floor(attempt)), DEADLINE_RETRY_MS.length - 1);
  return DEADLINE_RETRY_MS[i];
}

/** Rendu serveur trop ancien au retour sur l'onglet ou l'appli (mise en veille) : la page est redemandée. */
export const STALE_VIEW_MS = 30_000;

/** Faut-il redemander la page au retour sur l'onglet ? `renderedAt` et `now` sur l'horloge du serveur. */
export function viewStaleOnReturn(renderedAt: number, now: number): boolean {
  return now - renderedAt >= STALE_VIEW_MS;
}
