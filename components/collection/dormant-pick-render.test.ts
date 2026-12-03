import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import type { CollectionItem } from "@/lib/collection/view";
import type { CardCopies } from "@/server/actions/collection";
import fr from "@/messages/fr.json";
import en from "@/messages/en.json";

// Cartes Prestige dormantes dans les sélecteurs de cession, rendus hors base : la carte assombrie avec l'étiquette
// « Dormante » (et non grisée comme une carte indisponible), l'exemplaire dormant grisé et impossible à choisir dans
// CopyPicker, et la mention « arrivera dormante » devant un exemplaire Prestige proposé.

vi.mock("@/server/actions/collection", () => ({ loadCollectionPage: vi.fn(), copiesOfCardAction: vi.fn() }));
vi.mock("@/components/fuda/Fuda", async () => {
  const { createElement: h } = await import("react");
  return { Fuda: ({ card }: { card: { name: string } }) => h("span", { "data-card": card.name }) };
});
const { PickTile } = await import("./CardPickGrid");
const { CopyChoices } = await import("./CopyPicker");
const { DormantArrivalNote } = await import("../prestige/DormantArrivalNote");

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

const item = (over: Partial<CollectionItem> = {}): CollectionItem => ({
  cardId: "c1", anilistId: 1, name: "Levi", nameNative: null, imageUrl: "x", rank: 1, rarity: "MYTHIC", power: 1, ki: 1, spoiler: false, series: "S",
  copies: 2, free: 2, tradable: 0, dormant: 2, recyclable: 0, ordinary: 0, inShowcase: false, heritage: 2, engraved: false, ...over,
});
const tile = (block: boolean | "dormant", locale: "fr" | "en" = "fr") =>
  render(createElement(PickTile, { item: item(), foreign: false, checked: false, block, pickLabel: (name: string) => `Choisir ${name}`, onPick: () => {} }), locale);

describe("carte d'un sélecteur de cession", () => {
  it("dormante : assombrie, non choisissable, l'étiquette « Dormante » et une phrase pour les lecteurs d'écran", () => {
    const html = tile("dormant");
    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(html).not.toContain("disabled:opacity-40");
    expect(html).toContain("bg-sumi/40");
    expect(html).toContain(">Dormante</span>");
    expect(html).toContain('<span class="sr-only">Carte Prestige dormante : elle ne se cède pas.</span>');
    expect(tile("dormant", "en")).toContain(">Dormant</span>");
  });

  it("indisponible (aucun exemplaire en collection) : grisée comme avant, sans étiquette", () => {
    const html = tile(true);
    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(html).toContain("disabled:opacity-40");
    expect(html).not.toContain("Dormante");
  });

  it("choisissable : ni grisée, ni étiquette", () => {
    const html = tile(false);
    expect(html).not.toMatch(/<button[^>]*disabled=""/);
    expect(html).not.toContain("Dormante");
    expect(html).toContain("Choisir Levi");
  });
});

const copies = (over: Partial<CardCopies> = {}): CardCopies => ({
  ordinary: 0,
  special: [
    { userCardId: "active", heritage: 3, printing: null, serial: null, size: null, seal: null, tradeState: "ACTIVE" },
    { userCardId: "dormant", heritage: 2, printing: null, serial: null, size: null, seal: null, tradeState: "DORMANT" },
  ],
  ...over,
});
const choices = (c: CardCopies, value: string | null, locale: "fr" | "en" = "fr") =>
  render(createElement(CopyChoices, { copies: c, value, onChange: () => {}, name: "copy" }), locale);
const radio = (html: string, label: string) => html.split("<label").find((part) => part.includes(label)) ?? "";

describe("choix de l'exemplaire qui part", () => {
  it("la dormante est grisée et désactivée, l'active se choisit ; rien n'est présélectionné", () => {
    const html = choices(copies(), null);
    expect(radio(html, "héritage 3")).not.toContain('disabled=""');
    expect(radio(html, "héritage 2")).toContain('disabled=""');
    expect(radio(html, "héritage 2")).toContain(">Dormante<");
    expect(radio(html, "héritage 3")).toContain(">Active<");
    expect(html).not.toMatch(/checked=""/);
    expect(html).toContain("choisis celui qui part");
  });

  it("une carte Prestige choisie : elle arrive dormante chez son nouveau propriétaire", () => {
    const html = choices(copies(), "active");
    expect(html).toContain("Une carte Prestige arrive dormante chez son nouveau propriétaire.");
    expect(choices(copies(), "active", "en")).toContain("A Prestige card arrives dormant with its new owner.");
  });

  it("une gravée choisie : pas de mention de dormance (elle reste libre)", () => {
    const engraved = copies({ ordinary: 1, special: [{ userCardId: "eng", heritage: 1, printing: 1, serial: 7, size: 25, seal: "初摺", tradeState: "FREE" }] });
    const html = choices(engraved, "eng");
    expect(html).not.toContain("arrive dormante");
    expect(html).not.toContain("Dormante");
  });

  it("seulement des dormantes : aucun choix possible, et comment en libérer une", () => {
    const html = choices(copies({ special: [copies().special[1]] }), null);
    expect(html).toContain('disabled=""');
    expect(html).toContain("Tu n&#x27;as que des cartes Prestige dormantes de cette carte");
    expect(html).not.toContain("choisis celui qui part");
  });
});

describe("mention avant d'acquérir un exemplaire", () => {
  it("carte Prestige : arrivera dormante, en français et en anglais", () => {
    expect(render(createElement(DormantArrivalNote, { copy: { heritage: 2, printing: null } }))).toContain(
      "Cette carte Prestige arrivera dormante dans ta collection : tu ne pourras la céder qu&#x27;avec un sceau de libération.",
    );
    expect(render(createElement(DormantArrivalNote, { copy: { heritage: 1 } }), "en")).toContain("will arrive dormant in your collection");
  });

  it("ordinaire, gravée (même avec un niveau) ou exemplaire inconnu : rien", () => {
    expect(render(createElement(DormantArrivalNote, { copy: null }))).toBe("");
    expect(render(createElement(DormantArrivalNote, {}))).toBe("");
    expect(render(createElement(DormantArrivalNote, { copy: { heritage: 0, printing: null } }))).toBe("");
    expect(render(createElement(DormantArrivalNote, { copy: { heritage: 2, printing: 1, serial: 3, size: 25 } }))).toBe("");
  });
});
