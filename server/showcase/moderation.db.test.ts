import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { parseEntryComposition } from "@/lib/event/showcase";
import { isOrnament, type Composition } from "@/lib/showcase/free/model";
import { ornamentsDefault } from "@/lib/showcase/free/ornaments";
import type { CompositionInput, CompositionLimits } from "@/lib/showcase/free/schema";
import { THEMES_DEFAULT } from "@/lib/showcase/themes";
import { createPgAdapter } from "@/server/pg-adapter";
import { enterShowcaseEventWith } from "../event/showcase-core";
import { createShowcaseWith, ShowcaseError } from "./core";
import { saveCompositionWith } from "./free-core";
import { listShowcaseTextsWith, removeShowcaseTextWith, ShowcaseModerationError } from "./moderation";

// Modération des étiquettes des vitrines libres sur une vraie base (base de test isolée, migration
// 20261201120000_vitrines_libres appliquée) : sauté sans DATABASE_URL_TEST.
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/showcase/moderation.db.test.ts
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

const card = (cardId: string, x: number, y: number, w: number): Node => ({ kind: "card", cardId, x, y, w, rot: 0, mount: "shadow" });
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
const seal = (): Node => ({ kind: "ornament", ornament: "SEAL", style: "seal-maru-shu", text: "愛", x: 2000, y: 2000, w: 1100, rot: 0, flip: false });

/** Nœuds d'une composition renvoyée, prêts à renvoyer au serveur (ids des ornements gardés). */
const nodesOf = (comp: Composition): Node[] => comp.nodes.map((n) => ({ ...n }));

// Dates loin dans le futur : ces étiquettes passent devant celles des autres tests dans la liste
const at = (day: number) => new Date(Date.UTC(2099, 0, day, 12));

