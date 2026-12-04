import type { PrismaClient } from "@/generated/prisma/client";
import { describe, expect, it, vi } from "vitest";
import { adminUserMutationSchema, MAX_ADMIN_VALUE } from "@/lib/admin/users";
import { LOGGED_DISCOVERY_IDS, mutateAdminUserWith } from "./users-core";

const base = { userId: "player", reason: "Correction" };
const target = {
  id: "player", username: "Player", role: "USER", bannedAt: null as Date | null, profileVisibility: "PUBLIC", showCollection: true,
  coins: 500, boosterStock: 2, boosterAnchor: new Date(0), rankPoints: 0, pityCount: 3, standardCount: 4, bannerPity: {}, battleTeam: [],
  ambassadorSince: null as Date | null, titleId: null as string | null, frameId: "frame-hisui" as string | null, nameColorId: "color-lime" as string | null,
  leaderboardHiddenAt: null as Date | null, leaderboardMalus: 0, leaderboardMythicMalus: 0,
  incenseUsed: 0, incenseBonus: 0, releaseSeals: 2,
};

function setup({ role = "ADMIN", banned = false, exists = true, player = {} as Partial<typeof target>, pulled = 0, counter = { size: 25, taken: [] as number[] } } = {}) {
  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join("?");
      if (sql.includes('UPDATE "User" SET coins')) return [{ coins: target.coins + Number(values[0]) }];
      if (sql.includes('FROM "BoosterOpening"')) return [{ n: pulled }];
      // Compteur du tirage gravé, verrouillé (server/prestige/printing-core.ts)
      if (sql.includes('FROM "CardPrinting"')) return [counter];
      return [];
    }),
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => where.id === "admin" ? { ...target, id: "admin", role, bannedAt: banned ? new Date() : null } : exists ? { ...target, ...player } : null),
      findFirst: vi.fn().mockResolvedValue(null), update: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    coinTransaction: { createMany: vi.fn() },
    adminLog: { create: vi.fn() },
    session: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
    // Rôle Discord « vérifié » remis en file au ban et à sa levée (server/discord/linked-role-queue.ts)
    account: { findMany: vi.fn().mockResolvedValue([{ providerAccountId: "987654321098765432" }]) },
    discordRoleSync: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    boosterType: { findUnique: vi.fn().mockResolvedValue({ id: "type" }) },
    boosterCredit: { findUnique: vi.fn().mockResolvedValue({ count: 5 }), upsert: vi.fn() },
    // Sachets scellés (types DROP) : une ligne par sachet non ouvert
    sealedDrop: { findMany: vi.fn().mockResolvedValue([{ id: "d1" }, { id: "d2" }]), createMany: vi.fn(), deleteMany: vi.fn() },
    card: { findUnique: vi.fn().mockResolvedValue({ id: "card" }), count: vi.fn().mockResolvedValue(100) },
    userCard: {
      count: vi.fn().mockResolvedValue(3), createMany: vi.fn(), findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockResolvedValue(null as { id: string; cardId: string; heritage: number; keptByOwner: number; printing: number | null; tradeState: string; status: string } | null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    userCardOwner: { createMany: vi.fn(), create: vi.fn(), count: vi.fn().mockResolvedValue(0) },
    auction: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([] as { id: string }[]), update: vi.fn() },
    coinFlip: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([] as { id: string }[]), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    // Retrait d'un exemplaire engagé en combat (server/battle/battle-core.ts)
    battleQueue: { findUnique: vi.fn().mockResolvedValue(null as { mode: string } | null), delete: vi.fn() },
    battle: { findFirst: vi.fn().mockResolvedValue(null as { id: string } | null), update: vi.fn() },
    discordPost: { updateMany: vi.fn() },
    showcaseItem: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
    discovery: { createMany: vi.fn(), count: vi.fn().mockResolvedValue(3) },
    // Retrouvailles du prestige (server/collection/discovery.ts)
    $executeRaw: vi.fn().mockResolvedValue(0),
    wishlistEntry: { findMany: vi.fn().mockResolvedValue([]), deleteMany: vi.fn() },
    teamGift: { create: vi.fn().mockResolvedValue({ id: "gift" }) },
    notification: { create: vi.fn().mockResolvedValue({ id: "notif" }), deleteMany: vi.fn() },
    gameSetting: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue({ value: 1000 }) },
    // Seul le cadre porté est réservé aux ambassadeurs
    cosmetic: { findMany: vi.fn().mockResolvedValue([{ id: "frame-hisui" }]) },
  };
  const db = { $transaction: vi.fn(async (run: (client: typeof tx) => Promise<unknown>) => run(tx)) } as unknown as PrismaClient;
  return { tx, db };
}

