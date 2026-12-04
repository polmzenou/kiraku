import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import fr from "@/messages/fr.json";
import en from "@/messages/en.json";
import { UserEditor } from "./UserEditor";

vi.mock("@/server/actions/admin-users", () => ({ mutateAdminUserAction: vi.fn(), searchAdminCards: vi.fn() }));
vi.mock("next/image", () => ({ default: "img" }));

function render(locale: "fr" | "en", self = false, empty = false) {
  const providerProps = { locale, messages: locale === "fr" ? fr : en, timeZone: "UTC", onError: (e: Error) => { throw e; }, children: null };
  return renderToStaticMarkup(createElement(NextIntlClientProvider, providerProps, createElement(UserEditor, {
    userId: "player", self, ambassadorSince: null, leaderboardHiddenAt: null, leaderboardMalus: { cards: 0, mythics: 0 }, account: { username: "Player", role: self ? "ADMIN" : "USER", banned: false, profileVisibility: "PUBLIC", showCollection: true },
    stats: { boosterStock: 5, rankPoints: 100, pityCount: 7, standardCount: 8 }, coins: 1000,
    incense: { available: 4, earned: 3, bonus: 2, used: 1, activeUntil: new Date("2030-01-01T12:00:00Z") },
    superIncense: { available: 1, earned: 1, bonus: 0, used: 0, activeUntil: null, eligible: true, minPrestige: 1 },
    boosters: empty ? [] : [{ id: "type", name: "Ancien événement", active: false, count: 3, pity: 4 }],
    discoveries: 20, catalogTotal: 100, ownedCatalogCards: 5, sessions: 2,
    selectedCard: empty ? null : { id: "card", anilistId: 1, name: "Levi", imageUrl: "https://s4.anilist.co/card.jpg", rarity: "MYTHIC", rank: null, series: "Attack on Titan" },
    selectedCopies: empty ? null : { total: 3, printings: [{ printing: 1, size: 50, taken: [7, 2] }], copies: [
      { auction: null, expedition: null, casino: null, showcases: 2, id: "heir", status: "COLLECTION", heritage: 3, keptByOwner: 1, printing: null, serial: null, size: null, tradeState: "ACTIVE", obtainedAt: new Date("2026-11-01T12:00:00Z") },
      { auction: { id: "auction", bid: 1200, bidder: "Bidder", endsAt: new Date("2026-12-10T12:00:00Z") }, expedition: null, casino: null, showcases: 0, id: "engraved", status: "AUCTION", heritage: 0, keptByOwner: 0, printing: 1, serial: 7, size: 50, tradeState: "FREE", obtainedAt: new Date("2026-11-02T12:00:00Z") },
    ] },
    heritageMax: 5,
    printing: { sizes: { MYTHIC: 25 }, current: 1 },
    prestige: { seals: 3, actives: 21, activeSlots: 20 },
  })));
}

describe("rendu de la fiche admin", () => {
  it.each(["fr", "en"] as const)("affiche les commandes et les cartes hors catalogue en %s", (locale) => {
    const html = render(locale);
    expect(html).toContain('id="admin-card-form"');
    expect(html).toContain("Levi");
    expect(html).toContain("Ancien événement");
    expect(html).not.toContain("MISSING_MESSAGE");
    expect(html).not.toContain("NaN");
    // 18 formulaires de la fiche (Super Encens et sceaux compris) + prestige et gravure de chaque exemplaire affiché de la
    // carte ouverte, et l'état de la seule carte Prestige (la gravée n'en a pas)
    expect(html.match(/<form/g)).toHaveLength(23);
    expect(html).toContain('value="3"');
    // Gravée : son tirage, avec les numéros déjà sortis triés
    expect(html).toContain(locale === "fr" ? "Tirage 1 : 2 / 50 numéros sortis" : "Printing 1: 2 / 50 numbers issued");
    expect(html).toContain("2, 7");
    expect(html).toContain(locale === "fr" ? "Exemplaires du joueur (3)" : "Player&#x27;s copies (3)");
    expect(html).toContain(locale === "fr" ? "Gravée n° 7 / 50" : "Engraved no. 7 / 50");
    expect(html).toContain(locale === "fr" ? "Encens disponibles : 4" : "Incense available: 4");
    expect(html).toContain("+2");
    // Cartes Prestige : sceaux, actives au-delà des places (l'admin n'est pas plafonné), état de l'exemplaire
    expect(html).toContain(locale === "fr" ? "3 sceaux de libération." : "3 release seals.");
    expect(html).toContain(locale === "fr" ? "21 cartes Prestige actives pour 20 places au passage." : "21 active Prestige cards for 20 slots at a Prestige pass.");
    expect(html).toContain(locale === "fr" ? "État de la carte Prestige" : "Prestige card state");
    expect(html).toContain(">Active</span>");
    expect(html).toContain(locale === "fr" ? "Enlever du classement" : "Remove from leaderboard");
  });
  it("rend un catalogue vide sans erreur", () => {
    const html = render("fr", false, true);
    expect(html).toContain("Aucun type de booster");
    expect(html).toContain("sélectionne-la");
  });
  it("désactive les actions qui retireraient son propre accès", () => {
    const html = render("fr", true);
    expect(html).toMatch(/<select[^>]*disabled=""/);
    expect(html).not.toContain("Bannir ce joueur");
    expect(html).toContain("propre rôle");
  });
});
