"use server";

import { refresh } from "next/cache";
import { z } from "@/lib/zod";
import type { Prisma } from "@/generated/prisma/client";
import { isRewardableKind } from "@/lib/boosters/types";
import { rarityKeyOrder } from "@/lib/catalog/definitions";
import { teamRarities } from "@/lib/story/enemies";
import { validateGraph, type GraphError } from "@/lib/story/graph";
import {
  contentImages,
  storyCharacterInputSchema,
  storyGraphInputSchema,
  storyWorldInputSchema,
  validStoryImageUrl,
  type StoryReward,
} from "@/lib/story/types";
import { getAdmin } from "../admin";
import { writeAdminLog } from "../admin/log";
import { prisma } from "../db";
import { rateLimit } from "../ratelimit";
import type { Tx } from "../social/lock";

// Mode histoire depuis /admin/histoire. Ordre : rôle admin → Zod → rate limit → références vérifiées →
// transaction avec une ligne AdminLog. Chaque champ écrit est choisi un par un, jamais l'objet reçu.

export type AdminStoryError = "FORBIDDEN" | "INVALID" | "RATE_LIMITED" | "NOT_FOUND" | "SLUG_TAKEN" | "KEY_TAKEN" | "UNKNOWN_REF" | "BAD_IMAGE" | "EMPTY_RARITY_RANGE" | GraphError;

type Failure = { ok: false; error: AdminStoryError };

const idSchema = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const idInput = z.object({ id: idSchema }).strict();

async function guard(): Promise<{ adminId: string } | { error: "FORBIDDEN" | "RATE_LIMITED" }> {
  const admin = await getAdmin();
  if (!admin) return { error: "FORBIDDEN" };
  if (!(await rateLimit(`admin:${admin.id}`, { limit: 30, windowSeconds: 60 })).success) return { error: "RATE_LIMITED" };
  return { adminId: admin.id };
}

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

class RefError extends Error {
  constructor(readonly code: AdminStoryError) {
    super(code);
  }
}

const blobHost = () => process.env.BLOB_PUBLIC_HOST;
const checkImages = (urls: readonly (string | null)[]) => {
  for (const u of urls) if (u !== null && !validStoryImageUrl(u, blobHost())) throw new RefError("BAD_IMAGE");
};

/** Raretés, univers, type de booster (versable en crédits) et lot : tous doivent exister. */
async function checkRefs(tx: Tx, refs: { rarities: (string | null)[]; universes: string[]; rewards: StoryReward[] }) {
  const rarities = [...new Set(refs.rarities.filter((r): r is string => r !== null))];
  const universes = [...new Set(refs.universes)];
  const boosterIds = [...new Set(refs.rewards.flatMap((r) => (r.rewardBoosterTypeId ? [r.rewardBoosterTypeId] : [])))];
  const lotIds = [...new Set(refs.rewards.flatMap((r) => (r.rewardLotId ? [r.rewardLotId] : [])))];
  const [rarityRows, universeRows, boosterRows, lotRows] = await Promise.all([
    rarities.length ? tx.rarityDefinition.findMany({ where: { key: { in: rarities } }, select: { key: true } }) : [],
    universes.length ? tx.universe.findMany({ where: { id: { in: universes } }, select: { id: true } }) : [],
    boosterIds.length ? tx.boosterType.findMany({ where: { id: { in: boosterIds } }, select: { id: true, kind: true } }) : [],
    lotIds.length ? tx.lot.findMany({ where: { id: { in: lotIds } }, select: { id: true } }) : [],
  ]);
  if (rarityRows.length !== rarities.length || universeRows.length !== universes.length || lotRows.length !== lotIds.length) throw new RefError("UNKNOWN_REF");
  // Un sachet scellé (DROP) ne se verse pas en crédits : il passe par un lot
  if (boosterRows.length !== boosterIds.length || boosterRows.some((b) => !isRewardableKind(b.kind))) throw new RefError("UNKNOWN_REF");
  // Des boosters sans type, ou un type sans boosters : saisie incomplète
  if (refs.rewards.some((r) => (r.rewardBoosters > 0) !== (r.rewardBoosterTypeId !== null))) throw new RefError("INVALID");
}

/**
 * Fourchette de raretés d'un combat (minimale du monde, maximale du point sinon du monde) : elle borne les ennemis et
 * l'équipe du joueur, elle ne peut donc pas être vide.
 */
async function checkRarityRange(tx: Tx, min: string | null, maxes: readonly (string | null)[]) {
  if (!min) return;
  const order = rarityKeyOrder(await tx.rarityDefinition.findMany({ select: { key: true, sortOrder: true } }));
  if (maxes.some((max) => max !== null && teamRarities({ minRarity: min, maxRarity: max }, order)?.length === 0)) throw new RefError("EMPTY_RARITY_RANGE");
}

