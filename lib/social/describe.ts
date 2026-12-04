// Texte et lien d'une notification, sans dépendance au rendu : la page /notifications, les toasts
// (côté client) et le Web Push (côté serveur, dans la langue du joueur) partagent ce code.
import { guestCode } from "../username";
import type {
  AuctionPayload,
  BattlePayload,
  BuyOrderPayload,
  CoinFlipPayload,
  EnnichiRewardPayload,
  ExpeditionPayload,
  GiftPayload,
  KyaraImportPayload,
  NotificationType,
  ReferralRewardPayload,
  SealedPayload,
  TeamGiftPayload,
  TeamCardRemovedPayload,
  TradePayload,
} from "./notifications";

export type DescribableNotification = {
  type: NotificationType;
  actor: { username: string; isGuest: boolean } | null;
  gift: GiftPayload | null;
  /** Vente concernée (notifications de l'hôtel des ventes). */
  auction?: AuctionPayload | null;
  /** Salle de combat (invitation). */
  battle?: BattlePayload | null;
  /** Proposition d'échange (la carte demandée est dans `card`). */
  trade?: TradePayload | null;
  /** Carte proposée par l'offrant (échanges ouverts du Marché ; la carte de l'annonce est dans `card`). */
  offeredCard?: { name: string } | null;
  /** Cadeau de l'équipe depuis la fiche du joueur (la carte est dans `card`). */
  team?: (TeamGiftPayload & { boosterSlug: string | null }) | null;
  removed?: TeamCardRemovedPayload | null;
  /** Sachet scellé offert puis ouvert par l'ami (la meilleure carte est dans `card`). */
  sealed?: SealedPayload | null;
  /** Table de pile ou face (la carte du créateur est dans `card`). */
  coinFlip?: CoinFlipPayload | null;
  /** Expédition rentrée : son issue. */
  expedition?: ExpeditionPayload | null;
  /** Avis de recherche (la carte cherchée est dans `card`). */
  buyOrder?: BuyOrderPayload | null;
  /** Import Kyara versé ou refusé. */
  kyara?: KyaraImportPayload | null;
  /** Parrainage v2 : étape, part « confiance », palier ou grand-parrainage versé. */
  referral?: ReferralRewardPayload | null;
  /** Ennichi : palier de lanternes, prix du banzuke ou lot de l'omikuji versé. */
  ennichi?: EnnichiRewardPayload | null;
  card: { anilistId: number; name: string; rarity: string } | null;
};

/** Sachets scellés : ils s'ouvrent depuis l'accueil, pas depuis la vitrine. */
const SEALED_SLUGS = new Set(["divin", "apocalypse"]);

type Values = Record<string, string | number>;

/** Traductions nécessaires, déjà liées à la langue du lecteur. */
export type DescribeTranslators = {
  notifications: (
    key:
      | "someone"
      | "friendRequest"
      | "friendAccepted"
      | "giftCard"
      | "giftCardGone"
      | "giftBooster"
      | "giftSealedDivin"
      | "giftSealedApocalypse"
      | "sealedDivin"
      | "sealedSpared"
      | "sealedRuined"
      | "referralQualified"
      | "outbid"
      | "auctionWon"
      | "auctionSold"
      | "auctionExpired"
      | "auctionCancelled"
      | "auctionLocked"
      | "battleInvite"
      | "teamGift"
      | "teamCardRemoved"
      | "removedAuction"
      | "removedExpedition"
      | "removedCasino"
      | "removedBattle"
      | "teamCardsRemoved"
      | "teamGiftCards"
      | "teamGiftBoosters"
      | "teamGiftSpecial"
      | "teamGiftIncense"
      | "tradeProposed"
      | "tradeAccepted"
      | "tradeDeclined"
      | "listingOffer"
      | "listingAccepted"
      | "listingDeclined"
      | "ambassadorGranted"
      | "coinFlipInvite"
      | "coinFlipResolved"
      | "coinFlipExpired"
      | "coinFlipDeclined"
      | "coinFlipAdmin"
      | "coinFlipWithdrawn"
      | "expeditionTriumph"
      | "expeditionSuccess"
      | "expeditionFailure"
      | "expeditionReturned"
      | "buyOrderFilled"
      | "buyOrderExpired"
      | "buyOrderWanted"
      | "kyaraImportDone"
      | "kyaraImportRejected"
      | "kyaraImportReminder"
      | "kyaraImportReopened"
      | "referralReward"
      | "ennichiReward"
      | "aCard",
    values?: Values,
  ) => string;
  guestName: (code: string) => string;
  rarity: (rarity: string) => string;
};

const AUCTION_KEYS = {
  OUTBID: "outbid",
  AUCTION_WON: "auctionWon",
  AUCTION_SOLD: "auctionSold",
  AUCTION_EXPIRED: "auctionExpired",
  AUCTION_CANCELLED: "auctionCancelled",
} as const;

