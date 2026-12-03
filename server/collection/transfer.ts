// Exemplaires qui changent de main (prestige, étape 16). Deux règles valent pour tous les chemins :
//  - le serveur ne choisit jamais tout seul un exemplaire spécial (héritier ou gravé), et une carte Prestige dormante
//    ne part jamais : `chooseCopy` (raison DORMANT, que chaque cession traduit avant ses filets) ;
//  - tout changement de propriétaire passe par `moveCopy`, qui refuse une carte Prestige dormante, remet « gardée par
//    son propriétaire » à zéro, fait arriver une carte Prestige dormante et écrit la provenance d'un exemplaire spécial.
//    Aucun autre fichier n'écrit `UserCard.ownerId` (transfer-guard.test.ts le vérifie), et un déclencheur en base
//    (usercard_copy_state) rattrape un oubli.
// Pas de server/db.ts ici : le client est celui de la transaction en cours, le joueur est déjà verrouillé.
import type { CardStatus, OwnershipVia, Prisma } from "@/generated/prisma/client";
import { chooseAmong, isSpecialCopy, ORDINARY_COPY, TRADABLE_COPY, TRADE_MARKS, type CopyRefusal } from "@/lib/collection/copies";
import { pickGiftCopy } from "@/lib/social/gifts";

type Tx = Prisma.TransactionClient;

export type CopyChoice =
  | { ok: true; id: string; special: boolean }
  /** Voir CopyRefusal : `NONE`, `CHOOSE_COPY` (seulement des spéciaux cessibles) ou `DORMANT` (carte Prestige dormante). */
  | { ok: false; reason: CopyRefusal };

/**
 * Exemplaire d'une carte qui part de chez un joueur (cadeau, vente, échange, mise au casino).
 * `chosenId` : l'exemplaire désigné par le joueur, accepté s'il est à lui, de cette carte, en collection et cessible
 * (`DORMANT` sinon). Sans désignation : le plus récent exemplaire ordinaire hors vitrine, sinon le plus récent
 * ordinaire exposé ; sans ordinaire, `CHOOSE_COPY` s'il reste un spécial cessible, `DORMANT` s'il ne reste que des
 * cartes Prestige dormantes. Chaque cession rend ce refus avant ses écritures : la CHECK de la base refuse une
 * dormante en vente ou au casino, et moveCopy ne la déplace pas.
 */
export async function chooseCopy(tx: Tx, ownerId: string, cardId: string, chosenId?: string | null): Promise<CopyChoice> {
  const copies = await tx.userCard.findMany({
    where: { ownerId, cardId, status: "COLLECTION" },
    select: { id: true, obtainedAt: true, ...TRADE_MARKS },
  });
  // La vitrine ne départage que les ordinaires, et seulement quand le serveur choisit
  const shown = await showcased(tx, chosenId ? [] : copies.filter((c) => !isSpecialCopy(c)));
  const pick = chooseAmong(copies, chosenId, (ordinaries) => pickGiftCopy(ordinaries, shown));
  return pick.ok ? { ok: true, id: pick.copy.id, special: isSpecialCopy(pick.copy) } : pick;
}

/** Exemplaires exposés dans une vitrine, parmi ceux-ci. */
async function showcased(tx: Tx, copies: readonly { id: string }[]): Promise<Set<string>> {
  if (copies.length === 0) return new Set();
  const shown = await tx.showcaseItem.findMany({ where: { userCardId: { in: copies.map((c) => c.id) } }, select: { userCardId: true } });
  return new Set(shown.map((s) => s.userCardId));
}

/**
 * Exemplaire qu'une annonce, une offre ou une proposition épingle : la pièce spéciale désignée. Un ordinaire n'est
 * pas épinglé : n'importe lequel fera l'affaire à l'acceptation (promisedCopyWhere).
 */
export function pinOf(choice: CopyChoice): string | null {
  return choice.ok && choice.special ? choice.id : null;
}

/** Ce qu'une annonce ou une offre promet. Sans exemplaire épinglé, n'importe quel exemplaire ordinaire de la carte. */
export type PromisedCopy = { ownerId: string; cardId: string; userCardId: string | null };

/**
 * Filtre des exemplaires qui honorent une promesse : l'exemplaire épinglé s'il est encore cessible (une carte Prestige
 * redevenue dormante ne tient plus la promesse), sinon un ordinaire (toujours libre), en collection.
 */
export function promisedCopyWhere(p: PromisedCopy): Prisma.UserCardWhereInput {
  return p.userCardId
    ? { id: p.userCardId, ownerId: p.ownerId, status: "COLLECTION", ...TRADABLE_COPY }
    : { ownerId: p.ownerId, cardId: p.cardId, status: "COLLECTION", ...ORDINARY_COPY };
}

/** La promesse peut-elle encore être tenue ? Même règle que l'acceptation (chooseCopy). */
export async function promisedCopyLeft(db: Pick<Tx, "userCard">, p: PromisedCopy): Promise<boolean> {
  return (await db.userCard.count({ where: promisedCopyWhere(p) })) > 0;
}

export type CopyMove = {
  userCardId: string;
  fromId: string;
  /** Statut attendu chez l'ancien propriétaire : COLLECTION, AUCTION (vente conclue) ou CASINO (mise perdue). */
  fromStatus: CardStatus;
  toId: string;
  via: Exclude<OwnershipVia, "DRAW" | "REBIRTH">;
  now: Date;
};

/**
 * Change le propriétaire d'un exemplaire, qui arrive en collection chez le nouveau. Écriture conditionnelle :
 * rend `false` si l'exemplaire n'est plus à l'ancien propriétaire, plus dans le statut attendu (vendu, offert ou
 * recyclé entre-temps) ou s'il est dormant (carte Prestige incessible), sans rien modifier. Le niveau, le tirage et le
 * numéro suivent l'exemplaire ; une carte Prestige (niveau > 0, non gravée) arrive DORMANT chez le nouveau
 * propriétaire, une ordinaire ou une gravée reste FREE. Le déclencheur usercard_copy_state applique la même règle.
 */
export async function moveCopy(tx: Tx, move: CopyMove): Promise<boolean> {
  const moved = await tx.$queryRaw<{ special: boolean }[]>`
    UPDATE "UserCard"
    SET "ownerId" = ${move.toId}, status = 'COLLECTION', "obtainedAt" = ${move.now}, "keptByOwner" = 0,
      "tradeState" = CASE WHEN heritage > 0 AND printing IS NULL THEN 'DORMANT'::"CopyTradeState" ELSE 'FREE'::"CopyTradeState" END
    WHERE id = ${move.userCardId} AND "ownerId" = ${move.fromId} AND status = ${move.fromStatus}::"CardStatus"
      AND "tradeState" <> 'DORMANT'
    RETURNING (heritage > 0 OR printing IS NOT NULL) AS special`;
  if (moved.length !== 1) return false;
  if (moved[0].special) {
    await tx.userCardOwner.create({ data: { userCardId: move.userCardId, ownerId: move.toId, via: move.via, at: move.now } });
  }
  return true;
}
