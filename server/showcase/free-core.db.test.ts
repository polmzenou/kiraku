import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { parseEntryComposition, parseEntryCards } from "@/lib/event/showcase";
import { maxCardWidth } from "@/lib/showcase/free/formats";
import { fromRows, importanceOrder, isOrnament, type Composition } from "@/lib/showcase/free/model";
import { ornamentsDefault } from "@/lib/showcase/free/ornaments";
import type { CompositionInput, CompositionLimits } from "@/lib/showcase/free/schema";
import { SETTING_DEFAULTS } from "@/lib/settings/defaults";
import { THEMES_DEFAULT } from "@/lib/showcase/themes";
import { createPgAdapter } from "@/server/pg-adapter";
import { getAchievementStatsWith } from "../achievements/stats-core";
import { enterShowcaseEventWith } from "../event/showcase-core";
import { createAuctionWith } from "../market/auction-core";
import { readWrappedWith } from "../wrapped/read";
import {
  addShowcaseCardsWith,
  createShowcaseWith,
  removeShowcaseCardWith,
  setShowcaseCardsWith,
  ShowcaseError,
  updateShowcaseWith,
  type ShowcaseErrorCode,
  type ShowcaseErrorDetail,
} from "./core";
import { convertToFixedWith, convertToFreeWith, saveCompositionWith, setFormatWith } from "./free-core";

// Vitrine libre sur une vraie base (base de test isolée, migration 20261201120000_vitrines_libres appliquée) : sauté
// sans DATABASE_URL_TEST.
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/showcase/free-core.db.test.ts
// Crée sa série, ses cartes et des joueurs jetables, puis supprime uniquement ce qu'il a créé.

const url = process.env.DATABASE_URL_TEST;

type Node = CompositionInput["nodes"][number];

const LIMITS: CompositionLimits = {
  formats: ["3x4", "1x1", "16x9"],
  maxCards: 20,
  maxOrnaments: 24,
  text: { enabled: true, maxLength: 32, allowed: true },
  blockedWords: [],
  ornaments: ornamentsDefault(),
};
const FORMATS = { formats: LIMITS.formats };

const card = (cardId: string, x: number, y: number, w: number, rot = 0, mount = "shadow"): Node => ({ kind: "card", cardId, x, y, w, rot, mount });
const label = (text: string, over: Partial<Extract<Node, { kind: "ornament" }>> = {}): Node => ({
  kind: "ornament",
  ornament: "TEXT",
  style: "text-dela-shu",
  text,
  x: 5000,
  y: 900,
  w: 4200,
  rot: 0,
  flip: false,
  ...over,
});
const ribbon = (over: Partial<Extract<Node, { kind: "ornament" }>> = {}): Node => ({
  kind: "ornament",
  ornament: "WASHI",
  style: "washi-asanoha",
  x: 3000,
  y: 2000,
  w: 2400,
  rot: -6,
  flip: false,
  ...over,
});

/** Nœuds d'une composition renvoyée, prêts à renvoyer au serveur (ids des ornements gardés). */
const nodesOf = (comp: Composition): Node[] => comp.nodes.map((n) => ({ ...n }));