/** Lien (sans préfixe de langue) et texte d'une notification. */
export function describeNotification(n: DescribableNotification, tr: DescribeTranslators): { text: string; href: string } {
  const t = tr.notifications;
  const code = n.actor ? guestCode(n.actor.username) : null;
  const name = n.actor ? (n.actor.isGuest && code ? tr.guestName(code) : n.actor.username) : t("someone");
  switch (n.type) {
    case "FRIEND_REQUEST":
      return { text: t("friendRequest", { name }), href: "/amis?onglet=demandes" };
    case "FRIEND_ACCEPTED":
      return { text: t("friendAccepted", { name }), href: n.actor ? `/u/${n.actor.username}` : "/amis" };
    case "REFERRAL_QUALIFIED":
      return { text: t("referralQualified", { name }), href: "/parrainage" };
    case "GIFT_RECEIVED":
      if (n.gift?.kind === "BOOSTER") return { text: t("giftBooster", { name }), href: "/ouvrir/standard?credit=1" };
      if (n.gift?.kind === "SEALED") {
        return {
          text: t(n.gift.slug === "divin" ? "giftSealedDivin" : "giftSealedApocalypse", { name }),
          href: `/ouvrir/${n.gift.slug}?sachet=${n.gift.dropId}`,
        };
      }
      return n.card
        ? {
            text: t("giftCard", { name, card: n.card.name, rarity: tr.rarity(n.card.rarity) }),
            href: `/collection/${n.card.anilistId}`,
          }
        : { text: t("giftCardGone", { name }), href: "/collection" };
    case "OUTBID":
    case "AUCTION_WON":
    case "AUCTION_SOLD":
    case "AUCTION_EXPIRED":
    case "AUCTION_CANCELLED": {
      // Annulée à la clôture par les verrous du parrainage : pas « par la modération »
      const key = n.type === "AUCTION_CANCELLED" && n.auction?.locked ? "auctionLocked" : AUCTION_KEYS[n.type];
      const card = n.card?.name ?? t("aCard");
      return { text: t(key, { name, card, amount: n.auction?.amount ?? 0 }), href: n.auction ? `/marche/${n.auction.auctionId}` : "/marche" };
    }
    case "BATTLE_INVITE":
      return { text: t("battleInvite", { name }), href: n.battle ? `/combat/${n.battle.battleId}` : "/combat" };
    case "AMBASSADOR_GRANTED":
      // Rôle donné par l'équipe : l'accueil montre le pack hebdomadaire
      return { text: t("ambassadorGranted"), href: "/" };
    case "LOT_GRANTED":
      // Cadeau de l'équipe : l'admin qui l'envoie n'est jamais nommé
      return { text: t("teamGift"), href: "/compte/historique" };
    case "TEAM_CARD_REMOVED":
      return { text: [(n.removed?.count ?? 1) > 1
        ? t("teamCardsRemoved", { card: n.card?.name ?? t("aCard"), count: n.removed!.count })
        : t("teamCardRemoved", { card: n.card?.name ?? t("aCard") }),
        n.removed?.auctionCancelled ? t("removedAuction") : "",
        n.removed?.expeditionRemoved ? t("removedExpedition") : "",
        n.removed?.casinoCancelled ? t("removedCasino") : "",
        n.removed?.battleLeft ? t("removedBattle") : ""].filter(Boolean).join(" "), href: "/collection" };
    case "TEAM_GIFT":
      if (n.team?.kind === "BOOSTER") {
        const slug = n.team.boosterSlug;
        // Booster prestige / gravé : un par ligne, ouverts depuis l'inventaire de l'accueil
        const special = n.team.special;
        if (special) {
          return {
            text: t("teamGiftSpecial", {
              count: n.team.quantity,
              heritage: special.heritage,
              printing: special.printing ?? 0,
              serial: special.serial ?? 0,
              engraved: special.printing === null ? "none" : special.serial === null ? "random" : "chosen",
            }),
            href: "/",
          };
        }
        return { text: t("teamGiftBoosters", { count: n.team.quantity }), href: slug && !SEALED_SLUGS.has(slug) ? `/ouvrir/${slug}?credit=1` : "/" };
      }
      // Le panneau de l'Encens est sur l'accueil
      if (n.team?.kind === "INCENSE") return { text: t("teamGiftIncense", { count: n.team.quantity }), href: "/" };
      return {
        text: t("teamGiftCards", { count: n.team?.quantity ?? 1, card: n.card?.name ?? t("aCard") }),
        href: n.card ? `/collection/${n.card.anilistId}` : "/collection",
      };
    case "TRADE_PROPOSED":
    case "TRADE_ACCEPTED":
    case "TRADE_DECLINED": {
      const key = n.type === "TRADE_PROPOSED" ? "tradeProposed" : n.type === "TRADE_ACCEPTED" ? "tradeAccepted" : "tradeDeclined";
      return { text: t(key, { name, card: n.card?.name ?? t("aCard") }), href: "/amis?onglet=echanges" };
    }
    case "LISTING_OFFER":
    case "LISTING_ACCEPTED":
    case "LISTING_DECLINED": {
      const key = n.type === "LISTING_OFFER" ? "listingOffer" : n.type === "LISTING_ACCEPTED" ? "listingAccepted" : "listingDeclined";
      const values = { name, card: n.card?.name ?? t("aCard"), offered: n.offeredCard?.name ?? t("aCard") };
      return { text: t(key, values), href: "/marche?onglet=mes-echanges" };
    }
    case "COINFLIP_INVITE":
    case "COINFLIP_RESOLVED":
    case "COINFLIP_RETURNED": {
      const card = n.card?.name ?? t("aCard");
      const table = n.coinFlip ? `/casino/pile-ou-face/${n.coinFlip.flipId}` : "/casino/pile-ou-face";
      if (n.type === "COINFLIP_INVITE") return { text: t("coinFlipInvite", { name, card }), href: table };
      // L'issue n'est jamais dans le texte : la pièce se rejoue sur la page de la table
      if (n.type === "COINFLIP_RESOLVED") return { text: t("coinFlipResolved", { name, card }), href: table };
      const reason = n.coinFlip?.reason;
      const key =
        reason === "DECLINED" ? "coinFlipDeclined" : reason === "ADMIN" ? "coinFlipAdmin" : reason === "WITHDRAWN" ? "coinFlipWithdrawn" : "coinFlipExpired";
      return { text: t(key, { name, card }), href: n.card ? `/collection/${n.card.anilistId}` : "/collection" };
    }
    case "EXPEDITION_RETURNED": {
      // Le résultat se révèle sur la page : la notification ne le dévoile qu'à moitié
      const outcome = n.expedition?.outcome;
      const key = outcome === "TRIUMPH" ? "expeditionTriumph" : outcome === "SUCCESS" ? "expeditionSuccess" : outcome === "FAILURE" ? "expeditionFailure" : "expeditionReturned";
      return { text: t(key), href: "/expedition" };
    }
    case "BUY_ORDER_FILLED":
    case "BUY_ORDER_EXPIRED":
    case "BUY_ORDER_WANTED": {
      const values = { name, card: n.card?.name ?? t("aCard"), amount: n.buyOrder?.amount ?? 0 };
      if (n.type === "BUY_ORDER_EXPIRED") return { text: t("buyOrderExpired", values), href: "/marche?onglet=avis" };
      // La carte arrive dans la collection de l'acheteur ; le détenteur la vend depuis sa fiche de collection
      return {
        text: t(n.type === "BUY_ORDER_FILLED" ? "buyOrderFilled" : "buyOrderWanted", values),
        href: n.card ? `/collection/${n.card.anilistId}` : "/marche?onglet=avis",
      };
    }
    case "KYARA_IMPORT_DONE": {
      const done = n.kyara?.kind === "DONE" ? n.kyara : null;
      return { text: t("kyaraImportDone", { cards: done?.cards ?? 0, zeni: done?.zeni ?? 0 }), href: "/compte/import-kyara" };
    }
    case "KYARA_IMPORT_REJECTED":
      return { text: t("kyaraImportRejected", { reason: n.kyara?.kind === "REJECTED" ? n.kyara.code : "OTHER" }), href: "/compte/import-kyara" };
    // Relance de l'équipe : le texte porte le rappel de la marche à suivre, sur plusieurs lignes
    case "KYARA_IMPORT_REMINDER":
      return { text: t("kyaraImportReminder"), href: "/compte/import-kyara" };
    // Refus annulé par l'équipe : la demande attend de nouveau la lecture de la collection
    case "KYARA_IMPORT_REOPENED":
      return { text: t("kyaraImportReopened"), href: "/compte/import-kyara" };
    case "REFERRAL_REWARD": {
      const r = n.referral;
      const values = {
        name,
        kind: r?.kind ?? "OTHER",
        side: r?.side ?? "REFERRER",
        step: String(r?.step ?? 0),
        milestone: r?.milestone ?? 0,
        multiplier: r?.multiplier ?? 1,
      };
      return { text: t("referralReward", values), href: "/parrainage" };
    }
    case "ENNICHI_REWARD": {
      const e = n.ennichi;
      const values = { kind: e?.kind ?? "OTHER", tier: String((e?.tier ?? 0) + 1), rank: e?.rank ?? 0, draw: e?.draw ?? 0 };
      return { text: t("ennichiReward", values), href: e?.kind === "BANZUKE" ? "/ennichi/banzuke" : e?.kind === "OMIKUJI" ? "/ennichi/omikuji" : "/ennichi" };
    }
    case "SEALED_OPENED": {
      // Cadeau empoisonné : celui qui a offert le sachet apprend ce qu'il a donné
      const key = n.sealed?.outcome === "RUINED" ? "sealedRuined" : n.sealed?.outcome === "SPARED" ? "sealedSpared" : "sealedDivin";
      const values = { name, card: n.card?.name ?? t("aCard"), rarity: n.card ? tr.rarity(n.card.rarity) : "" };
      return { text: t(key, values), href: n.actor ? `/u/${n.actor.username}` : "/amis" };
    }
  }
}
