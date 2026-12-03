import { describe, expect, it } from "vitest";
import { pickGiftCopy } from "../social/gifts";
import {
  chooseAmong,
  copyRefusalCode,
  copyStateAfter,
  DORMANT_FORBIDDEN_STATUSES,
  dormantForbidden,
  isPrestigeCopy,
  isTradableCopy,
  TRADABLE_COPY,
  TRADE_MARKS,
  type CopyRefusal,
  type TradeState,
} from "./copies";

// Choix de l'exemplaire qui part (vente, annonce, offre, échange, cadeau, mise), refonte du prestige : une carte
// Prestige dormante ne se cède jamais, une gravée toujours, et le serveur ne prend jamais tout seul une pièce spéciale.

const day = (n: number) => new Date(Date.UTC(2026, 11, n));
type Copy = { id: string; obtainedAt: Date; heritage: number; printing: number | null; tradeState: TradeState };

const ordinary = (id: string, n = 1): Copy => ({ id, obtainedAt: day(n), heritage: 0, printing: null, tradeState: "FREE" });
const prestige = (id: string, tradeState: "ACTIVE" | "DORMANT" | "RELEASED", n = 2): Copy => ({ id, obtainedAt: day(n), heritage: 2, printing: null, tradeState });
const engraved = (id: string, heritage = 0, n = 3): Copy => ({ id, obtainedAt: day(n), heritage, printing: 1, tradeState: "FREE" });

/** Même choix que le serveur, sans vitrine : le plus récent ordinaire. */
const newest = (ordinaries: readonly Copy[]) => pickGiftCopy(ordinaries, new Set());
const choose = (copies: readonly Copy[], chosenId?: string | null) => chooseAmong(copies, chosenId, newest);
const picked = (copies: readonly Copy[], chosenId?: string | null) => {
  const pick = choose(copies, chosenId);
  return pick.ok ? pick.copy.id : pick.reason;
};

describe("marques d'un exemplaire", () => {
  it("une carte Prestige a un niveau et n'est pas gravée", () => {
    expect(isPrestigeCopy(prestige("p", "DORMANT"))).toBe(true);
    expect(isPrestigeCopy(ordinary("o"))).toBe(false);
    expect(isPrestigeCopy(engraved("g"))).toBe(false);
    // Une gravée améliorée reste une gravée : jamais soumise aux états de cession
    expect(isPrestigeCopy(engraved("g", 3))).toBe(false);
  });

  it("seule une dormante est incessible", () => {
    expect(isTradableCopy({ tradeState: "DORMANT" })).toBe(false);
    for (const state of ["FREE", "ACTIVE", "RELEASED"] as const) expect(isTradableCopy({ tradeState: state })).toBe(true);
  });

  it("le filtre et les colonnes à lire visent l'état de cession", () => {
    expect(TRADABLE_COPY).toEqual({ tradeState: { not: "DORMANT" } });
    expect(TRADE_MARKS).toEqual({ heritage: true, printing: true, tradeState: true });
  });
});

