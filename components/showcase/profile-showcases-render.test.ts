import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import fr from "@/messages/fr.json";
import type { StageContent } from "@/lib/showcase/content";
import { SHOWCASE_THEMES } from "@/lib/showcase/theme-registry";
import { ProfileShowcases, type ShelfShowcase } from "./ProfileShowcases";
import { ShowcaseBanner } from "./ShowcaseBanner";

vi.mock("next-intl", async (importOriginal) => {
  const original = await importOriginal<typeof import("next-intl")>();
  return { ...original, useTranslations: (namespace: "showcase") => original.createTranslator({ locale: "fr", messages: fr, namespace }) };
});
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: { href: string; children: ReactNode }) => createElement("a", { ...props, href }, children),
}));
// La scène et le bouton « Afficher » ont leurs propres tests : ici, seulement leur place
vi.mock("./ShowcaseView", () => ({
  ShowcaseView: ({ theme, content }: { theme: string; content: StageContent }) =>
    createElement("div", { className: "vt-stage", "data-theme": theme, "data-content": content.kind === "free" ? `free:${content.format}` : content.layout }, "SCÈNE"),
}));
vi.mock("./MakeMainButton", () => ({ MakeMainButton: () => createElement("button", null, "AFFICHER") }));

const gold: ShelfShowcase = { id: "sc-1", name: "Lumière divine", layout: "PYRAMID", theme: "gold", count: 6 };
const eclat: ShelfShowcase = { id: "sc-2", name: "Nuées d'or", layout: "FAN", theme: "eclat", count: 5 };
const plain: ShelfShowcase = { id: "sc-3", name: "Effets", layout: "GRID_3X3", theme: "none", count: 9 };

const free: ShelfShowcase = {
  id: "sc-4",
  name: "Collage",
  layout: "FREE",
  theme: "none",
  count: 3,
  thumb: { format: "16x9", nodes: [{ kind: "card", x: 3000, y: 5000, w: 1800, rot: -6 }, { kind: "ornament", ornament: "SEAL", style: "seal-maru-shu", x: 8000, y: 2000, w: 900, rot: 0 }] },
};

const slots: StageContent = { kind: "slots", layout: "GRID_3X2", cards: [] };
const render = (showcases: ShelfShowcase[], isOwner: boolean, mainContent: StageContent = slots) =>
  renderToStaticMarkup(
    createElement(ProfileShowcases, { username: "Tristren", isOwner, showcases, mainContent, owned: [], linkBase: isOwner ? "/collection" : "/wiki" }),
  );

describe("bannière du profil", () => {
  it("montre l'image fixe du décor de la vitrine principale, téléphone et ordinateur", () => {
    const html = renderToStaticMarkup(createElement(ShowcaseBanner, { theme: "gold" }));
    const media = SHOWCASE_THEMES.gold.media!;
    expect(html).toContain('class="vt-banner" data-theme="gold" aria-hidden="true"');
    expect(html).toContain(`srcSet="${media.desktop.still}"`);
    expect(html).toContain(`src="${media.mobile.still}"`);
    expect(html).not.toContain("<video");
  });

  it("rien sans décor", () => {
    expect(renderToStaticMarkup(createElement(ShowcaseBanner, { theme: "none" }))).toBe("");
  });
});

describe("section Vitrines du profil", () => {
  it("le cartel suit la scène, avec le sceau du décor et le lien vers la vitrine", () => {
    const html = render([gold], true);
    expect(html.indexOf("SCÈNE")).toBeLessThan(html.indexOf("vt-plate"));
    expect(html).toContain(`>${SHOWCASE_THEMES.gold.kanji}</span>`);
    expect(html).toContain("Vitrine principale");
    expect(html).toContain('href="/u/Tristren/vitrines/sc-1"');
  });

  it("pas de sceau ni de libellé « Vitrine principale » hors décor et pour un visiteur", () => {
    const html = render([{ ...gold, theme: "none" }], false);
    expect(html).not.toContain("vt-seal");
    expect(html).not.toContain("Vitrine principale");
  });

  it("vitrine principale vide chez un visiteur : le cartel puis le message, sans scène", () => {
    const html = render([{ ...gold, count: 0 }], false);
    expect(html).not.toContain("SCÈNE");
    // Le rendu HTML échappe l'apostrophe du message
    const message = html.indexOf(fr.showcase.emptyPublic.replaceAll("'", "&#x27;"));
    expect(message).toBeGreaterThan(-1);
    expect(html.indexOf("vt-plate")).toBeLessThan(message);
  });

  it("l'étagère montre le décor de chaque vitrine (sa vignette, pas l'image fixe entière), rien pour Sans décor", () => {
    const html = render([gold, eclat, plain], true);
    const items = html.split('<li class="vt-shelf-item').slice(1);
    expect(items).toHaveLength(2);
    expect(items[0]).toContain('data-media=""');
    expect(items[0]).toContain(`src="${SHOWCASE_THEMES.eclat.media!.thumb}"`);
    expect(items[0]).not.toContain(SHOWCASE_THEMES.eclat.media!.mobile.still);
    expect(items[1]).not.toContain("data-media");
    expect(items[1]).not.toContain("<img");
  });

  it("vitrine libre : sa composition à la scène, « Libre » au cartel, sa vignette sur l'étagère", () => {
    const html = render([free, { ...free, id: "sc-5", count: 9 }, { ...plain, layout: "FREE" }], true, { kind: "free", format: "1x1", cards: [], ornaments: [] });
    expect(html).toContain('data-content="free:1x1"');
    expect(html).toContain("3 cartes · Libre");
    expect(html).toContain("9 cartes · Libre");
    const items = html.split('<li class="vt-shelf-item').slice(1);
    expect(items).toHaveLength(2);
    // Vignette au format de la toile : la carte (vedette) puis le sceau, dans l'ordre des plans
    expect(items[0]).toContain('class="vt-fthumb h-11 max-w-24" data-format="16x9"');
    expect(items[0]).toContain("--free-ratio:16 / 9");
    expect(items[0].indexOf('data-node="card" data-hero=""')).toBeLessThan(items[0].indexOf('data-node="SEAL"'));
    // Une vitrine libre sans vignette reçue (figée hier) : rien
    expect(items[1]).not.toContain("vt-fthumb");
  });
});
