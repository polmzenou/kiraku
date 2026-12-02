import { describe, expect, it } from "vitest";
import { SETTING_DEFAULTS } from "@/lib/settings/defaults";
import { guideRows } from "./price-guide";

describe("guideRows", () => {
  const order = ["COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY", "NOEL", "MYTHIC", "BR", "AR", "VR", "GOLD", "MR", "SR", "XR"];

  it("suit l'ordre du registre et saute les raretés sans fourchette", () => {
    const rows = guideRows(SETTING_DEFAULTS["market.priceGuide"], order);
    expect(rows.map((r) => r.rarity)).toEqual(order.filter((r) => r !== "NOEL"));
  });

  it("place les prix sur une échelle croissante, dans [0, 1], l'open-ended jusqu'au bout", () => {
    const rows = guideRows(SETTING_DEFAULTS["market.priceGuide"], order);
    for (const r of rows) {
      expect(r.from).toBeGreaterThanOrEqual(0);
      expect(r.to).toBeLessThanOrEqual(1);
      expect(r.to).toBeGreaterThan(r.from);
    }
    const at = (k: string) => rows.find((r) => r.rarity === k)!;
    expect(at("COMMON").from).toBeLessThan(at("RARE").from);
    expect(at("SR").from).toBeLessThan(at("XR").from);
    expect(at("XR")).toMatchObject({ max: null, to: 1 });
    expect(at("SR").to).toBeLessThan(1);
  });

  it("ignore une rareté absente du registre et rend vide sans données", () => {
    expect(guideRows({ GHOST: { min: 1, max: 2 } }, order)).toEqual([]);
    expect(guideRows({}, order)).toEqual([]);
  });
});
