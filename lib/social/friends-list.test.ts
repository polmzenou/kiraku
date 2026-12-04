import { describe, expect, it } from "vitest";
import { pageFriends } from "./friends-list";

const at = (min: number) => new Date(Date.UTC(2026, 11, 2, 12, 0) - min * 60_000);
const friends = [
  { username: "zoe", online: false, lastSeenAt: at(30) },
  { username: "Kesax", online: false, lastSeenAt: at(5) },
  { username: "xiao", online: true, lastSeenAt: at(0) },
  { username: "ghost", online: false, lastSeenAt: null },
  { username: "amy", online: false, lastSeenAt: at(5) },
];

describe("pageFriends", () => {
  it("met les amis en ligne d'abord, puis les derniers vus, puis le pseudo", () => {
    expect(pageFriends(friends, "", 0, 10).items.map((f) => f.username)).toEqual(["xiao", "amy", "Kesax", "zoe", "ghost"]);
  });

  it("compte tous les amis et ceux en ligne, même filtrés", () => {
    expect(pageFriends(friends, "ZO", 0, 10)).toMatchObject({ total: 5, online: 1, items: [{ username: "zoe" }], hasMore: false });
  });

  it("découpe en pages", () => {
    const first = pageFriends(friends, "", 0, 2);
    expect(first.items.map((f) => f.username)).toEqual(["xiao", "amy"]);
    expect(first.hasMore).toBe(true);
    const last = pageFriends(friends, "", 2, 2);
    expect(last.items.map((f) => f.username)).toEqual(["ghost"]);
    expect(last.hasMore).toBe(false);
  });
});
