import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { createPgAdapter } from "@/server/pg-adapter";
import { AssignSponsorError, assignSponsorWith, type AssignSponsorInput } from "./assign-core";

vi.mock("server-only", () => ({}));

// Parrain attribué par l'équipe, sur une vraie base (base de test isolée) : sauté sans DATABASE_URL_TEST.
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/referral/assign.db.test.ts
// Un compte ancien (hors fenêtre de saisie) reçoit un parrain ; un parrain remplacé laisse au parrainage ses étapes ;
// soi-même, un invité, un cycle et un joueur hors équipe sont refusés ; chaque attribution est journalisée.

const url = process.env.DATABASE_URL_TEST;
const DAY = 86_400_000;

describe.skipIf(!url)("parrain attribué par l'équipe (base réelle)", () => {
  const prisma = new PrismaClient({ adapter: createPgAdapter(url!) });
  const tag = randomBytes(3).toString("hex");
  const users: Record<"dev" | "outsider" | "old" | "a" | "b" | "guest", string> = { dev: "", outsider: "", old: "", a: "", b: "", guest: "" };
  const now = new Date();
  const base = (refereeId: string, sponsorId: string, staffId = users.dev): AssignSponsorInput => ({
    staffId,
    refereeId,
    sponsorId,
    reason: "test",
    now,
    enabled: true,
    ennichiEdition: null,
    ennichiMultiplier: null,
    fingerprintKey: Buffer.alloc(32, 7),
  });
  const outcome = (p: Promise<unknown>) => p.then(() => "OK", (e: unknown) => (e instanceof AssignSponsorError ? e.code : String(e)));

  beforeAll(async () => {
    for (const name of Object.keys(users) as (keyof typeof users)[]) {
      users[name] = (
        await prisma.user.create({
          data: {
            username: `test-asg-${name}-${tag}`,
            isGuest: name === "guest",
            role: name === "dev" ? "DEV" : "USER",
            // Inscrit il y a 60 jours : bien au-delà de la fenêtre de saisie
            registeredAt: name === "guest" ? null : new Date(now.getTime() - 60 * DAY),
          },
          select: { id: true },
        })
      ).id;
    }
  }, 30_000);

  afterAll(async () => {
    const ids = Object.values(users).filter(Boolean);
    await prisma.$transaction([
      prisma.adminLog.deleteMany({ where: { adminId: { in: ids } } }),
      prisma.referral.deleteMany({ where: { refereeId: { in: ids } } }),
      prisma.user.updateMany({ where: { id: { in: ids } }, data: { referredById: null } }),
      prisma.user.deleteMany({ where: { id: { in: ids } } }),
    ]);
    await prisma.$disconnect();
  }, 30_000);

  it("un joueur hors équipe ne peut rien attribuer", async () => {
    expect(await outcome(assignSponsorWith(prisma, base(users.old, users.a, users.outsider)))).toBe("FORBIDDEN");
  });

  it("un compte ancien reçoit un parrain : parrainage v2 compté depuis l'attribution, journal écrit", async () => {
    const result = await assignSponsorWith(prisma, base(users.old, users.a));
    expect(result.created).toBe(true);
    const referral = await prisma.referral.findUniqueOrThrow({ where: { id: result.referralId }, select: { referrerId: true, version: true, createdAt: true } });
    expect(referral).toEqual({ referrerId: users.a, version: 2, createdAt: now });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: users.old }, select: { referredById: true, referredAt: true } });
    expect(user).toEqual({ referredById: users.a, referredAt: now });
    const log = await prisma.adminLog.findFirstOrThrow({ where: { adminId: users.dev, targetId: users.old }, select: { action: true } });
    expect(log.action).toBe("REFERRAL_SPONSOR_ASSIGN");
  });

  it("remplacer le parrain garde les étapes et la même ligne de parrainage", async () => {
    const before = await prisma.referral.findUniqueOrThrow({ where: { refereeId: users.old }, select: { id: true } });
    const step1At = new Date(now.getTime() - 1000);
    await prisma.referral.update({ where: { id: before.id }, data: { step1At } });
    const result = await assignSponsorWith(prisma, base(users.old, users.b));
    expect(result).toEqual({ referralId: before.id, created: false, previousSponsorId: users.a });
    const after = await prisma.referral.findUniqueOrThrow({ where: { id: before.id }, select: { referrerId: true, step1At: true } });
    expect(after).toEqual({ referrerId: users.b, step1At });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: users.old }, select: { referredById: true } })).referredById).toBe(users.b);
    expect(await outcome(assignSponsorWith(prisma, base(users.old, users.b)))).toBe("SAME_SPONSOR");
  });

  it("refuse soi-même, un invité et un cycle", async () => {
    expect(await outcome(assignSponsorWith(prisma, base(users.a, users.a)))).toBe("SELF");
    expect(await outcome(assignSponsorWith(prisma, base(users.guest, users.a)))).toBe("GUEST");
    expect(await outcome(assignSponsorWith(prisma, base(users.a, users.guest)))).toBe("GUEST");
    // old a pour parrain b : b ne peut pas devenir le filleul de old
    expect(await outcome(assignSponsorWith(prisma, base(users.b, users.old)))).toBe("CYCLE");
  });

  it("refuse quand le parrainage v2 est coupé", async () => {
    expect(await outcome(assignSponsorWith(prisma, { ...base(users.a, users.b), enabled: false }))).toBe("DISABLED");
  });
});
