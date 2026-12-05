import type { NodeState } from "./graph";
import type { StoryCharacterRole, StoryNodeKind } from "./types";

// Ce que les écrans du mode histoire reçoivent du serveur (textes déjà dans la langue du joueur).

export type StoryChapterView = {
  id: string;
  slug: string;
  name: string;
  lore: string;
  theme: string;
  backgroundUrl: string | null;
  nodes: number;
  done: number;
  open: boolean;
  completed: boolean;
};

export type StoryRewardView = { zeni: number; boosters: number; boosterName: string | null; lot: string | null };

export type StorySpeakerView = { name: string; role: StoryCharacterRole; portraitUrl: string | null };

export type StoryNodeView = {
  id: string;
  key: string;
  kind: StoryNodeKind;
  x: number;
  y: number;
  depth: number;
  title: string;
  state: NodeState;
  /** Contenu d'un dialogue ou d'une cinématique ; null tant que le point est verrouillé. */
  content: {
    lines: { speaker: StorySpeakerView | null; text: string; imageUrl: string | null }[];
    shots: { imageUrl: string | null; text: string }[];
  } | null;
  /**
   * Combat : d'où viennent les ennemis et la fourchette de raretés, la même pour l'équipe du joueur. `allowed` liste
   * les raretés révélées permises dans l'équipe (null = toutes) ; `minRarity` et `maxRarity` en sont les bornes
   * affichées, null quand la fourchette ne coupe rien de ce côté.
   */
  enemies: { universes: string[]; minRarity: string | null; maxRarity: string | null; allowed: string[] | null; fixed: boolean } | null;
};

export type StoryEdgeView = { from: string; to: string; waypoints: [number, number][] };

export type StoryMapView = {
  world: { id: string; slug: string; name: string; lore: string; theme: string; backgroundUrl: string | null; width: number; height: number };
  nodes: StoryNodeView[];
  edges: StoryEdgeView[];
  /** Point où se tient la lanterne : le dernier validé, sinon le premier départ. */
  lanternNodeId: string | null;
  completed: boolean;
  open: boolean;
  /** Récompense de fin du monde : la seule annoncée d'avance (celle d'un point ne se découvre qu'une fois gagnée). */
  worldReward: StoryRewardView;
  /** Aperçu admin : monde coupé ou mode histoire éteint. */
  preview: boolean;
};
