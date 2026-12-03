// Exemplaires distincts (prestige, étape 16). Un exemplaire est « spécial » s'il est héritier (il a
// traversé au moins un prestige) ou gravé (édition numérotée). Sa valeur tient à son histoire : le serveur
// ne le choisit jamais tout seul quand une carte part, c'est le joueur qui le désigne.

/**
 * Marques d'un exemplaire, lues avec COPY_MARKS. Obligatoires : une requête qui oublie de les lire ne compile pas,
 * au lieu de faire passer une pièce spéciale pour un exemplaire ordinaire.
 */
export type CopyMarks = { heritage: number; printing: number | null };

export function isSpecialCopy(copy: CopyMarks): boolean {
  return copy.heritage > 0 || copy.printing !== null;
}

/** Exemplaire gravé : tirage et numéro renseignés (la base les impose ensemble). */
export function isEngraved<T extends { printing?: number | null; serial?: number | null }>(copy: T | null | undefined): copy is T & { printing: number; serial: number } {
  return copy?.printing != null && copy.serial != null;
}

/** Filtre Prisma des exemplaires ordinaires : ni héritage ni édition gravée. */
export const ORDINARY_COPY = { heritage: 0, printing: null } as const;

/** Filtre Prisma des exemplaires spéciaux : même prédicat que l'index partiel UserCard_owner_special_idx. */
export const SPECIAL_COPY = { OR: [{ heritage: { gt: 0 } }, { printing: { not: null } }] };

/** Colonnes à lire pour reconnaître un exemplaire spécial. */
export const COPY_MARKS = { heritage: true, printing: true } as const;

/** Carte de la collection dont au moins un exemplaire est spécial (marques agrégées de la liste : CollectionItem). */
export function hasSpecialCopy(item: { heritage?: number; engraved?: boolean }): boolean {
  return (item.heritage ?? 0) > 0 || item.engraved === true;
}

/** Le joueur a bien la carte, mais seulement en exemplaires spéciaux : il doit en désigner un (`CHOOSE_COPY`). */
export function onlySpecialCopies(copies: readonly CopyMarks[]): boolean {
  return copies.length > 0 && copies.every(isSpecialCopy);
}

// --- Cartes Prestige actives, dormantes et libérées (refonte du prestige) ---
// Une carte Prestige (niveau > 0, non gravée) porte un état de cession : ACTIVE (choisie au passage), DORMANT
// (incessible : ni vente, ni annonce, ni échange, ni cadeau, ni casino) ou RELEASED (libérée par un sceau). Une
// ordinaire ou une gravée est FREE, toujours cessible. Même liste que l'enum Prisma CopyTradeState.

export type TradeState = "FREE" | "ACTIVE" | "DORMANT" | "RELEASED";

/** Marques d'un exemplaire qui peut changer de main : celles de COPY_MARKS plus son état de cession. */
export type TradeMarks = CopyMarks & { tradeState: TradeState };

/** Colonnes à lire pour savoir si un exemplaire spécial peut partir. */
export const TRADE_MARKS = { ...COPY_MARKS, tradeState: true } as const;

/** Filtre Prisma des exemplaires cessibles : tout sauf une carte Prestige dormante (colonne NOT NULL). */
export const TRADABLE_COPY = { tradeState: { not: "DORMANT" } } as const;

/** Carte Prestige soumise aux états de cession : un niveau, sans édition gravée (une gravée reste libre). */
export function isPrestigeCopy(copy: CopyMarks): boolean {
  return copy.heritage > 0 && copy.printing === null;
}

/** Exemplaire qui peut être vendu, annoncé, échangé, offert ou misé. */
export function isTradableCopy(copy: { tradeState: TradeState }): boolean {
  return copy.tradeState !== "DORMANT";
}

/**
 * État que le déclencheur usercard_copy_state donne à un exemplaire qui reste chez son propriétaire, une fois son
 * niveau, son édition ou son état réécrits (fiche joueur de l'admin) : ordinaire ou gravée → FREE ; carte Prestige
 * encore FREE (ordinaire qui prend un niveau, gravure retirée) → DORMANT ; sinon l'état écrit, ou gardé.
 */
export function copyStateAfter(copy: TradeMarks): TradeState {
  if (!isPrestigeCopy(copy)) return "FREE";
  return copy.tradeState === "FREE" ? "DORMANT" : copy.tradeState;
}

/** Statuts interdits à une dormante (CHECK UserCard_trade_state_check) : en vente au Marché, misée au casino. */
export const DORMANT_FORBIDDEN_STATUSES = ["AUCTION", "CASINO"] as const;

/** Une dormante ne peut pas avoir ce statut : la base refuserait l'écriture. */
export function dormantForbidden(status: string): boolean {
  return (DORMANT_FORBIDDEN_STATUSES as readonly string[]).includes(status);
}

/**
 * Pourquoi aucun exemplaire ne part : `NONE`, aucun exemplaire en collection (ou le désigné n'y est plus) ;
 * `CHOOSE_COPY`, seulement des spéciaux cessibles, au joueur d'en désigner un ; `DORMANT`, l'exemplaire désigné est
 * une carte Prestige dormante, ou il ne reste, sans désignation, que des dormantes.
 */
export type CopyRefusal = "NONE" | "CHOOSE_COPY" | "DORMANT";

export type CopyPick<T> = { ok: true; copy: T } | { ok: false; reason: CopyRefusal };

/**
 * Exemplaire d'une carte qui part de chez un joueur, parmi ses exemplaires de cette carte en collection.
 * `chosenId` : l'exemplaire désigné par le joueur, refusé s'il n'est pas dans la liste ou s'il est dormant.
 * Sans désignation : un ordinaire, choisi par `pickOrdinary` (le serveur y applique la règle de la vitrine) ; une
 * pièce spéciale ne part jamais par défaut, même s'il n'y a qu'elle.
 */
export function chooseAmong<T extends { id: string } & TradeMarks>(
  copies: readonly T[],
  chosenId: string | null | undefined,
  pickOrdinary: (ordinaries: readonly T[]) => T | null,
): CopyPick<T> {
  if (chosenId) {
    const chosen = copies.find((c) => c.id === chosenId);
    if (!chosen) return { ok: false, reason: "NONE" };
    return isTradableCopy(chosen) ? { ok: true, copy: chosen } : { ok: false, reason: "DORMANT" };
  }
  const ordinaries = copies.filter((c) => !isSpecialCopy(c));
  const picked = ordinaries.length > 0 ? pickOrdinary(ordinaries) : null;
  if (picked) return { ok: true, copy: picked };
  if (copies.length === 0) return { ok: false, reason: "NONE" };
  return { ok: false, reason: copies.some((c) => isSpecialCopy(c) && isTradableCopy(c)) ? "CHOOSE_COPY" : "DORMANT" };
}

/**
 * Code d'erreur d'un refus de `chooseAmong` dans le vocabulaire d'une cession. La table couvre chaque raison : une
 * raison ajoutée ne compile plus tant que chaque cession ne l'a pas traduite (aucune ne retombe sur un code voisin).
 */
export function copyRefusalCode<C extends string>(reason: CopyRefusal, codes: { readonly [R in CopyRefusal]: C }): C {
  return codes[reason];
}
