import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import fr from "@/messages/fr.json";
import en from "@/messages/en.json";
import { abilityRules, DEFAULT_BATTLE_RULES } from "@/lib/battle/config";
import type { CandidateCard, DeckView } from "@/lib/battle/view";
import { DeckManager } from "./DeckManager";
import { TeamPicker } from "./TeamPicker";
import type { CandidatePool } from "./useCandidatePool";

vi.mock("@/i18n/navigation", async () => {
  const { createElement: h } = await import("react");
  return {
    Link: ({ href, ...props }: { href: string } & Record<string, unknown>) => h("a", { href, ...props }),
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
  };
});
vi.mock("@/server/actions/battle", () => ({ saveDeckAction: vi.fn(), renameDeckAction: vi.fn(), deleteDeckAction: vi.fn(), teamCandidatesAction: vi.fn() }));
// La face de la carte a ses propres tests : seuls les calques des decks comptent ici
vi.mock("@/components/fuda/Fuda", () => ({ Fuda: () => null }));

const MESSAGES = { fr, en };
const abilities = { ...abilityRules(DEFAULT_BATTLE_RULES), synergyAtkPct: 10 };

const providerProps = (locale: "fr" | "en") => ({
  locale,
  messages: MESSAGES[locale],
  timeZone: "UTC",
  onError: (e: Error) => {
    throw e;
  },
  children: null,
});

function render(locale: "fr" | "en", node: ReactElement) {
  return renderToStaticMarkup(createElement(NextIntlClientProvider, providerProps(locale), node));
}

