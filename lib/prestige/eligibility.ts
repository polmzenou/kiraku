// Accès à la renaissance : dans chaque rareté, posséder en exemplaire ordinaire au moins le nombre de cartes distinctes
// publiées réglé pour cette rareté (prestige.requiredCount ; les cartes Prestige et les gravées ne comptent pas). Le
// nombre est plafonné au nombre de cartes publiées (le catalogue peut rétrécir) ; une rareté sans carte publiée, réglée
// à 0 ou absente du réglage ne compte pas. Fonctions pures : les décomptes viennent du serveur.

export type RarityRequirement = {
  rarity: string;
  /** Cartes publiées de la rareté. */
  published: number;
  /** Cartes distinctes publiées que le joueur possède en exemplaire ordinaire (ni Prestige ni gravée). */
  owned: number;
  /** Cartes exigées (réglage plafonné aux cartes publiées). */
  required: number;
  /** Le réglage dépasse les cartes publiées : il faut toutes les cartes de la rareté. */
  capped: boolean;
  met: boolean;
};

/** Cartes exigées dans une rareté : le réglage, plafonné aux cartes publiées (0 : la rareté ne compte pas). */
export function requiredCount(published: number, setting: number): number {
  if (published <= 0 || setting <= 0) return 0;
  return Math.min(Math.floor(setting), published);
}

export type Eligibility = {
  /** Une ligne par rareté qui compte, dans l'ordre du registre. */
  rows: RarityRequirement[];
  eligible: boolean;
  /** Raretés publiées absentes du réglage : l'admin les signale (elles ne comptent pas). */
  unset: string[];
};

export function eligibilityOf(input: {
  order: readonly string[];
  published: Readonly<Record<string, number>>;
  owned: Readonly<Record<string, number>>;
  required: Readonly<Record<string, number>>;
}): Eligibility {
  const rows: RarityRequirement[] = [];
  const unset: string[] = [];
  for (const rarity of input.order) {
    const published = input.published[rarity] ?? 0;
    if (published <= 0) continue;
    const setting = input.required[rarity];
    if (setting === undefined) {
      unset.push(rarity);
      continue;
    }
    const required = requiredCount(published, setting);
    if (required === 0) continue;
    const owned = Math.min(input.owned[rarity] ?? 0, published);
    rows.push({ rarity, published, owned, required, capped: setting > published, met: owned >= required });
  }
  return { rows, eligible: rows.length > 0 && rows.every((r) => r.met), unset };
}
