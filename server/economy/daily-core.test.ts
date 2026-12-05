import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";

const mocks = vi.hoisted(() => ({ lock: vi.fn(), credit: vi.fn() }));
vi.mock("../social/lock", () => ({ lockPlayers: mocks.lock }));
vi.mock("./ledger", () => ({ credit: mocks.credit }));
import { claimDailyWith, dailyStatusWith } from "./daily-core";

// 23 h 30 à Paris le 15 octobre (UTC+2) : encore le jour de jeu du 15, qui finit à 22 h UTC
const NOW = new Date("2026-10-15T21:30:00Z");
const TZ = "Europe/Paris";
const findDaily = vi.fn();
const db = {
  coinTransaction: { findFirst: findDaily },
  $transaction: (run: (tx: unknown) => Promise<unknown>) => run(db),
} as unknown as PrismaClient;
const claim = (zeni = 100) => claimDailyWith(db, { userId: "player", now: NOW, timeZone: TZ, zeni });

beforeEach(() => {
  vi.clearAllMocks();
  findDaily.mockResolvedValue(null);
  mocks.lock.mockResolvedValue(new Map([["player", { id: "player", bannedAt: null }]]));
  mocks.credit.mockResolvedValue(1_100);
});

describe("récompense quotidienne", () => {
  it("cherche la ligne DAILY dans le jour de jeu, de minuit à minuit à l'heure du jeu", async () => {
    const status = await dailyStatusWith(db, "player", NOW, TZ);
    expect(status).toEqual({ claimed: false, endsAt: new Date("2026-10-15T22:00:00Z") });
    expect(findDaily).toHaveBeenCalledWith({
      where: { userId: "player", reason: "DAILY", createdAt: { gte: new Date("2026-10-14T22:00:00Z"), lt: new Date("2026-10-15T22:00:00Z") } },
      select: { id: true },
    });
    findDaily.mockResolvedValue({ id: "tx" });
    expect((await dailyStatusWith(db, "player", NOW, TZ)).claimed).toBe(true);
  });

  it("verse les Zeni du réglage sous le verrou du joueur, avec une ligne DAILY du jour", async () => {
    await expect(claim()).resolves.toEqual({ zeni: 100, coins: 1_100 });
    expect(mocks.lock).toHaveBeenCalledWith(db, ["player"]);
    expect(mocks.credit).toHaveBeenCalledWith(db, { userId: "player", amount: 100, reason: "DAILY", refId: "daily:2026-10-15", now: NOW });
    // Relue après le verrou : une réclamation simultanée attend la première et la voit
    expect(mocks.lock.mock.invocationCallOrder[0]).toBeLessThan(findDaily.mock.invocationCallOrder[0]);
  });

  it("refuse une seconde réclamation le même jour, sans rien verser", async () => {
    findDaily.mockResolvedValue({ id: "tx" });
    await expect(claim()).rejects.toMatchObject({ code: "ALREADY_CLAIMED" });
    expect(mocks.credit).not.toHaveBeenCalled();
  });

  it("refuse un joueur banni ou disparu, et un montant coupé", async () => {
    mocks.lock.mockResolvedValueOnce(new Map([["player", { id: "player", bannedAt: new Date() }]]));
    await expect(claim()).rejects.toMatchObject({ code: "BANNED" });
    mocks.lock.mockResolvedValueOnce(new Map());
    await expect(claim()).rejects.toMatchObject({ code: "NO_USER" });
    await expect(claim(0)).rejects.toMatchObject({ code: "DISABLED" });
    expect(mocks.credit).not.toHaveBeenCalled();
  });
});