describe("chooseAmong", () => {
  it("refuse un exemplaire désigné dormant, accepte une active, une libérée ou une gravée", () => {
    const copies = [ordinary("o"), prestige("dormant", "DORMANT"), prestige("active", "ACTIVE"), prestige("released", "RELEASED"), engraved("g")];
    expect(picked(copies, "dormant")).toBe("DORMANT");
    expect(picked(copies, "active")).toBe("active");
    expect(picked(copies, "released")).toBe("released");
    expect(picked(copies, "g")).toBe("g");
    expect(picked(copies, "o")).toBe("o");
  });

  it("un exemplaire désigné absent (parti, pas à lui ou hors collection) : NONE", () => {
    expect(picked([ordinary("o")], "ailleurs")).toBe("NONE");
    expect(picked([], "ailleurs")).toBe("NONE");
  });

  it("sans désignation et sans exemplaire : NONE", () => {
    expect(picked([])).toBe("NONE");
    expect(picked([], null)).toBe("NONE");
  });

  it("que des dormantes, sans désignation : DORMANT", () => {
    expect(picked([prestige("a", "DORMANT"), prestige("b", "DORMANT")])).toBe("DORMANT");
  });

  it("une dormante et une active, sans désignation : au joueur de désigner l'active", () => {
    expect(picked([prestige("d", "DORMANT"), prestige("a", "ACTIVE")])).toBe("CHOOSE_COPY");
    expect(picked([prestige("d", "DORMANT"), prestige("r", "RELEASED")])).toBe("CHOOSE_COPY");
  });

  it("un ordinaire présent est toujours préféré, même plus ancien que les spéciaux", () => {
    expect(picked([prestige("d", "DORMANT", 9), ordinary("o", 1)])).toBe("o");
    expect(picked([prestige("a", "ACTIVE", 9), engraved("g", 0, 9), ordinary("o", 1)])).toBe("o");
    // Le plus récent des ordinaires (règle de pickGiftCopy)
    expect(picked([ordinary("vieux", 1), ordinary("neuf", 5), prestige("d", "DORMANT", 9)])).toBe("neuf");
  });

  it("une gravée est toujours cessible, mais jamais prise par défaut", () => {
    expect(picked([engraved("g")])).toBe("CHOOSE_COPY");
    expect(picked([engraved("g", 4)])).toBe("CHOOSE_COPY");
    expect(picked([engraved("g"), prestige("d", "DORMANT")])).toBe("CHOOSE_COPY");
    expect(picked([engraved("g", 4)], "g")).toBe("g");
  });

  it("le choix d'un ordinaire revient au serveur (vitrine)", () => {
    const copies = [ordinary("vitrine", 5), ordinary("libre", 1)];
    const pick = chooseAmong(copies, null, (ordinaries) => pickGiftCopy(ordinaries, new Set(["vitrine"])));
    expect(pick).toEqual({ ok: true, copy: copies[1] });
  });
});

describe("copyRefusalCode", () => {
  it("traduit chaque raison dans le vocabulaire de la cession", () => {
    const codes = { NONE: "NOT_OWNED", CHOOSE_COPY: "CHOOSE_COPY", DORMANT: "DORMANT" } as const;
    expect((["NONE", "CHOOSE_COPY", "DORMANT"] as const satisfies readonly CopyRefusal[]).map((r) => copyRefusalCode(r, codes))).toEqual([
      "NOT_OWNED",
      "CHOOSE_COPY",
      "DORMANT",
    ]);
    // Un avis de recherche confond les deux refus : il ne prend jamais une pièce spéciale
    expect(copyRefusalCode("DORMANT", { NONE: "NOT_OWNED", CHOOSE_COPY: "SPECIAL_ONLY", DORMANT: "SPECIAL_ONLY" })).toBe("SPECIAL_ONLY");
  });

  it("une raison oubliée ne compile pas", () => {
    // @ts-expect-error DORMANT manque : la table doit couvrir chaque raison
    expect(copyRefusalCode("NONE", { NONE: "NOT_OWNED", CHOOSE_COPY: "CHOOSE_COPY" })).toBe("NOT_OWNED");
  });
});

describe("état d'un exemplaire réécrit par l'admin (copyStateAfter)", () => {
  const marks = (heritage: number, printing: number | null, tradeState: TradeState) => ({ heritage, printing, tradeState });

  it("suit le déclencheur : ordinaire et gravée FREE, carte Prestige jamais FREE, état choisi gardé", () => {
    expect(copyStateAfter(marks(0, null, "FREE"))).toBe("FREE");
    // Une ordinaire qui prend un niveau dort ; une gravée qui en prend un reste libre
    expect(copyStateAfter(marks(2, null, "FREE"))).toBe("DORMANT");
    expect(copyStateAfter(marks(2, 1, "FREE"))).toBe("FREE");
    // Gravure retirée d'une carte qui a un niveau : elle devient une carte Prestige dormante
    expect(copyStateAfter(marks(3, null, "FREE"))).toBe("DORMANT");
    for (const state of ["ACTIVE", "DORMANT", "RELEASED"] as const) {
      expect(copyStateAfter(marks(4, null, state))).toBe(state);
      // Revenue à 0, ou gravée : FREE, quel que soit l'état écrit
      expect(copyStateAfter(marks(0, null, state))).toBe("FREE");
      expect(copyStateAfter(marks(4, 2, state))).toBe("FREE");
    }
  });

  it("une dormante n'est ni en vente ni misée au casino ; partout ailleurs, elle peut l'être", () => {
    expect(DORMANT_FORBIDDEN_STATUSES).toEqual(["AUCTION", "CASINO"]);
    expect(["COLLECTION", "AUCTION", "BATTLE", "EXPEDITION", "CASINO"].filter(dormantForbidden)).toEqual(["AUCTION", "CASINO"]);
  });
});
