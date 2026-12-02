// Mode histoire : progression d'un joueur, validation d'un point et versement des récompenses. Le client
// Prisma (ou la transaction) est injecté : pas de server/db.ts ici, pour les tests et pour le combat, qui
// valide son point dans la transaction de fin de partie (server/battle/battle-core.ts).
//
// Ordre des verrous : la ligne User du joueur d'abord (comme partout), puis les insertions. Un point ne se
// valide qu'une fois (clé primaire de StoryProgress) ; la récompense de fin de monde n'est versée qu'au
// premier point d'arrivée validé, sous le même verrou.
import type { CoinReason, PrismaClient } from "@/generated/prisma/client";
import { enemyPlan, type EnemyPlan } from "@/lib/story/enemies";
import { buildGraph, endIds, nodeStates, worldCompleted, worldsOpen, type GraphEdge, type GraphNode, type NodeState } from "@/lib/story/graph";
import { isFightKind, type StoryNodeKind, type StoryReward } from "@/lib/story/types";
import { MAX_CREDIT_GRANT, grantBoosters } from "../economy/credits";
import { credit } from "../economy/ledger";
import { grantLot, LotError, LotPoolError, type LotDeps } from "../economy/lots";
import type { Tx } from "../social/lock";

export type StoryErrorCode = "NO_USER" | "BANNED" | "NOT_FOUND" | "LOCKED" | "ALREADY_DONE" | "NEEDS_BATTLE" | "NOT_FIGHT";

export class StoryError extends Error {
  constructor(readonly code: StoryErrorCode) {
    super(code);
  }
}

const TX = { maxWait: 10_000, timeout: 20_000 };
const STORY: CoinReason = "STORY";

type WorldRow = { id: string; sortOrder: number };

/** Mondes jouables, dans l'ordre : actifs et avec une image de fond. */
export async function playableWorlds(tx: Tx | PrismaClient): Promise<WorldRow[]> {
  return tx.storyWorld.findMany({
    where: { active: true, backgroundUrl: { not: null } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true, sortOrder: true },
  });
}

export type WorldGraph = { nodes: (GraphNode & { kind: StoryNodeKind })[]; edges: GraphEdge[] };

export async function loadWorldGraph(tx: Tx | PrismaClient, worldId: string): Promise<WorldGraph> {
  const nodes = await tx.storyNode.findMany({ where: { worldId }, select: { id: true, exclusive: true, kind: true } });
  const edges = await tx.storyEdge.findMany({ where: { from: { worldId } }, select: { fromId: true, toId: true } });
  return { nodes, edges: edges.map((e) => ({ from: e.fromId, to: e.toId })) };
}

/** Points validés par le joueur, parmi ceux donnés. */
async function doneAmong(tx: Tx | PrismaClient, userId: string, nodeIds: readonly string[]): Promise<Set<string>> {
  if (nodeIds.length === 0) return new Set();
  const rows = await tx.storyProgress.findMany({ where: { userId, nodeId: { in: [...nodeIds] } }, select: { nodeId: true } });
  return new Set(rows.map((r) => r.nodeId));
}

export type WorldProgress = {
  worldId: string;
  graph: WorldGraph;
  done: Set<string>;
  open: boolean;
  completed: boolean;
  states: Map<string, NodeState>;
};

/**
 * Progression du joueur sur tous les mondes jouables (dans l'ordre). Un monde inactif ou sans image n'en fait
 * pas partie : `preview` (aperçu admin) donne quand même l'état d'un monde précis, ouvert d'office.
 */
export async function progressOf(tx: Tx | PrismaClient, userId: string, preview?: { worldId: string }): Promise<WorldProgress[]> {
  const worlds = await playableWorlds(tx);
  const ids = worlds.map((w) => w.id);
  if (preview && !ids.includes(preview.worldId)) ids.push(preview.worldId);
  const graphs = await Promise.all(ids.map((id) => loadWorldGraph(tx, id)));
  const done = await doneAmong(tx, userId, graphs.flatMap((g) => g.nodes.map((n) => n.id)));
  const completed = graphs.map((g) => worldCompleted(g.nodes, g.edges, done));
  const open = worldsOpen(completed);
  return ids.map((worldId, i) => {
    const isOpen = open[i] || preview?.worldId === worldId;
    return {
      worldId,
      graph: graphs[i],
      done,
      open: isOpen,
      completed: completed[i],
      states: nodeStates(graphs[i].nodes, graphs[i].edges, done, isOpen),
    };
  });
}

