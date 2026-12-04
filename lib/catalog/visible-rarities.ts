// Filtres par rareté : une rareté sans aucune carte publiée n'y apparaît pas (elle n'aurait rien à montrer).
// Celles qu'on doit garder malgré tout (filtre déjà choisi, cartes archivées possédées) restent proposées.
import { BASE_RARITIES } from "./rarity";

/** Raretés ayant au moins une carte, dans l'ordre du registre. */
export function publishedFromCounts(order: readonly string[], counts: Readonly<Record<string, number | undefined>>): string[] {
  return order.filter((r) => (counts[r] ?? 0) > 0);
}

/**
 * Anti-spoil : raretés que les joueurs peuvent voir, dans l'ordre du registre. Les raretés de base toujours ; les autres
 * dès qu'une de leurs cartes est sortie (publiée, ou archivée après l'avoir été : des joueurs la possèdent). Une rareté
 * préparée dans l'admin sans carte sortie n'apparaît nulle part côté joueur, ni dans le code de la page.
 */
export function revealedRarities(order: readonly string[], withCards: Iterable<string>): string[] {
  const released = new Set(withCards);
  return order.filter((r) => (BASE_RARITIES as readonly string[]).includes(r) || released.has(r));
}

/** Les pages de l'équipe (/admin, /en/admin…) voient tout le registre. */
export function isStaffPath(path: string | null | undefined): boolean {
  return !!path && /^(?:\/[a-z]{2})?\/admin(?:\/|$)/.test(path);
}

/** Garde les éléments dont la rareté est révélée (`revealed` null : liste inconnue, tout passe). */
export function onlyRevealed<T>(items: readonly T[], rarityOf: (item: T) => string, revealed: readonly string[] | null): T[] {
  if (!revealed) return [...items];
  const shown = new Set(revealed);
  return items.filter((item) => shown.has(rarityOf(item)));
}

/** Réglage indexé par rareté, réduit aux raretés révélées (`revealed` null : inchangé). */
export function pickRevealed<V>(byRarity: Readonly<Record<string, V>>, revealed: readonly string[] | null): Record<string, V> {
  if (!revealed) return { ...byRarity };
  const shown = new Set(revealed);
  return Object.fromEntries(Object.entries(byRarity).filter(([r]) => shown.has(r)));
}

/**
 * Raretés à proposer dans un filtre, dans l'ordre du registre : les publiées, plus `keep`. Sans liste des
 * publiées (`null` : pages sans base, anciens messages), toutes.
 */
export function visibleRarities(order: readonly string[], published: readonly string[] | null, keep: Iterable<string> = []): string[] {
  if (!published) return [...order];
  const shown = new Set([...published, ...keep]);
  return order.filter((r) => shown.has(r));
}
