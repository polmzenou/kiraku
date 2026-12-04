// Export « Télécharger mes données » (droit d'accès et de portabilité). Fonction pure : le serveur
// lit les lignes, ce module ne garde que les champs listés ici. Un champ absent de ces listes (hash de
// mot de passe, jetons OAuth ou push, graine de combat…) ne peut donc jamais sortir, même si une
// requête le sélectionne par erreur.

export const EXPORT_FORMAT_VERSION = 1;

export const EXPORT_FIELDS = {
  profile: [
    "id",
    "username",
    "email",
    "emailVerified",
    "image",
    "isGuest",
    "locale",
    "coins",
    "boosterStock",
    "rankPoints",
    "role",
    "profileVisibility",
    "showCollection",
    "referralCode",
    "termsVersion",
    "discordLinkedAt",
    "discordJoinedAt",
    "v1WelcomeSeenAt",
    "deletionRequestedAt",
    "prestige",
    "prestigedAt",
    // Sceaux de libération des cartes Prestige dormantes
    "releaseSeals",
    "featuredAchievement",
    // Profil saisi ou réglé, et ce que le compte garde de lui : présence, renommage, ban, rôle Ambassadeur
    "bio",
    "titleAgreement",
    "vanityCode",
    "privacyChosenAt",
    "usernameChangedAt",
    "lastSeenAt",
    "bannedAt",
    "ambassadorSince",
    "createdAt",
    "registeredAt",
  ],
  linkedAccounts: ["provider", "providerAccountId"],
  // tradeState : état d'une carte Prestige (ACTIVE, DORMANT, RELEASED ; FREE pour une ordinaire ou une gravée)
  cards: ["id", "cardId", "cardName", "rarity", "status", "obtainedAt", "heritage", "keptByOwner", "printing", "serial", "tradeState"],
  // albumAt : carte possédée lors d'un passage de prestige, gardée dans les albums
  discoveries: ["cardId", "cardName", "createdAt", "regainedAt", "albumAt", "imported"],
  // Import Kyara : demandes, collection lue (gardée retentionDays jours après la clôture) et versement ; les comptes
  // Discord comparés (celui lié à Kiraku à la demande, celui lu dans l'avatar Kyara)
  kyaraImports: [
    "id",
    "discordId",
    "kyaraDiscordId",
    "kyaraUserId",
    "kyaraUsername",
    "status",
    "requestedAt",
    "readAt",
    "appliedAt",
    "grantedCards",
    "grantedZeni",
    "rejectCode",
    "rejectNote",
    "snapshot",
  ],
  // Prestige : passages (photo des améliorations, sceaux reçus), cartes consacrées (passages qui l'ont améliorée et
  // passages traversés, sans les autres propriétaires), et la provenance des exemplaires, limitée aux lignes du joueur
  prestigeCycles: ["number", "globalRank", "uniqueCards", "zeni", "heirs", "seals", "createdAt"],
  consecrated: ["id", "cardId", "cardName", "heritage", "printing", "serial", "size", "cycles", "kept", "consecratedAt"],
  provenance: ["userCardId", "via", "at"],
  wishlist: ["cardId", "position", "createdAt"],
  // Succès débloqués (clé du catalogue lib/achievements/catalog.ts)
  achievements: ["key", "unlockedAt"],
  decks: ["id", "name", "cardIds", "createdAt", "updatedAt"],
  abilityPurchases: ["cardId", "kind", "ability", "price", "createdAt"],
  cardLoadouts: ["cardId", "keywords", "technique", "updatedAt"],
  expeditions: ["id", "typeSlug", "dayKey", "cardIds", "status", "outcome", "startedAt", "endsAt", "settledAt", "abandonedAt"],
  // Vitrines : disposition (ou "FREE") et, en disposition libre, format de la toile, géométrie et monture de chaque carte
  // (cards), ornements posés avec leurs textes (ornaments)
  showcases: ["id", "name", "layout", "format", "version", "theme", "sortOrder", "cards", "ornaments", "frescoId", "createdAt", "updatedAt"],
  frescoPieces: ["frescoId", "position", "obtainedAt"],
  frescoRewards: ["frescoId", "kind", "index", "lotId", "grantedAt"],
  showcaseEventEntries: ["id", "edition", "showcaseId", "name", "layout", "theme", "cards", "composition", "createdAt"],
  showcaseEventVotes: ["edition", "entryId", "createdAt", "updatedAt"],
  boosterCredits: ["boosterTypeId", "count"],
  openings: ["id", "boosterSlug", "catalogCardIds", "golden", "divine", "pityTriggered", "zeniSpent", "createdAt"],
  ledger: ["amount", "reason", "refId", "balanceAfter", "createdAt"],
  battles: ["id", "mode", "status", "side", "opponent", "won", "endReason", "rewardZeni", "pcDelta", "createdAt", "endedAt"],
  auctions: ["id", "cardId", "startPrice", "buyoutPrice", "finalPrice", "fee", "status", "note", "createdAt", "endsAt"],
  bids: ["auctionId", "amount", "createdAt"],
  buyOrders: ["id", "role", "cardId", "price", "fee", "status", "createdAt", "expiresAt", "filledAt", "closedAt"],
  tradeListings: ["id", "cardId", "wants", "status", "note", "createdAt", "expiresAt", "resolvedAt"],
  listingOffers: ["listingId", "cardId", "status", "createdAt", "resolvedAt"],
  trades: ["id", "direction", "wantedCardId", "chosenCardId", "status", "note", "declineNote", "createdAt", "resolvedAt"],
  coinFlips: ["id", "role", "status", "creatorCardId", "creatorSide", "opponentCardId", "result", "won", "seed", "seedHash", "createdAt", "resolvedAt"],
  friends: ["username", "status", "direction", "createdAt", "acceptedAt"],
  blocked: ["username", "createdAt"],
  // Messages privés encore gardés (chat.retentionHours), écrits et reçus
  chatMessages: ["direction", "otherUsername", "body", "createdAt", "readAt"],
  gifts: ["direction", "kind", "cardId", "zeniSpent", "otherUsername", "createdAt"],
  // Sachets scellés, bons, lots et cadeaux de l'équipe (avec le mot affiché au joueur, jamais le motif interne)
  sealedDrops: ["id", "boosterTypeId", "source", "giftable", "createdAt", "openedAt"],
  specialBoosters: ["id", "boosterTypeId", "heritage", "printing", "serial", "createdAt", "openedAt"],
  vouchers: ["kind", "createdAt", "usedAt", "cardId"],
  lotGrants: ["lotId", "message", "createdAt"],
  teamGifts: ["kind", "cardId", "boosterTypeId", "quantity", "message", "createdAt"],
  ambassadorPackClaims: ["periodKey", "boosterTypeId", "count", "createdAt"],
  seriesCompletions: ["seriesId", "completedAt"],
  pollVotes: ["poll", "answer", "createdAt", "updatedAt"],
  missions: ["missionId", "periodKey", "claimedAt"],
  purchases: ["shopItemId", "currency", "amount", "status", "createdAt", "paidAt"],
  referrals: ["role", "status", "createdAt", "qualifiedAt", "step1At", "step2At", "step3At", "step4At", "revokedAt", "discordCreatedAt"],
  referralMilestones: ["referrals", "lotId", "claimedAt"],
  // Parrainage v2 et Ennichi : cadeaux versés (et repris), place au banzuke, rouleaux et paliers de lanternes
  referralRewards: ["kind", "side", "step", "milestone", "multiplier", "lotId", "granted", "ennichiEdition", "createdAt", "clawedBackAt"],
  ennichiResults: ["edition", "rank", "name", "count", "reachedAt", "title"],
  ennichiAwards: ["edition", "kind", "prize", "granted", "createdAt"],
  ennichiTierGrants: ["edition", "tier", "granted", "createdAt"],
  seasons: ["seasonId", "finalPc", "peakPc", "peakTier", "games", "claimedAt"],
  review: ["rating", "body", "reply", "hidden", "createdAt", "updatedAt"],
  notifications: ["type", "refId", "readAt", "createdAt"],
  pushSubscriptions: ["endpoint", "createdAt", "lastSentAt"],
  // IP et appareils relevés contre les multi-comptes (conservés multiAccount.retentionDays)
  signals: ["kind", "value", "firstEvent", "firstSeenAt", "lastSeenAt"],
  // IP et appareils bannis venus de ce compte (gardés tant que le ban dure) ; liftedAt : ban automatique levé, gardé
  // comme exemption du suivi de l'appareil
  networkBans: ["kind", "value", "source", "createdAt", "expiresAt", "liftedAt"],
  dataRequests: ["kind", "status", "requestedAt", "dueAt", "processedAt"],
} as const;

