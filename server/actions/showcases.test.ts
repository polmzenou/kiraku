import { beforeEach, describe, expect, it, vi } from "vitest";
import { THEMES_DEFAULT } from "@/lib/showcase/themes";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  rateLimit: vi.fn(),
  setting: vi.fn(),
  stats: vi.fn(),
  findShowcase: vi.fn(),
  findItems: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  add: vi.fn(),
  autofill: vi.fn(),
  list: vi.fn(),
  content: vi.fn(),
  toFree: vi.fn(),
  toFixed: vi.fn(),
  setFormat: vi.fn(),
  save: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next-intl/server", () => ({ getLocale: async () => "fr" }));
vi.mock("../showcase/queries", () => ({ getShowcaseContent: mocks.content, listShowcases: mocks.list }));
vi.mock("../user", () => ({ requireActiveUser: mocks.user }));
vi.mock("../ratelimit", () => ({ rateLimit: mocks.rateLimit }));
vi.mock("../settings", () => ({ getSetting: mocks.setting }));
vi.mock("../profile/progress", () => ({ getProfileStats: mocks.stats }));
vi.mock("../db", () => ({ prisma: { showcase: { findFirst: mocks.findShowcase }, showcaseItem: { findMany: mocks.findItems } } }));
vi.mock("../showcase/autofill", () => ({ autofillCards: mocks.autofill }));
vi.mock("../showcase/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../showcase/core")>()),
  createShowcaseWith: mocks.create,
  updateShowcaseWith: mocks.update,
  addShowcaseCardsWith: mocks.add,
}));
vi.mock("../showcase/free-core", () => ({
  convertToFreeWith: mocks.toFree,
  convertToFixedWith: mocks.toFixed,
  setFormatWith: mocks.setFormat,
  saveCompositionWith: mocks.save,
}));
import { ShowcaseError } from "../showcase/core";
import {
  addShowcaseCardsAction,
  convertShowcaseToFreeAction,
  createShowcaseAction,
  fillShowcaseAction,
  saveShowcaseCompositionAction,
  setShowcaseFormatAction,
  showcasesForCardAction,
  updateShowcaseAction,
} from "./showcases";

const stats = (byRarity: Record<string, number>) => ({
  uniqueCards: 0,
  byRarity,
  completedSeries: new Set(),
  seriesProgress: {},
  boostersOpened: 0,
  tradesDone: 0,
  apocalypseRuined: 0,
  tier: "BRONZE",
  discoveredPercent: 0,
  discoveredByRarity: {},
  ambassador: false,
});

/** Réglages du jeu (lib/settings/defaults.ts) ; vitrine libre allumée pour ces tests. */
const DEFAULTS: Record<string, unknown> = {
  "showcase.themes": THEMES_DEFAULT,
  "showcase.maxPerPlayer": 6,
  "showcase.free.enabled": true,
  "showcase.free.formats": ["3x4", "1x1", "16x9"],
  "showcase.free.maxCards": 20,
  "showcase.free.fullAt": 6,
  "showcase.free.maxOrnaments": 24,
  "showcase.free.text.enabled": true,
  "showcase.free.text.maxLength": 32,
  "showcase.free.text.registeredOnly": true,
  "showcase.free.blockedWords": ["vilain"],
  "showcase.free.ornaments": {},
};
let settings: Record<string, unknown> = {};

const create = (patch: Record<string, unknown> = {}) => ({ name: "", layout: "GRID_3X2", theme: "none", autofill: null, ...patch });
const cardNode = (cardId: string, w = 2600) => ({ kind: "card", cardId, x: 5000, y: 5000, w, rot: 0, mount: "shadow" });
const save = (patch: Record<string, unknown> = {}) => ({ showcaseId: "sc1", version: 2, composition: { format: "3x4", nodes: [cardNode("c1")] }, ...patch });

