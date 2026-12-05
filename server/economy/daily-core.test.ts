import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import type { DailyTier } from "@/lib/economy/daily";

const mocks = vi.hoisted(() => ({ lock: vi.fn(), credit: vi.fn(), grant: vi.fn() }));
vi.mock("../social/lock", () => ({ lockPlayers: mocks.lock }));
vi.mock("./ledger", () => ({ credit: mocks.credit }));
vi.mock("./credits", () => ({ grantBoosters: mocks.grant }));
import { claimDailyWith, dailyStatusWith } from "./daily-core";

// 23 h 30 à Paris le 15 octobre (UTC+2) : encore le jour de jeu du 15, qui va de 22 h UTC la veille à 22 h UTC
const NOW = new Date("2026-10-15T21:30:00Z");
const TZ = "Europe/Paris";
const TODAY = new Date("2026-10-15T08:00:00Z");
const YESTERDAY = new Date("2026-10-14T08:00:00Z");
const BONUS = { first: 10, step: 5, max: 0 };
const TIERS: DailyTier[] = [
  { zeni: 100, boosters: [] },
  { zeni: 500, boosters: [{ slug: "standard", count: 1 }] },
  { zeni: 1_500, boosters: [{ slug: "standard", count: 10 }, { slug: "rare", count: 2 }] },
];
const rows = vi.fn();
const findTypes = vi.fn();
const db = {
  coinTransaction: { findMany: rows },
  boosterType: { findMany: findTypes },
  $transaction: (run: (tx: unknown) => Promise<unknown>) => run(db),
} as unknown as PrismaClient;
const ledger = (...list: [string, Date][]) => rows.mockResolvedValue(list.map(([refId, createdAt]) => ({ refId, createdAt })));
const claim = (tiers = TIERS) => claimDailyWith(db, { userId: "player", now: NOW, timeZone: TZ, tiers, bonus: BONUS });

beforeEach(() => {
  vi.clearAllMocks();
  ledger();
  findTypes.mockResolvedValue([
    { id: "type-standard", slug: "standard", kind: "STANDARD" },
    { id: "type-rare", slug: "rare", kind: "STANDARD" },
  ]);
  mocks.lock.mockResolvedValue(new Map([["player", { id: "player", bannedAt: null }]]));
  mocks.credit.mockResolvedValue(1_100);
});

describe("récompense quotidienne", () => {
  it("relit les lignes DAILY d'hier et d'aujourd'hui, jours de jeu à l'heure du jeu", async () => {
    ledger(["daily:2026-10-14:2:1", YESTERDAY]);
    expect(await dailyStatusWith(db, "player", NOW, TZ, { cycle: 3, bonus: BONUS })).toEqual({
      day: 3,
      strike: 1,
      claimedToday: false,
      bonusPct: 10,
      endsAt: new Date("2026-10-15T22:00:00Z"),
    });
    expect(rows).toHaveBeenCalledWith({
      where: { userId: "player", reason: "DAILY", createdAt: { gte: new Date("2026-10-13T22:00:00Z"), lt: new Date("2026-10-15T22:00:00Z") } },
      orderBy: { createdAt: "desc" },
      select: { refId: true, createdAt: true },
    });
  });

  it("jour 1 sans série : les Zeni du premier palier sous le verrou du joueur, jour et série dans la référence", async () => {
    await expect(claim()).resolves.toEqual({ day: 1, strike: 0, zeni: 100, bonusPct: 0, boosters: 0 });
    expect(mocks.credit).toHaveBeenCalledWith(db, { userId: "player", amount: 100, reason: "DAILY", refId: "daily:2026-10-15:1:0", now: NOW });
    expect(mocks.grant).not.toHaveBeenCalled();
    // Lignes relues après le verrou : une réclamation simultanée attend la première et la voit
    expect(mocks.lock.mock.invocationCallOrder[0]).toBeLessThan(rows.mock.invocationCallOrder[0]);
  });

  it("après le dernier jour d'hier : série suivante, jour 1, Zeni avec le bonus", async () => {
    ledger(["daily:2026-10-14:3:1", YESTERDAY]);
    await expect(claim()).resolves.toEqual({ day: 1, strike: 2, zeni: 115, bonusPct: 15, boosters: 0 });
    expect(mocks.credit).toHaveBeenCalledWith(db, expect.objectContaining({ amount: 115, refId: "daily:2026-10-15:1:2" }));
  });

  it("verse chaque ligne de boosters du palier, le bonus ne touchant que les Zeni", async () => {
    ledger(["daily:2026-10-14:2:1", YESTERDAY]);
    await expect(claim()).resolves.toEqual({ day: 3, strike: 1, zeni: 1_650, bonusPct: 10, boosters: 12 });
    expect(mocks.grant).toHaveBeenCalledWith(db, "player", "type-standard", 10);
    expect(mocks.grant).toHaveBeenCalledWith(db, "player", "type-rare", 2);
  });

  it("un booster disparu ou scellé ne bloque pas le reste du jour", async () => {
    ledger(["daily:2026-10-14:2:0", YESTERDAY]);
    findTypes.mockResolvedValue([{ id: "type-rare", slug: "rare", kind: "DROP" }]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(claim()).resolves.toMatchObject({ day: 3, zeni: 1_500, boosters: 0 });
    expect(mocks.credit).toHaveBeenCalled();
    expect(mocks.grant).not.toHaveBeenCalled();
  });

  it("refuse une seconde réclamation le même jour, sans rien verser", async () => {
    ledger(["daily:2026-10-15:2:0", TODAY], ["daily:2026-10-14:1:0", YESTERDAY]);
    await expect(claim()).rejects.toMatchObject({ code: "ALREADY_CLAIMED" });
    expect(mocks.credit).not.toHaveBeenCalled();
  });

  it("refuse un joueur banni ou disparu, et une récompense sans palier", async () => {
    mocks.lock.mockResolvedValueOnce(new Map([["player", { id: "player", bannedAt: new Date() }]]));
    await expect(claim()).rejects.toMatchObject({ code: "BANNED" });
    mocks.lock.mockResolvedValueOnce(new Map());
    await expect(claim()).rejects.toMatchObject({ code: "NO_USER" });
    await expect(claim([])).rejects.toMatchObject({ code: "DISABLED" });
    expect(mocks.credit).not.toHaveBeenCalled();
  });
});