describe("mutations admin atomiques", () => {
  it.each([{ role: "USER" }, { banned: true }])("revérifie les droits sous verrou (%o)", async (state) => {
    const { tx, db } = setup(state);
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "coins", mode: "ADD", amount: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(tx.adminLog.create).not.toHaveBeenCalled();
    expect(tx.coinTransaction.createMany).not.toHaveBeenCalled();
  });
  it("retourne une erreur si le joueur a disparu", async () => {
    const { db } = setup({ exists: false });
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "stat", field: "rankPoints", value: 10 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("verrouille les joueurs dans l'ordre puis écrit solde, journal et audit ensemble", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "coins", mode: "SET", amount: MAX_ADMIN_VALUE });
    const locks = tx.$queryRaw.mock.calls.slice(0, 2);
    expect(locks.map((c) => c[1])).toEqual(["admin", "player"]);
    expect(locks.every((c) => c[0].join("").includes("FOR UPDATE"))).toBe(true);
    const data = tx.coinTransaction.createMany.mock.calls[0][0].data;
    expect(data.every((e: { amount: number; reason: string }) => e.amount <= 100_000_000 && e.reason === "ADMIN")).toBe(true);
    expect(data.reduce((sum: number, e: { amount: number }) => sum + e.amount, 0)).toBe(MAX_ADMIN_VALUE - 500);
    expect(data.at(-1).balanceAfter).toBe(MAX_ADMIN_VALUE);
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.adminLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ adminId: "admin", targetId: "player", before: { coins: 500 }, after: { values: { coins: MAX_ADMIN_VALUE }, reason: "Correction" } }) });
  });
  it("refuse un retrait trop élevé sans écrire de mouvement", async () => {
    const { tx, db } = setup();
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "coins", mode: "REMOVE", amount: 501 })).rejects.toMatchObject({ code: "INSUFFICIENT" });
    expect(tx.coinTransaction.createMany).not.toHaveBeenCalled();
    expect(tx.adminLog.create).not.toHaveBeenCalled();
  });
  it("ne crée pas de ligne de Zeni nulle", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "coins", mode: "SET", amount: 500 });
    expect(tx.coinTransaction.createMany).not.toHaveBeenCalled();
  });
  it("protège l'administrateur contre son propre bannissement", async () => {
    const { tx, db } = setup();
    await expect(mutateAdminUserWith(db, "admin", { ...base, userId: "admin", kind: "account", username: "Admin", role: "ADMIN", banned: true, profileVisibility: "PUBLIC", showCollection: true })).rejects.toMatchObject({ code: "SELF_PROTECTED" });
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it("ferme les sessions lors d'un bannissement", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "account", username: "Player", role: "USER", banned: true, profileVisibility: "PRIVATE", showCollection: false });
    expect(tx.session.deleteMany).toHaveBeenCalledWith({ where: { userId: "player" } });
    // Date du ban posée seulement s'il ne l'était pas déjà (banAccountWith, partagé avec les bans réseau)
    expect(tx.user.updateMany).toHaveBeenCalledWith({ where: { id: "player", bannedAt: null }, data: { bannedAt: expect.any(Date) } });
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.not.objectContaining({ bannedAt: expect.anything() }) }));
    // Le cron Discord retire le rôle « vérifié » dans la minute
    expect(tx.discordRoleSync.updateMany).toHaveBeenCalledWith({ where: { discordId: { in: ["987654321098765432"] } }, data: { nextAttemptAt: expect.any(Date) } });
  });
  it("lève un bannissement en effaçant sa date", async () => {
    const { tx, db } = setup({ player: { bannedAt: new Date(0) } });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "account", username: "Player", role: "USER", banned: false, profileVisibility: "PRIVATE", showCollection: false });
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ bannedAt: null }) }));
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.session.deleteMany).not.toHaveBeenCalled();
    expect(tx.discordRoleSync.updateMany).toHaveBeenCalledOnce();
  });
  it("ne relance pas le rôle Discord d'un compte qui n'était pas banni", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "account", username: "Player", role: "USER", banned: false, profileVisibility: "PUBLIC", showCollection: true });
    expect(tx.account.findMany).not.toHaveBeenCalled();
    expect(tx.discordRoleSync.updateMany).not.toHaveBeenCalled();
  });
  it("ajoute des cartes sans doublonner leur découverte", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "card", cardId: "card", mode: "ADD", amount: 3, message: null });
    expect(tx.userCard.createMany.mock.calls[0][0].data).toHaveLength(3);
    expect(tx.discovery.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ userId: "player", cardId: "card" })], skipDuplicates: true });
  });
  it("notifie le joueur d'un ajout, avec le mot de l'équipe", async () => {
    const { tx, db } = setup();
    const notified = vi.fn();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "card", cardId: "card", mode: "ADD", amount: 2, message: "Récompense événement" }, notified);
    expect(tx.teamGift.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ userId: "player", adminId: "admin", kind: "CARD", cardId: "card", quantity: 2, message: "Récompense événement" }),
    }));
    expect(tx.notification.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ userId: "player", type: "TEAM_GIFT", refId: "gift", payload: { kind: "CARD", cardId: "card", quantity: 2 } }),
    }));
    expect(notified).toHaveBeenCalledWith(["notif"]);
  });
  it("ajoute des Encens par le bonus, sans toucher aux gagnés, et notifie le joueur", async () => {
    // 2 500 cartes tirées, un Encens tous les 1 000 : 2 gagnés, 1 déjà activé → 1 disponible
    const { tx, db } = setup({ pulled: 2500, player: { incenseUsed: 1 } });
    const notified = vi.fn();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "incense", mode: "ADD", amount: 3, message: "Merci !" }, notified);
    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: "player" }, data: { incenseBonus: 3 } });
    expect(tx.teamGift.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ userId: "player", kind: "INCENSE", cardId: null, boosterTypeId: null, quantity: 3, message: "Merci !" }),
    }));
    expect(tx.notification.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ type: "TEAM_GIFT", payload: { kind: "INCENSE", quantity: 3 } }),
    }));
    expect(notified).toHaveBeenCalledWith(["notif"]);
    const log = tx.adminLog.create.mock.calls[0][0].data;
    expect(log.action).toBe("USER_INCENSE");
    expect(log.before).toEqual({ available: 1, bonus: 0 });
    expect(log.after.values).toEqual({ available: 4, bonus: 3 });
  });
  it("retire ou fixe les Encens disponibles sans notifier, et refuse d'en retirer trop", async () => {
    const { tx, db } = setup({ pulled: 2500, player: { incenseUsed: 1, incenseBonus: 2 } });
    // 2 gagnés + 2 donnés − 1 activé = 3 disponibles ; les fixer à 0 retire aussi un gagné
    await mutateAdminUserWith(db, "admin", { ...base, kind: "incense", mode: "SET", amount: 0, message: "" });
    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: "player" }, data: { incenseBonus: -1 } });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "incense", mode: "REMOVE", amount: 2, message: "" });
    expect(tx.user.update).toHaveBeenLastCalledWith({ where: { id: "player" }, data: { incenseBonus: 0 } });
    expect(tx.teamGift.create).not.toHaveBeenCalled();
    expect(tx.notification.create).not.toHaveBeenCalled();
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "incense", mode: "REMOVE", amount: 4, message: "" })).rejects.toMatchObject({ code: "INSUFFICIENT" });
  });
  it("ne notifie ni un retrait ni un crédit fixé", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "booster", boosterTypeId: "type", mode: "SET", amount: 3, message: null });
    expect(tx.teamGift.create).not.toHaveBeenCalled();
    expect(tx.notification.create).not.toHaveBeenCalled();
  });
  it("refuse un retrait de plus d'exemplaires que le joueur n'en possède", async () => {
    const { tx, db } = setup();
    tx.userCard.findMany.mockResolvedValueOnce([{ id: "c1", status: "COLLECTION", heritage: 0, printing: null, _count: { showcaseItems: 0, auctions: 0 } }] as never);
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "card", cardId: "card", mode: "REMOVE", amount: 2, message: null })).rejects.toMatchObject({ code: "CARDS_LOCKED" });
    expect(tx.userCard.deleteMany).not.toHaveBeenCalled();
    expect(tx.adminLog.create).not.toHaveBeenCalled();
  });
  it("retire en nombre quel que soit l'état : libres d'abord, puis en vitrine, spéciaux et engagés", async () => {
    const { tx, db } = setup();
    const owned = (id: string, status: string, marks: { heritage?: number; showcases?: number }) =>
      ({ id, status, heritage: marks.heritage ?? 0, printing: null, _count: { showcaseItems: marks.showcases ?? 0, auctions: 0 } });
    const chosen = ["free", "shown"].map((id) => ({ id, cardId: "card", ownerId: "player", status: "COLLECTION", heritage: 0, printing: null, owners: [] }));
    tx.userCard.findMany
      .mockResolvedValueOnce([owned("away", "EXPEDITION", {}), owned("heir", "COLLECTION", { heritage: 1 }), owned("shown", "COLLECTION", { showcases: 1 }), owned("free", "COLLECTION", {})] as never)
      .mockResolvedValue(chosen as never);
    tx.userCard.deleteMany.mockResolvedValueOnce({ count: 2 });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "card", cardId: "card", mode: "REMOVE", amount: 2, message: null });
    expect(tx.userCard.findMany.mock.calls[1][0].where).toEqual({ id: { in: ["free", "shown"] }, ownerId: "player" });
    expect(tx.showcaseItem.deleteMany).toHaveBeenCalledWith({ where: { userCardId: { in: ["free", "shown"] } } });
    expect(tx.notification.create.mock.calls[0][0].data.payload).toMatchObject({ cardId: "card", count: 2 });
    expect(tx.adminLog.create.mock.calls[0][0].data).toMatchObject({ action: "USER_CARD", after: expect.objectContaining({ cardId: "card", removed: 2 }) });
  });
  it("définit les crédits d'un type existant, même inactif", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "booster", boosterTypeId: "type", mode: "ADD", amount: 7, message: null });
    expect(tx.boosterCredit.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { count: 12 } }));
    tx.boosterType.findUnique.mockResolvedValueOnce(null);
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "booster", boosterTypeId: "missing", mode: "SET", amount: 1, message: null })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("donne des exemplaires ordinaires sans provenance quand le prestige vaut 0", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "card", cardId: "card", mode: "ADD", amount: 2, heritage: 0, message: null });
    expect(tx.userCard.createMany.mock.calls[0][0].data.every((c: { heritage: number }) => c.heritage === 0)).toBe(true);
    expect(tx.userCardOwner.createMany).not.toHaveBeenCalled();
    // Pas de prestige demandé : le plafond n'est même pas lu
    expect(tx.gameSetting.findUnique).not.toHaveBeenCalledWith(expect.objectContaining({ where: { key: "prestige.heritageMax" } }));
  });
  it("donne des exemplaires héritiers qui ouvrent leur provenance chez le joueur", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "card", cardId: "card", mode: "ADD", amount: 2, heritage: 3, message: null });
    const created = tx.userCard.createMany.mock.calls[0][0].data as { id: string; heritage: number; ownerId: string }[];
    expect(created).toHaveLength(2);
    expect(created.every((c) => c.heritage === 3 && c.ownerId === "player" && typeof c.id === "string")).toBe(true);
    expect(tx.userCardOwner.createMany).toHaveBeenCalledWith({ data: created.map((c) => expect.objectContaining({ userCardId: c.id, ownerId: "player", via: "GIFT" })) });
    // Cartes Prestige données sans état choisi : dormantes, comme une carte reçue
    expect(tx.adminLog.create.mock.calls[0][0].data.after.values).toEqual({ cardId: "card", copies: 5, heritage: 3, tradeState: "DORMANT" });
  });
  it("refuse un prestige au-dessus du plafond réglé", async () => {
    const { tx, db } = setup();
    tx.gameSetting.findUnique.mockResolvedValue({ value: 2 });
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "card", cardId: "card", mode: "ADD", amount: 1, heritage: 3, message: null })).rejects.toMatchObject({ code: "LIMIT" });
    expect(tx.userCard.createMany).not.toHaveBeenCalled();
    expect(tx.teamGift.create).not.toHaveBeenCalled();
  });
  it("change le prestige d'un exemplaire du joueur et ouvre sa provenance s'il était ordinaire", async () => {
    const { tx, db } = setup();
    tx.userCard.findFirst.mockResolvedValue({ id: "copy", cardId: "card", heritage: 0, keptByOwner: 0, printing: null, tradeState: "FREE", status: "COLLECTION" });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "copyHeritage", userCardId: "copy", heritage: 4 });
    expect(tx.userCard.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "copy", ownerId: "player" } }));
    expect(tx.userCard.updateMany).toHaveBeenCalledWith({ where: { id: "copy", ownerId: "player" }, data: { heritage: 4, keptByOwner: 0 } });
    expect(tx.userCardOwner.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userCardId: "copy", ownerId: "player", via: "GIFT" }) });
    const log = tx.adminLog.create.mock.calls[0][0].data;
    expect(log.action).toBe("USER_COPYHERITAGE");
    // Devenue carte Prestige : dormante (déclencheur usercard_copy_state), comme une carte reçue
    expect(log.before).toEqual({ userCardId: "copy", cardId: "card", heritage: 0, keptByOwner: 0, tradeState: "FREE" });
    expect(log.after.values).toEqual({ userCardId: "copy", cardId: "card", heritage: 4, keptByOwner: 0, tradeState: "DORMANT" });
  });
  it("garde le compteur d'une héritière, le remet à zéro au prestige 0, sans réécrire de provenance", async () => {
    const { tx, db } = setup();
    tx.userCard.findFirst.mockResolvedValue({ id: "heir", cardId: "card", heritage: 2, keptByOwner: 2, printing: null, tradeState: "ACTIVE", status: "COLLECTION" });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "copyHeritage", userCardId: "heir", heritage: 5 });
    expect(tx.userCard.updateMany).toHaveBeenLastCalledWith({ where: { id: "heir", ownerId: "player" }, data: { heritage: 5, keptByOwner: 2 } });
    // Une active qui monte de niveau reste active ; revenue à 0, elle est ordinaire (FREE)
    expect(tx.adminLog.create.mock.calls[0][0].data.after.values).toMatchObject({ tradeState: "ACTIVE" });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "copyHeritage", userCardId: "heir", heritage: 0 });
    expect(tx.userCard.updateMany).toHaveBeenLastCalledWith({ where: { id: "heir", ownerId: "player" }, data: { heritage: 0, keptByOwner: 0 } });
    expect(tx.adminLog.create.mock.calls[1][0].data.after.values).toMatchObject({ tradeState: "FREE" });
    expect(tx.userCardOwner.create).not.toHaveBeenCalled();
  });
  it("refuse l'exemplaire d'un autre joueur et un prestige au-dessus du plafond", async () => {
    const { tx, db } = setup();
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "copyHeritage", userCardId: "elsewhere", heritage: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    tx.userCard.findFirst.mockResolvedValue({ id: "copy", cardId: "card", heritage: 0, keptByOwner: 0, printing: 1, tradeState: "FREE", status: "COLLECTION" });
    tx.gameSetting.findUnique.mockResolvedValue({ value: 3 });
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "copyHeritage", userCardId: "copy", heritage: 4 })).rejects.toMatchObject({ code: "LIMIT" });
    expect(tx.userCard.updateMany).not.toHaveBeenCalled();
    expect(tx.adminLog.create).not.toHaveBeenCalled();
  });
  it("donne un exemplaire gravé au numéro choisi, pris dans le compteur du tirage", async () => {
    const { tx, db } = setup({ counter: { size: 25, taken: [1, 2] } });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "card", cardId: "card", mode: "ADD", amount: 1, heritage: 0, engraving: { printing: 2, serial: 7 }, message: null });
    expect(tx.userCard.createMany.mock.calls[0][0].data[0]).toMatchObject({ ownerId: "player", heritage: 0, printing: 2, serial: 7 });
    const issued = tx.$executeRaw.mock.calls.find((c) => (c[0] as TemplateStringsArray).join("?").includes("array_append"));
    expect(issued?.slice(1)).toEqual([7, "card", 2]);
    expect(tx.userCardOwner.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ ownerId: "player", via: "GIFT" })] });
    expect(tx.adminLog.create.mock.calls[0][0].data.after.values).toMatchObject({ editions: [{ printing: 2, serial: 7 }] });
  });
  it("tire au hasard un numéro libre pour chaque exemplaire gravé", async () => {
    const { tx, db } = setup({ counter: { size: 5, taken: [1, 2, 3] } });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "card", cardId: "card", mode: "ADD", amount: 2, engraving: { printing: 1, serial: null }, message: null });
    const serials = (tx.userCard.createMany.mock.calls[0][0].data as { serial: number }[]).map((c) => c.serial);
    expect(serials.every((s) => s === 4 || s === 5)).toBe(true);
  });
  it("refuse un numéro déjà sorti ou hors du tirage, sans rien donner", async () => {
    for (const serial of [2, 26]) {
      const { tx, db } = setup({ counter: { size: 25, taken: [1, 2] } });
      await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "card", cardId: "card", mode: "ADD", amount: 1, engraving: { printing: 1, serial }, message: null }))
        .rejects.toMatchObject({ code: "SERIAL_UNAVAILABLE" });
      expect(tx.userCard.createMany).not.toHaveBeenCalled();
      expect(tx.teamGift.create).not.toHaveBeenCalled();
    }
  });
  it("n'accepte un numéro choisi que pour un seul exemplaire donné", () => {
    const input = { ...base, kind: "card", cardId: "card", mode: "ADD", amount: 2, heritage: 0, engraving: { printing: 1, serial: 3 }, message: "" };
    expect(adminUserMutationSchema.safeParse(input).success).toBe(false);
    expect(adminUserMutationSchema.safeParse({ ...input, amount: 1 }).success).toBe(true);
    expect(adminUserMutationSchema.safeParse({ ...input, engraving: { printing: 1, serial: null } }).success).toBe(true);
  });
  it("grave un exemplaire ordinaire du joueur et ouvre sa provenance", async () => {
    const { tx, db } = setup();
    tx.userCard.findFirst.mockResolvedValue({ id: "copy", cardId: "card", heritage: 0, printing: null, serial: null, tradeState: "FREE", status: "COLLECTION", card: { rarity: "MYTHIC" } } as never);
    await mutateAdminUserWith(db, "admin", { ...base, kind: "copyEngraving", userCardId: "copy", engraving: { printing: 1, serial: 3 } });
    expect(tx.userCard.updateMany).toHaveBeenCalledWith({ where: { id: "copy", ownerId: "player" }, data: { printing: 1, serial: 3 } });
    expect(tx.userCardOwner.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userCardId: "copy", ownerId: "player", via: "GIFT" }) });
    const log = tx.adminLog.create.mock.calls[0][0].data;
    expect(log.action).toBe("USER_COPYENGRAVING");
    expect(log.before).toEqual({ userCardId: "copy", cardId: "card", engraving: null, tradeState: "FREE" });
    expect(log.after.values).toEqual({ userCardId: "copy", cardId: "card", engraving: { printing: 1, serial: 3 }, tradeState: "FREE" });
  });
  it("change ou retire la gravure d'un exemplaire, sans rien écrire si elle ne change pas", async () => {
    const { tx, db } = setup();
    tx.userCard.findFirst.mockResolvedValue({ id: "g", cardId: "card", heritage: 2, printing: 1, serial: 4, tradeState: "FREE", status: "COLLECTION", card: { rarity: "MYTHIC" } } as never);
    // Même tirage, même numéro : ni compteur, ni écriture
    await mutateAdminUserWith(db, "admin", { ...base, kind: "copyEngraving", userCardId: "g", engraving: { printing: 1, serial: 4 } });
    expect(tx.userCard.updateMany).not.toHaveBeenCalled();
    expect(tx.$executeRaw.mock.calls.some((c) => (c[0] as TemplateStringsArray).join("?").includes("CardPrinting"))).toBe(false);
    // Nouveau numéro : l'ancien reste sorti
    await mutateAdminUserWith(db, "admin", { ...base, kind: "copyEngraving", userCardId: "g", engraving: { printing: 1, serial: 9 } });
    expect(tx.userCard.updateMany).toHaveBeenLastCalledWith({ where: { id: "g", ownerId: "player" }, data: { printing: 1, serial: 9 } });
    // Retrait : l'exemplaire garde son niveau et devient une carte Prestige dormante, sans nouvelle provenance
    await mutateAdminUserWith(db, "admin", { ...base, kind: "copyEngraving", userCardId: "g", engraving: null });
    expect(tx.userCard.updateMany).toHaveBeenLastCalledWith({ where: { id: "g", ownerId: "player" }, data: { printing: null, serial: null } });
    expect(tx.adminLog.create.mock.lastCall![0].data.after.values).toMatchObject({ engraving: null, tradeState: "DORMANT" });
    expect(tx.userCardOwner.create).not.toHaveBeenCalled();
  });
  it("empêche d'effacer les découvertes des cartes possédées", async () => {
    const { tx, db } = setup();
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "discoveries", value: 0 })).rejects.toMatchObject({ code: "DISCOVERY_MIN" });
    expect(tx.adminLog.create).not.toHaveBeenCalled();
  });
  it("garde des nombres exacts mais peu d'ids dans le journal d'un « Tout découvrir »", async () => {
    const { tx, db } = setup();
    tx.card.count.mockResolvedValueOnce(10_000);
    const added = Array.from({ length: 5_000 }, (_, i) => ({ cardId: `c${i}` }));
    const original = tx.$queryRaw.getMockImplementation()!;
    tx.$queryRaw.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.join("?").includes('INSERT INTO "Discovery"') ? (added as never) : original(strings, ...values));
    await mutateAdminUserWith(db, "admin", { ...base, kind: "discoveries", value: 5_003 });
    const after = tx.adminLog.create.mock.calls[0][0].data.after.values;
    expect(after).toMatchObject({ count: 5_003, added: 5_000, removed: 0 });
    expect(after.addedCardIds).toHaveLength(LOGGED_DISCOVERY_IDS);
    expect(after.addedCardIds[0]).toBe("c0");
  });
  it("borne le nombre de sachets scellés créés par un « Définir »", async () => {
    const { tx, db } = setup();
    tx.boosterType.findUnique.mockResolvedValue({ id: "drop", kind: "DROP" });
    // Faute de frappe : des millions de lignes sous le verrou, refusées sans rien écrire
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "booster", boosterTypeId: "drop", mode: "SET", amount: 10_000_000, message: null })).rejects.toMatchObject({ code: "LIMIT" });
    expect(tx.sealedDrop.createMany).not.toHaveBeenCalled();
    expect(tx.adminLog.create).not.toHaveBeenCalled();
    // Jusqu'à 1 000 de plus d'un coup, comme un ajout
    await mutateAdminUserWith(db, "admin", { ...base, kind: "booster", boosterTypeId: "drop", mode: "SET", amount: 1_002, message: null });
    expect(tx.sealedDrop.createMany.mock.calls[0][0].data).toHaveLength(1_000);
    // Descendre reste possible, sachet par sachet
    await mutateAdminUserWith(db, "admin", { ...base, kind: "booster", boosterTypeId: "drop", mode: "SET", amount: 0, message: null });
    expect(tx.sealedDrop.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["d1", "d2"] }, ownerId: "player", openedAt: null } });
  });
});

