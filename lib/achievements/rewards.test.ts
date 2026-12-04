import { describe, expect, it } from "vitest";
import { SETTING_DEFAULTS } from "@/lib/settings/defaults";
import { rewardFor, sumRewards } from "./rewards";

describe("récompenses des succès", () => {
  const rewards = SETTING_DEFAULTS["achievements.rewards"];

  it("donne le barème par défaut : bleu, violet, or et nacre ; rien pour gris et vert", () => {
    expect(rewardFor(1, rewards)).toBeNull();
    expect(rewardFor(2, rewards)).toBeNull();
    expect(rewardFor(3, rewards)).toEqual({ zeni: 500, boosters: 0 });
    expect(rewardFor(4, rewards)).toEqual({ zeni: 1_000, boosters: 0 });
    expect(rewardFor(5, rewards)).toEqual({ zeni: 1_500, boosters: 2 });
    expect(rewardFor(6, rewards)).toEqual({ zeni: 2_500, boosters: 3 });
  });

  it("un rang réglé à zéro ne donne rien", () => {
    expect(rewardFor(3, { "3": { zeni: 0, boosters: 0 } })).toBeNull();
    expect(rewardFor(3, { "3": { zeni: 0, boosters: 1 } })).toEqual({ zeni: 0, boosters: 1 });
  });

  it("additionne", () => {
    expect(sumRewards([{ zeni: 500, boosters: 0 }, { zeni: 1_500, boosters: 2 }])).toEqual({ zeni: 2_000, boosters: 2 });
    expect(sumRewards([])).toEqual({ zeni: 0, boosters: 0 });
  });
});
