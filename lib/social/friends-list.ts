// Liste /amis : en ligne d'abord, puis les derniers vus, puis par pseudo ; recherche et pages en mémoire (un joueur a
// au plus friends.max amis). Logique pure : testable sans base.

export type ListedFriend = { username: string; online: boolean; lastSeenAt: Date | null };

/** En ligne d'abord, puis vu le plus récemment (jamais vu en dernier), puis pseudo. */
export function compareFriends(a: ListedFriend, b: ListedFriend): number {
  if (a.online !== b.online) return a.online ? -1 : 1;
  const ta = a.lastSeenAt?.getTime() ?? -Infinity;
  const tb = b.lastSeenAt?.getTime() ?? -Infinity;
  if (ta !== tb) return tb - ta;
  const ua = a.username.toLowerCase();
  const ub = b.username.toLowerCase();
  return ua < ub ? -1 : ua > ub ? 1 : 0;
}

/** Amis triés, filtrés par `q` (pseudo, casse ignorée) et découpés en pages, avec les compteurs de l'en-tête. */
export function pageFriends<T extends ListedFriend>(
  friends: readonly T[],
  q: string,
  page: number,
  size: number,
): { items: T[]; hasMore: boolean; total: number; online: number } {
  const needle = q.trim().toLowerCase();
  const shown = (needle ? friends.filter((f) => f.username.toLowerCase().includes(needle)) : [...friends]).sort(compareFriends);
  return {
    items: shown.slice(page * size, page * size + size),
    hasMore: shown.length > (page + 1) * size,
    total: friends.length,
    online: friends.filter((f) => f.online).length,
  };
}