describe("cartes Prestige : état, sceaux et dormantes engagées", () => {
  type Copy = { id: string; cardId: string; heritage: number; keptByOwner: number; printing: number | null; serial?: number | null; tradeState: string; status: string; card?: { rarity: string } };
  const prestige = (tradeState: string, status = "COLLECTION", extra: Partial<Copy> = {}): Copy =>
    ({ id: "copy", cardId: "card", heritage: 2, keptByOwner: 1, printing: null, serial: null, tradeState, status, card: { rarity: "MYTHIC" }, ...extra });

  it("change l'état d'une carte Prestige et journalise les actives, sans plafond", async () => {
    const { tx, db } = setup();
    tx.userCard.findFirst.mockResolvedValue(prestige("DORMANT"));
    // 20 actives déjà : l'admin peut en poser une 21e, le joueur rechoisira au passage suivant
    tx.userCard.count.mockResolvedValue(20);
    await mutateAdminUserWith(db, "admin", { ...base, kind: "copyTradeState", userCardId: "copy", tradeState: "ACTIVE" });
    expect(tx.userCard.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "copy", ownerId: "player" } }));
    expect(tx.userCard.count).toHaveBeenCalledWith({ where: { ownerId: "player", tradeState: "ACTIVE" } });
    expect(tx.userCard.updateMany).toHaveBeenCalledWith({ where: { id: "copy", ownerId: "player" }, data: { tradeState: "ACTIVE" } });
    const log = tx.adminLog.create.mock.calls[0][0].data;
    expect(log.action).toBe("USER_COPYTRADESTATE");
    expect(log.before).toEqual({ userCardId: "copy", cardId: "card", tradeState: "DORMANT", actives: 20 });
    expect(log.after.values).toEqual({ userCardId: "copy", cardId: "card", tradeState: "ACTIVE", actives: 21 });
  });

  it("refuse l'état d'une ordinaire ou d'une gravée, même avec un niveau", async () => {
    for (const copy of [prestige("FREE", "COLLECTION", { heritage: 0 }), prestige("FREE", "COLLECTION", { printing: 1, serial: 4 })]) {
      const { tx, db } = setup();
      tx.userCard.findFirst.mockResolvedValue(copy);
      await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "copyTradeState", userCardId: "copy", tradeState: "RELEASED" })).rejects.toMatchObject({ code: "NOT_PRESTIGE" });
      expect(tx.userCard.updateMany).not.toHaveBeenCalled();
      expect(tx.adminLog.create).not.toHaveBeenCalled();
    }
    const { db } = setup();
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "copyTradeState", userCardId: "elsewhere", tradeState: "ACTIVE" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("n'endort jamais une carte en vente ou misée ; la libérer reste possible", async () => {
    for (const status of ["AUCTION", "CASINO"]) {
      const { tx, db } = setup();
      tx.userCard.findFirst.mockResolvedValue(prestige("ACTIVE", status));
      await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "copyTradeState", userCardId: "copy", tradeState: "DORMANT" })).rejects.toMatchObject({ code: "COPY_ENGAGED" });
      expect(tx.userCard.updateMany).not.toHaveBeenCalled();
      await mutateAdminUserWith(db, "admin", { ...base, kind: "copyTradeState", userCardId: "copy", tradeState: "RELEASED" });
      expect(tx.userCard.updateMany).toHaveBeenCalledWith({ where: { id: "copy", ownerId: "player" }, data: { tradeState: "RELEASED" } });
    }
  });

  it("endort une carte en expédition par une écriture conditionnelle, refusée si elle a été engagée entre-temps", async () => {
    const { tx, db } = setup();
    tx.userCard.findFirst.mockResolvedValue(prestige("RELEASED", "EXPEDITION"));
    await mutateAdminUserWith(db, "admin", { ...base, kind: "copyTradeState", userCardId: "copy", tradeState: "DORMANT" });
    expect(tx.userCard.updateMany).toHaveBeenCalledWith({ where: { id: "copy", ownerId: "player", status: { notIn: ["AUCTION", "CASINO"] } }, data: { tradeState: "DORMANT" } });
    tx.userCard.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "copyTradeState", userCardId: "copy", tradeState: "DORMANT" })).rejects.toMatchObject({ code: "COPY_CHANGED" });
    expect(tx.adminLog.create).toHaveBeenCalledTimes(1);
  });

  it("un niveau donné à une ordinaire en vente ou misée est refusé (elle dormirait) ; ailleurs, elle dort", async () => {
    for (const status of ["AUCTION", "CASINO"]) {
      const { tx, db } = setup();
      tx.userCard.findFirst.mockResolvedValue(prestige("FREE", status, { heritage: 0, keptByOwner: 0 }));
      await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "copyHeritage", userCardId: "copy", heritage: 1 })).rejects.toMatchObject({ code: "COPY_ENGAGED" });
      expect(tx.userCard.updateMany).not.toHaveBeenCalled();
      expect(tx.userCardOwner.create).not.toHaveBeenCalled();
    }
    // Une active ou une gravée en vente peut changer de niveau : elle ne s'endort pas
    for (const copy of [prestige("ACTIVE", "AUCTION"), prestige("FREE", "AUCTION", { heritage: 0, keptByOwner: 0, printing: 1, serial: 4 })]) {
      const { tx, db } = setup();
      tx.userCard.findFirst.mockResolvedValue(copy);
      await mutateAdminUserWith(db, "admin", { ...base, kind: "copyHeritage", userCardId: "copy", heritage: 3 });
      expect(tx.userCard.updateMany).toHaveBeenCalledOnce();
    }
  });

  it("retirer la gravure d'une carte qui a un niveau, en vente ou misée : refusé avant tout", async () => {
    const { tx, db } = setup();
    tx.userCard.findFirst.mockResolvedValue(prestige("FREE", "CASINO", { printing: 1, serial: 4 }));
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "copyEngraving", userCardId: "copy", engraving: null })).rejects.toMatchObject({ code: "COPY_ENGAGED" });
    expect(tx.userCard.updateMany).not.toHaveBeenCalled();
    // Graver une carte Prestige en vente la rend libre : permis, et le numéro est pris dans le compteur
    tx.userCard.findFirst.mockResolvedValue(prestige("ACTIVE", "AUCTION"));
    await mutateAdminUserWith(db, "admin", { ...base, kind: "copyEngraving", userCardId: "copy", engraving: { printing: 1, serial: 5 } });
    expect(tx.userCard.updateMany).toHaveBeenCalledWith({ where: { id: "copy", ownerId: "player" }, data: { printing: 1, serial: 5 } });
    expect(tx.adminLog.create.mock.calls[0][0].data.after.values).toMatchObject({ tradeState: "FREE" });
  });

  it("ajoute, retire ou fixe les sceaux de libération, jamais en dessous de zéro", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "seals", mode: "ADD", amount: 3 });
    expect(tx.user.update).toHaveBeenLastCalledWith({ where: { id: "player" }, data: { releaseSeals: 5 } });
    const log = tx.adminLog.create.mock.calls[0][0].data;
    expect(log.action).toBe("USER_SEALS");
    expect(log.before).toEqual({ releaseSeals: 2 });
    expect(log.after.values).toEqual({ releaseSeals: 5 });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "seals", mode: "REMOVE", amount: 2 });
    expect(tx.user.update).toHaveBeenLastCalledWith({ where: { id: "player" }, data: { releaseSeals: 0 } });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "seals", mode: "SET", amount: 0 });
    expect(tx.user.update).toHaveBeenLastCalledWith({ where: { id: "player" }, data: { releaseSeals: 0 } });
    await expect(mutateAdminUserWith(db, "admin", { ...base, kind: "seals", mode: "REMOVE", amount: 3 })).rejects.toMatchObject({ code: "INSUFFICIENT" });
    expect(tx.user.update).toHaveBeenCalledTimes(3);
    // Un ajout de sceaux n'est pas un cadeau notifié
    expect(tx.notification.create).not.toHaveBeenCalled();
  });

  it("donne des cartes Prestige dans l'état choisi, dormantes sinon", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "card", cardId: "card", mode: "ADD", amount: 2, heritage: 2, tradeState: "ACTIVE", message: null });
    expect((tx.userCard.createMany.mock.calls[0][0].data as { tradeState?: string }[]).every((c) => c.tradeState === "ACTIVE")).toBe(true);
    expect(tx.adminLog.create.mock.calls[0][0].data.after.values).toMatchObject({ heritage: 2, tradeState: "ACTIVE" });
    // Sans état : la colonne garde sa valeur par défaut, le déclencheur les endort
    await mutateAdminUserWith(db, "admin", { ...base, kind: "card", cardId: "card", mode: "ADD", amount: 1, heritage: 1, message: null });
    expect(tx.userCard.createMany.mock.calls[1][0].data[0]).not.toHaveProperty("tradeState");
    expect(tx.adminLog.create.mock.calls[1][0].data.after.values).toMatchObject({ heritage: 1, tradeState: "DORMANT" });
  });

  it("n'accepte un état que pour des cartes Prestige données (niveau, sans gravure, ajout)", () => {
    const input = { ...base, kind: "card", cardId: "card", mode: "ADD", amount: 1, heritage: 2, tradeState: "RELEASED", message: "" };
    expect(adminUserMutationSchema.safeParse(input).success).toBe(true);
    expect(adminUserMutationSchema.safeParse({ ...input, heritage: 0 }).success).toBe(false);
    expect(adminUserMutationSchema.safeParse({ ...input, heritage: undefined }).success).toBe(false);
    expect(adminUserMutationSchema.safeParse({ ...input, engraving: { printing: 1, serial: null } }).success).toBe(false);
    expect(adminUserMutationSchema.safeParse({ ...input, mode: "REMOVE" }).success).toBe(false);
    expect(adminUserMutationSchema.safeParse({ ...input, tradeState: "FREE" }).success).toBe(false);
  });
});

