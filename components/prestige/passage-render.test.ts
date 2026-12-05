import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import fr from "@/messages/fr.json";
import en from "@/messages/en.json";
import type { PrestigeCopyView } from "@/server/prestige/queries";

// Parcours du passage rendu hors base : améliorations, actives, récapitulatif, et le bloc « Tes cartes Prestige » de
// /prestige, en français et en anglais (aucun message manquant, compteurs et niveaux justes).

vi.mock("@/server/actions/prestige", () => ({ previewRebirthAction: vi.fn(), rebirthAction: vi.fn() }));
vi.mock("@/components/collection/CardPickGrid", async () => {
  const { createElement: h } = await import("react");
  return {
    CardPickGrid: ({ unavailable }: { unavailable: (card: { cardId: string; ordinary: number }) => boolean }) =>
      h("div", { "data-grid": "pick", "data-greyed": String(unavailable({ cardId: "x", ordinary: 0 })) }),
  };
});
vi.mock("@/components/fuda/Fuda", async () => {
  const { createElement: h } = await import("react");
  return { Fuda: ({ card }: { card: { name: string; copy?: { heritage: number } } }) => h("span", { "data-card": card.name, "data-level": card.copy?.heritage ?? 0 }) };
});
vi.mock("@/i18n/navigation", async () => {
  const { createElement: h } = await import("react");
  return { Link: ({ prefetch, ...props }: Record<string, unknown>) => (void prefetch, h("a", props)) };
});
const { PassageUpgrades } = await import("./PassageUpgrades");
const { PassageActives } = await import("./PassageActives");
const { PassageRecap } = await import("./PassageRecap");
const { PrestigeCards } = await import("./PrestigeCards");

const messages = { fr, en };
const providerProps = (locale: "fr" | "en") => ({
  locale,
  messages: messages[locale],
  timeZone: "Europe/Paris",
  onError: (e: Error) => {
    throw e;
  },
  children: null,
});
const render = (element: ReactElement, locale: "fr" | "en" = "fr") => renderToStaticMarkup(createElement(NextIntlClientProvider, providerProps(locale), element));

const view = (name: string) => ({ cardId: name, anilistId: 1, name, nameNative: null, imageUrl: "x", appearance: {}, rank: 1, rarity: "MYTHIC", power: 1, ki: 1, spoiler: false, series: "S" });
const copy = (name: string, over: Partial<PrestigeCopyView> = {}): PrestigeCopyView => ({
  userCardId: `uc-${name}`,
  card: view(name),
  heritage: 1,
  printing: null,
  serial: null,
  tradeState: "DORMANT",
  status: "COLLECTION",
  copy: { heritage: 1 },
  ...over,
});
const noop = () => {};

const upgradesProps: ComponentProps<typeof PassageUpgrades> = {
  copies: [
    copy("Gojo", { tradeState: "ACTIVE", heritage: 2 }),
    copy("Levi"),
    copy("Nami", { heritage: 5 }),
    copy("Luffy", { tradeState: "RELEASED", heritage: 3 }),
    copy("Mikasa", { tradeState: "FREE", heritage: 0, printing: 1, serial: 7, copy: { heritage: 0, printing: 1, serial: 7, size: 25, seal: "初摺" } }),
  ],
  slots: 20,
  heritageMax: 5,
  selectedCopies: new Set(["uc-Levi"]),
  selectedCards: new Set(["Zoro", "Sanji"]),
  onToggleCopy: noop,
  onToggleCard: noop,
  feedback: null,
  pending: false,
  nextLabel: "Choisir mes actives",
  onCancel: noop,
  onNext: noop,
};

