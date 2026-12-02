import "server-only";
import { localize, parseLocalized } from "@/lib/boosters/types";
import { buildGraph, startIds } from "@/lib/story/graph";
import { isFightKind, parseStoryContent, storyText, type StoryCharacterRole, type StoryText } from "@/lib/story/types";
import type { StoryChapterView, StoryMapView, StoryNodeView, StoryRewardView } from "@/lib/story/view";
import { prisma } from "../db";
import { progressOf } from "./story-core";

// Lectures du mode histoire : chapitres et carte d'un monde pour un joueur, données de l'éditeur admin.

const text = (raw: unknown, locale: string) => {
  const v = (raw ?? {}) as Partial<StoryText>;
  return storyText({ fr: v.fr ?? "", en: v.en ?? "" }, locale);
};

type RewardRow = { rewardZeni: number; rewardBoosterTypeId: string | null; rewardBoosters: number; rewardLotId: string | null };

async function rewardNames(rows: readonly RewardRow[], locale: string) {
  const boosterIds = [...new Set(rows.flatMap((r) => (r.rewardBoosterTypeId ? [r.rewardBoosterTypeId] : [])))];
  const lotIds = [...new Set(rows.flatMap((r) => (r.rewardLotId ? [r.rewardLotId] : [])))];
  const [boosters, lots] = await Promise.all([
    boosterIds.length ? prisma.boosterType.findMany({ where: { id: { in: boosterIds } }, select: { id: true, slug: true, name: true } }) : [],
    lotIds.length ? prisma.lot.findMany({ where: { id: { in: lotIds } }, select: { id: true, name: true } }) : [],
  ]);
  const booster = new Map(boosters.map((b) => [b.id, localize(parseLocalized(b.name, b.slug), locale)]));
  const lot = new Map(lots.map((l) => [l.id, localize(parseLocalized(l.name), locale)]));
  return (r: RewardRow): StoryRewardView => ({
    zeni: r.rewardZeni,
    boosters: r.rewardBoosterTypeId && booster.has(r.rewardBoosterTypeId) ? r.rewardBoosters : 0,
    boosterName: r.rewardBoosterTypeId ? (booster.get(r.rewardBoosterTypeId) ?? null) : null,
    lot: r.rewardLotId ? (lot.get(r.rewardLotId) ?? null) : null,
  });
}

/** Chapitres jouables du joueur, dans l'ordre ; `preview` (admin) ajoute les mondes coupés, ouverts d'office. */
export async function getStoryChapters(userId: string, locale: string, preview: boolean): Promise<StoryChapterView[]> {
  const worlds = await prisma.storyWorld.findMany({
    where: preview ? {} : { active: true, backgroundUrl: { not: null } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true, slug: true, name: true, lore: true, theme: true, backgroundUrl: true },
  });
  const progress = await progressOf(prisma, userId);
  const byWorld = new Map(progress.map((p) => [p.worldId, p]));
  const extra = preview ? await Promise.all(worlds.filter((w) => !byWorld.has(w.id)).map((w) => progressOf(prisma, userId, { worldId: w.id }))) : [];
  for (const list of extra) for (const p of list) if (!byWorld.has(p.worldId)) byWorld.set(p.worldId, p);
  return worlds.map((w) => {
    const p = byWorld.get(w.id);
    const nodes = p?.graph.nodes ?? [];
    return {
      id: w.id,
      slug: w.slug,
      name: text(w.name, locale),
      lore: text(w.lore, locale),
      theme: w.theme,
      backgroundUrl: w.backgroundUrl,
      nodes: nodes.length,
      done: nodes.filter((n) => p?.done.has(n.id)).length,
      open: (p?.open ?? false) || preview,
      completed: p?.completed ?? false,
    };
  });
}