describe("rôle Ambassadeur", () => {
  it("donne le rôle, arrête le stock au max commun et notifie le joueur", async () => {
    const { tx, db } = setup({ player: { boosterStock: 10, boosterAnchor: new Date(0) } });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "ambassador", ambassador: true });
    const data = tx.user.update.mock.calls[0][0].data;
    expect(data.ambassadorSince).toBeInstanceOf(Date);
    // Plein à 10 avec une vieille ancre : le cycle vers 15 repart de maintenant
    expect(data.boosterStock).toBe(10);
    expect(data.boosterAnchor.getTime()).toBeGreaterThan(0);
    expect(tx.cosmetic.findMany).not.toHaveBeenCalled();
    expect(tx.notification.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ type: "AMBASSADOR_GRANTED", userId: "player" }) }));
    expect(tx.adminLog.create.mock.calls[0][0].data.action).toBe("USER_AMBASSADOR");
  });

  it("retire le rôle et les cosmétiques réservés portés, sans notifier", async () => {
    const since = new Date("2026-10-01");
    const { tx, db } = setup({ player: { ambassadorSince: since, boosterStock: 13, boosterAnchor: new Date() } });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "ambassador", ambassador: false });
    const data = tx.user.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ ambassadorSince: null, boosterStock: 13, frameId: null });
    expect(data).not.toHaveProperty("nameColorId");
    expect(tx.notification.create).not.toHaveBeenCalled();
  });

  it("garde la date d'origine si le rôle est redonné", async () => {
    const since = new Date("2026-10-01");
    const { tx, db } = setup({ player: { ambassadorSince: since } });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "ambassador", ambassador: true });
    expect(tx.user.update.mock.calls[0][0].data.ambassadorSince).toEqual(since);
    expect(tx.notification.create).not.toHaveBeenCalled();
  });
});

