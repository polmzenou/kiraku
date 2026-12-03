import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import fr from "@/messages/fr.json";
import en from "@/messages/en.json";

// Garde-fou de la refonte du prestige (lot 2) : une carte Prestige dormante ne se cède jamais. La base la protège
// (CHECK UserCard_trade_state_check : jamais DORMANT en vente ni au casino ; déclencheur usercard_copy_state et moveCopy :
// jamais de changement de main), mais ces filets donnent une erreur base ou un simple `false`. Chaque cession doit donc
// rendre le code DORMANT avant eux, à partir de la raison DORMANT de chooseCopy :
//  - chaque union d'erreurs d'une cession contient "DORMANT" ;
//  - chaque fonction qui choisit un exemplaire (chooseCopy) traduit toutes les raisons par copyRefusalCode (table
//    exhaustive à la compilation), ou fait échouer l'objet entier quelle que soit la raison (acceptation d'une offre) ;
//  - plus aucun traitement ne compare la raison à "CHOOSE_COPY" seule (la raison DORMANT tomberait dans l'autre branche) ;
//  - les lectures qui promettent un exemplaire cessible filtrent TRADABLE_COPY.

/** Code sans ses lignes de commentaire (même règle que transfer-guard.test.ts). */
function code(path: string): string {
  return readFileSync(path, "utf8").replace(/^\s*(\/\/|\/\*|\*).*$/gm, "");
}

/** Corps de la fonction `name` (de sa déclaration à la suivante, au niveau du fichier), comme locks.test.ts. */
function functionBody(source: string, name: string): string | null {
  const start = source.search(new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\s*[(<]`));
  if (start < 0) return null;
  const rest = source.slice(start + 1);
  const next = rest.search(/\n(?:export\s+)?(?:async\s+)?function\s+\w+\s*[(<]|\nexport\s+(?:const|type|class)\s/);
  return next < 0 ? source.slice(start) : source.slice(start, start + 1 + next);
}

/** Fonctions du fichier (au niveau du fichier) dont le corps appelle `callee`. */
function functionsCalling(source: string, callee: string): string[] {
  const names = [...source.matchAll(/^(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*[(<]/gm)].map((m) => m[1]);
  return names.filter((name) => new RegExp(`\\b${callee}\\(`).test(functionBody(source, name) ?? ""));
}

/** Membres littéraux d'une union de type `export type Name = …;`. */
function unionMembers(source: string, name: string): string[] {
  const decl = new RegExp(`export\\s+type\\s+${name}\\s*=([\\s\\S]*?);`).exec(source);
  if (!decl) throw new Error(`${name} introuvable`);
  return [...decl[1].matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]);
}

const CORES = {
  auction: join("server", "market", "auction-core.ts"),
  listing: join("server", "market", "listing-core.ts"),
  trade: join("server", "social", "trade-core.ts"),
  gift: join("server", "social", "gift-core.ts"),
  casino: join("server", "casino", "coinflip-core.ts"),
  order: join("server", "market", "buy-order-core.ts"),
};

/** Unions d'erreurs des cessions (cœurs et action de l'hôtel des ventes, la seule à recopier sa liste). */
const ERROR_UNIONS: [string, string][] = [
  [CORES.auction, "AuctionErrorCode"],
  [CORES.listing, "ListingErrorCode"],
  [CORES.trade, "TradeErrorCode"],
  [CORES.gift, "GiftErrorCode"],
  [CORES.casino, "CoinFlipErrorCode"],
  [join("server", "actions", "market.ts"), "MarketActionError"],
];

/** Fonctions qui choisissent un exemplaire et en traduisent le refus, avec le code attendu pour la raison DORMANT. */
const TRANSLATED: Record<string, Record<string, string>> = {
  [CORES.auction]: { createAuctionWith: "DORMANT" },
  [CORES.listing]: { createListingWith: "DORMANT", makeOfferWith: "DORMANT" },
  [CORES.trade]: { proposeTradeWith: "DORMANT", acceptTradeWith: "DORMANT" },
  [CORES.gift]: { giftCardWith: "DORMANT" },
  [CORES.casino]: { createTableWith: "DORMANT", joinTableWith: "DORMANT" },
  // Un avis ne prend jamais de pièce spéciale : dormante ou non, c'est le même refus
  [CORES.order]: { fillOrderWith: "SPECIAL_ONLY" },
};

/** Fonctions où tout refus fait échouer l'objet (annonce ou offre en FAILED), quelle que soit la raison. */
const FAILS_ON_ANY: Record<string, string[]> = {
  [CORES.listing]: ["acceptOfferWith"],
};

const ROOTS = ["server", "lib", "app", "components", "scripts"];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" || name === "generated" ? [] : sources(path);
    return /\.(ts|tsx|mts)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("une carte Prestige dormante ne se cède pas", () => {
  for (const [file, name] of ERROR_UNIONS) {
    it(`${name} contient DORMANT`, () => {
      expect(unionMembers(code(file), name)).toContain("DORMANT");
    });
  }

  it("le lecteur d'union lit bien les membres", () => {
    expect(unionMembers(`export type X =\n  | Other\n  | "A"\n  | "B_C";`, "X")).toEqual(["A", "B_C"]);
  });

  for (const [file, functions] of Object.entries(TRANSLATED)) {
    for (const [name, dormantCode] of Object.entries(functions)) {
      it(`${file} : ${name} traduit chaque refus du choix d'exemplaire`, () => {
        const body = functionBody(code(file), name);
        expect(body, `${name} introuvable`).not.toBeNull();
        expect(body).toMatch(/\bchooseCopy\(/);
        const tables = [...(body ?? "").matchAll(/copyRefusalCode\([^{]*\{([^}]*)\}/g)].map((m) => m[1]);
        expect(tables.length, `${name} : aucun copyRefusalCode`).toBeGreaterThan(0);
        for (const table of tables) expect(table).toMatch(new RegExp(`DORMANT:\\s*"${dormantCode}"`));
      });
    }
  }

  it("chaque fonction qui choisit un exemplaire est relue ici", () => {
    const reviewed = new Set(
      [...Object.entries(TRANSLATED).map(([file, fns]) => [file, Object.keys(fns)] as const), ...Object.entries(FAILS_ON_ANY)].flatMap(([file, fns]) =>
        fns.map((fn) => `${file} : ${fn}`),
      ),
    );
    const callers = ROOTS.flatMap((root) => sources(root))
      .filter((path) => path !== join("server", "collection", "transfer.ts"))
      .flatMap((path) => functionsCalling(code(path), "chooseCopy").map((fn) => `${path} : ${fn}`));
    expect(callers.filter((c) => !reviewed.has(c))).toEqual([]);
    expect(new Set(callers)).toEqual(reviewed);
  }, 30_000);

  it("l'acceptation d'une offre fait échouer l'annonce ou l'offre sur tout refus", () => {
    const body = functionBody(code(CORES.listing), "acceptOfferWith") ?? "";
    expect(body).toMatch(/if \(!ownerCopy\.ok\) \{[\s\S]*?status: "FAILED"/);
    expect(body).toMatch(/if \(!bidderCopy\.ok\) \{[\s\S]*?status: "FAILED"/);
  });

  it("aucun traitement ne compare la raison à CHOOSE_COPY seule", () => {
    const offenders = ROOTS.flatMap((root) => sources(root)).flatMap((path) =>
      [...code(path).matchAll(/\.reason\s*[!=]==?\s*"CHOOSE_COPY"/g)].map((m) => `${path} : ${m[0]}`),
    );
    expect(offenders).toEqual([]);
  }, 30_000);

  it("la vente et la mise au casino réservent un exemplaire cessible (pas d'erreur de la CHECK)", () => {
    const auction = functionBody(code(CORES.auction), "createAuctionWith") ?? "";
    expect(auction).toMatch(/where: \{[^}]*\.\.\.TRADABLE_COPY[^}]*\},\s*data: \{ status: "AUCTION" \}/);
    const casino = functionBody(code(CORES.casino), "createTableWith") ?? "";
    expect(casino).toMatch(/where: \{[^}]*\.\.\.TRADABLE_COPY[^}]*\},\s*data: \{ status: "CASINO" \}/);
  });
});

