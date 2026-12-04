import type { SettingValue } from "@/lib/settings/defaults";

// Guide des prix du Marché (modale « Règles du marché ») : fourchette indicative par rareté, placée sur une échelle
// logarithmique pour que 10 Zeni et 17 000 Zeni tiennent sur la même barre.

export type PriceGuide = SettingValue<"market.priceGuide">;

export type GuideRow = {
  rarity: string;
  min: number;
  /** null : « ou plus », la barre file jusqu'au bout. */
  max: number | null;
  /** Début et fin de la barre, de 0 à 1. */
  from: number;
  to: number;
};

/** Marge au-dessus du plus haut prix connu, pour qu'une fourchette fermée ne touche jamais le bord. */
const HEADROOM = 1.6;

/** Lignes du guide dans l'ordre du registre ; une rareté sans fourchette, ou absente du registre, n'apparaît pas. */
export function guideRows(guide: PriceGuide, order: readonly string[]): GuideRow[] {
  const known = order.filter((r) => guide[r] !== undefined);
  if (known.length === 0) return [];
  const prices = known.flatMap((r) => [guide[r]!.min, guide[r]!.max ?? guide[r]!.min]).filter((p) => p > 0);
  const low = Math.log10(Math.max(1, Math.min(...prices) / 2));
  const high = Math.log10(Math.max(...prices) * HEADROOM);
  const span = Math.max(high - low, 1e-9);
  const at = (price: number) => Math.min(1, Math.max(0, (Math.log10(Math.max(price, 1)) - low) / span));
  return known.map((rarity) => {
    const { min, max } = guide[rarity]!;
    // Un prix unique reste visible : une petite barre centrée sur lui
    const from = at(min);
    const to = max === null ? 1 : Math.max(at(max), from + 0.015);
    return { rarity, min, max, from: max === min ? Math.max(0, from - 0.0075) : from, to };
  });
}
