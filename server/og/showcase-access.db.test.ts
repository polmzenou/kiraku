import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { createPgAdapter } from "@/server/pg-adapter";

vi.mock("server-only", () => ({}));
const { readShareableWith } = await import("./showcase-access");

// Droit à l'image de partage d'une vitrine sur une vraie base (base de test isolée) : sauté sans DATABASE_URL_TEST.
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/og/showcase-access.db.test.ts
// Crée des joueurs jetables et leurs vitrines, puis supprime uniquement ce qu'il a créé.

const url = process.env.DATABASE_URL_TEST;

describe.skipIf(!url)("image de partage : vitrines partageables (base réelle)", () => {
  const prisma = new PrismaClient({ adapter: createPgAdapter(url!) });
  const users: string[] = [];

  async function player(data: { isGuest?: boolean; bannedAt?: Date; deletionRequestedAt?: Date; profileVisibility?: "PUBLIC" | "FRIENDS" | "PRIVATE" } = {}) {
    const user = await prisma.user.create({ data: { username: `test-${randomBytes(4).toString("hex")}`, isGuest: false, ...data }, select: { id: true, username: true } });
    users.push(user.id);
    return user;
  }

  const showcase = async (userId: string, sortOrder: number, name: string | null = null) =>
    (await prisma.showcase.create({ data: { userId, sortOrder, name, layout: "GRID_3X2", theme: "tokonoma" }, select: { id: true } })).id;

  afterAll(async () => {
    await prisma.$transaction([prisma.showcase.deleteMany({ where: { userId: { in: users } } }), prisma.user.deleteMany({ where: { id: { in: users } } })]);
    await prisma.$disconnect();
  }, 30_000);

  it("la vitrine principale d'un joueur inscrit au profil public, pas ses autres vitrines", async () => {
    const a = await player();
    const main = await showcase(a.id, 0, "Mes légendes");
    const other = await showcase(a.id, 1);
    expect(await readShareableWith(prisma, main)).toEqual({ id: main, ownerId: a.id, owner: a.username, name: "Mes légendes", theme: "tokonoma" });
    expect(await readShareableWith(prisma, other)).toBeNull();
    // L'ordre change : la nouvelle principale a son image, l'ancienne la perd
    await prisma.showcase.update({ where: { id: other }, data: { sortOrder: -1 } });
    expect(await readShareableWith(prisma, other)).not.toBeNull();
    expect(await readShareableWith(prisma, main)).toBeNull();
  }, 30_000);

  it("rien pour un invité, un banni, un compte gelé, un profil privé ou réservé aux amis, une vitrine inconnue", async () => {
    for (const data of [{ isGuest: true }, { bannedAt: new Date() }, { deletionRequestedAt: new Date() }, { profileVisibility: "PRIVATE" as const }, { profileVisibility: "FRIENDS" as const }]) {
      const u = await player(data);
      expect(await readShareableWith(prisma, await showcase(u.id, 0)), JSON.stringify(data)).toBeNull();
    }
    expect(await readShareableWith(prisma, "inconnue")).toBeNull();
  }, 30_000);
});