export type GrantedReward = { zeni: number; boosters: { boosterTypeId: string; count: number }[]; lot: boolean };

/** Verse une récompense (Zeni, boosters crédités, lot) ; un type ou un lot supprimés depuis sont sautés. */
export async function grantStoryReward(
  tx: Tx,
  userId: string,
  reward: StoryReward,
  refId: string,
  deps: LotDeps,
  now: Date,
): Promise<GrantedReward> {
  const granted: GrantedReward = { zeni: 0, boosters: [], lot: false };
  if (reward.rewardZeni > 0) {
    await credit(tx, { userId, amount: reward.rewardZeni, reason: STORY, refId, now });
    granted.zeni = reward.rewardZeni;
  }
  if (reward.rewardBoosters > 0 && reward.rewardBoosterTypeId) {
    const type = await tx.boosterType.findUnique({ where: { id: reward.rewardBoosterTypeId }, select: { id: true } });
    if (type) {
      const count = Math.min(reward.rewardBoosters, MAX_CREDIT_GRANT);
      await grantBoosters(tx, userId, type.id, count);
      granted.boosters.push({ boosterTypeId: type.id, count });
    } else console.warn(`[histoire] ${refId} : type de booster ${reward.rewardBoosterTypeId} introuvable`);
  }
  if (reward.rewardLotId) {
    try {
      const lot = await grantLot(tx, userId, reward.rewardLotId, { reason: STORY, refId }, deps, now);
      granted.zeni += lot.zeni;
      granted.boosters.push(...lot.boosters.map((b) => ({ boosterTypeId: b.boosterTypeId, count: b.count })));
      granted.lot = true;
    } catch (e) {
      // Rien n'a été écrit dans ces deux cas : le point se valide sans son lot plutôt que de rester bloqué
      if (e instanceof LotError) console.warn(`[histoire] ${refId} : lot ${reward.rewardLotId} supprimé`);
      else if (e instanceof LotPoolError) console.error(`[histoire] ${refId} : lot non versé, aucune carte à tirer`);
      else throw e;
    }
  }
  return granted;
}

const rewardOf = (r: { rewardZeni: number; rewardBoosterTypeId: string | null; rewardBoosters: number; rewardLotId: string | null }): StoryReward => ({
  rewardZeni: r.rewardZeni,
  rewardBoosterTypeId: r.rewardBoosterTypeId,
  rewardBoosters: r.rewardBoosters,
  rewardLotId: r.rewardLotId,
});

const rewardSelect = { rewardZeni: true, rewardBoosterTypeId: true, rewardBoosters: true, rewardLotId: true } as const;

/** Point et état pour ce joueur ; le monde doit être jouable (ou en aperçu admin). */
async function nodeFor(tx: Tx, userId: string, nodeId: string, preview: boolean) {
  const node = await tx.storyNode.findUnique({
    where: { id: nodeId },
    select: { id: true, worldId: true, kind: true, title: true, enemyUniverseIds: true, enemyMaxRarity: true, bossCardIds: true, ...rewardSelect },
  });
  if (!node) throw new StoryError("NOT_FOUND");
  const progress = await progressOf(tx, userId, preview ? { worldId: node.worldId } : undefined);
  const world = progress.find((w) => w.worldId === node.worldId);
  if (!world) throw new StoryError("NOT_FOUND");
  return { node, world, state: world.states.get(node.id) ?? "locked" };
}

export type CompletedNode = { nodeId: string; reward: GrantedReward; worldReward: GrantedReward | null; worldCompleted: boolean };

