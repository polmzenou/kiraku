import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import type { AdminUserMutation } from "@/lib/admin/users";
import { createPgAdapter } from "@/server/pg-adapter";
import { mutateAdminUserWith } from "./users-core";

// Fiche joueur de l'admin, refonte du prestige (base isolée, sautée sans DATABASE_URL_TEST) : état d'une carte
// Prestige, sceaux de libération, cartes données avec un état, et refus COPY_ENGAGED avant la CHECK
// UserCard_trade_state_check (une dormante n'est ni en vente ni misée).
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/admin/users-prestige.db.test.ts

const url = process.env.DATABASE_URL_TEST;
type Change<T = AdminUserMutation> = T extends AdminUserMutation ? Omit<T, "userId" | "reason"> : never;

describe.skipIf(!url)("fiche admin : cartes Prestige et sceaux (base isolée)", () => {
  const db = new PrismaClient({ adapter: createPgAdapter(url ?? "") });
  const prefix = `admin-prestige-${randomUUID().slice(0, 8)}`;
  let admin: string, owner: string, cardId: string, seriesId: string;
  const mutate = (input: Change) =>
    mutateAdminUserWith(db, admin, { ...input, userId: owner, reason: "Test de l'état des cartes Prestige" } as AdminUserMutation);
  const code = (run: Promise<unknown>) => run.then(() => null, (e: { code?: string }) => e.code ?? Promise.reject(e));
  const state = async (id: string) => (await db.userCard.findUniqueOrThrow({ where: { id }, select: { tradeState: true } })).tradeState;
  const copy = (data: { heritage?: number; tradeState?: "ACTIVE" | "DORMANT" | "RELEASED"; status?: "COLLECTION" | "AUCTION" | "CASINO" | "EXPEDITION"; printing?: number; serial?: number }) =>
    db.userCard.create({ data: { ownerId: owner, cardId, ...data } });

  beforeAll(async () => {
    const users = [];
    for (const [i, role] of (["ADMIN", "USER"] as const).entries()) users.push(await db.user.create({ data: { username: `${prefix}-${i}`, role } }));
    [admin, owner] = users.map((u) => u.id);
    const series = await db.series.create({ data: { type: "CUSTOM", titleRomaji: prefix } });
    seriesId = series.id;
    const card = await db.card.create({
      data: { name: prefix, origin: "CUSTOM", status: "PUBLISHED", imageUrl: "/icons/icon-512.png", favorites: 0, rarity: "MYTHIC", power: 10, ki: 10, searchText: prefix, seriesId },
    });
    cardId = card.id;
    // Tirage gravé de la carte : un numéro déjà sorti (le 3), pour une gravée posée à la main
    await db.cardPrinting.create({ data: { cardId, printing: 1, size: 10, issued: 1, taken: [3] } });
  }, 30_000);

  afterAll(async () => {
    if (admin) await db.adminLog.deleteMany({ where: { adminId: admin } });
    await db.user.deleteMany({ where: { username: { startsWith: prefix } } });
    if (cardId) {
      await db.cardPrinting.deleteMany({ where: { cardId } });
      await db.card.delete({ where: { id: cardId } });
    }
    if (seriesId) await db.series.delete({ where: { id: seriesId } });
    await db.$disconnect();
  });

  it("change l'état d'une carte Prestige, au-delà des places d'actives, et le journalise", async () => {
    const c = await copy({ heritage: 2 });
    expect(await state(c.id)).toBe("DORMANT");
    await mutate({ kind: "copyTradeState", userCardId: c.id, tradeState: "ACTIVE" });
    expect(await state(c.id)).toBe("ACTIVE");
    await mutate({ kind: "copyTradeState", userCardId: c.id, tradeState: "RELEASED" });
    expect(await state(c.id)).toBe("RELEASED");
    const logs = await db.adminLog.findMany({ where: { adminId: admin, action: "USER_COPYTRADESTATE" }, orderBy: { createdAt: "asc" } });
    expect(logs.map((l) => (l.after as { values: { tradeState: string } }).values.tradeState)).toEqual(["ACTIVE", "RELEASED"]);
  });

  it("refuse une ordinaire et une gravée (NOT_PRESTIGE), et n'endort jamais une carte en vente ou misée", async () => {
    const ordinary = await copy({});
    const engraved = await copy({ heritage: 2, printing: 1, serial: 3 });
    for (const c of [ordinary, engraved]) expect(await code(mutate({ kind: "copyTradeState", userCardId: c.id, tradeState: "ACTIVE" }))).toBe("NOT_PRESTIGE");
    for (const status of ["AUCTION", "CASINO"] as const) {
      const c = await copy({ heritage: 1, tradeState: "ACTIVE", status });
      expect(await code(mutate({ kind: "copyTradeState", userCardId: c.id, tradeState: "DORMANT" }))).toBe("COPY_ENGAGED");
      expect(await state(c.id)).toBe("ACTIVE");
    }
    expect(await state(ordinary.id)).toBe("FREE");
    expect(await state(engraved.id)).toBe("FREE");
  });

  it("un niveau donné à une ordinaire en vente, ou une gravure retirée d'une carte misée : refusés sans rien écrire", async () => {
    const onSale = await copy({ status: "AUCTION" });
    expect(await code(mutate({ kind: "copyHeritage", userCardId: onSale.id, heritage: 2 }))).toBe("COPY_ENGAGED");
    expect(await db.userCard.findUniqueOrThrow({ where: { id: onSale.id }, select: { heritage: true, tradeState: true } })).toEqual({ heritage: 0, tradeState: "FREE" });

    // Gravée avec un niveau, misée au casino (le numéro 3 est porté par la gravée du test précédent)
    const staked = await copy({ heritage: 2, status: "CASINO", printing: 1, serial: 4 });
    expect(await code(mutate({ kind: "copyEngraving", userCardId: staked.id, engraving: null }))).toBe("COPY_ENGAGED");
    expect(await db.userCard.findUniqueOrThrow({ where: { id: staked.id }, select: { printing: true, serial: true, tradeState: true } })).toEqual({ printing: 1, serial: 4, tradeState: "FREE" });

    // En collection, la même ordinaire qui prend un niveau devient une carte Prestige dormante
    await db.userCard.update({ where: { id: onSale.id }, data: { status: "COLLECTION" } });
    await mutate({ kind: "copyHeritage", userCardId: onSale.id, heritage: 2 });
    expect(await state(onSale.id)).toBe("DORMANT");
  });

  it("sceaux : ajout, retrait et valeur fixée, jamais négatifs", async () => {
    await mutate({ kind: "seals", mode: "ADD", amount: 3 });
    await mutate({ kind: "seals", mode: "REMOVE", amount: 1 });
    expect((await db.user.findUniqueOrThrow({ where: { id: owner }, select: { releaseSeals: true } })).releaseSeals).toBe(2);
    expect(await code(mutate({ kind: "seals", mode: "REMOVE", amount: 3 }))).toBe("INSUFFICIENT");
    await mutate({ kind: "seals", mode: "SET", amount: 0 });
    expect((await db.user.findUniqueOrThrow({ where: { id: owner }, select: { releaseSeals: true } })).releaseSeals).toBe(0);
    expect(await db.adminLog.count({ where: { adminId: admin, action: "USER_SEALS" } })).toBe(3);
  });

  it("cartes Prestige données : dans l'état choisi, dormantes sinon", async () => {
    const before = new Set((await db.userCard.findMany({ where: { ownerId: owner }, select: { id: true } })).map((c) => c.id));
    await mutate({ kind: "card", cardId, mode: "ADD", amount: 1, heritage: 2, tradeState: "ACTIVE", message: null });
    await mutate({ kind: "card", cardId, mode: "ADD", amount: 1, heritage: 1, message: null });
    const given = (await db.userCard.findMany({ where: { ownerId: owner }, select: { id: true, heritage: true, tradeState: true } })).filter((c) => !before.has(c.id));
    expect(given.sort((a, b) => b.heritage - a.heritage).map((c) => c.tradeState)).toEqual(["ACTIVE", "DORMANT"]);
  });
});
