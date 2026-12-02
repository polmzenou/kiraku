import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  rateLimit: vi.fn(),
  settings: vi.fn(),
  owned: vi.fn(),
  pending: vi.fn(),
  update: vi.fn(),
  getSetting: vi.fn(),
  claim: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh: mocks.refresh }));
vi.mock("../user", () => ({ getCurrentUser: mocks.user }));
vi.mock("../ratelimit", () => ({ rateLimit: mocks.rateLimit }));
vi.mock("../settings", () => ({ getSetting: mocks.getSetting }));
vi.mock("../achievements/sync", () => ({ getAchievementSettings: mocks.settings }));
vi.mock("../achievements/claim-core", () => ({
  AchievementClaimError: class AchievementClaimError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
  claimAchievementsWith: mocks.claim,
}));
vi.mock("../db", () => ({ prisma: { userAchievement: { findUnique: mocks.owned, findMany: mocks.pending }, user: { update: mocks.update } } }));
import { AchievementClaimError } from "../achievements/claim-core";
import { claimAchievementAction, claimAllAchievementsAction, featureAchievementAction } from "./achievements";

const REWARDS = { "3": { zeni: 500, boosters: 0 }, "4": { zeni: 1_000, boosters: 0 }, "5": { zeni: 1_500, boosters: 2 } };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: "player", isGuest: false, bannedAt: null, deletionRequestedAt: null, anonymizedAt: null });
  mocks.rateLimit.mockResolvedValue({ success: true });
  mocks.settings.mockResolvedValue({ enabled: true, goals: {}, disabled: [] });
  mocks.owned.mockResolvedValue({ key: "booster-50" });
  mocks.update.mockResolvedValue({ id: "player" });
  mocks.getSetting.mockImplementation(async (key: string) => (key === "achievements.rewards" ? REWARDS : "legendaire"));
  mocks.claim.mockResolvedValue({ claimed: [], grant: { zeni: 0, boosters: [], sealedIds: [], cards: [], coins: null } });
});