/** Carte d'un monde pour ce joueur ; null s'il n'est pas jouable (sauf aperçu admin). */
export async function getStoryMap(userId: string, slug: string, locale: string, preview: boolean): Promise<StoryMapView | null> {
  const world = await prisma.storyWorld.findUnique({
    where: { slug },
    select: {
      id: true,
      slug: true,
      name: true,
      lore: true,
      theme: true,
      backgroundUrl: true,
      imageWidth: true,
      imageHeight: true,
      active: true,
      enemyUniverseIds: true,
      enemyMaxRarity: true,
      rewardZeni: true,
      rewardBoosterTypeId: true,
      rewardBoosters: true,
      rewardLotId: true,
    },
  });
  if (!world) return null;
  const playable = world.active && world.backgroundUrl !== null;
  if (!playable && !preview) return null;

  const [progress, nodes, edges, completions] = await Promise.all([
    progressOf(prisma, userId, preview ? { worldId: world.id } : undefined),
    prisma.storyNode.findMany({ where: { worldId: world.id }, orderBy: { createdAt: "asc" } }),
    prisma.storyEdge.findMany({ where: { from: { worldId: world.id } }, select: { fromId: true, toId: true, waypoints: true } }),
    prisma.storyProgress.findMany({ where: { userId, node: { worldId: world.id } }, orderBy: { completedAt: "desc" }, take: 1, select: { nodeId: true } }),
  ]);
  const mine = progress.find((p) => p.worldId === world.id);
  if (!mine) return null;

  const speakerIds = [...new Set(nodes.flatMap((n) => parseStoryContent(n.content).lines.flatMap((l) => (l.speakerId ? [l.speakerId] : []))))];
  const universeIds = [...new Set([...world.enemyUniverseIds, ...nodes.flatMap((n) => n.enemyUniverseIds)])];
  const [speakers, universes, reward] = await Promise.all([
    speakerIds.length ? prisma.storyCharacter.findMany({ where: { id: { in: speakerIds } }, select: { id: true, name: true, role: true, portraitUrl: true } }) : [],
    universeIds.length ? prisma.universe.findMany({ where: { id: { in: universeIds } }, select: { id: true, name: true } }) : [],
    rewardNames([world, ...nodes], locale),
  ]);
  const speaker = new Map(speakers.map((c) => [c.id, { name: text(c.name, locale), role: c.role as StoryCharacterRole, portraitUrl: c.portraitUrl }]));
  const universe = new Map(universes.map((u) => [u.id, u.name]));

  const views: StoryNodeView[] = nodes.map((n) => {
    const state = mine.states.get(n.id) ?? "locked";
    const content = parseStoryContent(n.content);
    const fight = isFightKind(n.kind);
    const enemyUniverses = n.enemyUniverseIds.length > 0 ? n.enemyUniverseIds : world.enemyUniverseIds;
    return {
      id: n.id,
      key: n.key,
      kind: n.kind,
      x: n.x,
      y: n.y,
      depth: n.depth,
      title: text(n.title, locale),
      state,
      reward: reward(n),
      content:
        state === "locked"
          ? null
          : {
              lines: content.lines.map((l) => ({ speaker: l.speakerId ? (speaker.get(l.speakerId) ?? null) : null, text: storyText(l.text, locale), imageUrl: l.imageUrl })),
              shots: content.shots.map((s) => ({ imageUrl: s.imageUrl, text: storyText(s.text, locale) })),
            },
      enemies: fight
        ? {
            universes: enemyUniverses.flatMap((id) => (universe.has(id) ? [universe.get(id)!] : [])),
            maxRarity: n.enemyMaxRarity ?? world.enemyMaxRarity,
            fixed: n.kind === "BOSS" && n.bossCardIds.length === 3,
          }
        : null,
    };
  });

  const g = buildGraph(mine.graph.nodes, mine.graph.edges);
  const lanternNodeId = completions[0]?.nodeId ?? startIds(mine.graph.nodes, g)[0] ?? null;

  return {
    world: {
      id: world.id,
      slug: world.slug,
      name: text(world.name, locale),
      lore: text(world.lore, locale),
      theme: world.theme,
      backgroundUrl: world.backgroundUrl,
      width: world.imageWidth,
      height: world.imageHeight,
    },
    nodes: views,
    edges: edges.map((e) => ({ from: e.fromId, to: e.toId, waypoints: Array.isArray(e.waypoints) ? (e.waypoints as [number, number][]) : [] })),
    lanternNodeId,
    completed: mine.completed,
    open: mine.open,
    worldReward: reward(world),
    preview: !playable,
  };
}