describe.skipIf(!url)("vitrine libre (base réelle)", () => {
  const prisma = new PrismaClient({ adapter: createPgAdapter(url!) });
  const tag = randomBytes(4).toString("hex");
  const edition = `test-${tag}`;
  const seriesId = `test-series-${tag}`;
  const cards = Array.from({ length: 8 }, (_, i) => `test-card-${tag}-${i}`);
  const users: string[] = [];

  async function player() {
    const user = await prisma.user.create({ data: { username: `test-${randomBytes(4).toString("hex")}`, isGuest: false }, select: { id: true } });
    users.push(user.id);
    return user.id;
  }

  async function give(userId: string, ...cardIds: string[]) {
    for (const cardId of cardIds) await prisma.userCard.create({ data: { ownerId: userId, cardId }, select: { id: true } });
  }

  async function failure(run: Promise<unknown>): Promise<{ code: ShowcaseErrorCode; detail: ShowcaseErrorDetail } | null> {
    try {
      await run;
      return null;
    } catch (e) {
      if (e instanceof ShowcaseError) return { code: e.code, detail: e.detail };
      throw e;
    }
  }
  const code = async (run: Promise<unknown>) => (await failure(run))?.code ?? null;

  const showcaseRow = (id: string) => prisma.showcase.findUniqueOrThrow({ where: { id }, select: { layout: true, format: true, version: true, theme: true } });
  const items = (showcaseId: string) =>
    prisma.showcaseItem.findMany({
      where: { showcaseId },
      orderBy: { position: "asc" },
      select: { position: true, x: true, y: true, w: true, rot: true, z: true, mount: true, userCard: { select: { cardId: true } } },
    });
  const ornaments = (showcaseId: string) =>
    prisma.showcaseOrnament.findMany({ where: { showcaseId }, orderBy: { z: "asc" }, select: { id: true, kind: true, text: true, x: true, z: true, createdAt: true, textAt: true } });

  /** Vitrine libre vide du joueur. */
  const emptyFree = (userId: string, format: "3x4" | "1x1" | "16x9" = "3x4", theme: "none" | "ema" = "none") =>
    createShowcaseWith(prisma, userId, { name: null, layout: "FREE", format, theme }, 6);

  const save = (userId: string, showcaseId: string, version: number, nodes: Node[], over: Partial<CompositionLimits> = {}, now = new Date(), format = "3x4") =>
    saveCompositionWith(prisma, userId, { showcaseId, version, composition: { format, nodes } }, { ...LIMITS, ...over }, now);

  beforeAll(async () => {
    await prisma.series.create({ data: { id: seriesId, type: "ANIME", titleRomaji: "Vitrines libres" } });
    await prisma.card.createMany({
      data: cards.map((id, i) => ({ id, name: `Carte ${i}`, imageUrl: "", favorites: 0, power: 10, ki: 10, seriesId, searchText: `carte ${i}`, rarity: "COMMON" })),
    });
  }, 30_000);

  afterAll(async () => {
    await prisma.$transaction([
      prisma.showcaseEventEntry.deleteMany({ where: { edition } }),
      prisma.auction.deleteMany({ where: { sellerId: { in: users } } }),
      prisma.showcase.deleteMany({ where: { userId: { in: users } } }),
      prisma.userCard.deleteMany({ where: { ownerId: { in: users } } }),
      prisma.user.deleteMany({ where: { id: { in: users } } }),
      prisma.card.deleteMany({ where: { id: { in: cards } } }),
      prisma.series.deleteMany({ where: { id: seriesId } }),
    ]);
    await prisma.$disconnect();
  }, 30_000);

  it("crée une vitrine libre remplie : cartes placées, sans monture même sur un décor habillé, positions par importance", async () => {
    const a = await player();
    await give(a, cards[0], cards[1], cards[2], cards[3]);
    const id = await createShowcaseWith(prisma, a, { name: null, layout: "FREE", format: "3x4", theme: "ema", cards: [cards[0], null, cards[1], cards[2], cards[3]] }, 6);
    expect(await showcaseRow(id)).toEqual({ layout: "FREE", format: "3x4", version: 0, theme: "ema" });
    const rows = await items(id);
    expect(rows).toHaveLength(4);
    for (const r of rows) {
      expect(r.x).not.toBeNull();
      expect(r.mount).toBe("shadow");
    }
    expect(new Set(rows.map((r) => r.z)).size).toBe(4);
    const ranked = importanceOrder(rows.map((r) => ({ cardId: r.userCard.cardId, x: r.x!, y: r.y!, w: r.w! })));
    expect(rows.map((r) => r.userCard.cardId)).toEqual(ranked.map((r) => r.cardId));
    // Un format pour la libre, et pour elle seule
    expect(await code(createShowcaseWith(prisma, a, { name: null, layout: "FREE", theme: "none" }, 6))).toBe("INVALID");
    expect(await code(createShowcaseWith(prisma, a, { name: null, layout: "SOLO", format: "3x4", theme: "none" }, 6))).toBe("INVALID");
  }, 60_000);

  it("enregistre une composition : version relevée, ornements aux ids stables, étiquettes datées quand elles changent", async () => {
    const a = await player();
    await give(a, cards[0], cards[1]);
    const id = await emptyFree(a);
    const t1 = new Date("2026-12-01T10:00:00Z");
    const first = await save(a, id, 0, [ribbon(), card(cards[1], 7000, 7000, 2000), card(cards[0], 3000, 4000, 3000, 6, "gold-leaf"), label("  Mes   reines ")], {}, t1);
    expect(first.version).toBe(1);
    expect(first.composition.nodes.map((n) => (n.kind === "card" ? n.cardId : n.ornament))).toEqual(["WASHI", cards[1], cards[0], "TEXT"]);
    const rows = await items(id);
    // Position : la plus grande d'abord ; z : l'ordre des plans, partagé avec les ornements
    expect(rows.map((r) => [r.userCard.cardId, r.position, r.z, r.mount, r.rot])).toEqual([
      [cards[0], 1, 3, "gold-leaf", 6],
      [cards[1], 2, 2, "shadow", 0],
    ]);
    const before = await ornaments(id);
    expect(before.map((o) => [o.kind, o.z, o.text])).toEqual([
      ["WASHI", 1, null],
      ["TEXT", 4, "Mes reines"],
    ]);
    expect(before[1].textAt).toEqual(t1);
    expect(before[0].textAt).toBeNull();

    // Même composition renvoyée, ruban déplacé : mêmes ids, création et date du texte gardées
    const moved = nodesOf(first.composition).map((n) => (n.kind === "ornament" && n.ornament === "WASHI" ? { ...n, x: 6000 } : n));
    const second = await save(a, id, 1, moved, {}, new Date("2026-12-02T10:00:00Z"));
    expect(second.version).toBe(2);
    const kept = await ornaments(id);
    expect(kept.map((o) => o.id)).toEqual(before.map((o) => o.id));
    expect(kept.map((o) => o.createdAt)).toEqual(before.map((o) => o.createdAt));
    expect(kept[0].x).toBe(6000);
    expect(kept[1].textAt).toEqual(t1);

    // Étiquette modifiée : même id, datée de nouveau (liste de modération)
    const t3 = new Date("2026-12-03T10:00:00Z");
    const renamed = nodesOf(second.composition).map((n) => (n.kind === "ornament" && n.ornament === "TEXT" ? { ...n, text: "Mes rois" } : n));
    expect((await save(a, id, 2, renamed, {}, t3)).version).toBe(3);
    const after = await ornaments(id);
    expect(after[1]).toMatchObject({ id: before[1].id, text: "Mes rois", textAt: t3 });

    // Un ornement retiré disparaît, un id inconnu crée un nouvel ornement
    const third = await save(a, id, 3, [card(cards[0], 3000, 4000, 3000), label("Neuf", { id: "inconnu" })]);
    const last = await ornaments(id);
    expect(last).toHaveLength(1);
    expect(last[0].id).not.toBe("inconnu");
    expect(third.composition.nodes.filter(isOrnament)[0].id).toBe(last[0].id);
    expect(await items(id)).toHaveLength(1);
  }, 60_000);

  it("STALE : une version périmée est refusée avec la version en base, rien n'est écrit", async () => {
    const a = await player();
    await give(a, cards[0]);
    const id = await emptyFree(a);
    await save(a, id, 0, [card(cards[0], 5000, 5000, 2600)]);
    expect(await failure(save(a, id, 0, []))).toEqual({ code: "STALE", detail: { version: 1 } });
    expect(await items(id)).toHaveLength(1);
    expect((await showcaseRow(id)).version).toBe(1);
  }, 60_000);

  it("NOT_OWNED : les cartes que le joueur n'a plus sont listées, rien n'est écrit", async () => {
    const a = await player();
    await give(a, cards[0]);
    const id = await emptyFree(a);
    const res = await failure(save(a, id, 0, [card(cards[0], 3000, 5000, 2600), card(cards[4], 7000, 5000, 2600), card(cards[5], 5000, 8000, 2000)]));
    expect(res?.code).toBe("NOT_OWNED");
    expect([...(res?.detail.missing ?? [])].sort()).toEqual([cards[4], cards[5]].sort());
    expect(await items(id)).toHaveLength(0);
    expect((await showcaseRow(id)).version).toBe(0);
  }, 60_000);

  it("limites : réglages du moment, mais ce qu'une vitrine a déjà reste permis", async () => {
    const a = await player();
    await give(a, cards[0], cards[1], cards[2], cards[3]);
    const id = await emptyFree(a);
    const three = [card(cards[0], 2000, 2000, 2000), card(cards[1], 5000, 5000, 2000), card(cards[2], 8000, 8000, 2000)];
    expect(await code(save(a, id, 0, three, { maxCards: 2 }))).toBe("FULL");
    expect(await code(save(a, id, 0, [label("Salut")], { maxOrnaments: 0 }))).toBe("ORNAMENT_LIMIT");
    expect(await code(save(a, id, 0, [label("Salut")], { text: { enabled: true, maxLength: 32, allowed: false } }))).toBe("TEXT_GUEST");
    expect(await code(save(a, id, 0, [label("Salut")], { text: { enabled: false, maxLength: 32, allowed: true } }))).toBe("TEXT_DISABLED");
    expect(await code(save(a, id, 0, [label("Salut")], { blockedWords: ["salut"] }))).toBe("TEXT_BLOCKED");
    expect(await code(save(a, id, 0, [label("Salut ☺")]))).toBe("TEXT_INVALID");
    const w = await save(a, id, 0, [...three, label("Salut")]);
    // L'admin resserre : 3 cartes, une étiquette et le format 3x4 restent acquis, pas un de plus
    const tight = { maxCards: 2, maxOrnaments: 0, formats: ["1x1"], text: { enabled: false, maxLength: 32, allowed: false } };
    const nodes = nodesOf(w.composition);
    expect((await save(a, id, 1, nodes, tight)).version).toBe(2);
    expect(await code(save(a, id, 2, [...nodes, card(cards[3], 5000, 1500, 1500)], tight))).toBe("FULL");
    expect(await code(save(a, id, 2, [...nodes, ribbon()], tight))).toBe("ORNAMENT_LIMIT");
    expect(await code(save(a, id, 2, nodes, tight, new Date(), "16x9"))).toBe("FORMAT_LOCKED");
  }, 60_000);

  it("ajout et retrait en libre : au-dessus des autres, FULL au plafond, retrait sans rien déplacer", async () => {
    const a = await player();
    await give(a, cards[0], cards[1], cards[2], cards[3]);
    const id = await emptyFree(a, "3x4", "ema");
    await save(a, id, 0, [card(cards[0], 3000, 3000, 2600), label("Haut"), card(cards[1], 7000, 7000, 2600)]);
    const added = await addShowcaseCardsWith(prisma, a, id, [cards[2]], 3);
    expect(added.version).toBe(2);
    expect(added.slots).toHaveLength(3);
    const rows = await items(id);
    const fresh = rows.find((r) => r.userCard.cardId === cards[2])!;
    expect(fresh.z).toBe(4);
    expect(fresh.mount).toBe("shadow");
    expect(rows.find((r) => r.userCard.cardId === cards[0])).toMatchObject({ x: 3000, y: 3000, w: 2600, z: 1 });
    // Déjà là : rien n'est écrit ; au-delà du plafond : FULL
    expect((await addShowcaseCardsWith(prisma, a, id, [cards[2]], 3)).version).toBe(2);
    expect(await code(addShowcaseCardsWith(prisma, a, id, [cards[3]], 3))).toBe("FULL");
    // Pas de cases à remplacer en libre
    expect(await code(setShowcaseCardsWith(prisma, a, id, [cards[0]]))).toBe("INVALID");
    const removed = await removeShowcaseCardWith(prisma, a, id, cards[0]);
    expect(removed.version).toBe(3);
    const rest = await items(id);
    expect(rest.map((r) => r.userCard.cardId).sort()).toEqual([cards[1], cards[2]].sort());
    expect(rest.find((r) => r.userCard.cardId === cards[1])).toMatchObject({ x: 7000, y: 7000, w: 2600 });
    expect(await ornaments(id)).toHaveLength(1);
  }, 60_000);

  it("figée → libre : place de chaque case, sans monture ; le déclencheur refuse une carte sans géométrie", async () => {
    const a = await player();
    await give(a, cards[0], cards[1], cards[2], cards[3]);
    const id = await createShowcaseWith(prisma, a, { name: null, layout: "TRIO", theme: "tokonoma", cards: [cards[0], cards[1], cards[2]] }, 6);
    expect(await code(convertToFreeWith(prisma, a, id, "16x9", { formats: ["3x4"] }))).toBe("FORMAT_LOCKED");
    const w = await convertToFreeWith(prisma, a, id, "1x1", FORMATS);
    expect(w.version).toBe(1);
    expect(await showcaseRow(id)).toMatchObject({ layout: "FREE", format: "1x1" });
    const rows = await items(id);
    // La vedette (case 1) reste la plus grande ; aucune monture ajoutée d'office, même sur l'Alcôve
    expect(rows.map((r) => [r.userCard.cardId, r.position, r.mount])).toEqual([
      [cards[0], 1, "shadow"],
      [cards[1], 2, "shadow"],
      [cards[2], 3, "shadow"],
    ]);
    expect(rows.every((r) => r.x !== null && r.w! <= maxCardWidth("1x1"))).toBe(true);
    // Filet de la migration : une carte sans géométrie dans une vitrine libre est refusée
    const copy = await prisma.userCard.findFirstOrThrow({ where: { ownerId: a, cardId: cards[3] }, select: { id: true } });
    await expect(prisma.showcaseItem.create({ data: { showcaseId: id, position: 9, userCardId: copy.id } })).rejects.toThrow();
    // Disposition figée sans confirmation : refusée
    expect(await code(updateShowcaseWith(prisma, a, id, { layout: "SOLO" }))).toBe("CONFIRM");
    // Déjà libre : la conversion change seulement le format
    const refit = await convertToFreeWith(prisma, a, id, "16x9", FORMATS);
    expect(refit.composition.format).toBe("16x9");
  }, 60_000);

  it("libre → figée : confirmée, composition effacée, la plus grande en vedette, cartes ramenées à la capacité", async () => {
    const a = await player();
    await give(a, cards[0], cards[1], cards[2]);
    const id = await emptyFree(a);
    await save(a, id, 0, [card(cards[0], 2500, 2500, 1500), card(cards[1], 5000, 6000, 3500), card(cards[2], 7500, 2500, 2000), ribbon(), label("Fin")]);
    expect(await code(convertToFixedWith(prisma, a, id, { layout: "DUO", confirm: false }))).toBe("CONFIRM");
    const w = await convertToFixedWith(prisma, a, id, { layout: "DUO", confirm: true });
    expect(w).toEqual({ slots: [cards[1], cards[2]], version: 2 });
    expect(await showcaseRow(id)).toMatchObject({ layout: "DUO", format: null });
    expect(await ornaments(id)).toHaveLength(0);
    expect((await items(id)).map((r) => [r.userCard.cardId, r.position, r.x, r.mount])).toEqual([
      [cards[1], 1, null, null],
      [cards[2], 2, null, null],
    ]);
    // Une vitrine figée accepte de nouveau ses cases
    expect((await setShowcaseCardsWith(prisma, a, id, [cards[0], cards[1]])).slots).toEqual([cards[0], cards[1]]);
  }, 60_000);

  it("changement de format : composition réajustée dans la nouvelle toile, ornements gardés", async () => {
    const a = await player();
    await give(a, cards[0], cards[1]);
    const id = await emptyFree(a);
    const first = await save(a, id, 0, [card(cards[0], 3000, 3000, 4000), card(cards[1], 7000, 7000, 4000), ribbon()]);
    const ribbonId = first.composition.nodes.filter(isOrnament)[0].id;
    const w = await setFormatWith(prisma, a, id, "16x9", FORMATS);
    expect(w.version).toBe(2);
    expect(w.composition.format).toBe("16x9");
    expect(w.composition.nodes.filter(isOrnament)[0].id).toBe(ribbonId);
    expect((await items(id)).every((r) => r.w! <= maxCardWidth("16x9"))).toBe(true);
    expect(await showcaseRow(id)).toMatchObject({ format: "16x9" });
    // Même format : rien n'est écrit ; format fermé : refusé ; vitrine figée : pas de format
    expect((await setFormatWith(prisma, a, id, "16x9", FORMATS)).version).toBe(2);
    expect(await code(setFormatWith(prisma, a, id, "1x1", { formats: ["3x4"] }))).toBe("FORMAT_LOCKED");
    const fixed = await createShowcaseWith(prisma, a, { name: null, layout: "SOLO", theme: "none" }, 6);
    expect(await code(setFormatWith(prisma, a, fixed, "1x1", FORMATS))).toBe("INVALID");
  }, 60_000);

  it("une carte partie au Marché quitte la composition sans rien déplacer ; le Wrapped prend la plus grande qui reste", async () => {
    const a = await player();
    await give(a, cards[0], cards[1], cards[2]);
    const id = await emptyFree(a);
    const w = await save(a, id, 0, [card(cards[0], 2500, 3000, 2000), card(cards[1], 5000, 5000, 3600), card(cards[2], 7500, 7000, 2400)]);
    const year = { start: new Date("2026-01-01T00:00:00Z"), end: new Date("2027-01-01T00:00:00Z") };
    expect((await readWrappedWith(prisma, a, year.start, year.end)).showcaseCardId).toBe(cards[1]);

    const rules = {
      enabled: true,
      feeBp: 500,
      minIncrementBp: 500,
      antiSnipeSeconds: 0,
      extendSeconds: 0,
      durationsHours: [24],
      maxActivePerSeller: 10,
      minAccountAgeHours: 0,
      minStartPrice: 1,
      maxPrice: SETTING_DEFAULTS["market.maxPrice"],
      maxPriceByRarity: {},
    };
    await createAuctionWith(prisma, { sellerId: a, cardId: cards[1], startPrice: 10, buyoutPrice: null, durationHours: 24, now: new Date(), rules });
    const rows = await items(id);
    expect(rows.map((r) => [r.userCard.cardId, r.position, r.x, r.y, r.w])).toEqual([
      [cards[2], 2, 7500, 7000, 2400],
      [cards[0], 3, 2500, 3000, 2000],
    ]);
    expect((await readWrappedWith(prisma, a, year.start, year.end)).showcaseCardId).toBe(cards[2]);
    // Le compositeur qui renverrait la carte vendue est refusé, avec la carte manquante
    expect(await failure(save(a, id, w.version, nodesOf(w.composition)))).toEqual({ code: "NOT_OWNED", detail: { missing: [cards[1]] } });
    // Sans elle, l'enregistrement passe et les positions se recalculent sans trou
    await save(a, id, w.version, nodesOf(w.composition).filter((n) => n.kind !== "card" || n.cardId !== cards[1]));
    expect((await items(id)).map((r) => [r.userCard.cardId, r.position])).toEqual([
      [cards[2], 1],
      [cards[0], 2],
    ]);
  }, 60_000);

  it("event : la photo d'une vitrine libre garde ses cartes par importance et sa composition", async () => {
    const a = await player();
    await give(a, cards[0], cards[1], cards[2]);
    const id = await emptyFree(a, "1x1");
    await save(a, id, 0, [card(cards[0], 2500, 2500, 1800), label("Trio"), card(cards[1], 5000, 6000, 3000), card(cards[2], 7500, 2500, 2200)], {}, new Date(), "1x1");
    const { id: entryId } = await enterShowcaseEventWith(prisma, { userId: a, showcaseId: id, edition, minCards: 3, themes: THEMES_DEFAULT });
    const entry = await prisma.showcaseEventEntry.findUniqueOrThrow({ where: { id: entryId }, select: { layout: true, cards: true, composition: true } });
    expect(entry.layout).toBe("FREE");
    expect(parseEntryCards(entry.cards)).toEqual([
      { position: 1, cardId: cards[1] },
      { position: 2, cardId: cards[2] },
      { position: 3, cardId: cards[0] },
    ]);
    const stored = fromRows(
      "1x1",
      (await items(id)).map((r) => ({ ...r, cardId: r.userCard.cardId })),
      await prisma.showcaseOrnament.findMany({ where: { showcaseId: id } }),
    ).composition;
    expect(parseEntryComposition(entry.composition)).toEqual({ composition: stored, error: null });
  }, 60_000);

  it("succès SHOWCASES_FULL : une vitrine libre compte pleine à showcase.free.fullAt cartes", async () => {
    const a = await player();
    await give(a, cards[0], cards[1], cards[2]);
    const free = await emptyFree(a);
    await save(a, free, 0, [card(cards[0], 2500, 3000, 2000), card(cards[1], 5000, 5000, 2000), card(cards[2], 7500, 7000, 2000)]);
    await createShowcaseWith(prisma, a, { name: null, layout: "DUO", theme: "none", cards: [cards[0], cards[1]] }, 6);
    const full = async (freeFullAt: number) =>
      (
        await getAchievementStatsWith(prisma, a, new Set(["SHOWCASES_FULL"]), {
          timeZone: "Europe/Paris",
          now: new Date(),
          loadProfile: async () => {
            throw new Error("inutile ici");
          },
          freeFullAt,
        })
      ).values.get("SHOWCASES_FULL");
    expect(await full(3)).toBe(2);
    expect(await full(4)).toBe(1);
  }, 60_000);
});