/**
 * Valide un point déjà verrouillé côté joueur (ligne User prise par l'appelant) : progression, récompense du
 * point, et celle du monde au premier point d'arrivée. null si le point était déjà validé (rien n'est versé).
 */
export async function completeNodeInTx(
  tx: Tx,
  input: { userId: string; nodeId: string; now: Date; preview?: boolean },
  deps: LotDeps,
): Promise<CompletedNode | null> {
  const { node, world, state } = await nodeFor(tx, input.userId, input.nodeId, input.preview ?? false);
  if (state === "done") return null;
  if (state !== "open") throw new StoryError("LOCKED");
  const inserted = await tx.storyProgress.createMany({ data: [{ userId: input.userId, nodeId: node.id, completedAt: input.now }], skipDuplicates: true });
  if (inserted.count !== 1) return null;

  const reward = await grantStoryReward(tx, input.userId, rewardOf(node), `story:node:${node.id}`, deps, input.now);
  let worldReward: GrantedReward | null = null;
  const g = buildGraph(world.graph.nodes, world.graph.edges);
  const isEnd = endIds(world.graph.nodes, g).includes(node.id);
  if (isEnd && !world.completed) {
    const row = await tx.storyWorld.findUniqueOrThrow({ where: { id: node.worldId }, select: { id: true, ...rewardSelect } });
    worldReward = await grantStoryReward(tx, input.userId, rewardOf(row), `story:world:${row.id}`, deps, input.now);
  }
  return { nodeId: node.id, reward, worldReward, worldCompleted: isEnd || world.completed };
}

async function lockUser(tx: Tx, userId: string) {
  const [user] = await tx.$queryRaw<{ bannedAt: Date | null }[]>`SELECT "bannedAt" FROM "User" WHERE id = ${userId} FOR UPDATE`;
  if (!user) throw new StoryError("NO_USER");
  if (user.bannedAt) throw new StoryError("BANNED");
}

/** Dialogue, cinématique ou coffre : le joueur le termine lui-même. Un combat se valide en gagnant la partie. */
export async function completeStoryNodeWith(
  db: PrismaClient,
  input: { userId: string; nodeId: string; preview?: boolean },
  deps: LotDeps,
  now = new Date(),
): Promise<CompletedNode> {
  return db.$transaction(async (tx) => {
    await lockUser(tx, input.userId);
    const kind = await tx.storyNode.findUnique({ where: { id: input.nodeId }, select: { kind: true } });
    if (!kind) throw new StoryError("NOT_FOUND");
    if (isFightKind(kind.kind)) throw new StoryError("NEEDS_BATTLE");
    const done = await completeNodeInTx(tx, { ...input, now }, deps);
    if (!done) throw new StoryError("ALREADY_DONE");
    return done;
  }, TX);
}

export type StoryFight = { nodeId: string; botName: string; plan: EnemyPlan };

/**
 * Combat d'un point, vérifié dans la transaction de lancement (joueur déjà verrouillé) : point ouvert, de type
 * combat. Un combat déjà gagné se rejoue sans récompense.
 */
export async function storyFightFor(
  tx: Tx,
  input: { userId: string; nodeId: string; preview?: boolean },
  baseMistakePct: number,
): Promise<StoryFight> {
  const { node, state } = await nodeFor(tx, input.userId, input.nodeId, input.preview ?? false);
  if (!isFightKind(node.kind)) throw new StoryError("NOT_FIGHT");
  if (state !== "open" && state !== "done") throw new StoryError("LOCKED");
  const world = await tx.storyWorld.findUniqueOrThrow({
    where: { id: node.worldId },
    select: { enemyUniverseIds: true, enemyMinRarity: true, enemyMaxRarity: true, botMistakePct: true },
  });
  const title = node.title as { fr?: string; en?: string } | null;
  return {
    nodeId: node.id,
    // Nom affiché du bot : le titre du point (français, repli sur l'anglais), borné comme les noms de bot
    botName: (title?.fr || title?.en || "???").slice(0, 40),
    plan: enemyPlan(node.kind, world, node, baseMistakePct),
  };
}