describe("classement des collectionneurs", () => {
  it("retire le joueur du classement sans toucher à son profil, et le journalise", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "leaderboard", hidden: true });
    const { data } = tx.user.update.mock.calls[0][0];
    expect(Object.keys(data)).toEqual(["leaderboardHiddenAt"]);
    expect(data.leaderboardHiddenAt).toBeInstanceOf(Date);
    const log = tx.adminLog.create.mock.calls[0][0].data;
    expect(log.action).toBe("USER_LEADERBOARD");
    expect(log.before).toEqual({ hidden: false });
  });

  it("garde la date d'origine d'un retrait déjà posé", async () => {
    const since = new Date("2026-10-01");
    const { tx, db } = setup({ player: { leaderboardHiddenAt: since } });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "leaderboard", hidden: true });
    expect(tx.user.update.mock.calls[0][0].data.leaderboardHiddenAt).toEqual(since);
  });

  it("remet le joueur dans le classement", async () => {
    const { tx, db } = setup({ player: { leaderboardHiddenAt: new Date("2026-10-01") } });
    await mutateAdminUserWith(db, "admin", { ...base, kind: "leaderboard", hidden: false });
    expect(tx.user.update.mock.calls[0][0].data).toEqual({ leaderboardHiddenAt: null });
  });

  it("pose un malus de cartes et de Mythiques sans toucher à la collection, et le journalise", async () => {
    const { tx, db } = setup();
    await mutateAdminUserWith(db, "admin", { ...base, kind: "leaderboardMalus", value: 750, mythics: 12 });
    expect(tx.user.update.mock.calls[0][0].data).toEqual({ leaderboardMalus: 750, leaderboardMythicMalus: 12 });
    const log = tx.adminLog.create.mock.calls[0][0].data;
    expect(log.action).toBe("USER_LEADERBOARDMALUS");
    expect(log.before).toEqual({ malus: 0, mythicMalus: 0 });
    expect(log.after.values).toEqual({ malus: 750, mythicMalus: 12 });
  });
});