describe("featureAchievementAction", () => {
  it("met en avant un succès débloqué, en n'écrivant que ce champ", async () => {
    expect(await featureAchievementAction({ key: "booster-50" })).toEqual({ ok: true });
    expect(mocks.owned).toHaveBeenCalledWith(expect.objectContaining({ where: { userId_key: { userId: "player", key: "booster-50" } } }));
    expect(mocks.update).toHaveBeenCalledWith({ where: { id: "player" }, data: { featuredAchievement: "booster-50" }, select: { id: true } });
  });

  it("null retire la mise en avant sans vérifier de déblocage", async () => {
    expect(await featureAchievementAction({ key: null })).toEqual({ ok: true });
    expect(mocks.owned).not.toHaveBeenCalled();
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ data: { featuredAchievement: null } }));
  });

  it("refuse sans session", async () => {
    mocks.user.mockResolvedValue(null);
    expect(await featureAchievementAction({ key: "booster-50" })).toEqual({ ok: false, error: "NO_SESSION" });
  });

  it("refuse une clé inconnue ou un champ en trop", async () => {
    expect(await featureAchievementAction({ key: "inconnu" })).toEqual({ ok: false, error: "INVALID" });
    expect(await featureAchievementAction({ key: "booster-50", userId: "autre" })).toEqual({ ok: false, error: "INVALID" });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuse un invité et un compte banni", async () => {
    mocks.user.mockResolvedValue({ id: "player", isGuest: true, bannedAt: null });
    expect(await featureAchievementAction({ key: "booster-50" })).toEqual({ ok: false, error: "GUEST" });
    mocks.user.mockResolvedValue({ id: "player", isGuest: false, bannedAt: new Date() });
    expect(await featureAchievementAction({ key: "booster-50" })).toEqual({ ok: false, error: "UNAVAILABLE" });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuse un succès pas débloqué, désactivé, ou quand les succès sont coupés", async () => {
    mocks.owned.mockResolvedValue(null);
    expect(await featureAchievementAction({ key: "booster-50" })).toEqual({ ok: false, error: "LOCKED" });
    mocks.owned.mockResolvedValue({ key: "booster-50" });
    mocks.settings.mockResolvedValue({ enabled: true, goals: {}, disabled: ["booster-50"] });
    expect(await featureAchievementAction({ key: "booster-50" })).toEqual({ ok: false, error: "LOCKED" });
    mocks.settings.mockResolvedValue({ enabled: false, goals: {}, disabled: [] });
    expect(await featureAchievementAction({ key: "booster-50" })).toEqual({ ok: false, error: "LOCKED" });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuse au-delà du rate limit", async () => {
    mocks.rateLimit.mockResolvedValue({ success: false });
    expect(await featureAchievementAction({ key: "booster-50" })).toEqual({ ok: false, error: "RATE_LIMITED" });
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe("récompenses des succès", () => {
  it("« Tout réclamer » ne passe que les succès actifs d'un rang récompensé, avec le barème du réglage", async () => {
    // booster-50 : rang 1 (rien) ; booster-1000 : rang 3 ; booster-10000 : rang 5 ; booster-5000 : désactivé
    mocks.settings.mockResolvedValue({ enabled: true, goals: {}, disabled: ["booster-5000"] });
    mocks.pending.mockResolvedValue([{ key: "booster-50" }, { key: "booster-1000" }, { key: "booster-10000" }, { key: "booster-5000" }, { key: "retired" }]);
    mocks.claim.mockResolvedValue({
      claimed: ["booster-1000", "booster-10000"],
      grant: { zeni: 2_000, boosters: [{ boosterTypeId: "leg", count: 2 }], sealedIds: [], cards: [], coins: 2_100 },
    });
    expect(await claimAllAchievementsAction()).toEqual({ ok: true, reward: { zeni: 2_000, boosters: 2, cards: [] } });
    expect(mocks.pending).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "player", claimedAt: null } }));
    const input = mocks.claim.mock.calls[0][1];
    expect(input.userId).toBe("player");
    expect(input.boosterSlug).toBe("legendaire");
    expect([...input.rewards.entries()]).toEqual([
      ["booster-1000", { zeni: 500, boosters: 0 }],
      ["booster-10000", { zeni: 1_500, boosters: 2 }],
    ]);
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("un seul succès : filtre sur sa clé ; rang sans récompense → NOT_DONE sans transaction", async () => {
    mocks.pending.mockResolvedValue([{ key: "booster-50" }]);
    expect(await claimAchievementAction({ key: "booster-50" })).toEqual({ ok: false, error: "NOT_DONE" });
    expect(mocks.pending).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "player", claimedAt: null, key: "booster-50" } }));
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it("déjà pris dans un autre onglet : ALREADY_CLAIMED", async () => {
    mocks.pending.mockResolvedValue([{ key: "booster-1000" }]);
    mocks.claim.mockRejectedValue(new AchievementClaimError("NOTHING"));
    expect(await claimAchievementAction({ key: "booster-1000" })).toEqual({ ok: false, error: "ALREADY_CLAIMED" });
  });

  it("refuse une clé inconnue, un compte banni, et succès coupés", async () => {
    expect(await claimAchievementAction({ key: "nope" })).toEqual({ ok: false, error: "INVALID" });
    mocks.settings.mockResolvedValue({ enabled: false, goals: {}, disabled: [] });
    expect(await claimAllAchievementsAction()).toEqual({ ok: false, error: "DISABLED" });
    mocks.user.mockResolvedValue({ id: "player", isGuest: false, bannedAt: new Date(), deletionRequestedAt: null, anonymizedAt: null });
    expect(await claimAllAchievementsAction()).toEqual({ ok: false, error: "UNAVAILABLE" });
    expect(mocks.claim).not.toHaveBeenCalled();
  });
});