describe("parcours du passage", () => {
  it("améliorations : groupes par état, niveaux, niveau maximum grisé, gravée numérotée, compteur", () => {
    const html = render(createElement(PassageUpgrades, upgradesProps));
    expect(html).toContain("Tes améliorations");
    expect(html).toContain("3 / 20");
    for (const group of ["Tes cartes Prestige actives", "Tes cartes Prestige dormantes", "Tes cartes Prestige libérées", "Tes gravées", "Tes cartes ordinaires"]) {
      expect(html).toContain(group);
    }
    // Cochée : le niveau qu'elle prendra ; au maximum : grisée
    expect(html).toContain("Niveau 1 → 2");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Niveau max/);
    expect(html).toContain("n° 7 / 25");
    // Une carte sans exemplaire ordinaire est grisée dans la grille
    expect(html).toContain('data-greyed="true"');
  });

  it("actives : nouvelles cartes Prestige au niveau 1, actives actuelles d'abord, libérées hors des places", () => {
    const html = render(
      createElement(PassageActives, {
        current: [copy("Levi"), copy("Gojo", { tradeState: "ACTIVE", heritage: 2 })],
        promoted: [view("Zoro")],
        upgradedCopies: new Set(["uc-Levi"]),
        released: 2,
        slots: 20,
        selectedCopies: new Set(["uc-Gojo"]),
        selectedCards: new Set(["Zoro"]),
        onToggleCopy: noop,
        onToggleCard: noop,
        feedback: null,
        pending: false,
        onBack: noop,
        onNext: noop,
      }),
    );
    expect(html).toContain("Tes cartes actives");
    expect(html).toContain("2 / 20");
    expect(html).toContain("Tes nouvelles cartes Prestige");
    expect(html).toContain("Nouvelle");
    expect(html).toContain("Tes 2 cartes libérées restent cessibles sans prendre de place.");
    // Ce qu'il vient d'améliorer passe devant l'active non touchée ; la dormante améliorée montre son prochain niveau
    expect(html.indexOf('data-card="Levi"')).toBeLessThan(html.indexOf('data-card="Gojo"'));
    expect(html).toContain("Niveau 1 → 2");
    // Places libres : pas d'avertissement
    expect(html).not.toContain("Toutes les places sont prises");
  });

  it("actives : places toutes prises et une carte décochée, le joueur sait quoi faire", () => {
    const html = render(
      createElement(PassageActives, {
        current: [copy("Levi"), copy("Gojo", { tradeState: "ACTIVE", heritage: 2 })],
        promoted: [view("Zoro")],
        upgradedCopies: new Set<string>(),
        released: 0,
        slots: 2,
        selectedCopies: new Set(["uc-Gojo"]),
        selectedCards: new Set(["Zoro"]),
        onToggleCopy: noop,
        onToggleCard: noop,
        feedback: null,
        pending: false,
        onBack: noop,
        onNext: noop,
      }),
    );
    expect(html).toContain("Toutes les places sont prises : décoche une carte pour en rendre une autre active. Les cartes non cochées dormiront jusqu&#x27;au prochain passage.");
  });

  it("récapitulatif : chiffres du serveur, détail replié, confirmation maintenue", () => {
    const preview = {
      upgrades: [
        { userCardId: "a", name: "Gojo", before: 2, after: 3, engraved: false },
        { userCardId: "b", name: "Mikasa", before: 0, after: 1, engraved: true },
      ],
      actives: [{ userCardId: "a", name: "Gojo" }],
      dormant: 4,
      released: 1,
      departed: [{ rarity: "COMMON", count: 1234 }],
      leaving: 1234,
      zeni: 56_789,
      seals: 2,
      booster: null,
    };
    const props: ComponentProps<typeof PassageRecap> = {
      preview,
      dormantNames: ["Levi", "Zoro"],
      activeSlots: 20,
      rarities: [{ key: "COMMON", seal: "並", name: "Commune", color: "#ccc" }],
      live: true,
      pending: false,
      reduced: false,
      feedback: null,
      onHold: noop,
      onBack: noop,
    };
    const html = render(createElement(PassageRecap, props));
    expect(html).toContain("1 / 20");
    expect(html).toContain("4 cartes");
    expect(html).toContain("+2");
    expect(html).toContain("Maintiens pour lancer le passage");
    expect(html).toContain("Le détail des améliorations");
    expect(html).toContain("gravée");
    // Les cartes qui vont dormir sont nommées avant la confirmation
    expect(html).toContain("Les 2 cartes qui vont dormir");
    expect(html).toContain("Zoro");
    expect(render(createElement(PassageRecap, { ...props, dormantNames: [] }))).not.toContain("qui vont dormir");
    expect(render(createElement(PassageRecap, { ...props, live: false }))).toContain("le passage ne se lance pas d&#x27;ici");
  });

  it("« Tes cartes Prestige » : actives sur les places, dormantes, libérées, sceaux et lien vers les dormantes", () => {
    const html = render(createElement(PrestigeCards, { cards: { active: 12, dormant: 30, released: 1 }, seals: 4, slots: 20 }));
    expect(html).toContain("Tes cartes Prestige");
    expect(html).toContain("12 / 20");
    expect(html).toContain('href="/collection?special=dormant"');
    expect(render(createElement(PrestigeCards, { cards: { active: 0, dormant: 0, released: 0 }, seals: 2, slots: 20 }))).not.toContain("special=dormant");
  });

  it("se rend en anglais sans message manquant", () => {
    const htmls = [
      render(createElement(PassageUpgrades, upgradesProps), "en"),
      render(createElement(PrestigeCards, { cards: { active: 1, dormant: 2, released: 3 }, seals: 4, slots: 20 }), "en"),
    ];
    for (const html of htmls) expect(html).not.toMatch(/MISSING_MESSAGE|NaN|undefined/);
    expect(htmls[0]).toContain("Your upgrades");
    expect(htmls[1]).toContain("Release seals");
  });
});