// renderToStaticMarkup échappe les apostrophes
const html = (text: string) => text.replace(/'/g, "&#x27;");

const JJK = { key: "u-jjk", name: "Jujutsu Kaisen" };

const card = (cardId: string, universe = { key: `s-${cardId}`, name: `Série ${cardId}` }): CandidateCard => ({
  universe,
  cardId,
  anilistId: 1,
  name: `Carte ${cardId}`,
  nameNative: null,
  imageUrl: "/x.webp",
  rank: 1,
  rarity: "RARE",
  power: 50,
  ki: 50,
  hp: 150,
  spoiler: false,
  keywords: [],
  technique: "ISSEN",
  ultimate: null,
});

const ready: DeckView = { id: "d1", name: "Deck CSM", cards: [card("a"), card("b"), card("c")], unavailable: [], playable: true };
const sold: DeckView = { id: "d2", name: "Deck JJK", cards: [card("a"), card("b"), card("z")], unavailable: ["z"], playable: false };
const trio: DeckView = { id: "d3", name: "Trio", cards: [card("x", JJK), card("y", JJK), card("w", JJK)], unavailable: [], playable: true };

/** Cartes du choix d'équipe déjà chargées (le sélecteur les demande à son ouverture). */
const loaded = (candidates: CandidateCard[], lastTeam: string[] = []): CandidatePool => ({ status: "ready", candidates, lastTeam });

const manager = (decks: DeckView[], maxDecks = 10) => createElement(DeckManager, { decks, abilities, maxDecks });
const picker = (decks: DeckView[]) =>
  createElement(TeamPicker, { open: true, onClose: () => {}, pool: loaded([]), decks, abilities, confirmLabel: "OK", pending: false, onConfirm: () => {} });

describe.each(["fr", "en"] as const)("decks (%s)", (locale) => {
  const t = MESSAGES[locale].battle.decks;

  it("invite à créer un premier deck", () => {
    const out = render(locale, manager([]));
    expect(out).toContain(html(t.empty));
    expect(out).toContain(">0/10<");
    expect(out).toContain(t.new);
  });

  it("signale la carte indisponible d'un deck, sans toucher aux autres", () => {
    const out = render(locale, manager([ready, sold]));
    expect(out).toContain("Deck CSM");
    expect(out).toContain("Deck JJK");
    expect(out.split(`>${t.unavailable}<`)).toHaveLength(2);
    expect(out.split(html(t.unavailableHint))).toHaveLength(2);
    expect(out).toContain(">2/10<");
  });

  it("renvoie vers l'atelier quand il est ouvert", () => {
    expect(render(locale, manager([]))).not.toContain('href="/combat/atelier"');
    const out = render(locale, createElement(DeckManager, { decks: [], abilities, maxDecks: 10, atelier: true }));
    expect(out).toContain('href="/combat/atelier"');
  });

  it("bloque la création à la limite, même dépassée après une baisse du réglage", () => {
    const out = render(locale, manager([ready, sold], 1));
    expect(out).toMatch(new RegExp(`<button[^>]*disabled=""[^>]*>${t.new}</button>`));
    expect(out).toContain(">2/1<");
  });

  it("le choix d'équipe propose les decks, sans le deck indisponible", () => {
    const out = render(locale, picker([ready, sold]));
    expect(out).toContain(t.manage);
    expect(out).toMatch(/<button[^>]*aria-pressed="false"[^>]*>Deck CSM<\/button>/);
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Deck JJK/);
  });

  describe("synergie", () => {
    const s = MESSAGES[locale].battle.synergy;
    const preview = (name: string) => html(s.preview.replace("{universe}", name).replace("{pct}", "10"));

    it("le deck du même univers est encadré et nomme son univers ; les autres non", () => {
      const out = render(locale, manager([trio, ready]));
      expect(out).toContain(preview("Jujutsu Kaisen"));
      expect(out).not.toContain(preview("Série a"));
      expect(out.split("text-shu").length - 1).toBeGreaterThan(0);
      expect(out.split("<svg").filter((part) => part.includes('preserveAspectRatio="none"'))).toHaveLength(1);
    });

    it("le raccourci d'un deck en synergie porte le repère rouge, nommé aux lecteurs d'écran", () => {
      const out = render(locale, picker([trio, ready]));
      expect(out).toContain(`aria-label="${html(s.deckMark.replace("{universe}", "Jujutsu Kaisen"))}"`);
      expect(out).toMatch(/<button[^>]*aria-pressed="false"[^>]*>Deck CSM<\/button>/);
    });

    it("l'équipe du même univers affiche l'aperçu, sinon le rappel de la règle", () => {
      const pickerWith = (team: string[], candidates: CandidateCard[]) =>
        createElement(TeamPicker, { open: true, onClose: () => {}, pool: loaded(candidates, team), decks: [], abilities, confirmLabel: "OK", pending: false, onConfirm: () => {} });
      const same = render(locale, pickerWith(["x", "y", "w"], trio.cards));
      expect(same).toContain(preview("Jujutsu Kaisen"));
      expect(same).not.toContain(html(s.hint.replace("{pct}", "10")));
      const mixed = render(locale, pickerWith(["a", "b", "c"], ready.cards));
      expect(mixed).toContain(html(s.hint.replace("{pct}", "10")));
    });

    it("à 0 %, la synergie disparaît de l'écran", () => {
      const off = { ...abilities, synergyAtkPct: 0 };
      const out = render(locale, createElement(TeamPicker, { open: true, onClose: () => {}, pool: loaded(trio.cards, ["x", "y", "w"]), decks: [trio], abilities: off, confirmLabel: "OK", pending: false, onConfirm: () => {} }));
      expect(out).not.toContain(preview("Jujutsu Kaisen"));
      expect(out).not.toContain(html(s.hint.replace("{pct}", "0")));
      expect(out).not.toContain(html(s.deckMark.replace("{universe}", "Jujutsu Kaisen")));
    });
  });

  it("le choix d'équipe attend ses cartes (chargées à l'ouverture), puis propose de réessayer après un refus", () => {
    const team = MESSAGES[locale].battle.team;
    const sheet = (pool: CandidatePool) =>
      render(locale, createElement(TeamPicker, { open: true, onClose: () => {}, pool, decks: [ready], abilities, confirmLabel: "OK", pending: false, onConfirm: () => {} }));
    const loading = sheet({ status: "loading" });
    expect(loading).toContain(`role="status"`);
    expect(loading).toContain(team.loading);
    expect(loading).toMatch(/<button[^>]*disabled=""[^>]*>OK<\/button>/);
    const failed = sheet({ status: "error", error: "Boom", retry: () => {} });
    expect(failed).toContain(">Boom<");
    expect(failed).toContain(team.retry);
  });

  it("la dernière équipe se pré-remplit quand les cartes sont là", () => {
    const out = render(
      locale,
      createElement(TeamPicker, { open: true, onClose: () => {}, pool: loaded(ready.cards, ["a", "b", "c"]), decks: [], abilities, confirmLabel: "OK", pending: false, onConfirm: () => {} }),
    );
    expect(out).not.toMatch(/<button[^>]*disabled=""[^>]*>OK<\/button>/);
  });

  it("sans deck, le choix d'équipe n'offre qu'un lien de création", () => {
    const out = render(locale, picker([]));
    expect(out).toContain(t.create);
    expect(out).toContain('href="/combat/decks"');
    expect(out).not.toContain(t.manage);
  });

  describe("raretés permises (combat de l'histoire)", () => {
    const team = MESSAGES[locale].battle.team;
    const gold = (id: string): CandidateCard => ({ ...card(id), rarity: "GOLD" });
    const golds: DeckView = { id: "d4", name: "Trois GOLD", cards: [gold("g1"), gold("g2"), gold("g3")], unavailable: [], playable: true };
    const pool = loaded([gold("g1"), gold("g2"), gold("g3"), card("a"), card("b"), card("c")], ["g1", "g2", "g3"]);
    const sheet = (props: Record<string, unknown>, decks: DeckView[] = [golds, ready]) =>
      render(locale, createElement(TeamPicker, { open: true, onClose: () => {}, pool, decks, abilities, confirmLabel: "OK", pending: false, onConfirm: () => {}, ...props }));
    const adds = (out: string, id: string) => out.includes(html(team.add.replace("{name}", `Carte ${id}`)));

    it("les cartes hors fourchette ne sont pas proposées, la dernière équipe GOLD n'est pas reprise, le deck GOLD est grisé", () => {
      const out = sheet({ allowedRarities: ["COMMON", "RARE", "BR"], rarityNote: "Jusqu'à Black Rare" });
      expect(adds(out, "g1")).toBe(false);
      expect(adds(out, "a")).toBe(true);
      // Rien de pré-rempli : le bouton de combat attend 3 cartes
      expect(out).toMatch(/<button[^>]*disabled=""[^>]*>OK<\/button>/);
      expect(out).toMatch(new RegExp(`<button[^>]*disabled=""[^>]*>Trois GOLD<span[^>]*>${html(MESSAGES[locale].battle.decks.outOfRange)}</span>`));
      expect(out).toMatch(/<button[^>]*aria-pressed="false"[^>]*>Deck CSM<\/button>/);
      expect(out).toContain(html(team.rarityRange.replace("{rarities}", "Jusqu'à Black Rare")));
      expect(out).not.toContain(html(team.notEnoughInRange));
    });

    it("moins de 3 cartes dans la fourchette : le joueur est prévenu", () => {
      const out = sheet({ allowedRarities: ["MYTHIC"] });
      expect(out).toContain(html(team.notEnoughInRange));
    });

    it("sans fourchette (combat libre, classé) : toutes les cartes, la dernière équipe et tous les decks", () => {
      const out = sheet({});
      expect(adds(out, "a")).toBe(true);
      expect(out).not.toMatch(/<button[^>]*disabled=""[^>]*>OK<\/button>/);
      expect(out).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Trois GOLD<\/button>/);
      expect(out).not.toContain(html(MESSAGES[locale].battle.decks.outOfRange));
      expect(out).not.toContain(html(team.notEnoughInRange));
    });
  });

  it("le choix d'équipe nomme l'ulti d'une carte et propose le filtre « Ultime »", () => {
    const team = MESSAGES[locale].battle.team;
    const ult = MESSAGES[locale].battle.ultimates.HYAKKA.name;
    const gold = { ...card("g"), rarity: "GOLD", ultimate: "HYAKKA" as const };
    const out = render(
      locale,
      createElement(TeamPicker, { open: true, onClose: () => {}, pool: loaded([gold, card("a")]), decks: [], abilities, confirmLabel: "OK", pending: false, onConfirm: () => {} }),
    );
    expect(out).toContain(html(team.ultimateChip.replace("{name}", ult)));
    expect(out.split(html(team.ultimateChip.replace("{name}", ult)))).toHaveLength(2);
    expect(out).toMatch(new RegExp(`<button[^>]*aria-pressed="false"[^>]*>${html(team.ultimateFilter)}</button>`));
  });
});
