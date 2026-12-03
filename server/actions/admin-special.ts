"use server";

import { refresh } from "next/cache";
import type { AdminUserError } from "@/lib/admin/users";
import { guaranteedPoolCount } from "@/lib/boosters/guaranteed";
import { specialGrantSchema } from "@/lib/boosters/special";
import { z } from "@/lib/zod";
import { getAdmin } from "../admin";
import { grantSpecialBoostersWith, revokeSpecialBoosterWith } from "../admin/special-boosters-core";
import { AdminUserMutationError } from "../admin/users-core";
import { getBoosterPool, getBoosterTypeEntry } from "../boosters/pools";
import { prisma } from "../db";
import { pushLater } from "../market/queries";
import { rateLimit } from "../ratelimit";

// Boosters prestige / gravés depuis /admin/boosters/garantis. Ordre : rôle admin → Zod → rate limit → type et joueur
// relus en base → don sous verrou (rôle revérifié), cadeau de l'équipe notifié et AdminLog.

export type GrantSpecialError = AdminUserError | "NO_USER" | "NOT_GUARANTEED" | "EMPTY_RARITY";
export type GrantSpecialResult = { ok: true; username: string; quantity: number } | { ok: false; error: GrantSpecialError };

export async function grantSpecialBoosterAction(input: unknown): Promise<GrantSpecialResult> {
  const admin = await getAdmin();
  if (!admin) return { ok: false, error: "FORBIDDEN" };
  const parsed = specialGrantSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  // Même compteur que la fiche joueur et les boosters garantis
  if (!(await rateLimit(`admin-users:${admin.id}`, { limit: 30, windowSeconds: 60 })).success) return { ok: false, error: "RATE_LIMITED" };

  const { slug, username, quantity, heritage, engraving, reason, message } = parsed.data;
  const [type, user, entry] = await Promise.all([
    prisma.boosterType.findUnique({ where: { slug }, select: { id: true, kind: true, guaranteed: true, poolCounts: true } }),
    prisma.user.findFirst({ where: { username: { equals: username, mode: "insensitive" } }, select: { id: true, username: true } }),
    getBoosterTypeEntry(slug),
  ]);
  if (!type || type.kind !== "GUARANTEED" || !type.guaranteed) return { ok: false, error: "NOT_GUARANTEED" };
  if (!user) return { ok: false, error: "NO_USER" };
  // Sans carte de sa rareté, le booster ne s'ouvrirait pas : on ne le donne pas
  if (guaranteedPoolCount(type.poolCounts, type.guaranteed) === 0 || !entry) return { ok: false, error: "EMPTY_RARITY" };
  const cardIds = (await getBoosterPool(entry))[type.guaranteed] ?? [];
  if (cardIds.length === 0) return { ok: false, error: "EMPTY_RARITY" };

  try {
    await grantSpecialBoostersWith(
      prisma,
      admin.id,
      { userId: user.id, boosterTypeId: type.id, rarity: type.guaranteed, cardIds, quantity, heritage, engraving, reason, message },
      pushLater,
    );
  } catch (e) {
    if (e instanceof AdminUserMutationError) return { ok: false, error: e.code };
    throw e;
  }
  refresh();
  return { ok: true, username: user.username, quantity };
}

const revokeSchema = z.object({ id: z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/), reason: z.string().trim().min(1).max(300) }).strict();

export type RevokeSpecialResult = { ok: true } | { ok: false; error: AdminUserError };

/** Retire un booster prestige / gravé que le joueur n'a pas encore ouvert. */
export async function revokeSpecialBoosterAction(input: unknown): Promise<RevokeSpecialResult> {
  const admin = await getAdmin();
  if (!admin) return { ok: false, error: "FORBIDDEN" };
  const parsed = revokeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "INVALID" };
  if (!(await rateLimit(`admin-users:${admin.id}`, { limit: 30, windowSeconds: 60 })).success) return { ok: false, error: "RATE_LIMITED" };
  try {
    await revokeSpecialBoosterWith(prisma, admin.id, parsed.data);
  } catch (e) {
    if (e instanceof AdminUserMutationError) return { ok: false, error: e.code };
    throw e;
  }
  refresh();
  return { ok: true };
}