describe("lectures des exemplaires cessibles", () => {
  it("une promesse épinglée n'est tenue que par un exemplaire cessible", () => {
    const body = functionBody(code(join("server", "collection", "transfer.ts")), "promisedCopyWhere") ?? "";
    expect(body).toMatch(/id: p\.userCardId[^}]*\.\.\.TRADABLE_COPY/);
  });

  it("le Marché ne compte que les cartes demandées que le lecteur peut céder", () => {
    const source = code(join("server", "market", "listings.ts"));
    // Filtre « Je peux répondre »
    expect(source).toMatch(/filter === "canAccept"[\s\S]{0,200}status: "COLLECTION", \.\.\.TRADABLE_COPY/);
    // Pastille « givable » des cartes demandées
    expect(source).toMatch(/groupBy\(\{ by: \["cardId"\], where: \{ ownerId: input\.viewerId,[^\n]*\.\.\.TRADABLE_COPY/);
  });

  it("un échange ne vise qu'une carte que le destinataire peut donner", () => {
    const body = functionBody(code(CORES.trade), "proposeTradeWith") ?? "";
    expect(body).toMatch(/cardId: input\.wantedCardId, status: "COLLECTION", \.\.\.TRADABLE_COPY/);
  });
});

describe("messages du refus DORMANT", () => {
  const catalogs = { fr, en } as const;
  for (const [lang, messages] of Object.entries(catalogs)) {
    it(`${lang} : chaque cession explique le refus, et l'avis de recherche cite les dormantes`, () => {
      for (const ns of ["market", "listings", "trades", "gifts", "casino"] as const) {
        const errors = (messages[ns] as { errors: Record<string, string> }).errors;
        expect(errors.DORMANT, `${ns}.errors.DORMANT`).toMatch(/Prestige/);
      }
      expect(messages.market.orders.errors.SPECIAL_ONLY).toMatch(lang === "fr" ? /dormantes/ : /dormant/);
    });
  }
});
