// Numéro d'une édition gravée, dans la transaction d'ouverture (client injecté : serveur ou tests). Le compteur
// (cardId, tirage) est créé au premier besoin avec la taille du moment, puis verrouillé ; le numéro est tiré au
// hasard parmi ceux qui restent. Deux ouvertures qui gravent la même carte passent l'une après l'autre sur ce verrou.
// Un numéro qui n'est plus porté (gravée recyclée, retirée ou regravée par l'équipe) revient au tirage : releaseSerials.
// Une gravée consacrée garde le sien.
import type { Rng } from "@/lib/rng";
import { pickFreeSerial, type Edition } from "@/lib/prestige/printing";
import type { Tx } from "../social/lock";

/** Compteur du tirage, créé au premier besoin avec `size` (un tirage ouvert garde la sienne), verrouillé jusqu'au commit. */
async function lockCounter(tx: Tx, cardId: string, printing: number, size: number): Promise<{ size: number; taken: number[] }> {
  await tx.$executeRaw`
    INSERT INTO "CardPrinting" ("cardId", "printing", "size") VALUES (${cardId}, ${printing}, ${size})
    ON CONFLICT ("cardId", "printing") DO NOTHING`;
  const [counter] = await tx.$queryRaw<{ size: number; taken: number[] }[]>`
    SELECT "size", "taken" FROM "CardPrinting" WHERE "cardId" = ${cardId} AND "printing" = ${printing} FOR UPDATE`;
  if (!counter) throw new Error(`Compteur de tirage introuvable (${cardId}, ${printing})`);
  return counter;
}

/** Marque le numéro comme sorti. Le déclencheur cardprinting_forward_only refuse un numéro hors du tirage ou déjà sorti. */
async function issue(tx: Tx, cardId: string, printing: number, serial: number) {
  await tx.$executeRaw`
    UPDATE "CardPrinting" SET "issued" = "issued" + 1, "taken" = array_append("taken", ${serial}::int)
    WHERE "cardId" = ${cardId} AND "printing" = ${printing}`;
}

/**
 * Prend un numéro libre du tirage `printing` de la carte. `size` ne sert qu'à la création du compteur : un tirage
 * déjà ouvert garde sa taille. Null si le tirage est épuisé (la carte sort ordinaire).
 */
export async function takeSerial(tx: Tx, input: { cardId: string; printing: number; size: number; rng: Rng }): Promise<Edition | null> {
  const { cardId, printing } = input;
  const counter = await lockCounter(tx, cardId, printing, input.size);
  const serial = pickFreeSerial(input.rng, counter.size, counter.taken);
  if (serial === null) return null;
  await issue(tx, cardId, printing, serial);
  return { printing, serial, size: counter.size };
}

/**
 * Prend le numéro `serial` choisi (gravure faite depuis l'admin). Null s'il est hors du tirage ou encore sorti (porté
 * par un exemplaire ou consacré).
 */
export async function takeChosenSerial(tx: Tx, input: { cardId: string; printing: number; size: number; serial: number }): Promise<Edition | null> {
  const { cardId, printing, serial } = input;
  const counter = await lockCounter(tx, cardId, printing, input.size);
  if (!Number.isInteger(serial) || serial < 1 || serial > counter.size || counter.taken.includes(serial)) return null;
  await issue(tx, cardId, printing, serial);
  return { printing, serial, size: counter.size };
}

export type HeldEdition = { cardId: string; printing: number | null; serial: number | null };

/**
 * Rend au tirage les numéros des exemplaires gravés qui viennent de quitter le jeu (recyclés, retirés) ou de perdre
 * leur gravure : ils pourront ressortir d'un booster. À appeler dans la même transaction, après la suppression ou la
 * mise à jour de l'exemplaire : le déclencheur cardprinting_forward_only refuse de rendre un numéro encore porté par
 * un exemplaire ou consacré au sanctuaire. Les compteurs sont pris par (carte, tirage) croissants, comme à l'ouverture.
 */
export async function releaseSerials(tx: Tx, editions: readonly HeldEdition[]): Promise<void> {
  const byCounter = new Map<string, { cardId: string; printing: number; serials: number[] }>();
  for (const e of editions) {
    if (e.printing === null || e.serial === null) continue;
    const key = `${e.cardId}:${e.printing}`;
    const counter = byCounter.get(key) ?? { cardId: e.cardId, printing: e.printing, serials: [] };
    counter.serials.push(e.serial);
    byCounter.set(key, counter);
  }
  const counters = [...byCounter.values()].sort((a, b) => (a.cardId < b.cardId ? -1 : a.cardId > b.cardId ? 1 : a.printing - b.printing));
  for (const { cardId, printing, serials } of counters) {
    await tx.$executeRaw`
      UPDATE "CardPrinting" SET
        "taken" = ARRAY(SELECT t.n FROM unnest("taken") WITH ORDINALITY AS t(n, i) WHERE t.n <> ALL (${serials}::int[]) ORDER BY t.i)::int[],
        "issued" = (SELECT count(*) FROM unnest("taken") AS n WHERE n <> ALL (${serials}::int[]))::int
      WHERE "cardId" = ${cardId} AND "printing" = ${printing} AND "taken" && ${serials}::int[]`;
  }
}
