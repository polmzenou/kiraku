import { beforeEach, describe, expect, it, vi } from "vitest";

// Retrait d'une étiquette depuis /admin/vitrines/textes : contrôles de l'action (le cœur est testé sur base,
// server/showcase/moderation.db.test.ts).

const mocks = vi.hoisted(() => ({ admin: vi.fn(), rateLimit: vi.fn(), remove: vi.fn(), updateTag: vi.fn(), refresh: vi.fn() }));
vi.mock("next/cache", () => ({ updateTag: mocks.updateTag, refresh: mocks.refresh }));
vi.mock("../admin", () => ({ getAdmin: mocks.admin }));
vi.mock("../ratelimit", () => ({ rateLimit: mocks.rateLimit }));
vi.mock("../db", () => ({ prisma: {} }));
vi.mock("../event/showcase-queries", () => ({ SHOWCASE_EVENT_TAG: "showcase-event" }));
vi.mock("../showcase/moderation", async () => {
  class ShowcaseModerationError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return { removeShowcaseTextWith: mocks.remove, ShowcaseModerationError };
});
const { removeShowcaseTextAction } = await import("./admin-showcases");
const { ShowcaseModerationError } = await import("../showcase/moderation");

const input = { ornamentId: "orn1", text: "Mes reines" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockResolvedValue({ id: "admin" });
  mocks.rateLimit.mockResolvedValue({ success: true });
  mocks.remove.mockResolvedValue({ userId: "u1", showcaseId: "s1", version: 4, entries: 0 });
});

describe("retrait d'une étiquette par l'équipe", () => {
  it("refuse un non-admin, une entrée invalide, un débit trop élevé, sans rien retirer", async () => {
    mocks.admin.mockResolvedValueOnce(null);
    expect(await removeShowcaseTextAction(input)).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(await removeShowcaseTextAction({ ornamentId: "orn1" })).toEqual({ ok: false, error: "INVALID" });
    expect(await removeShowcaseTextAction({ ...input, showcaseId: "s1" })).toEqual({ ok: false, error: "INVALID" });
    mocks.rateLimit.mockResolvedValueOnce({ success: false });
    expect(await removeShowcaseTextAction(input)).toEqual({ ok: false, error: "RATE_LIMITED" });
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("retire avec l'id et le texte lus ; l'event n'est invalidé que si une inscription a changé", async () => {
    expect(await removeShowcaseTextAction(input)).toEqual({ ok: true, entries: 0 });
    expect(mocks.remove).toHaveBeenCalledWith({}, { adminId: "admin", ornamentId: "orn1", expectedText: "Mes reines" });
    expect(mocks.updateTag).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    mocks.remove.mockResolvedValueOnce({ userId: "u1", showcaseId: "s1", version: 5, entries: 2 });
    expect(await removeShowcaseTextAction(input)).toEqual({ ok: true, entries: 2 });
    expect(mocks.updateTag).toHaveBeenCalledWith("showcase-event");
  });

  it("étiquette disparue ou retouchée : refus, la liste se relit si le texte a changé", async () => {
    mocks.remove.mockRejectedValueOnce(new ShowcaseModerationError("NOT_FOUND"));
    expect(await removeShowcaseTextAction(input)).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(mocks.refresh).not.toHaveBeenCalled();
    mocks.remove.mockRejectedValueOnce(new ShowcaseModerationError("CHANGED"));
    expect(await removeShowcaseTextAction(input)).toEqual({ ok: false, error: "CHANGED" });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("erreur inattendue : UNAVAILABLE, journalisée", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.remove.mockRejectedValueOnce(new Error("base indisponible"));
    expect(await removeShowcaseTextAction(input)).toEqual({ ok: false, error: "UNAVAILABLE" });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