// --- Admin ---

export async function adminStoryWorlds() {
  const worlds = await prisma.storyWorld.findMany({
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true, slug: true, name: true, theme: true, active: true, sortOrder: true, backgroundUrl: true, _count: { select: { nodes: true } } },
  });
  return worlds.map((w) => ({ ...w, name: parseLocalized(w.name) }));
}

export async function adminStoryCharacters() {
  const rows = await prisma.storyCharacter.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
  return rows.map((c) => ({ id: c.id, key: c.key, name: parseLocalized(c.name), role: c.role as StoryCharacterRole, portraitUrl: c.portraitUrl, sortOrder: c.sortOrder }));
}

export async function universeOptions() {
  return prisma.universe.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
}

/** Monde et graphe tels que l'éditeur les attend (clés de points, textes bilingues). */
export async function adminStoryWorld(id: string) {
  const world = await prisma.storyWorld.findUnique({ where: { id } });
  if (!world) return null;
  const [nodes, edges, completions] = await Promise.all([
    prisma.storyNode.findMany({ where: { worldId: id }, orderBy: { createdAt: "asc" } }),
    prisma.storyEdge.findMany({ where: { from: { worldId: id } }, select: { fromId: true, toId: true, waypoints: true } }),
    prisma.storyProgress.count({ where: { node: { worldId: id } } }),
  ]);
  const keyOf = new Map(nodes.map((n) => [n.id, n.key]));
  const loc = (raw: unknown) => {
    const v = (raw ?? {}) as Partial<StoryText>;
    return { fr: v.fr ?? "", en: v.en ?? "" };
  };
  return {
    world: {
      id: world.id,
      slug: world.slug,
      name: loc(world.name),
      lore: loc(world.lore),
      theme: world.theme,
      backgroundUrl: world.backgroundUrl,
      imageWidth: world.imageWidth,
      imageHeight: world.imageHeight,
      active: world.active,
      sortOrder: world.sortOrder,
      enemyUniverseIds: world.enemyUniverseIds,
      enemyMinRarity: world.enemyMinRarity,
      enemyMaxRarity: world.enemyMaxRarity,
      botMistakePct: world.botMistakePct,
      rewardZeni: world.rewardZeni,
      rewardBoosterTypeId: world.rewardBoosterTypeId,
      rewardBoosters: world.rewardBoosters,
      rewardLotId: world.rewardLotId,
    },
    nodes: nodes.map((n) => ({
      key: n.key,
      kind: n.kind,
      x: n.x,
      y: n.y,
      depth: n.depth,
      title: loc(n.title),
      content: parseStoryContent(n.content),
      exclusive: n.exclusive,
      enemyUniverseIds: n.enemyUniverseIds,
      enemyMaxRarity: n.enemyMaxRarity,
      bossCardIds: n.bossCardIds,
      rewardZeni: n.rewardZeni,
      rewardBoosterTypeId: n.rewardBoosterTypeId,
      rewardBoosters: n.rewardBoosters,
      rewardLotId: n.rewardLotId,
    })),
    edges: edges.map((e) => ({
      from: keyOf.get(e.fromId)!,
      to: keyOf.get(e.toId)!,
      waypoints: Array.isArray(e.waypoints) ? (e.waypoints as [number, number][]) : [],
    })),
    /** Points déjà validés par des joueurs (avertissement avant de retirer des points). */
    completions,
  };
}
