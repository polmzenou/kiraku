"use server";

import { refresh } from "next/cache";
import { z } from "@/lib/zod";
import { isFrozen } from "@/lib/account/deletion";
import { prisma } from "../db";
import { lotDeps } from "../economy/deps";
import { rateLimit } from "../ratelimit";
import { getSetting } from "../settings";
import { completeStoryNodeWith, StoryError, type GrantedReward } from "../story/story-core";
import { getCurrentUser } from "../user";

// Mode histoire : le joueur termine un dialogue, une cinématique ou un coffre. Ordre : session → Zod → joueur
// actif → interrupteur (l'admin passe : aperçu) → rate limit ; le point est revérifié sous verrou (ouvert,
// pas un combat) et sa récompense versée une seule fois. Les combats passent par startStoryBattleAction.

export type StoryActionError = "NO_SESSION" | "INVALID" | "UNAVAILABLE" | "RATE_LIMITED" | "DISABLED" | "NOT_FOUND" | "LOCKED" | "ALREADY_DONE" | "NEEDS_BATTLE";

export type CompleteStoryNodeResult =
  | { ok: true; reward: GrantedReward; worldReward: GrantedReward | null; worldCompleted: boolean }
  | { ok: false; error: StoryActionError };

const completeSchema = z.object({ nodeId: z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/) }).strict();

export async function completeStoryNodeAction(input: unknown): Promise<CompleteStoryNodeResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "NO_SESSION" };
  const parsed = completeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  if (user.bannedAt || isFrozen(user)) return { ok: false, error: "UNAVAILABLE" };
  const preview = user.role === "ADMIN";
  if (!preview && !(await getSetting("story.enabled"))) return { ok: false, error: "DISABLED" };
  if (!(await rateLimit(`story:${user.id}`, { limit: 20, windowSeconds: 60 })).success) return { ok: false, error: "RATE_LIMITED" };
  try {
    const done = await completeStoryNodeWith(prisma, { userId: user.id, nodeId: parsed.data.nodeId, preview }, lotDeps());
    refresh();
    return { ok: true, reward: done.reward, worldReward: done.worldReward, worldCompleted: done.worldCompleted };
  } catch (e) {
    if (e instanceof StoryError) {
      if (e.code === "NO_USER" || e.code === "BANNED") return { ok: false, error: "UNAVAILABLE" };
      if (e.code === "NOT_FIGHT") return { ok: false, error: "INVALID" };
      return { ok: false, error: e.code };
    }
    console.error("[histoire] validation impossible", e);
    return { ok: false, error: "UNAVAILABLE" };
  }
}
