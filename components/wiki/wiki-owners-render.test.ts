import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import fr from "@/messages/fr.json";
import en from "@/messages/en.json";
import type { CardView } from "@/lib/boosters/view";
import type { PlayerRef } from "@/server/profile/decor";
import { WikiCardOwnersList } from "./WikiCardOwnersList";

const locale = vi.hoisted(() => ({ current: "fr" as "fr" | "en" }));
vi.mock("next-intl", async (importOriginal) => {
  const original = await importOriginal<typeof import("next-intl")>();
  return {
    ...original,
    useTranslations: (namespace: "wiki.owners") => original.createTranslator({ locale: locale.current, messages: locale.current === "fr" ? fr : en, namespace }),
  };
});
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: { href: string; children: ReactNode }) => createElement("a", { ...props, href }, children),
}));
vi.mock("next/image", () => ({
  default: ({ src, alt, className }: { src: string; alt: string; className: string }) => createElement("img", { src, alt, className }),
}));
vi.mock("@/server/actions/trades", () => ({ proposeTradeAction: vi.fn() }));
vi.mock("@/server/actions/collection", () => ({ loadCollectionPage: vi.fn() }));

const card: CardView = {
  cardId: "card-a", anilistId: 1, series: "Attack on Titan", name: "Levi", nameNative: "リヴァイ", imageUrl: "https://s4.anilist.co/levi.png",
  rank: 2, rarity: "MYTHIC", power: 100, ki: 84, spoiler: false,
};
const player = (username: string): PlayerRef => ({ id: `id-${username}`, username, image: null, isGuest: false, decor: { frame: null, nameColor: null, prestige: 0 } });

const render = (props: Partial<Parameters<typeof WikiCardOwnersList>[0]> = {}, lang: "fr" | "en" = "fr") => {
  locale.current = lang;
  return renderToStaticMarkup(createElement(WikiCardOwnersList, {
    name: "Levi", card, friends: [player("hanji")], others: [player("erwin"), player("mikasa")], othersTotal: 2, dormant: [], dormantTotal: 0,
    showFriends: true, block: null, othersBlocked: false, maxOffered: 5, allowedRarities: ["MYTHIC"], ...props,
  }));
};

describe("fiche wiki : joueurs qui possèdent la carte", () => {
  it("sépare les amis des autres joueurs, chacun avec son bouton d'échange", () => {
    const html = render();
    expect(html).toContain("Ils possèdent Levi");
    expect(html.indexOf("Tes amis")).toBeLessThan(html.indexOf("Autres joueurs"));
    expect(html).toContain('href="/u/hanji"');
    expect(html).toContain('href="/u/erwin"');
    expect(html.match(/>Demander l&#x27;échange</g)).toHaveLength(3);
    expect(html).toContain('aria-label="Demander l&#x27;échange de Levi à mikasa"');
  });

  it("annonce les joueurs non affichés et les groupes vides", () => {
    const html = render({ friends: [], othersTotal: 30 });
    expect(html).toContain("Aucun de tes amis n&#x27;a Levi pour l&#x27;instant.");
    expect(html).toContain("Et 28 autres joueurs.");
  });

  it("montre la liste sans bouton quand l'échange est impossible, avec la raison", () => {
    const guest = render({ block: "guest", showFriends: false });
    expect(guest).not.toContain("Tes amis");
    expect(guest).not.toContain(">Demander l&#x27;échange<");
    expect(guest).toContain("Crée ton compte pour demander un échange");
    expect(guest).toContain('href="/u/erwin"');
  });

  it("liste à part ceux qui ne l'ont qu'en carte Prestige dormante, sans bouton d'échange", () => {
    const html = render({ dormant: [player("armin"), player("sasha")], dormantTotal: 5 });
    expect(html).toContain("En carte Prestige dormante");
    expect(html).toContain("Ils ne l&#x27;ont qu&#x27;en carte Prestige dormante : elle ne s&#x27;échange pas.");
    // Après les deux listes d'échange, avec ses profils et le décompte de ceux qui ne sont pas affichés
    expect(html.indexOf("Autres joueurs")).toBeLessThan(html.indexOf("En carte Prestige dormante"));
    expect(html).toContain('href="/u/armin"');
    expect(html).toContain("Et 3 autres joueurs.");
    // Les trois boutons restent ceux des listes d'échange : aucun pour armin ni sasha
    expect(html.match(/>Demander l&#x27;échange</g)).toHaveLength(3);
    expect(html).not.toContain("Demander l&#x27;échange de Levi à armin");
    expect(render({ dormant: [player("armin")], dormantTotal: 1 }, "en")).toContain("As a dormant Prestige card");
  });

  it("sans détenteur en dormante, pas de liste vide", () => {
    expect(render()).not.toContain("dormante");
  });

  it("garde les boutons des amis quand les échanges hors amis sont fermés", () => {
    const html = render({ othersBlocked: true });
    expect(html.match(/>Demander l&#x27;échange</g)).toHaveLength(1);
    expect(html).toContain("Les échanges hors amis sont fermés pour le moment.");
  });
});
