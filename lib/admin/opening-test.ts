import type { SealedKind } from "@/lib/boosters/draw";
import type { CardView, DroppedSealedView, OpenedBoosterView, OpenedCardView } from "@/lib/boosters/view";
import type { Rarity } from "@/lib/catalog/rarity";
import { rollFrescoDrops } from "@/lib/fresco/draw";
import { cellCount } from "@/lib/fresco/grid";
import type { Rng } from "@/lib/rng";
import { earnedRewards } from "@/lib/fresco/progress";
import type { FrescoDropView } from "@/lib/fresco/view";

// Banc de test de l'ouverture (admin) : tirages factices, jamais envoyés au serveur ni enregistrés.

export const OPENING_TEST_SCENARIOS = ["all", "mythic", "ar", "gold", "visual", "br", "vr", "mr", "sr", "kr", "xr", "event", "none", "dropDivin", "dropSpared", "dropRuined"] as const;
export type OpeningTestScenario = (typeof OPENING_TEST_SCENARIOS)[number];

/** Grosses cartes de chaque scénario ; « none » finit sur une Légendaire, qui n'allume pas l'aurore. */
const FINALE: Record<OpeningTestScenario, Rarity[]> = {
  all: ["MYTHIC", "AR", "GOLD"],
  mythic: ["MYTHIC"],
  ar: ["AR"],
  gold: ["GOLD"],
  visual: ["BR", "VR", "MR", "SR", "KR", "XR"],
  br: ["BR"],
  vr: ["VR"],
  mr: ["MR"],
  sr: ["SR"],
  kr: ["KR"],
  xr: ["XR"],
  event: ["NOEL", "HALLOWEEN", "PAQUES"],
  none: ["LEGENDARY"],
  dropDivin: ["LEGENDARY"],
  dropSpared: ["LEGENDARY"],
  dropRuined: ["LEGENDARY"],
};

/** Sachet scellé qui tombe dans le scénario (le dernier booster se transforme), sinon null. */
export function testDrop(scenario: OpeningTestScenario, run: number): DroppedSealedView | null {
  if (scenario === "dropDivin") return { id: `test-drop-${run}`, kind: "divin", position: 0 };
  if (scenario === "dropSpared" || scenario === "dropRuined") return { id: `test-drop-${run}`, kind: "apocalypse", position: 0 };
  return null;
}

/**
 * Ouverture factice du sachet scellé du scénario : Divin (Épiques puis une Mythique ou mieux), ou
 * Apocalyptique épargné (contenu divin) ou ruiné (Communes et Peu communes).
 */
export function testSealedBooster(pool: OpeningTestPool, scenario: OpeningTestScenario, run: number): OpenedBoosterView {
  const kind: SealedKind = scenario === "dropSpared" || scenario === "dropRuined" ? "apocalypse" : "divin";
  const apocalypse = scenario === "dropRuined" ? "RUINED" : scenario === "dropSpared" ? "SPARED" : null;
  const rarities: Rarity[] = apocalypse === "RUINED" ? ["COMMON", "COMMON", "COMMON", "UNCOMMON"] : ["EPIC", "EPIC", "LEGENDARY", run % 3 ? "MYTHIC" : "AR"];
  const cards = rarities.flatMap((rarity, i): OpenedCardView[] => {
    const card = pick(pool, rarity, run * 4 + i);
    return card ? [{ ...card, userCardId: `test-sealed-${run}-${i}`, isNew: i % 2 === 0, featured: false }] : [];
  });
  return {
    id: `test-sealed-${run}`,
    golden: false,
    divine: apocalypse !== "RUINED",
    sealed: kind,
    apocalypse,
    pityTriggered: false,
    featuredHit: false,
    featuredPityTriggered: false,
    zeniSpent: 0,
    cards,
  };
}
/** Remplissage d'un booster, dans l'ordre (la révélation retrie de toute façon par rareté). */
const FILLER: Rarity[] = ["COMMON", "UNCOMMON", "COMMON", "RARE", "UNCOMMON", "EPIC", "COMMON", "RARE", "COMMON", "UNCOMMON"];

