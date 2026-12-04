import { describe, expect, it } from "vitest";
import { isStaffPath, onlyRevealed, pickRevealed, publishedFromCounts, revealedRarities, visibleRarities } from "./visible-rarities";

const ORDER = ["COMMON", "RARE", "MYTHIC", "MR", "SR", "XR"];

describe("raretés proposées dans les filtres", () => {
  it("une rareté sans carte publiée disparaît, l'ordre du registre reste", () => {
    const published = publishedFromCounts(ORDER, { COMMON: 120, RARE: 4, MYTHIC: 1, MR: 0, XR: 2 });
    expect(published).toEqual(["COMMON", "RARE", "MYTHIC", "XR"]);
    expect(visibleRarities(ORDER, published)).toEqual(["COMMON", "RARE", "MYTHIC", "XR"]);
  });
  it("garde une rareté déjà choisie ou possédée, sans doublon ni rareté hors registre", () => {
    expect(visibleRarities(ORDER, ["COMMON", "XR"], ["SR", "XR", "INCONNUE"])).toEqual(["COMMON", "SR", "XR"]);
  });
  it("sans liste des publiées, propose tout le registre", () => {
    expect(visibleRarities(ORDER, null, ["SR"])).toEqual(ORDER);
  });
  it("dès qu'une Esprit est publiée, elle rejoint les filtres", () => {
    expect(visibleRarities(ORDER, publishedFromCounts(ORDER, { COMMON: 1 }))).not.toContain("SR");
    expect(visibleRarities(ORDER, publishedFromCounts(ORDER, { COMMON: 1, SR: 1 }))).toContain("SR");
  });
});

describe("anti-spoil : raretés révélées aux joueurs", () => {
  const REGISTRY = ["COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY", "MYTHIC", "BR", "SR", "KR", "XR"];
  it("les raretés de base toujours, les autres seulement avec une carte sortie", () => {
    expect(revealedRarities(REGISTRY, ["COMMON", "SR", "XR"])).toEqual(["COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY", "MYTHIC", "SR", "XR"]);
  });
  it("une rareté révélée qui n'est pas au registre ne s'invente pas", () => {
    expect(revealedRarities(["COMMON", "KR"], ["INCONNUE", "KR"])).toEqual(["COMMON", "KR"]);
  });
  it("les pages de l'équipe voient tout, dans les deux langues", () => {
    expect(isStaffPath("/admin")).toBe(true);
    expect(isStaffPath("/admin/catalogue/raretes")).toBe(true);
    expect(isStaffPath("/en/admin/parrainage")).toBe(true);
    expect(isStaffPath("/administration")).toBe(false);
    expect(isStaffPath("/collection")).toBe(false);
    expect(isStaffPath("/en/wiki/admin")).toBe(false);
    expect(isStaffPath(null)).toBe(false);
  });
  it("réduit les listes et les réglages par rareté aux raretés révélées", () => {
    expect(onlyRevealed(["GOLD", "KR", "XR"], (r) => r, ["GOLD", "XR"])).toEqual(["GOLD", "XR"]);
    expect(onlyRevealed(["KR"], (r) => r, null)).toEqual(["KR"]);
    expect(pickRevealed({ MYTHIC: 1, KR: 2 }, ["MYTHIC"])).toEqual({ MYTHIC: 1 });
    expect(pickRevealed({ KR: 2 }, null)).toEqual({ KR: 2 });
  });
});
