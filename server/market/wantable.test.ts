import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ findMany: vi.fn(async () => [{ id: "a" }]) }));
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({ prisma: { card: { findMany: db.findMany } } }));
vi.mock("../boosters/display", () => ({ cardViews: async (ids: string[]) => new Map(ids.map((id) => [id, { cardId: id }])) }));
import { searchWantableCards } from "./listings";

// Cartes à demander dans une annonce (refonte du prestige) : une carte que le joueur n'a qu'en carte Prestige ou en
// gravée reste demandable ; seul un exemplaire ordinaire l'écarte, comme le refus ALREADY_OWNED de createListingWith.
describe("cartes à demander", () => {
  it("n'écarte que les cartes possédées en exemplaire ordinaire", async () => {
    const page = await searchWantableCards({ userId: "joueur", q: "", offset: 0, locale: "fr" });
    expect(page.items).toEqual([{ cardId: "a" }]);
    expect(db.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: "PUBLISHED", copies: { none: { ownerId: "joueur", heritage: 0, printing: null } } } }),
    );
  });
});
