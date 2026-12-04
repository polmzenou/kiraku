import type { Rarity } from "@/lib/catalog/rarity";
import type { PlayerDecor } from "@/lib/profile/decor";
import type { RankedRules } from "@/lib/ranked/rules";
import type { StoryRewardView } from "@/lib/story/view";
import type { BattleSeed } from "./engine";
import type { BoardTier } from "./tiers";
import type { BattleEvent, BattleSetup, BattleState, EndReason, Keyword, Side, Technique, Ultimate, UniverseRef } from "./types";

// Ce que les écrans de combat reçoivent du serveur (sérialisable, dates en ISO).

export type BattleModeView = "FRIEND" | "EXHIBITION" | "RANKED" | "STORY";
export type BattleStatusView = "WAITING" | "ACTIVE" | "FINISHED" | "CANCELLED";

export type PlayerView = { username: string; image: string | null; isGuest: boolean; decor: PlayerDecor } | { bot: string };

/** Une partie vue par l'un de ses joueurs (`mySide`). */
export type BattleView = {
  id: string;
  mode: BattleModeView;
  status: BattleStatusView;
  mySide: Side;
  players: [PlayerView, PlayerView | null];
  /** Code ami, seulement pour le créateur d'une salle ouverte. */
  code: string | null;
  codeExpiresAt: string | null;
  /** Salle réservée au joueur qui la regarde (invitation) : il peut la rejoindre. */
  canJoin: boolean;
  /** Hasard de la partie pour la rediffusion (clé v2, ou graine v1) ; 0 tant qu'elle n'est pas terminée. */
  seed: BattleSeed;
  setup: BattleSetup | null;
  state: BattleState | null;
  version: number;
  turnEndsAt: string | null;
  winnerSide: Side | null;
  endReason: EndReason | null;
  rewardZeni: number;
  /** Journal, pour le replay d'une partie terminée. */
  actions: unknown[] | null;
  /** Ably configuré : le plateau est prévenu en direct (sinon il sonde). */
  realtime: boolean;
  /**
   * Partie de l'histoire : monde à rouvrir à la fin, et ce qu'une victoire rapporte (récompense du point, celle du
   * monde si ce point le termine) ; null pour un point déjà validé avant la partie.
   */
  story: { slug: string; reward: StoryRewardView | null; worldReward: StoryRewardView | null } | null;
  pollSeconds: number;
  /** Resynchronisation de secours quand le temps réel est connecté. */
  safetyPollSeconds: number;
  /** Sondage du salon par son créateur, en attendant l'invité. */
  lobbyPollSeconds: number;
  turnSeconds: number;
  /** Rang de mon camp au lancement (couleur du plateau) ; null hors classé. */
  tier: BoardTier | null;
  /** Rangs figés au lancement, dans l'ordre des camps (p1, p2) : emblème de chaque joueur (intro, bannière). */
  tiers: [BoardTier | null, BoardTier | null];
  /** Partie classée terminée : PC avant et variation de chaque camp. */
  ranked: { crushing: boolean; before: [number | null, number | null]; delta: [number | null, number | null] } | null;
  /** Classé : rangs et barème, pour situer les PC dans l'écran de fin. */
  ladder: Pick<RankedRules, "tiers" | "grandChampion"> | null;
  /** Heure du serveur à la lecture (ISO) : les comptes à rebours (tour, code ami) corrigent l'écart avec l'appareil. */
  serverNow: string;
};

/** Ce que pousse le serveur après chaque action (Ably ou sondage). */
export type BattleUpdateView = {
  battleId: string;
  /** Version à laquelle s'appliquent ces événements. */
  from: number;
  version: number;
  events: BattleEvent[];
  state: BattleState;
  turnEndsAt: string | null;
  finished: boolean;
  rewardZeni: number;
  ranked: RankedOutcomeView | null;
  /** Heure du serveur à l'envoi (ISO), pour recaler l'encens sur son horloge. */
  serverNow: string;
};

/** Résultat classé d'un camp (diffusé avec la fin de partie). */
export type RankedSideView = {
  before: number;
  after: number;
  delta: number;
  promoted: boolean;
  demoted: boolean;
  saved: boolean;
  protection: number;
  grandBefore: boolean;
  grandAfter: boolean;
};
export type RankedOutcomeView = { crushing: boolean; sides: [RankedSideView | null, RankedSideView | null] };

/** Carte proposée au choix d'équipe, avec ce qu'elle deviendra en combat. */
export type CandidateCard = {
  cardId: string;
  anilistId: number;
  name: string;
  nameNative: string | null;
  imageUrl: string;
  rank: number | null;
  rarity: Rarity;
  power: number;
  ki: number;
  hp: number;
  keywords: Keyword[];
  technique: Technique;
  /** Ulti du personnage selon sa rareté, indépendant du kit ; null sinon. */
  ultimate: Ultimate | null;
  universe: UniverseRef;
  /** Illustration floutée en mode spoiler. */
  spoiler: boolean;
  /** Clé d'univers d'une carte spoil (`universe.key`) : le joueur peut la remettre en clair (lib/spoiler.ts). */
  spoilerKey?: string | null;
};

/**
 * Une carte à l'atelier : `keywords` et `technique` sont le kit qui combat, `base` le kit tiré au sort,
 * `owned` tout ce que le joueur peut équiper gratuitement (d'origine ou acheté), `slots` les emplacements de passif.
 */
export type WorkshopCard = CandidateCard & {
  slots: number;
  base: { keywords: Keyword[]; technique: Technique };
  owned: { keywords: Keyword[]; techniques: Technique[] };
};

/** Deck du joueur : `unavailable` liste les cartes sans exemplaire en collection, `playable` dit s'il peut remplir les emplacements. */
export type DeckView = {
  id: string;
  name: string;
  cards: CandidateCard[];
  unavailable: string[];
  playable: boolean;
};

export type HistoryItem = {
  id: string;
  mode: BattleModeView;
  opponent: PlayerView | null;
  result: "WIN" | "LOSS" | "DRAW";
  endReason: EndReason | null;
  rewardZeni: number;
  /** Classé : PC gagnés ou perdus. */
  pcDelta: number | null;
  endedAt: string;
};

/** Ce que fait le joueur en ce moment (une seule chose à la fois). */
export type Activity =
  | { kind: "NONE" }
  | { kind: "QUEUE"; mode: BattleModeView; joinedAt: string; botAt: string }
  | { kind: "ROOM"; battleId: string }
  | { kind: "BATTLE"; battleId: string };