/** Cartes disponibles par rareté (lues en base par la page). */
export type OpeningTestPool = Partial<Record<Rarity, CardView[]>>;

/** Carte de la rareté voulue ; à défaut en base, une autre carte réétiquetée (aperçu visuel seulement). */
function pick(pool: OpeningTestPool, rarity: Rarity, n: number): CardView | null {
  const own = pool[rarity];
  const list = own?.length ? own : (pool.MYTHIC?.length ? pool.MYTHIC : Object.values(pool).find((cards) => cards?.length));
  const card = list?.[n % list.length];
  return card ? { ...card, rarity } : null;
}

/**
 * `count` boosters de `cardsPerBooster` cartes : les grosses cartes du scénario sont réparties en
 * partant du dernier booster, le reste est du remplissage ; si elles ne tiennent pas toutes, les plus rares restent.
 * Ids uniques par essai (`run`).
 */
export function testBoosters({ pool, scenario, count, cardsPerBooster, run }: {
  pool: OpeningTestPool;
  scenario: OpeningTestScenario;
  count: number;
  cardsPerBooster: number;
  run: number;
}): OpenedBoosterView[] {
  const size = Math.max(1, cardsPerBooster);
  const finale = FINALE[scenario].slice(-count * size);
  const slots: Rarity[][] = Array.from({ length: count }, () => []);
  finale.forEach((rarity, i) => {
    const booster = slots[count - 1 - (i % count)];
    if (booster && booster.length < size) booster.push(rarity);
  });
  let n = 0;
  return slots.map((big, b) => {
    const rarities = [...FILLER.slice((b * 3) % FILLER.length), ...FILLER].slice(0, size - big.length).concat(big);
    const cards = rarities.flatMap((rarity, i): OpenedCardView[] => {
      const card = pick(pool, rarity, n++);
      return card ? [{ ...card, userCardId: `test-${run}-${b}-${i}`, isNew: (b + i) % 3 === 0, featured: false }] : [];
    });
    return {
      id: `test-${run}-${b}`,
      golden: false,
      divine: false,
      pityTriggered: false,
      featuredHit: false,
      featuredPityTriggered: false,
      zeniSpent: 0,
      cards,
    };
  });
}

/** Fresque du banc de test (admin seulement, brouillons compris) : tous ses fragments, pour l'aperçu. */
export type OpeningTestFresco = { id: string; name: string; cols: number; rows: number; imageUrl: string; pieces: { position: number; imageUrl: string }[] };

/**
 * Fragment factice glissé dans le dernier booster, tiré comme en jeu (rollFrescoDrops) : une case manquante au
 * hasard, jamais deux fois la même. `before` : cases déjà tombées sur le banc ; une fresque complète repart de zéro.
 * Renvoie le fragment et les cases possédées après lui.
 */
export function testFrescoDrop(fresco: OpeningTestFresco, before: ReadonlySet<number>, rng: Rng): { drop: FrescoDropView<OpenedCardView>; owned: Set<number> } {
  const grid = { cols: fresco.cols, rows: fresco.rows };
  const total = cellCount(grid);
  const start = before.size >= total ? new Set<number>() : new Set(before);
  const [rolled] = rollFrescoDrops(rng, {
    count: 1,
    rate: 10_000,
    boosterTypeId: "banc",
    candidates: [{ id: fresco.id, grid, weight: 1, boosterTypeIds: [] }],
    owned: new Map([[fresco.id, start]]),
  });
  const position = rolled!.position;
  const after = new Set(start).add(position);
  const owned = fresco.pieces.filter((p) => after.has(p.position));
  const drop: FrescoDropView<OpenedCardView> = {
    fresco: {
      id: fresco.id,
      name: fresco.name,
      ...grid,
      pieces: owned,
      fullImageUrl: owned.length === total ? fresco.imageUrl : null,
      spoiler: false,
      spoilerKey: null,
    },
    position,
    rewards: earnedRewards(start, [position], grid).map((r) => ({ ...r, lotName: null, reward: null })),
  };
  return { drop, owned: after };
}