describe.skipIf(!url)("modération des étiquettes (base réelle)", () => {
  const prisma = new PrismaClient({ adapter: createPgAdapter(url!) });
  const tag = randomBytes(4).toString("hex");
  const edition = `test-${tag}`;
  const seriesId = `test-series-${tag}`;
  const cards = Array.from({ length: 4 }, (_, i) => `test-card-${tag}-${i}`);
  const users: string[] = [];

  async function player() {
    const user = await prisma.user.create({ data: { username: `test-${randomBytes(4).toString("hex")}`, isGuest: false }, select: { id: true } });
    users.push(user.id);
    return user.id;
  }

  async function give(userId: string, ...cardIds: string[]) {
    for (const cardId of cardIds) await prisma.userCard.create({ data: { ownerId: userId, cardId }, select: { id: true } });
  }

  async function failure(run: Promise<unknown>): Promise<string | null> {
    try {
      await run;
      return null;
    } catch (e) {
      if (e instanceof ShowcaseModerationError || e instanceof ShowcaseError) return e.code;
      throw e;
    }
  }

  const emptyFree = (userId: string) => createShowcaseWith(prisma, userId, { name: null, layout: "FREE", format: "3x4", theme: "none" }, 6);
  const save = (userId: string, showcaseId: string, version: number, nodes: Node[], over: Partial<CompositionLimits> = {}, now = new Date()) =>
    saveCompositionWith(prisma, userId, { showcaseId, version, composition: { format: "3x4", nodes } }, { ...LIMITS, ...over }, now);
  const version = async (id: string) => (await prisma.showcase.findUniqueOrThrow({ where: { id }, select: { version: true } })).version;
  const labels = (showcaseId: string) => prisma.showcaseOrnament.findMany({ where: { showcaseId, kind: "TEXT" }, select: { id: true, text: true, textAt: true } });

  beforeAll(async () => {
    await prisma.series.create({ data: { id: seriesId, type: "ANIME", titleRomaji: "Modération des vitrines" } });
    await prisma.card.createMany({
      data: cards.map((id, i) => ({ id, name: `Carte ${i}`, imageUrl: "", favorites: 0, power: 10, ki: 10, seriesId, searchText: `carte ${i}`, rarity: "COMMON" })),
    });
  }, 30_000);

  afterAll(async () => {
    await prisma.$transaction([
      prisma.adminLog.deleteMany({ where: { adminId: { in: users } } }),
      prisma.showcaseEventEntry.deleteMany({ where: { edition } }),
      prisma.showcase.deleteMany({ where: { userId: { in: users } } }),
      prisma.userCard.deleteMany({ where: { ownerId: { in: users } } }),
      prisma.user.deleteMany({ where: { id: { in: users } } }),
      prisma.card.deleteMany({ where: { id: { in: cards } } }),
      prisma.series.deleteMany({ where: { id: seriesId } }),
    ]);
    await prisma.$disconnect();
  }, 30_000);

  it("liste : étiquettes seules, les plus récentes d'abord, auteur et « publique » sur la vitrine principale", async () => {
    const a = await player();
    const main = await emptyFree(a);
    const other = await emptyFree(a);
    await save(a, main, 0, [label("Principale"), seal()], {}, at(1));
    await save(a, other, 0, [label("Secondaire", { style: "text-zen-ai" })], {}, at(2));

    const page = await listShowcaseTextsWith(prisma, { page: 0, pageSize: 200 });
    const mine = page.items.filter((i) => i.author.id === a);
    expect(mine.map((i) => [i.text, i.style, i.showcase.id, i.showcase.main])).toEqual([
      ["Secondaire", "text-zen-ai", other, false],
      ["Principale", "text-dela-shu", main, true],
    ]);
    expect(mine[0].textAt).toEqual(at(2));
    expect(mine[0].author.bannedAt).toBeNull();
    // Les sceaux portent un kanji choisi dans une liste : ils n'y sont pas
    expect(page.items.some((i) => i.text === "愛")).toBe(false);
    // La vitrine principale change : la liste suit l'ordre du profil
    await prisma.showcase.update({ where: { id: other }, data: { sortOrder: -1 } });
    const again = (await listShowcaseTextsWith(prisma, { page: 0, pageSize: 200 })).items.filter((i) => i.author.id === a);
    expect(again.map((i) => i.showcase.main)).toEqual([true, false]);
    // Pagination : une étiquette par page, la suivante annoncée
    const first = await listShowcaseTextsWith(prisma, { page: 0, pageSize: 1 });
    expect(first.items).toHaveLength(1);
    expect(first.hasMore).toBe(true);
  }, 60_000);

  it("retrait : ornement supprimé, version relevée, étiquette retirée de l'event, journal ; une seule fois", async () => {
    const admin = await player();
    const a = await player();
    await give(a, cards[0], cards[1], cards[2]);
    const id = await emptyFree(a);
    const saved = await save(a, id, 0, [card(cards[0], 2500, 4000, 2000), label("Vilain"), card(cards[1], 5000, 6000, 2400), card(cards[2], 7500, 4000, 2000), seal()], {}, at(3));
    const [target] = await labels(id);
    await enterShowcaseEventWith(prisma, { userId: a, showcaseId: id, edition, minCards: 3, themes: THEMES_DEFAULT });

    // Texte lu par l'équipe différent de celui en base : rien n'est retiré
    expect(await failure(removeShowcaseTextWith(prisma, { adminId: admin, ornamentId: target.id, expectedText: "Autre" }))).toBe("CHANGED");
    expect(await labels(id)).toHaveLength(1);
    expect(await version(id)).toBe(saved.version);

    const removal = await removeShowcaseTextWith(prisma, { adminId: admin, ornamentId: target.id, expectedText: "Vilain" });
    expect(removal).toEqual({ userId: a, showcaseId: id, version: saved.version + 1, entries: 1 });
    expect(await labels(id)).toEqual([]);
    expect(await prisma.showcaseOrnament.count({ where: { showcaseId: id } })).toBe(1);
    expect(await version(id)).toBe(saved.version + 1);

    const entry = await prisma.showcaseEventEntry.findUniqueOrThrow({ where: { edition_userId: { edition, userId: a } }, select: { composition: true } });
    const read = parseEntryComposition(entry.composition);
    expect(read.error).toBeNull();
    expect(read.composition?.nodes.filter(isOrnament).map((o) => o.ornament)).toEqual(["SEAL"]);
    expect(read.composition?.nodes.filter((n) => n.kind === "card")).toHaveLength(3);

    const log = await prisma.adminLog.findFirstOrThrow({ where: { adminId: admin, action: "SHOWCASE_ORNAMENT_REMOVE" } });
    expect(log).toMatchObject({
      targetType: "ShowcaseOrnament",
      targetId: target.id,
      before: { userId: a, showcaseId: id, style: "text-dela-shu", text: "Vilain" },
      after: { version: saved.version + 1, entries: 1 },
    });

    // Double clic, ou un autre membre de l'équipe : déjà retirée
    expect(await failure(removeShowcaseTextWith(prisma, { adminId: admin, ornamentId: target.id, expectedText: "Vilain" }))).toBe("NOT_FOUND");
    expect(await prisma.adminLog.count({ where: { adminId: admin, action: "SHOWCASE_ORNAMENT_REMOVE" } })).toBe(1);
  }, 60_000);

  it("compositeur ouvert pendant le retrait : conflit, puis « garder la mienne » repasse par les mots bloqués", async () => {
    const admin = await player();
    const a = await player();
    await give(a, cards[0]);
    const id = await emptyFree(a);
    const saved = await save(a, id, 0, [card(cards[0], 5000, 5000, 2600), label("Vilain")], {}, at(4));
    const [target] = await labels(id);
    await removeShowcaseTextWith(prisma, { adminId: admin, ornamentId: target.id, expectedText: "Vilain" });

    // Le compositeur enregistre sur la version qu'il avait : refusé, rien n'est écrit
    const mine = nodesOf(saved.composition);
    expect(await failure(save(a, id, saved.version, mine))).toBe("STALE");
    expect(await labels(id)).toEqual([]);

    // « Garder la mienne » : renvoyée sur la version en base, l'étiquette est un nouvel ornement revérifié
    const current = await version(id);
    expect(await failure(save(a, id, current, mine, { blockedWords: ["vilain"] }))).toBe("TEXT_BLOCKED");
    expect(await version(id)).toBe(current);
    const kept = await save(a, id, current, mine, {}, at(5));
    const [back] = await labels(id);
    expect(back.text).toBe("Vilain");
    expect(back.id).not.toBe(target.id);
    expect(back.textAt).toEqual(at(5));
    expect(kept.composition.nodes.filter(isOrnament)[0].id).toBe(back.id);
  }, 60_000);

  it("joueur banni : son étiquette se retire quand même", async () => {
    const admin = await player();
    const a = await player();
    const id = await emptyFree(a);
    await save(a, id, 0, [label("Pas sympa")], {}, at(6));
    const [target] = await labels(id);
    await prisma.user.update({ where: { id: a }, data: { bannedAt: new Date() } });
    const listed = (await listShowcaseTextsWith(prisma, { page: 0, pageSize: 200 })).items.find((i) => i.id === target.id);
    expect(listed?.author.bannedAt).not.toBeNull();
    expect((await removeShowcaseTextWith(prisma, { adminId: admin, ornamentId: target.id, expectedText: "Pas sympa" })).entries).toBe(0);
    expect(await labels(id)).toEqual([]);
  }, 60_000);
});