describe("suppression admin d’un exemplaire", () => {
  const input = { ...base, kind: "copyDelete" as const, userCardId: "copy" };
  const copy = { id: "copy", cardId: "card", ownerId: "player", status: "COLLECTION", heritage: 2, keptByOwner: 1, printing: 1, serial: 7, owners: [{ ownerId: "player", via: "GIFT" }] };
  /** Lecture avant le verrou des joueurs, puis sous ce verrou (`after` : changement entre les deux). */
  const copiesAre = (tx: ReturnType<typeof setup>["tx"], before: object[], after = before) =>
    tx.userCard.findMany.mockResolvedValueOnce(before as never).mockResolvedValueOnce(after as never);

  it("retire les vitrines, conserve les traces au journal et notifie après validation", async () => {
    const { tx, db } = setup();
    copiesAre(tx, [copy]);
    const notified = vi.fn();
    await mutateAdminUserWith(db, "admin", input, notified);
    expect(tx.userCard.findMany.mock.calls[0][0].where).toEqual({ id: "copy", ownerId: "player" });
    expect(tx.showcaseItem.deleteMany).toHaveBeenCalledWith({ where: { userCardId: { in: ["copy"] } } });
    expect(tx.userCard.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["copy"] }, ownerId: "player", status: "COLLECTION" } });
    expect(tx.adminLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "USER_COPYDELETE", before: copy, after: expect.objectContaining({ showcases: 2, reason: "Correction" }) }) });
    expect(tx.notification.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ type: "TEAM_CARD_REMOVED", userId: "player" }) }));
    expect(notified).toHaveBeenCalledWith(["notif"]);
    expect(tx.discovery.createMany).not.toHaveBeenCalled();
  });

  it.each(["CHANGED", "FORBIDDEN", "MISSING"])("refuse %s sans supprimer ni notifier", async (state) => {
    const { tx, db } = setup(state === "FORBIDDEN" ? { role: "DEV" } : {});
    if (state === "MISSING") copiesAre(tx, []);
    else copiesAre(tx, [copy], [{ ...copy, status: state === "CHANGED" ? "AUCTION" : "COLLECTION" }]);
    const notified = vi.fn();
    await expect(mutateAdminUserWith(db, "admin", input, notified)).rejects.toMatchObject({ code: state === "CHANGED" ? "COPY_CHANGED" : state === "MISSING" ? "NOT_FOUND" : "FORBIDDEN" });
    expect(tx.userCard.deleteMany).not.toHaveBeenCalled();
    expect(tx.notification.create).not.toHaveBeenCalled();
    expect(notified).not.toHaveBeenCalled();
  });

  it("annule la vente et rembourse son meneur en verrouillant l’enchère avant les joueurs", async () => {
    const { tx, db } = setup();
    const auction = { id: "auction", userCardId: "copy", sellerId: "player", cardId: "card", status: "ACTIVE", currentBid: 1200, currentBidderId: "bidder" };
    copiesAre(tx, [{ ...copy, status: "AUCTION" }]);
    tx.auction.findMany.mockResolvedValue([{ id: "auction" }]);
    const original = tx.$queryRaw.getMockImplementation()!;
    tx.$queryRaw.mockImplementation(async (strings, ...values) => strings.join("").includes('FROM "Auction"') ? [auction] as never : original(strings, ...values));
    const effects = await mutateAdminUserWith(db, "admin", input);
    expect(effects).toEqual({ auctionIds: ["auction"] });
    expect(tx.$queryRaw.mock.calls[0][0].join("")).toContain('FROM "Auction"');
    expect(tx.coinTransaction.createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ userId: "bidder", amount: 1200, reason: "BID_REFUND", refId: "auction" })] }));
    expect(tx.notification.create.mock.calls.map(([args]) => args.data.type)).toEqual(["AUCTION_CANCELLED", "TEAM_CARD_REMOVED"]);
  });

  it("retire la copie de l’expédition sans modifier la photo ni les cartes du catalogue", async () => {
    const { tx, db } = setup();
    copiesAre(tx, [{ ...copy, status: "EXPEDITION" }]);
    const original = tx.$queryRaw.getMockImplementation()!;
    tx.$queryRaw.mockImplementation(async (strings, ...values) => strings.join("").includes('UPDATE "Expedition"') ? [{ id: "expedition" }] as never : original(strings, ...values));
    await mutateAdminUserWith(db, "admin", input);
    const query = tx.$queryRaw.mock.calls.find(([sql]) => sql.join("").includes('UPDATE "Expedition"'))![0].join("");
    expect(query).toContain('array_remove("userCardIds"');
    expect(query).not.toContain('"cardIds" =');
    expect(query).not.toContain('snapshot');
  });

  it("annule une table ouverte sans annoncer un retour de carte", async () => {
    const { tx, db } = setup();
    copiesAre(tx, [{ ...copy, status: "CASINO" }]);
    tx.coinFlip.findMany.mockResolvedValue([{ id: "flip" }]);
    const original = tx.$queryRaw.getMockImplementation()!;
    tx.$queryRaw.mockImplementation(async (strings, ...values) => strings.join("").includes('FROM "CoinFlip"') ? [{ id: "flip", creatorId: "player", creatorUserCardId: "copy", status: "OPEN" }] as never : original(strings, ...values));
    await mutateAdminUserWith(db, "admin", input);
    expect(tx.coinFlip.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "CANCELLED" }) }));
    expect(tx.notification.create.mock.calls.map(([args]) => args.data.type)).toEqual(["TEAM_CARD_REMOVED"]);
  });

  it("retire un exemplaire en combat : file rendue avec le reste de l’équipe, puis supprimé", async () => {
    const { tx, db } = setup();
    copiesAre(tx, [{ ...copy, status: "BATTLE" }]);
    tx.battleQueue.findUnique.mockResolvedValue({ mode: "EXHIBITION" });
    const original = tx.$queryRaw.getMockImplementation()!;
    tx.$queryRaw.mockImplementation(async (strings, ...values) => strings.join("").includes('FROM "BattleQueue"')
      ? [{ userId: "player", mode: "EXHIBITION", rankPoints: 0, team: ["copy", "mate-1", "mate-2"], joinedAt: new Date(0) }] as never
      : original(strings, ...values));
    await mutateAdminUserWith(db, "admin", input);
    expect(tx.battleQueue.delete).toHaveBeenCalledWith({ where: { userId: "player" } });
    expect(tx.userCard.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["copy", "mate-1", "mate-2"] }, ownerId: "player", status: "BATTLE" }, data: { status: "COLLECTION" } });
    expect(tx.userCard.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["copy"] }, ownerId: "player", status: "COLLECTION" } });
    expect(tx.notification.create.mock.calls[0][0].data.payload).toMatchObject({ battleLeft: true, count: 1 });
  });

  it("laisse une partie en cours se finir avec sa photo et ne supprime que l’exemplaire", async () => {
    const { tx, db } = setup();
    copiesAre(tx, [{ ...copy, status: "BATTLE" }]);
    tx.battle.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "battle" });
    await mutateAdminUserWith(db, "admin", input);
    expect(tx.battle.update).not.toHaveBeenCalled();
    expect(tx.userCard.updateMany).toHaveBeenCalledWith({ where: { id: "copy", ownerId: "player", status: "BATTLE" }, data: { status: "COLLECTION" } });
    expect(tx.adminLog.create.mock.calls[0][0].data.after.battles).toEqual([{ userCardId: "copy", queued: false, roomId: null, battleId: "battle" }]);
  });
});