export type ExportSection = keyof typeof EXPORT_FIELDS;
type Row = Record<string, unknown>;

export type ExportInput = { profile: Row; review: Row | null } & { [K in Exclude<ExportSection, "profile" | "review">]: readonly Row[] };

function pick(row: Row, fields: readonly string[]): Row {
  const out: Row = {};
  for (const f of fields) if (f in row) out[f] = row[f] instanceof Date ? (row[f] as Date).toISOString() : row[f];
  return out;
}

export type DataExport = {
  format: "kiraku-data-export";
  version: number;
  generatedAt: string;
} & { [K in ExportSection]: K extends "profile" | "review" ? Row | null : Row[] };

export function buildDataExport(input: ExportInput, now: Date): DataExport {
  const sections: Record<string, unknown> = {};
  for (const key of Object.keys(EXPORT_FIELDS) as ExportSection[]) {
    const fields = EXPORT_FIELDS[key];
    const value = input[key];
    if (key === "profile" || key === "review") {
      sections[key] = value ? pick(value as Row, fields) : null;
    } else {
      sections[key] = (value as readonly Row[]).map((r) => pick(r, fields));
    }
  }
  return {
    format: "kiraku-data-export",
    version: EXPORT_FORMAT_VERSION,
    generatedAt: now.toISOString(),
    ...sections,
  } as DataExport;
}

/** Nom du fichier téléchargé : kiraku-donnees-AAAA-MM-JJ.json */
export function exportFileName(now: Date): string {
  return `kiraku-donnees-${now.toISOString().slice(0, 10)}.json`;
}
