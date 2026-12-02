import { z } from "@/lib/zod";
import { SLUG_PATTERN } from "@/lib/boosters/types";

// Mode histoire : formes des données saisies dans /admin/histoire et relues par le jeu. Les points sont posés
// en pixels de l'image du monde ; les textes sont bilingues (fr obligatoire, en facultatif, repli sur fr).

export const STORY_NODE_KINDS = ["COMBAT", "ELITE", "BOSS", "DIALOGUE", "CINEMATIC", "CHEST"] as const;
export type StoryNodeKind = (typeof STORY_NODE_KINDS)[number];

export const STORY_FIGHT_KINDS = ["COMBAT", "ELITE", "BOSS"] as const satisfies readonly StoryNodeKind[];
export type StoryFightKind = (typeof STORY_FIGHT_KINDS)[number];
export const isFightKind = (kind: StoryNodeKind): kind is StoryFightKind => (STORY_FIGHT_KINDS as readonly string[]).includes(kind);

export const STORY_CHARACTER_ROLES = ["GUIDE", "ANTAGONIST", "RIVAL", "OTHER"] as const;
export type StoryCharacterRole = (typeof STORY_CHARACTER_ROLES)[number];

/** Kanji de chaque type de point (tous dans la police des sceaux, lib/seal-glyphs.ts). */
export const STORY_NODE_KANJI: Record<StoryNodeKind, string> = {
  COMBAT: "戦",
  ELITE: "鬼",
  BOSS: "覇",
  DIALOGUE: "話",
  CINEMATIC: "絵",
  CHEST: "宝",
};

/** Bornes de l'éditeur. */
export const STORY_LIMITS = {
  nodes: 80,
  edges: 160,
  waypoints: 8,
  lines: 60,
  shots: 30,
  text: 600,
  title: 80,
  universes: 30,
  imageSide: 8_192,
  zeni: 1_000_000,
  boosters: 100,
} as const;

const id = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const optionalId = id.nullable();
export const storyKeySchema = z.string().min(1).max(24).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const storySlugSchema = z.string().min(2).max(40).regex(SLUG_PATTERN);

export const storyTitleSchema = z.object({ fr: z.string().trim().min(1).max(STORY_LIMITS.title), en: z.string().trim().max(STORY_LIMITS.title) }).strict();
export const storyTextSchema = z.object({ fr: z.string().trim().max(STORY_LIMITS.text), en: z.string().trim().max(STORY_LIMITS.text) }).strict();
export type StoryText = z.infer<typeof storyTextSchema>;

/** Image du mode histoire : https, revérifiée côté serveur (hôte du stockage, dossier story/). */
const imageUrl = z.string().url().max(500).nullable();

export const storyDialogueLineSchema = z
  .object({
    /** Personnage du casting (null = narration). */
    speakerId: optionalId,
    text: storyTextSchema,
    imageUrl,
  })
  .strict();
export type StoryDialogueLine = z.infer<typeof storyDialogueLineSchema>;

export const storyShotSchema = z.object({ imageUrl, text: storyTextSchema }).strict();
export type StoryShot = z.infer<typeof storyShotSchema>;

export const storyContentSchema = z
  .object({
    lines: z.array(storyDialogueLineSchema).max(STORY_LIMITS.lines).default([]),
    shots: z.array(storyShotSchema).max(STORY_LIMITS.shots).default([]),
  })
  .strict();
export type StoryContent = z.infer<typeof storyContentSchema>;

/** Contenu lu en base : une valeur invalide (ancienne forme, saisie manuelle) devient un contenu vide. */
export function parseStoryContent(raw: unknown): StoryContent {
  const parsed = storyContentSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : { lines: [], shots: [] };
}

export const storyRewardSchema = z
  .object({
    rewardZeni: z.number().int().min(0).max(STORY_LIMITS.zeni),
    rewardBoosterTypeId: optionalId,
    rewardBoosters: z.number().int().min(0).max(STORY_LIMITS.boosters),
    rewardLotId: optionalId,
  })
  .strict();