function failure(e: unknown): Failure {
  if (e instanceof RefError) return { ok: false, error: e.code };
  throw e;
}

// --- Mondes ---

/** Crée ou modifie un monde (réglages, image, ennemis, récompense de fin) ; le graphe s'enregistre à part. */
export async function saveStoryWorldAction(input: unknown): Promise<{ ok: true; id: string } | Failure> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const parsed = storyWorldInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const v = parsed.data;
  const data = {
    slug: v.slug,
    name: json(v.name),
    lore: json(v.lore),
    theme: v.theme,
    backgroundUrl: v.backgroundUrl,
    imageWidth: v.imageWidth,
    imageHeight: v.imageHeight,
    active: v.active,
    sortOrder: v.sortOrder,
    enemyUniverseIds: v.enemyUniverseIds,
    enemyMinRarity: v.enemyMinRarity,
    enemyMaxRarity: v.enemyMaxRarity,
    botMistakePct: v.botMistakePct,
    rewardZeni: v.rewardZeni,
    rewardBoosterTypeId: v.rewardBoosterTypeId,
    rewardBoosters: v.rewardBoosters,
    rewardLotId: v.rewardLotId,
  };
  try {
    checkImages([v.backgroundUrl]);
    const id = await prisma.$transaction(async (tx) => {
      await checkRefs(tx, { rarities: [v.enemyMinRarity, v.enemyMaxRarity], universes: v.enemyUniverseIds, rewards: [v] });
      const nodeMaxes = v.id ? await tx.storyNode.findMany({ where: { worldId: v.id }, select: { enemyMaxRarity: true } }) : [];
      await checkRarityRange(tx, v.enemyMinRarity, [v.enemyMaxRarity, ...nodeMaxes.map((n) => n.enemyMaxRarity)]);
      const sameSlug = await tx.storyWorld.findUnique({ where: { slug: v.slug }, select: { id: true } });
      if (sameSlug && sameSlug.id !== v.id) throw new RefError("SLUG_TAKEN");
      if (v.id) {
        const before = await tx.storyWorld.findUnique({ where: { id: v.id } });
        if (!before) throw new RefError("NOT_FOUND");
        await tx.storyWorld.update({ where: { id: v.id }, data });
        await writeAdminLog(tx, { adminId: g.adminId, action: "STORY_WORLD_UPDATE", targetType: "StoryWorld", targetId: v.id, before: json(before), after: json(data) });
        return v.id;
      }
      const created = await tx.storyWorld.create({ data, select: { id: true } });
      await writeAdminLog(tx, { adminId: g.adminId, action: "STORY_WORLD_CREATE", targetType: "StoryWorld", targetId: created.id, after: json(data) });
      return created.id;
    });
    refresh();
    return { ok: true, id };
  } catch (e) {
    return failure(e);
  }
}

