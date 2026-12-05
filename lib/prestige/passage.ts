import { heritageCap } from "./heritage";

// Choix d'un passage de prestige : améliorations et cartes Prestige actives. Logique pure, partagée par le parcours
// (components/prestige/RebirthFlow.tsx) et le serveur, qui revérifie tout sous le verrou du joueur
// (server/prestige/prestige-core.ts) : ce que coche le joueur n'est qu'une proposition.

/** Ce que le client envoie : des exemplaires désignés et des cartes cochées, rien d'autre. */
export type PassageSelection = {
  /** Exemplaires désignés à améliorer : cartes Prestige et gravées (un niveau de plus). */
  upgradeCopyIds: readonly string[];
  /** Cartes cochées : leur plus ancien exemplaire ordinaire devient carte Prestige (niveau 1). */
  upgradeCardIds: readonly string[];
  /** Cartes Prestige désignées actives (actives ou dormantes aujourd'hui, ou ordinaire améliorée par son id). */
  activeCopyIds: readonly string[];
  /** Cartes cochées à l'amélioration dont la nouvelle carte Prestige devient active. */
  activeCardIds: readonly string[];
};

export type PassageSlots = { upgradeSlots: number; activeSlots: number };

/** Choix refusé, avec les cartes et exemplaires à décocher (vides quand c'est le nombre ou un doublon qui pèche). */
export type SelectionProblem = { code: "UPGRADE_INVALID" | "ACTIVE_INVALID"; cardIds: string[]; copyIds: string[] };

const hasDuplicate = (ids: readonly string[]) => new Set(ids).size !== ids.length;

/**
 * Ce qui cloche dans un choix, sans lire la base : un doublon, plus d'améliorations ou d'actives que de places, ou
 * une active désignée par sa carte qui n'est pas cochée à l'amélioration (seule une carte qui devient Prestige à ce
 * passage se désigne par sa carte). Null : rien à redire avant la relecture sous verrou.
 */
export function selectionProblem(sel: PassageSelection, slots: PassageSlots): SelectionProblem | null {
  if (hasDuplicate(sel.upgradeCopyIds) || hasDuplicate(sel.upgradeCardIds) || sel.upgradeCopyIds.length + sel.upgradeCardIds.length > slots.upgradeSlots) {
    return { code: "UPGRADE_INVALID", cardIds: [], copyIds: [] };
  }
  if (hasDuplicate(sel.activeCopyIds) || hasDuplicate(sel.activeCardIds) || sel.activeCopyIds.length + sel.activeCardIds.length > slots.activeSlots) {
    return { code: "ACTIVE_INVALID", cardIds: [], copyIds: [] };
  }
  const upgraded = new Set(sel.upgradeCardIds);
  const orphans = sel.activeCardIds.filter((id) => !upgraded.has(id));
  return orphans.length > 0 ? { code: "ACTIVE_INVALID", cardIds: orphans, copyIds: [] } : null;
}

/**
 * Un exemplaire peut-il encore monter d'un niveau ? Non au niveau maximum (prestige.heritageMax, cinq au plus) ; un
 * plafond abaissé dans l'admin arrête la progression sans retirer le niveau acquis.
 */
export function canUpgrade(copy: { heritage: number }, rules: { heritageMax: number }): boolean {
  return copy.heritage < heritageCap(rules);
}

/**
 * Actives proposées à l'arrivée sur leur étape, dans la limite des places : d'abord ce que le joueur vient de choisir
 * à l'amélioration (ses cartes Prestige qui montent d'un niveau, puis les cartes qui deviennent Prestige), ensuite ses
 * autres actives d'aujourd'hui. Une carte Prestige qu'il n'a pas touchée à ce passage est donc la première à dormir
 * (retour d'un joueur au P2, 04/12 : ses nouvelles cartes s'endormaient derrière ses anciennes actives).
 */
export function activePreselection(
  input: { upgraded: readonly string[]; promoted: readonly string[]; currentActives: readonly string[] },
  slots: number,
): { copyIds: string[]; cardIds: string[] } {
  let left = Math.max(0, Math.trunc(slots));
  const take = (ids: readonly string[]) => {
    const out = [...new Set(ids)].slice(0, left);
    left -= out.length;
    return out;
  };
  const upgraded = take(input.upgraded);
  const cardIds = take(input.promoted);
  const chosen = new Set(upgraded);
  const others = take(input.currentActives.filter((id) => !chosen.has(id)));
  return { copyIds: [...upgraded, ...others], cardIds };
}