export type StoryReward = z.infer<typeof storyRewardSchema>;

const point = z.tuple([z.number().finite(), z.number().finite()]);

export const storyNodeInputSchema = z
  .object({
    key: storyKeySchema,
    kind: z.enum(STORY_NODE_KINDS),
    x: z.number().finite().min(0).max(STORY_LIMITS.imageSide),
    y: z.number().finite().min(0).max(STORY_LIMITS.imageSide),
    depth: z.number().finite().min(0.3).max(1),
    title: storyTitleSchema,
    content: storyContentSchema,
    exclusive: z.boolean(),
    enemyUniverseIds: z.array(id).max(STORY_LIMITS.universes),
    enemyMaxRarity: z.string().min(1).max(20).nullable(),
    bossCardIds: z.array(id).max(3),
  })
  .extend(storyRewardSchema.shape)
  .strict();
export type StoryNodeInput = z.infer<typeof storyNodeInputSchema>;

export const storyEdgeInputSchema = z
  .object({
    from: storyKeySchema,
    to: storyKeySchema,
    waypoints: z.array(point).max(STORY_LIMITS.waypoints),
  })
  .strict();
export type StoryEdgeInput = z.infer<typeof storyEdgeInputSchema>;

export const storyGraphInputSchema = z
  .object({
    worldId: id,
    nodes: z.array(storyNodeInputSchema).max(STORY_LIMITS.nodes),
    edges: z.array(storyEdgeInputSchema).max(STORY_LIMITS.edges),
  })
  .strict();
export type StoryGraphInput = z.infer<typeof storyGraphInputSchema>;

export const storyWorldInputSchema = z
  .object({
    /** null : nouveau monde. */
    id: optionalId,
    slug: storySlugSchema,
    name: storyTitleSchema,
    lore: storyTextSchema,
    theme: z.string().trim().max(40),
    backgroundUrl: imageUrl,
    imageWidth: z.number().int().min(256).max(STORY_LIMITS.imageSide),
    imageHeight: z.number().int().min(256).max(STORY_LIMITS.imageSide),
    active: z.boolean(),
    sortOrder: z.number().int().min(0).max(10_000),
    enemyUniverseIds: z.array(id).max(STORY_LIMITS.universes),
    enemyMinRarity: z.string().min(1).max(20).nullable(),
    enemyMaxRarity: z.string().min(1).max(20).nullable(),
    botMistakePct: z.number().int().min(0).max(100).nullable(),
  })
  .extend(storyRewardSchema.shape)
  .strict();
export type StoryWorldInput = z.infer<typeof storyWorldInputSchema>;

export const storyCharacterInputSchema = z
  .object({
    id: optionalId,
    key: storyKeySchema,
    name: storyTitleSchema,
    role: z.enum(STORY_CHARACTER_ROLES),
    portraitUrl: imageUrl,
    sortOrder: z.number().int().min(0).max(10_000),
  })
  .strict();
export type StoryCharacterInput = z.infer<typeof storyCharacterInputSchema>;

/** Image du mode histoire acceptée : https sur l'hôte du stockage, dossier story/. */
export function validStoryImageUrl(raw: string, blobHost: string | undefined): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && Boolean(blobHost) && u.hostname === blobHost && u.pathname.startsWith("/story/");
  } catch {
    return false;
  }
}

/** Toutes les images d'un contenu (pour la vérification d'hôte). */
export function contentImages(content: StoryContent): string[] {
  return [...content.lines.map((l) => l.imageUrl), ...content.shots.map((s) => s.imageUrl)].filter((u): u is string => u !== null);
}

/** Texte dans la langue du joueur, repli sur le français. */
export function storyText(value: StoryText, locale: string): string {
  return (locale === "en" && value.en) || value.fr;
}
