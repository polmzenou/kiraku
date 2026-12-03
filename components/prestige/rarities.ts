// Raretés telles que les montrent le parcours du passage et ses rites (jauges, récapitulatif, piles, nuée).

/** Rareté telle que l'affichent les jauges et le rite. */
export type RarityInfo = { key: string; seal: string; name: string; color: string };

/** Cartes parties, par rareté et dans l'ordre du registre (récapitulatif et piles du rite) ; les raretés vides ne comptent pas. */
export function departedByRarity(rarities: readonly RarityInfo[], departed: readonly { rarity: string; count: number }[]) {
  return rarities
    .map((r) => ({ ...r, count: departed.filter((d) => d.rarity === r.key).reduce((sum, d) => sum + d.count, 0) }))
    .filter((r) => r.count > 0);
}
