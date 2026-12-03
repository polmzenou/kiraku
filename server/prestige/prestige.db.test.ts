import { randomBytes, randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import type { TradeState } from "@/lib/collection/copies";
import { readHeirs, readJourney } from "@/lib/prestige/journey";
import type { PassageSelection } from "@/lib/prestige/passage";
import { SETTING_DEFAULTS } from "@/lib/settings/defaults";
import { createPgAdapter } from "@/server/pg-adapter";
import { consecrateWith, ConsecrateError } from "./consecrate-core";
import { eligibilityWith, ordinaryCopiesWith, previewRebirthWith, rebirthWith, RebirthError, type RebirthCtx, type RebirthInput } from "./prestige-core";

// Passage de prestige sur une vraie base (base de test isolée) : sauté sans DATABASE_URL_TEST.
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/prestige/prestige.db.test.ts
// Crée sa rareté, sa série, ses cartes et des joueurs jetables, puis supprime uniquement ce qu'il a créé. Les
// seuils ne portent que sur la rareté du test : le reste du catalogue de la base n'entre pas en compte. Chaque
// joueur « collectionneur » a un exemplaire ordinaire de chacune des quatre cartes publiées (10 Zeni pièce).

const url = process.env.DATABASE_URL_TEST;

describe.skipIf(!url)("passage de prestige (base réelle)", () => {
  const prisma = new PrismaClient({ adapter: createPgAdapter(url!) });
  const tag = randomBytes(4).toString("hex");
  const rarity = `TP${tag.toUpperCase()}`;
  const seriesId = `test-series-${tag}`;
  const cards = Array.from({ length: 4 }, (_, i) => `test-prestige-${tag}-${i}`);
  // Carte en brouillon : hors des seuils, on peut l'avoir seulement en carte Prestige
  const draft = `test-prestige-${tag}-brouillon`;
  // Booster offert au passage, et un sachet scellé (jamais crédité)
  const boosterSlug = `test-prestige-${tag}`;
  const sealedSlug = `test-prestige-scelle-${tag}`;
  let boosterTypeId = "";
  const users: string[] = [];

  const ctx = (booster = { slug: boosterSlug, count: 1 }, rules: Partial<RebirthCtx["rules"]> = {}): RebirthCtx => ({
    now: new Date(),
    rules: {
      enabled: true,
      // Seule la rareté du test compte (les autres sont absentes du réglage) : plafonné aux publiées, il faut toutes ses cartes
      requiredCount: { [rarity]: 100_000 },
      upgradeSlots: 4,
      activeSlots: 2,
      releaseSealsPerPass: 2,
      minDaysBetween: 0,
      maxCopies: 1_000,
      heritageMax: 5,
      consecrateMinOwnCycles: 1,
      zeniTiers: SETTING_DEFAULTS["prestige.zeniTiers"],
      zeniCap: SETTING_DEFAULTS["prestige.zeniCap"],
      recycleMultiplier: 5,
      ...rules,
    },
    values: { [rarity]: 10 },
    rarityOrder: [rarity],
    booster,
  });

  const NONE: PassageSelection = { upgradeCopyIds: [], upgradeCardIds: [], activeCopyIds: [], activeCardIds: [] };
  const sel = (over: Partial<PassageSelection> = {}): PassageSelection => ({ ...NONE, ...over });
  /** Un passage depuis le prestige 0, sans rien choisir par défaut. */
  const pass = (userId: string, over: Partial<Omit<RebirthInput, "userId">> = {}, c = ctx()) =>
    rebirthWith(prisma, { userId, expectedPrestige: 0, selection: NONE, expectedZeni: 0, expectedLeaving: 0, ...over }, c);

  const credits = async (userId: string) =>
    (await prisma.boosterCredit.findUnique({ where: { userId_boosterTypeId: { userId, boosterTypeId } }, select: { count: true } }))?.count ?? 0;

  async function player() {
    const user = await prisma.user.create({ data: { username: `test-${randomBytes(4).toString("hex")}`, isGuest: false } });
    users.push(user.id);
    return user.id;
  }

  /** Un joueur qui possède toutes les cartes du test en ordinaire, et `extra` doublons de la première. */
  async function collector(extra = 2) {
    const id = await player();
    await prisma.userCard.createMany({ data: [...cards, ...Array.from({ length: extra }, () => cards[0])].map((cardId) => ({ ownerId: id, cardId })) });
    return id;
  }

  /** Carte Prestige du joueur, dans l'état voulu (posé explicitement : le déclencheur le garde). */
  function prestigeCopy(ownerId: string, cardId: string, heritage: number, tradeState: Exclude<TradeState, "FREE">, keptByOwner = 0) {
    return prisma.userCard.create({ data: { ownerId, cardId, heritage, tradeState, keptByOwner }, select: { id: true } });
  }

  /** Gravée du joueur (numéro tiré au hasard : l'index unique porte sur carte, tirage et numéro). */
  async function engravedCopy(ownerId: string, cardId: string) {
    await prisma.cardPrinting.upsert({ where: { cardId_printing: { cardId, printing: 1 } }, create: { cardId, printing: 1, size: 999 }, update: {} });
    return prisma.userCard.create({ data: { ownerId, cardId, printing: 1, serial: randomInt(1, 1_000_000_000) }, select: { id: true } });
  }

  async function refusal(run: Promise<unknown>): Promise<RebirthError | null> {
    try {
      await run;
      return null;
    } catch (e) {
      if (e instanceof RebirthError) return e;
      throw e;
    }
  }
  const code = async (run: Promise<unknown>) => (await refusal(run))?.code ?? null;

  /** Tout ce qu'un passage écrit : un refus ne doit rien en changer. */
  async function snapshot(userId: string) {
    const [copies, user, cycles, discoveries, owners] = await Promise.all([
      prisma.userCard.findMany({ where: { ownerId: userId }, orderBy: { id: "asc" }, select: { id: true, heritage: true, keptByOwner: true, tradeState: true } }),
      prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { prestige: true, coins: true, releaseSeals: true } }),
      prisma.prestigeCycle.count({ where: { userId } }),
      prisma.discovery.findMany({ where: { userId }, orderBy: { cardId: "asc" }, select: { cardId: true, albumAt: true, regainedAt: true } }),
      prisma.userCardOwner.count({ where: { ownerId: userId } }),
    ]);
    return { copies, user, cycles, discoveries, owners, credits: await credits(userId) };
  }

  beforeAll(async () => {
    await prisma.rarityDefinition.create({ data: { key: rarity, nameFr: "Test", nameEn: "Test", sortOrder: 9_000, seal: "試" } });
    await prisma.series.create({ data: { id: seriesId, type: "ANIME", titleRomaji: "Prestige" } });
    await prisma.card.createMany({
      // Statut fixé par l'admin : sans rang, le déclencheur catalog_sync_card_identity archiverait ces cartes AniList
      data: [...cards, draft].map((id, i) => ({
        id,
        name: `Carte ${i}`,
        imageUrl: "",
        favorites: 0,
        power: 10,
        ki: 10,
        seriesId,
        searchText: `carte ${i}`,
        rarity,
        adminOverrides: ["status"],
        status: id === draft ? ("DRAFT" as const) : ("PUBLISHED" as const),
      })),
    });
    const type = (slug: string, kind: "STANDARD" | "DROP") =>
      prisma.boosterType.create({
        data: { slug, kind, family: "special", name: { fr: "Test" }, tagline: { fr: "Test" }, emblem: "試", theme: {}, slotFloors: [], featuredCardIds: [], poolCardIds: [], active: false },
        select: { id: true },
      });
    boosterTypeId = (await type(boosterSlug, "STANDARD")).id;
    await type(sealedSlug, "DROP");
  }, 30_000);

  afterAll(async () => {
    const where = { userId: { in: users } };
    await prisma.$transaction([
      prisma.coinTransaction.deleteMany({ where }),
      prisma.boosterCredit.deleteMany({ where }),
      prisma.prestigeCycle.deleteMany({ where }),
      prisma.consecratedCard.deleteMany({ where }),
      prisma.discovery.deleteMany({ where }),
      prisma.auction.deleteMany({ where: { sellerId: { in: users } } }),
      prisma.userCard.deleteMany({ where: { ownerId: { in: users } } }),
      prisma.user.deleteMany({ where: { id: { in: users } } }),
      prisma.card.deleteMany({ where: { id: { in: [...cards, draft] } } }),
      prisma.series.deleteMany({ where: { id: seriesId } }),
      prisma.rarityDefinition.deleteMany({ where: { key: rarity } }),
      prisma.boosterType.deleteMany({ where: { slug: { in: [boosterSlug, sealedSlug] } } }),
    ]);
    await prisma.$disconnect();
  }, 30_000);

  it("passage : ordinaires recyclées et payées, cartes Prestige et gravées gardées, améliorations, actives, sceaux, albums", async () => {
    const id = await collector(2);
    const active = await prestigeCopy(id, cards[1], 2, "ACTIVE", 1); // active non reprise : elle dort
    const dormant = await prestigeCopy(id, cards[2], 1, "DORMANT"); // améliorée et choisie active
    const released = await prestigeCopy(id, cards[3], 3, "RELEASED"); // améliorée, reste libérée
    const engraved = await engravedCopy(id, cards[3]); // améliorée, reste libre
    const engravedAsIs = await engravedCopy(id, cards[1]); // ni améliorée ni comptée
    const yesterday = new Date(Date.now() - 86_400_000);
    await prisma.discovery.createMany({ data: cards.map((cardId) => ({ userId: id, cardId, regainedAt: yesterday })) });
    const selection = sel({
      upgradeCopyIds: [dormant.id, released.id, engraved.id],
      upgradeCardIds: [cards[0]],
      activeCopyIds: [dormant.id],
      activeCardIds: [cards[0]],
    });

    // 6 ordinaires, dont une améliorée : 5 partent à 10 Zeni
    const preview = await previewRebirthWith(prisma, id, selection, ctx());
    expect(preview).toMatchObject({ leaving: 5, zeni: 50, seals: 2, dormant: 1, released: 1 });
    expect(preview.upgrades.map((u) => [u.userCardId === dormant.id, u.before, u.after])).toEqual([
      [true, 1, 2],
      [false, 3, 4],
      [false, 0, 1],
      [false, 0, 1],
    ]);
    expect(preview.actives.map((a) => a.cardId)).toEqual([cards[2], cards[0]]);

    const out = await rebirthWith(prisma, { userId: id, expectedPrestige: 0, selection, expectedZeni: 50, expectedLeaving: 5 }, ctx());
    expect(out).toMatchObject({ prestige: 1, zeni: 50, actives: 2, seals: 2, departed: [{ rarity, count: 5 }] });
    expect(out.upgrades).toHaveLength(4);

    const left = await prisma.userCard.findMany({ where: { ownerId: id }, select: { id: true, cardId: true, heritage: true, printing: true, keptByOwner: true, tradeState: true } });
    const byId = new Map(left.map((c) => [c.id, c]));
    // Plus aucune ordinaire : il reste les 3 cartes Prestige, les 2 gravées et la nouvelle carte Prestige
    expect(left).toHaveLength(6);
    expect(left.filter((c) => c.heritage === 0 && c.printing === null)).toEqual([]);
    expect(byId.get(active.id)).toMatchObject({ heritage: 2, keptByOwner: 2, tradeState: "DORMANT" });
    expect(byId.get(dormant.id)).toMatchObject({ heritage: 2, keptByOwner: 1, tradeState: "ACTIVE" });
    expect(byId.get(released.id)).toMatchObject({ heritage: 4, keptByOwner: 1, tradeState: "RELEASED" });
    expect(byId.get(engraved.id)).toMatchObject({ heritage: 1, keptByOwner: 1, tradeState: "FREE" });
    // Une gravée sans niveau ne compte pas de passage traversé
    expect(byId.get(engravedAsIs.id)).toMatchObject({ heritage: 0, keptByOwner: 0, tradeState: "FREE" });
    const fresh = left.find((c) => c.cardId === cards[0]);
    expect(fresh).toMatchObject({ heritage: 1, keptByOwner: 1, tradeState: "ACTIVE", printing: null });
    expect(await prisma.userCard.count({ where: { ownerId: id, tradeState: "ACTIVE" } })).toBe(2);

    // Prestige, sceaux, solde égal au journal
    const user = await prisma.user.findUniqueOrThrow({ where: { id }, select: { prestige: true, prestigedAt: true, coins: true, releaseSeals: true } });
    expect(user).toMatchObject({ prestige: 1, releaseSeals: 2 });
    expect(user.prestigedAt).not.toBeNull();
    const ledger = await prisma.coinTransaction.aggregate({ where: { userId: id }, _sum: { amount: true } });
    expect(user.coins).toBe(ledger._sum.amount);
    // Seule l'ordinaire devenue carte Prestige ouvre sa provenance
    expect(await prisma.userCardOwner.findMany({ where: { ownerId: id, via: "REBIRTH" }, select: { userCardId: true } })).toEqual([{ userCardId: fresh!.id }]);
    // Albums gardés ; retrouvailles remises à zéro sans être reposées (re-tirer une carte gardée : « Retrouvée »)
    const discoveries = await prisma.discovery.findMany({ where: { userId: id }, select: { albumAt: true, regainedAt: true } });
    expect(discoveries).toHaveLength(4);
    expect(discoveries.every((d) => d.albumAt !== null && d.regainedAt === null)).toBe(true);
    // Le cycle : la photo des améliorations à leur nouveau niveau, les sceaux, le booster offert
    const cycle = await prisma.prestigeCycle.findFirstOrThrow({ where: { userId: id, number: 1 }, select: { seals: true, zeni: true, heirs: true, boosters: true } });
    expect(cycle).toMatchObject({ seals: 2, zeni: 50, boosters: { slug: boosterSlug, count: 1 } });
    expect(readHeirs(cycle.heirs).map((h) => h.heritage).sort()).toEqual([1, 1, 2, 4]);
    expect(await credits(id)).toBe(1);
  });

  it("une ordinaire désignée par son exemplaire devient carte Prestige active ; les actives de trop dorment", async () => {
    const id = await collector(0);
    const ordinary = await prisma.userCard.findFirstOrThrow({ where: { ownerId: id, cardId: cards[2] }, select: { id: true } });
    // Trois actives posées par l'admin : le joueur en garde une, les autres dorment
    const kept = await prestigeCopy(id, cards[0], 1, "ACTIVE", 1);
    const extra = await Promise.all([prestigeCopy(id, cards[1], 1, "ACTIVE", 1), prestigeCopy(id, cards[3], 1, "ACTIVE", 1)]);
    const selection = sel({ upgradeCopyIds: [ordinary.id], activeCopyIds: [ordinary.id, kept.id] });
    // 4 ordinaires, une améliorée : 3 partent
    await pass(id, { selection, expectedZeni: 30, expectedLeaving: 3 });
    const states = await prisma.userCard.findMany({ where: { ownerId: id }, select: { id: true, heritage: true, tradeState: true } });
    expect(states.find((c) => c.id === ordinary.id)).toMatchObject({ heritage: 1, tradeState: "ACTIVE" });
    expect(states.find((c) => c.id === kept.id)).toMatchObject({ tradeState: "ACTIVE" });
    expect(states.filter((c) => extra.some((e) => e.id === c.id)).map((c) => c.tradeState)).toEqual(["DORMANT", "DORMANT"]);
    expect(await prisma.userCardOwner.count({ where: { userCardId: ordinary.id, via: "REBIRTH" } })).toBe(1);
  });

  it("UPGRADE_INVALID : nombre, doublon, exemplaire d'un autre, niveau maximum, carte sans ordinaire ; tout est nommé, rien ne bouge", async () => {
    const id = await collector(0);
    const other = await collector(0);
    const maxed = await prestigeCopy(id, cards[0], 5, "DORMANT", 1);
    const foreign = await prestigeCopy(other, cards[1], 1, "DORMANT");
    // Carte en brouillon (hors seuils), que le joueur n'a qu'en carte Prestige
    await prestigeCopy(id, draft, 1, "DORMANT");
    const before = await snapshot(id);
    const base = { expectedZeni: 40, expectedLeaving: 4 };

    const tooMany = await refusal(pass(id, { ...base, selection: sel({ upgradeCardIds: [cards[0], cards[1]] }) }, ctx(undefined, { upgradeSlots: 1 })));
    expect(tooMany).toMatchObject({ code: "UPGRADE_INVALID", cardIds: [], copyIds: [] });
    expect(await code(pass(id, { ...base, selection: sel({ upgradeCardIds: [cards[1], cards[1]] }) }))).toBe("UPGRADE_INVALID");
    expect(await code(pass(id, { ...base, selection: sel({ upgradeCopyIds: [maxed.id, maxed.id] }) }))).toBe("UPGRADE_INVALID");
    expect(await refusal(pass(id, { ...base, selection: sel({ upgradeCopyIds: [foreign.id] }) }))).toMatchObject({ code: "UPGRADE_INVALID", copyIds: [foreign.id] });
    expect(await refusal(pass(id, { ...base, selection: sel({ upgradeCopyIds: [maxed.id] }) }))).toMatchObject({ code: "UPGRADE_INVALID", copyIds: [maxed.id] });
    expect(await refusal(pass(id, { ...base, selection: sel({ upgradeCardIds: [draft] }) }))).toMatchObject({ code: "UPGRADE_INVALID", cardIds: [draft], copyIds: [] });
    // Plusieurs fautes d'un coup : toutes nommées, le reste du choix gardé
    expect(await refusal(pass(id, { ...base, selection: sel({ upgradeCopyIds: [maxed.id], upgradeCardIds: [cards[1], draft] }) }))).toMatchObject({
      code: "UPGRADE_INVALID",
      cardIds: [draft],
      copyIds: [maxed.id],
    });
    expect(await snapshot(id)).toEqual(before);
    // Le récapitulatif refuse de même
    expect(await refusal(previewRebirthWith(prisma, id, sel({ upgradeCardIds: [draft] }), ctx()))).toMatchObject({ code: "UPGRADE_INVALID", cardIds: [draft] });
  });

  it("UPGRADE_INVALID au récapitulatif pour un exemplaire hors collection ; le passage, lui, est bloqué (BUSY)", async () => {
    const id = await collector(0);
    const away = await prestigeCopy(id, cards[0], 1, "ACTIVE");
    await prisma.userCard.update({ where: { id: away.id }, data: { status: "AUCTION" } });
    expect(await refusal(previewRebirthWith(prisma, id, sel({ upgradeCopyIds: [away.id] }), ctx()))).toMatchObject({ code: "UPGRADE_INVALID", copyIds: [away.id] });
    expect(await code(pass(id, { selection: sel({ upgradeCopyIds: [away.id] }), expectedZeni: 40, expectedLeaving: 4 }))).toBe("BUSY");
  });

  it("niveau maximum abaissé dans l'admin : l'amélioration est refusée, le niveau acquis ne baisse jamais", async () => {
    const id = await collector(0);
    const high = await prestigeCopy(id, cards[0], 4, "DORMANT", 1);
    const atCap = await prestigeCopy(id, cards[1], 3, "DORMANT", 1);
    const lowered = ctx(undefined, { heritageMax: 3 });
    expect(await refusal(pass(id, { selection: sel({ upgradeCopyIds: [high.id, atCap.id] }), expectedZeni: 40, expectedLeaving: 4 }, lowered))).toMatchObject({
      code: "UPGRADE_INVALID",
      copyIds: [high.id, atCap.id],
    });
    await pass(id, { expectedZeni: 40, expectedLeaving: 4 }, lowered);
    const levels = await prisma.userCard.findMany({ where: { id: { in: [high.id, atCap.id] } }, orderBy: { heritage: "desc" }, select: { heritage: true } });
    expect(levels.map((l) => l.heritage)).toEqual([4, 3]);
  });

  it("ACTIVE_INVALID : libérée, gravée, ordinaire non améliorée, carte non cochée, trop d'actives, carte d'un autre, double désignation", async () => {
    const id = await collector(0);
    const other = await collector(0);
    const released = await prestigeCopy(id, cards[0], 2, "RELEASED");
    const engraved = await engravedCopy(id, cards[1]);
    const ordinary = await prisma.userCard.findFirstOrThrow({ where: { ownerId: id, cardId: cards[2], heritage: 0, printing: null }, select: { id: true } });
    const dormants = await Promise.all([cards[0], cards[2], cards[3]].map((cardId) => prestigeCopy(id, cardId, 1, "DORMANT")));
    const foreign = await prestigeCopy(other, cards[3], 1, "ACTIVE");
    // Seul exemplaire ordinaire de la carte 1 : celui que son amélioration fait passer Prestige
    const promoted = await prisma.userCard.findFirstOrThrow({ where: { ownerId: id, cardId: cards[1], heritage: 0, printing: null }, select: { id: true } });
    const before = await snapshot(id);
    const base = { expectedZeni: 40, expectedLeaving: 4 };
    const named = (copyIds: string[], cardIds: string[] = []) => ({ code: "ACTIVE_INVALID", copyIds, cardIds });

    expect(await refusal(pass(id, { ...base, selection: sel({ activeCopyIds: [released.id] }) }))).toMatchObject(named([released.id]));
    expect(await refusal(pass(id, { ...base, selection: sel({ activeCopyIds: [engraved.id] }) }))).toMatchObject(named([engraved.id]));
    expect(await refusal(pass(id, { ...base, selection: sel({ activeCopyIds: [ordinary.id] }) }))).toMatchObject(named([ordinary.id]));
    expect(await refusal(pass(id, { ...base, selection: sel({ activeCopyIds: [foreign.id] }) }))).toMatchObject(named([foreign.id]));
    // Une active désignée par sa carte doit devenir Prestige à ce passage
    expect(await refusal(pass(id, { ...base, selection: sel({ activeCardIds: [cards[1]] }) }))).toMatchObject(named([], [cards[1]]));
    // Trois actives pour deux places
    expect(await refusal(pass(id, { ...base, selection: sel({ activeCopyIds: dormants.map((d) => d.id) }) }))).toMatchObject(named([], []));
    // Le même exemplaire par son id et par sa carte : la carte est décochée
    expect(
      await refusal(pass(id, { expectedZeni: 30, expectedLeaving: 3, selection: sel({ upgradeCardIds: [cards[1]], activeCopyIds: [promoted.id], activeCardIds: [cards[1]] }) })),
    ).toMatchObject(named([], [cards[1]]));
    expect(await snapshot(id)).toEqual(before);
  });

  it("refuse tant qu'une carte est en vente, sans rien toucher (BUSY)", async () => {
    const id = await collector(1);
    const copy = await prisma.userCard.findFirstOrThrow({ where: { ownerId: id }, select: { id: true } });
    await prisma.userCard.update({ where: { id: copy.id }, data: { status: "AUCTION" } });
    const before = await snapshot(id);
    expect(await code(pass(id, { expectedZeni: 40, expectedLeaving: 4 }))).toBe("BUSY");
    expect(await snapshot(id)).toEqual(before);
  });

  it("récapitulatif périmé : Zeni, nombre de cartes ou prestige différents annulent tout, sans booster", async () => {
    const id = await collector(1);
    const before = await snapshot(id);
    // 5 ordinaires : 50 Zeni
    expect(await code(pass(id, { expectedZeni: 51, expectedLeaving: 5 }))).toBe("STALE");
    expect(await code(pass(id, { expectedZeni: 50, expectedLeaving: 5, expectedPrestige: 1 }))).toBe("STALE");
    // Rareté sans valeur de recyclage : les Zeni (0) concordent, le nombre de cartes non
    expect(await code(pass(id, { expectedZeni: 0, expectedLeaving: 4 }, { ...ctx(), values: { [rarity]: 0 } }))).toBe("STALE");
    expect(await snapshot(id)).toEqual(before);
    expect(await credits(id)).toBe(0);
  });

  it("deux passages simultanés : un seul passe, un seul booster et deux sceaux", async () => {
    const id = await collector(0);
    const run = () => pass(id, { expectedZeni: 40, expectedLeaving: 4 });
    const codes = await Promise.all([code(run()), code(run())]);
    expect(codes.filter((c) => c === null)).toHaveLength(1);
    expect(codes.filter((c) => c === "STALE")).toHaveLength(1);
    expect(await prisma.user.findUniqueOrThrow({ where: { id }, select: { prestige: true, releaseSeals: true } })).toEqual({ prestige: 1, releaseSeals: 2 });
    expect(await credits(id)).toBe(1);
  });

  it("dix passages simultanés de joueurs différents : dix rangs distincts", async () => {
    const ids = await Promise.all(Array.from({ length: 10 }, () => collector(0)));
    const outs = await Promise.all(ids.map((id) => pass(id, { expectedZeni: 40, expectedLeaving: 4 })));
    expect(new Set(outs.map((o) => o.globalRank)).size).toBe(10);
  });

  it("une carte Prestige reçue au niveau maximum se consacre après un passage chez son nouveau propriétaire", async () => {
    const id = await collector(0);
    // Reçue d'un autre joueur : dormante, aucun passage traversé chez lui
    const relic = await prestigeCopy(id, cards[0], 5, "DORMANT", 0);
    const consecrate = () =>
      consecrateWith(prisma, { userId: id, userCardId: relic.id, now: new Date() }, { heritageMax: 5, consecrateMinOwnCycles: 1 }).then(
        () => null,
        (e: unknown) => (e instanceof ConsecrateError ? e.code : Promise.reject(e)),
      );
    expect(await consecrate()).toBe("NOT_ELIGIBLE");
    await pass(id, { expectedZeni: 40, expectedLeaving: 4 });
    expect(await prisma.userCard.findUniqueOrThrow({ where: { id: relic.id }, select: { heritage: true, keptByOwner: true } })).toEqual({ heritage: 5, keptByOwner: 1 });
    expect(await consecrate()).toBeNull();
    expect(await prisma.consecratedCard.count({ where: { id: relic.id, userId: id } })).toBe(1);
    // Parcours : aucune amélioration (la photo du passage ne contient que les améliorations), un passage traversé
    const { journey } = await prisma.consecratedCard.findUniqueOrThrow({ where: { id: relic.id }, select: { journey: true } });
    expect(readJourney(journey)).toMatchObject({ cycles: [], kept: 1 });
  });

  it("collection au-delà de prestige.maxCopies : TOO_MANY, sans rien toucher", async () => {
    const id = await collector(2);
    expect(await code(pass(id, { expectedZeni: 60, expectedLeaving: 6 }, ctx(undefined, { maxCopies: 5 })))).toBe("TOO_MANY");
    expect(await prisma.userCard.count({ where: { ownerId: id } })).toBe(6);
  });

  it("quotas du passage : une carte possédée seulement en carte Prestige ou en gravée ne compte pas", async () => {
    const id = await player();
    await prisma.userCard.createMany({ data: cards.slice(0, 3).map((cardId) => ({ ownerId: id, cardId })) });
    // La quatrième carte : en carte Prestige (dormante à la création, déclencheur) et en gravée, jamais en ordinaire
    await prisma.userCard.create({ data: { ownerId: id, cardId: cards[3], heritage: 2 } });
    await engravedCopy(id, cards[3]);
    const before = await eligibilityWith(prisma, id, ctx());
    expect(before.rows).toMatchObject([{ rarity, owned: 3, required: 4, met: false }]);
    expect(before.eligible).toBe(false);
    expect(await code(pass(id, { expectedZeni: 30, expectedLeaving: 3 }))).toBe("NOT_ELIGIBLE");
    // Un exemplaire ordinaire de la même carte, lui, compte
    await prisma.userCard.create({ data: { ownerId: id, cardId: cards[3] } });
    expect((await eligibilityWith(prisma, id, ctx())).eligible).toBe(true);
  });

  it("prestige.maxCopies ne compte que les ordinaires : cartes Prestige et gravées en plus ne donnent pas TOO_MANY", async () => {
    const id = await collector(0);
    await prisma.userCard.createMany({ data: Array.from({ length: 3 }, () => ({ ownerId: id, cardId: cards[0], heritage: 1 })) });
    await engravedCopy(id, cards[1]);
    // 8 exemplaires, dont 4 ordinaires : sous le plafond de 5
    expect(await prisma.userCard.count({ where: { ownerId: id } })).toBe(8);
    expect(await ordinaryCopiesWith(prisma, id)).toBe(4);
    const run = () => pass(id, {}, ctx(undefined, { maxCopies: 5 }));
    // Le refus vient d'ailleurs (récapitulatif à revoir), jamais du plafond
    expect(await code(run())).toBe("STALE");
    // Deux ordinaires de plus : 6 > 5
    await prisma.userCard.createMany({ data: [cards[2], cards[3]].map((cardId) => ({ ownerId: id, cardId })) });
    expect(await code(run())).toBe("TOO_MANY");
    expect(await prisma.userCard.count({ where: { ownerId: id } })).toBe(10);
  });

  it("booster offert introuvable, scellé ou coupé : le passage se fait sans rien créditer", async () => {
    for (const booster of [
      { slug: `inconnu-${tag}`, count: 1 },
      { slug: sealedSlug, count: 1 },
      { slug: boosterSlug, count: 0 },
    ]) {
      const id = await collector(0);
      const out = await pass(id, { expectedZeni: 40, expectedLeaving: 4 }, ctx(booster));
      expect(out.prestige).toBe(1);
      expect(out.boosters).toBeNull();
      expect(await prisma.boosterCredit.count({ where: { userId: id } })).toBe(0);
    }
  });

  it("refuse un joueur qui n'a pas toutes les cartes exigées", async () => {
    const id = await player();
    await prisma.userCard.create({ data: { ownerId: id, cardId: cards[0] } });
    expect(await code(pass(id, { expectedZeni: 10, expectedLeaving: 1 }))).toBe("NOT_ELIGIBLE");
  });

  it("consécration : une carte Prestige au plafond part au sanctuaire, une seule fois, même à deux clics simultanés", async () => {
    const id = await player();
    await prisma.user.update({ where: { id }, data: { prestige: 5, prestigedAt: new Date() } });
    const relic = await prisma.userCard.create({ data: { ownerId: id, cardId: cards[0], heritage: 5, keptByOwner: 1 }, select: { id: true } });
    const run = () =>
      consecrateWith(prisma, { userId: id, userCardId: relic.id, now: new Date() }, { heritageMax: 5, consecrateMinOwnCycles: 1 }).then(
        () => null,
        (e: unknown) => (e instanceof ConsecrateError ? e.code : Promise.reject(e)),
      );
    const codes = await Promise.all([run(), run()]);
    expect(codes.filter((c) => c === null)).toHaveLength(1);
    expect(codes.filter((c) => c === "NOT_ELIGIBLE")).toHaveLength(1);
    expect(await prisma.userCard.count({ where: { id: relic.id } })).toBe(0);
    expect(await prisma.consecratedCard.count({ where: { id: relic.id, userId: id } })).toBe(1);
  });
});