beforeEach(() => {
  vi.resetAllMocks();
  settings = { ...DEFAULTS };
  mocks.user.mockResolvedValue({ id: "player", isGuest: false });
  mocks.rateLimit.mockResolvedValue({ success: true });
  mocks.setting.mockImplementation(async (key: string) => (key in settings ? settings[key] : 6));
  mocks.stats.mockResolvedValue(stats({}));
  mocks.create.mockResolvedValue("new-showcase");
  mocks.update.mockResolvedValue({ slots: [null], version: 1 });
});

describe("création d'une vitrine", () => {
  it("crée une vitrine avec un nom nettoyé", async () => {
    expect(await createShowcaseAction(create({ name: "  Mes   héroïnes \n" }))).toEqual({ ok: true, id: "new-showcase" });
    expect(mocks.create).toHaveBeenCalledWith(expect.anything(), "player", expect.objectContaining({ name: "Mes héroïnes", layout: "GRID_3X2", theme: "none" }), 6);
  });

  it("refuse sans session, un nom trop long ou une disposition inconnue", async () => {
    mocks.user.mockResolvedValueOnce(null);
    expect(await createShowcaseAction(create())).toEqual({ ok: false, error: "NO_SESSION" });
    expect(await createShowcaseAction(create({ name: "x".repeat(33) }))).toEqual({ ok: false, error: "INVALID" });
    expect(await createShowcaseAction(create({ layout: "GRID" }))).toEqual({ ok: false, error: "INVALID" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("Black edition demande une Black Rare", async () => {
    expect(await createShowcaseAction(create({ theme: "black-edition" }))).toEqual({ ok: false, error: "THEME_LOCKED" });
    mocks.stats.mockResolvedValue(stats({ BR: 1 }));
    expect(await createShowcaseAction(create({ theme: "black-edition" }))).toEqual({ ok: true, id: "new-showcase" });
  });

  it("refuse un thème annoncé, même condition remplie", async () => {
    mocks.stats.mockResolvedValue(stats({ VR: 5 }));
    expect(await createShowcaseAction(create({ theme: "eclat" }))).toEqual({ ok: false, error: "THEME_LOCKED" });
  });

  it("remplit avec les meilleures cartes sur la capacité de la disposition", async () => {
    mocks.autofill.mockResolvedValue(["a", "b", null, null, null, null]);
    await createShowcaseAction(create({ autofill: { series: null, minRarity: "MYTHIC" } }));
    expect(mocks.autofill).toHaveBeenCalledWith("player", 6, { series: null, minRarity: "MYTHIC" });
    expect(mocks.create).toHaveBeenCalledWith(expect.anything(), "player", expect.objectContaining({ cards: ["a", "b", null, null, null, null] }), 6);
  });
});

describe("réglages d'une vitrine", () => {
  it("garde un thème déjà posé sans revérifier la condition", async () => {
    mocks.findShowcase.mockResolvedValue({ theme: "black-edition" });
    expect(await updateShowcaseAction({ showcaseId: "sc1", theme: "black-edition", layout: "SOLO" })).toEqual({ ok: true, slots: [null], version: 1 });
    expect(mocks.stats).not.toHaveBeenCalled();
  });

  it("revérifie la condition pour passer à un autre thème", async () => {
    mocks.findShowcase.mockResolvedValue({ theme: "none" });
    expect(await updateShowcaseAction({ showcaseId: "sc1", theme: "black-edition" })).toEqual({ ok: false, error: "THEME_LOCKED" });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("vitrine introuvable pour un autre joueur", async () => {
    mocks.findShowcase.mockResolvedValue(null);
    expect(await updateShowcaseAction({ showcaseId: "sc1", theme: "byobu" })).toEqual({ ok: false, error: "NOT_FOUND" });
  });
});

describe("vitrine libre : création", () => {
  it("un format pour la disposition libre, et pour elle seule", async () => {
    expect(await createShowcaseAction(create({ layout: "FREE" }))).toEqual({ ok: false, error: "INVALID" });
    expect(await createShowcaseAction(create({ format: "3x4" }))).toEqual({ ok: false, error: "INVALID" });
    expect(await createShowcaseAction(create({ layout: "FREE", format: "4x5" }))).toEqual({ ok: false, error: "INVALID" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("refusée quand l'interrupteur est coupé ou le format pas proposé", async () => {
    settings["showcase.free.enabled"] = false;
    expect(await createShowcaseAction(create({ layout: "FREE", format: "3x4" }))).toEqual({ ok: false, error: "FREE_DISABLED" });
    settings["showcase.free.enabled"] = true;
    settings["showcase.free.formats"] = ["3x4"];
    expect(await createShowcaseAction(create({ layout: "FREE", format: "16x9" }))).toEqual({ ok: false, error: "FORMAT_LOCKED" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("remplie jusqu'à compter « pleine » (fullAt), jamais au-delà du plafond de cartes", async () => {
    mocks.autofill.mockResolvedValue(["a", "b", null, null]);
    settings["showcase.free.maxCards"] = 4;
    expect(await createShowcaseAction(create({ layout: "FREE", format: "1x1", autofill: { series: null, minRarity: null } }))).toEqual({ ok: true, id: "new-showcase" });
    expect(mocks.autofill).toHaveBeenCalledWith("player", 4, { series: null, minRarity: null });
    expect(mocks.create).toHaveBeenCalledWith(
      expect.anything(),
      "player",
      expect.objectContaining({ layout: "FREE", format: "1x1", cards: ["a", "b", null, null] }),
      6,
    );
  });
});

describe("vitrine libre : passages et format", () => {
  const composition = { format: "16x9", nodes: [cardNode("petite", 1200), cardNode("grande", 2400)] };

  it("passe une vitrine figée en libre (format proposé), cartes renvoyées par ordre d'importance", async () => {
    mocks.toFree.mockResolvedValue({ version: 3, composition });
    expect(await updateShowcaseAction({ showcaseId: "sc1", layout: "FREE", format: "16x9" })).toEqual({ ok: true, slots: ["grande", "petite"], version: 3 });
    expect(mocks.toFree).toHaveBeenCalledWith(expect.anything(), "player", "sc1", "16x9", { formats: ["3x4", "1x1", "16x9"] });
    expect(await convertShowcaseToFreeAction({ showcaseId: "sc1", format: "16x9" })).toEqual({ ok: true, version: 3, composition });
  });

  it("change le format d'une vitrine libre", async () => {
    mocks.setFormat.mockResolvedValue({ version: 4, composition });
    expect(await updateShowcaseAction({ showcaseId: "sc1", format: "16x9" })).toEqual({ ok: true, slots: ["grande", "petite"], version: 4 });
    expect(await setShowcaseFormatAction({ showcaseId: "sc1", format: "16x9" })).toEqual({ ok: true, version: 4, composition });
    expect(mocks.setFormat).toHaveBeenCalledTimes(2);
  });

  it("interrupteur coupé : ni passage en libre ni changement de format", async () => {
    settings["showcase.free.enabled"] = false;
    expect(await updateShowcaseAction({ showcaseId: "sc1", layout: "FREE", format: "3x4" })).toEqual({ ok: false, error: "FREE_DISABLED" });
    expect(await updateShowcaseAction({ showcaseId: "sc1", format: "3x4" })).toEqual({ ok: false, error: "FREE_DISABLED" });
    expect(await convertShowcaseToFreeAction({ showcaseId: "sc1", format: "3x4" })).toEqual({ ok: false, error: "FREE_DISABLED" });
    expect(await setShowcaseFormatAction({ showcaseId: "sc1", format: "3x4" })).toEqual({ ok: false, error: "FREE_DISABLED" });
    expect(mocks.toFree).not.toHaveBeenCalled();
    expect(mocks.setFormat).not.toHaveBeenCalled();
  });

  it("repasse à une disposition figée avec confirmation, même interrupteur coupé (rien ne reste coincé)", async () => {
    settings["showcase.free.enabled"] = false;
    mocks.toFixed.mockResolvedValue({ slots: ["grande", "petite", null, null, null, null], version: 5 });
    expect(await updateShowcaseAction({ showcaseId: "sc1", layout: "GRID_3X2", confirm: true })).toEqual({
      ok: true,
      slots: ["grande", "petite", null, null, null, null],
      version: 5,
    });
    expect(mocks.toFixed).toHaveBeenCalledWith(expect.anything(), "player", "sc1", { layout: "GRID_3X2", confirm: true });
  });

  it("sans confirmation, une vitrine libre refuse une disposition figée (CONFIRM)", async () => {
    mocks.update.mockRejectedValue(new ShowcaseError("CONFIRM"));
    expect(await updateShowcaseAction({ showcaseId: "sc1", layout: "GRID_3X2" })).toEqual({ ok: false, error: "CONFIRM" });
  });

  it("un passage s'envoie seul et la confirmation ne vaut que vers une disposition figée", async () => {
    for (const input of [
      { showcaseId: "sc1", layout: "FREE" },
      { showcaseId: "sc1", layout: "SOLO", format: "3x4" },
      { showcaseId: "sc1", layout: "FREE", format: "3x4", confirm: true },
      { showcaseId: "sc1", confirm: true },
      { showcaseId: "sc1", layout: "SOLO", confirm: true, name: "Solo" },
      { showcaseId: "sc1", format: "3x4", theme: "gold" },
      { showcaseId: "sc1", layout: "SOLO", confirm: false },
    ]) {
      expect(await updateShowcaseAction(input)).toEqual({ ok: false, error: "INVALID" });
    }
    expect(mocks.toFree).not.toHaveBeenCalled();
    expect(mocks.toFixed).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe("vitrine libre : enregistrement d'une composition", () => {
  it("session, entrée stricte, puis sa propre limite de 12 par minute", async () => {
    mocks.save.mockResolvedValue({ version: 3, composition: { format: "3x4", nodes: [cardNode("c1")] } });
    expect(await saveShowcaseCompositionAction(save())).toEqual({ ok: true, version: 3, composition: { format: "3x4", nodes: [cardNode("c1")] } });
    expect(mocks.rateLimit).toHaveBeenCalledWith("showcase-compose:player", { limit: 12, windowSeconds: 60 });

    mocks.user.mockResolvedValueOnce(null);
    expect(await saveShowcaseCompositionAction(save())).toEqual({ ok: false, error: "NO_SESSION" });
    expect(await saveShowcaseCompositionAction(save({ composition: { format: "3x4", nodes: [{ ...cardNode("c1"), z: 3 }] } }))).toEqual({ ok: false, error: "INVALID" });
    expect(await saveShowcaseCompositionAction({ ...save(), userId: "autre" })).toEqual({ ok: false, error: "INVALID" });
    mocks.rateLimit.mockResolvedValueOnce({ success: false });
    expect(await saveShowcaseCompositionAction(save())).toEqual({ ok: false, error: "RATE_LIMITED" });
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it("refusée quand l'interrupteur est coupé", async () => {
    settings["showcase.free.enabled"] = false;
    expect(await saveShowcaseCompositionAction(save())).toEqual({ ok: false, error: "FREE_DISABLED" });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("transmet les règles du moment ; étiquettes réservées aux comptes inscrits si l'admin le veut", async () => {
    mocks.save.mockResolvedValue({ version: 3, composition: { format: "3x4", nodes: [] } });
    const rules = (allowed: boolean) =>
      expect.objectContaining({
        formats: ["3x4", "1x1", "16x9"],
        maxCards: 20,
        maxOrnaments: 24,
        blockedWords: ["vilain"],
        text: { enabled: true, maxLength: 32, allowed },
      });
    await saveShowcaseCompositionAction(save());
    expect(mocks.save).toHaveBeenLastCalledWith(expect.anything(), "player", save(), rules(true));
    mocks.user.mockResolvedValue({ id: "player", isGuest: true });
    await saveShowcaseCompositionAction(save());
    expect(mocks.save).toHaveBeenLastCalledWith(expect.anything(), "player", save(), rules(false));
    settings["showcase.free.text.registeredOnly"] = false;
    await saveShowcaseCompositionAction(save());
    expect(mocks.save).toHaveBeenLastCalledWith(expect.anything(), "player", save(), rules(true));
  });

  it("refus précisés : version en base, cartes manquantes, nœud fautif", async () => {
    mocks.save.mockRejectedValueOnce(new ShowcaseError("STALE", { version: 7 }));
    expect(await saveShowcaseCompositionAction(save())).toEqual({ ok: false, error: "STALE", version: 7 });
    mocks.save.mockRejectedValueOnce(new ShowcaseError("NOT_OWNED", { missing: ["c1"] }));
    expect(await saveShowcaseCompositionAction(save())).toEqual({ ok: false, error: "NOT_OWNED", missing: ["c1"] });
    mocks.save.mockRejectedValueOnce(new ShowcaseError("TEXT_BLOCKED", { index: 1 }));
    expect(await saveShowcaseCompositionAction(save())).toEqual({ ok: false, error: "TEXT_BLOCKED", index: 1 });
    mocks.save.mockRejectedValueOnce(new ShowcaseError("BANNED"));
    expect(await saveShowcaseCompositionAction(save())).toEqual({ ok: false, error: "UNAVAILABLE" });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.save.mockRejectedValueOnce(new Error("base indisponible"));
    expect(await saveShowcaseCompositionAction(save())).toEqual({ ok: false, error: "UNAVAILABLE" });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("vitrine libre : cartes", () => {
  it("ajout refusé dans une vitrine libre quand l'interrupteur est coupé", async () => {
    settings["showcase.free.enabled"] = false;
    mocks.findShowcase.mockResolvedValue({ layout: "FREE" });
    expect(await addShowcaseCardsAction({ showcaseId: "sc1", cardIds: ["a"] })).toEqual({ ok: false, error: "FREE_DISABLED" });
    expect(mocks.add).not.toHaveBeenCalled();
    // Une vitrine figée, elle, reste ouverte
    mocks.findShowcase.mockResolvedValue({ layout: "GRID_3X2" });
    mocks.add.mockResolvedValue({ slots: ["a", null, null, null, null, null], version: 1 });
    expect(await addShowcaseCardsAction({ showcaseId: "sc1", cardIds: ["a"] })).toEqual({ ok: true, slots: ["a", null, null, null, null, null], version: 1 });
  });

  it("« Remplir » une vitrine libre : jusqu'à fullAt cartes, placées par le serveur, contenu complet renvoyé", async () => {
    mocks.findShowcase.mockResolvedValue({ layout: "FREE", items: [{ userCard: { cardId: "a" } }] });
    mocks.autofill.mockResolvedValue(["a", "b", "c", "d", "e", "f", "g"]);
    const content = { kind: "free", format: "3x4", version: 4, cards: [], ornaments: [] };
    mocks.content.mockResolvedValue(content);
    const res = await fillShowcaseAction({ showcaseId: "sc1", minRarity: null });
    expect(mocks.autofill).toHaveBeenCalledWith("player", 7, { series: null, minRarity: null });
    expect(mocks.add).toHaveBeenCalledWith(expect.anything(), "player", "sc1", ["b", "c", "d", "e", "f"], 20);
    expect(res).toEqual({ ok: true, added: 5, cards: [], content });
  });

  it("fiche d'une carte : plafond d'une vitrine libre (jamais sous son contenu), verrouillée interrupteur coupé", async () => {
    settings["showcase.free.enabled"] = false;
    settings["showcase.free.maxCards"] = 10;
    mocks.list.mockResolvedValue([
      { id: "fixe", name: null, layout: "GRID_3X2", count: 2 },
      { id: "libre", name: "Collage", layout: "FREE", count: 3 },
      { id: "ancienne", name: null, layout: "FREE", count: 14 },
    ]);
    mocks.findItems.mockResolvedValue([{ showcaseId: "libre" }]);
    expect(await showcasesForCardAction({ cardId: "a" })).toEqual({
      ok: true,
      showcases: [
        { id: "fixe", name: null, count: 2, capacity: 6, hasCard: false, locked: false },
        { id: "libre", name: "Collage", count: 3, capacity: 10, hasCard: true, locked: true },
        { id: "ancienne", name: null, count: 14, capacity: 14, hasCard: false, locked: true },
      ],
    });
  });
});