describe("suppression admin de tous les exemplaires d’une carte", () => {
  const input = { ...base, kind: "cardPurge" as const, cardId: "card" };
  const copy = (id: string, status: string) => ({ id, cardId: "card", ownerId: "player", status, heritage: 0, keptByOwner: 0, printing: null, serial: null, owners: [] });

  it("supprime chaque exemplaire quel que soit son état, avec une notification et une ligne de journal", async () => {
    const { tx, db } = setup();
    tx.userCard.findMany.mockResolvedValue([copy("a", "COLLECTION"), copy("b", "EXPEDITION"), copy("c", "AUCTION")] as never);
    tx.userCard.deleteMany.mockResolvedValue({ count: 3 });
    // Ni expédition active ni vente ouverte : les exemplaires restés engagés reviennent en collection avant la suppression
    await mutateAdminUserWith(db, "admin", input);
    expect(tx.userCard.findMany.mock.calls[0][0].where).toEqual({ cardId: "card", ownerId: "player" });
    expect(tx.userCard.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["b", "c"] }, ownerId: "player", status: { in: ["AUCTION", "CASINO", "EXPEDITION"] } }, data: { status: "COLLECTION" } });
    expect(tx.userCard.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["a", "b", "c"] }, ownerId: "player", status: "COLLECTION" } });
    expect(tx.notification.create).toHaveBeenCalledTimes(1);
    expect(tx.notification.create.mock.calls[0][0].data.payload).toMatchObject({ cardId: "card", count: 3 });
    expect(tx.adminLog.create.mock.calls[0][0].data).toMatchObject({ action: "USER_CARDPURGE", after: expect.objectContaining({ cardId: "card", removed: 3 }) });
  });

  it("annule toutes les ventes en verrouillant les enchères par id croissant avant les joueurs", async () => {
    const { tx, db } = setup();
    tx.userCard.findMany.mockResolvedValue([copy("a", "AUCTION"), copy("b", "AUCTION")] as never);
    tx.userCard.deleteMany.mockResolvedValue({ count: 2 });
    tx.auction.findMany.mockResolvedValue([{ id: "auction-1" }, { id: "auction-2" }]);
    const auctions: Record<string, object> = {
      "auction-1": { id: "auction-1", userCardId: "a", sellerId: "player", cardId: "card", status: "ACTIVE", currentBid: null, currentBidderId: null },
      "auction-2": { id: "auction-2", userCardId: "b", sellerId: "player", cardId: "card", status: "ACTIVE", currentBid: 300, currentBidderId: "bidder" },
    };
    const original = tx.$queryRaw.getMockImplementation()!;
    tx.$queryRaw.mockImplementation(async (strings, ...values) => strings.join("").includes('FROM "Auction"') ? [auctions[values[0] as string]] as never : original(strings, ...values));
    const effects = await mutateAdminUserWith(db, "admin", input);
    expect(effects).toEqual({ auctionIds: ["auction-1", "auction-2"] });
    expect(tx.$queryRaw.mock.calls.slice(0, 2).map((c) => c[1])).toEqual(["auction-1", "auction-2"]);
    expect(tx.$queryRaw.mock.calls[2][0].join("")).toContain("FOR UPDATE");
    expect(tx.$queryRaw.mock.calls[2][0].join("")).not.toContain('FROM "Auction"');
  });

  it("refuse si un exemplaire est apparu ou parti avant le verrou", async () => {
    const { tx, db } = setup();
    tx.userCard.findMany.mockResolvedValueOnce([copy("a", "COLLECTION")] as never).mockResolvedValueOnce([copy("a", "COLLECTION"), copy("b", "COLLECTION")] as never);
    await expect(mutateAdminUserWith(db, "admin", input)).rejects.toMatchObject({ code: "COPY_CHANGED" });
    expect(tx.userCard.deleteMany).not.toHaveBeenCalled();
  });
});