/** Supprime un monde, ses points et la progression des joueurs sur ce monde. */
export async function deleteStoryWorldAction(input: unknown): Promise<{ ok: true } | Failure> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const parsed = idInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  try {
    await prisma.$transaction(async (tx) => {
      const before = await tx.storyWorld.findUnique({ where: { id: parsed.data.id } });
      if (!before) throw new RefError("NOT_FOUND");
      await tx.storyWorld.delete({ where: { id: before.id } });
      await writeAdminLog(tx, { adminId: g.adminId, action: "STORY_WORLD_DELETE", targetType: "StoryWorld", targetId: before.id, before: json(before) });
    });
    refresh();
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

/**
 * Enregistre tout le graphe d'un monde : points mis à jour par clé (la progression des joueurs les suit), points
 * retirés supprimés (avec leur progression), arêtes réécrites.
 */
export async function saveStoryGraphAction(input: unknown): Promise<{ ok: true } | Failure> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const parsed = storyGraphInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const v = parsed.data;
  try {
    checkImages(v.nodes.flatMap((n) => contentImages(n.content)));
    await prisma.$transaction(async (tx) => {
      const world = await tx.storyWorld.findUnique({ where: { id: v.worldId }, select: { id: true, imageWidth: true, imageHeight: true, enemyMinRarity: true } });
      if (!world) throw new RefError("NOT_FOUND");
      const graphError = validateGraph(v.nodes, v.edges, { width: world.imageWidth, height: world.imageHeight });
      if (graphError) throw new RefError(graphError);
      await checkRefs(tx, {
        rarities: v.nodes.map((n) => n.enemyMaxRarity),
        universes: v.nodes.flatMap((n) => n.enemyUniverseIds),
        rewards: v.nodes,
      });
      await checkRarityRange(tx, world.enemyMinRarity, v.nodes.map((n) => n.enemyMaxRarity));
      // Orateurs du casting et cartes des boss
      const speakers = [...new Set(v.nodes.flatMap((n) => n.content.lines.flatMap((l) => (l.speakerId ? [l.speakerId] : []))))];
      const bossCards = [...new Set(v.nodes.flatMap((n) => n.bossCardIds))];
      const [speakerRows, cardRows] = await Promise.all([
        speakers.length ? tx.storyCharacter.count({ where: { id: { in: speakers } } }) : 0,
        bossCards.length ? tx.card.count({ where: { id: { in: bossCards }, status: "PUBLISHED" } }) : 0,
      ]);
      if (speakerRows !== speakers.length || cardRows !== bossCards.length) throw new RefError("UNKNOWN_REF");

      const existing = await tx.storyNode.findMany({ where: { worldId: world.id }, select: { id: true, key: true } });
      const keep = new Set(v.nodes.map((n) => n.key));
      const removed = existing.filter((n) => !keep.has(n.key));
      if (removed.length) await tx.storyNode.deleteMany({ where: { id: { in: removed.map((n) => n.id) } } });

      const idOf = new Map<string, string>();
      for (const n of v.nodes) {
        const data = {
          kind: n.kind,
          x: n.x,
          y: n.y,
          depth: n.depth,
          title: json(n.title),
          content: json(n.content),
          exclusive: n.exclusive,
          enemyUniverseIds: n.enemyUniverseIds,
          enemyMaxRarity: n.enemyMaxRarity,
          bossCardIds: n.bossCardIds,
          rewardZeni: n.rewardZeni,
          rewardBoosterTypeId: n.rewardBoosterTypeId,
          rewardBoosters: n.rewardBoosters,
          rewardLotId: n.rewardLotId,
        };
        const row = await tx.storyNode.upsert({
          where: { worldId_key: { worldId: world.id, key: n.key } },
          create: { worldId: world.id, key: n.key, ...data },
          update: data,
          select: { id: true },
        });
        idOf.set(n.key, row.id);
      }
      await tx.storyEdge.deleteMany({ where: { from: { worldId: world.id } } });
      if (v.edges.length) {
        await tx.storyEdge.createMany({ data: v.edges.map((e) => ({ fromId: idOf.get(e.from)!, toId: idOf.get(e.to)!, waypoints: json(e.waypoints) })) });
      }
      await writeAdminLog(tx, {
        adminId: g.adminId,
        action: "STORY_GRAPH_SAVE",
        targetType: "StoryWorld",
        targetId: world.id,
        before: json({ nodes: existing.map((n) => n.key) }),
        after: json({ nodes: v.nodes.length, edges: v.edges.length, removed: removed.map((n) => n.key) }),
      });
    });
    refresh();
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

// --- Casting ---

export async function saveStoryCharacterAction(input: unknown): Promise<{ ok: true; id: string } | Failure> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const parsed = storyCharacterInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  const v = parsed.data;
  const data = { key: v.key, name: json(v.name), role: v.role, portraitUrl: v.portraitUrl, sortOrder: v.sortOrder };
  try {
    checkImages([v.portraitUrl]);
    const id = await prisma.$transaction(async (tx) => {
      const sameKey = await tx.storyCharacter.findUnique({ where: { key: v.key }, select: { id: true } });
      if (sameKey && sameKey.id !== v.id) throw new RefError("KEY_TAKEN");
      if (v.id) {
        const before = await tx.storyCharacter.findUnique({ where: { id: v.id } });
        if (!before) throw new RefError("NOT_FOUND");
        await tx.storyCharacter.update({ where: { id: v.id }, data });
        await writeAdminLog(tx, { adminId: g.adminId, action: "STORY_CHARACTER_UPDATE", targetType: "StoryCharacter", targetId: v.id, before: json(before), after: json(data) });
        return v.id;
      }
      const created = await tx.storyCharacter.create({ data, select: { id: true } });
      await writeAdminLog(tx, { adminId: g.adminId, action: "STORY_CHARACTER_CREATE", targetType: "StoryCharacter", targetId: created.id, after: json(data) });
      return created.id;
    });
    refresh();
    return { ok: true, id };
  } catch (e) {
    return failure(e);
  }
}

/** Supprime un personnage ; ses répliques passent en narration (l'orateur introuvable n'est plus affiché). */
export async function deleteStoryCharacterAction(input: unknown): Promise<{ ok: true } | Failure> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: g.error };
  const parsed = idInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  try {
    await prisma.$transaction(async (tx) => {
      const before = await tx.storyCharacter.findUnique({ where: { id: parsed.data.id } });
      if (!before) throw new RefError("NOT_FOUND");
      await tx.storyCharacter.delete({ where: { id: before.id } });
      await writeAdminLog(tx, { adminId: g.adminId, action: "STORY_CHARACTER_DELETE", targetType: "StoryCharacter", targetId: before.id, before: json(before) });
    });
    refresh();
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}
