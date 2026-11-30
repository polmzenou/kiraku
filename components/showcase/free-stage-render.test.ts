import { readFileSync } from "node:fs";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import fr from "@/messages/fr.json";
import type { FreeShowcaseCard, FreeShowcaseOrnament, StageContent } from "@/lib/showcase/content";
import { SHOWCASE_THEMES } from "@/lib/showcase/theme-registry";
import { FreeOrnament } from "./FreeOrnament";
import { FreeThumb } from "./FreeThumb";
import { ShowcaseView } from "./ShowcaseView";

vi.mock("next-intl", async (importOriginal) => {
  const original = await importOriginal<typeof import("next-intl")>();
  return { ...original, useTranslations: (namespace?: string) => original.createTranslator({ locale: "fr", messages: fr, namespace: namespace as "showcase" }) };
});
vi.mock("@/i18n/navigation", () => ({
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- prefetch n'est pas un attribut HTML
  Link: ({ href, children, prefetch, ...props }: { href: string; children: ReactNode; prefetch?: boolean }) => createElement("a", { ...props, href }, children),
}));
vi.mock("next/image", () => ({
  default: ({ src, alt, className, sizes }: { src: string; alt: string; className: string; sizes?: string }) => createElement("img", { src, alt, className, "data-sizes": sizes }),
}));

const card = (id: string, position: number, geometry: Partial<FreeShowcaseCard> = {}): FreeShowcaseCard => ({
  cardId: id,
  anilistId: position,
  position,
  name: `Carte ${id}`,
  nameNative: null,
  imageUrl: `https://s4.anilist.co/${id}.png`,
  rank: 1,
  rarity: "MYTHIC",
  power: 90,
  ki: 70,
  appearance: {},
  series: "Série",
  spoiler: false,
  x: 5000,
  y: 5000,
  w: 2000,
  rot: 0,
  z: position,
  mount: "shadow",
  ...geometry,
});

const ornament = (id: string, kind: FreeShowcaseOrnament["kind"], style: string, z: number, extra: Partial<FreeShowcaseOrnament> = {}): FreeShowcaseOrnament => ({
  id,
  kind,
  style,
  text: null,
  x: 5000,
  y: 1500,
  w: 3000,
  rot: 0,
  z,
  flip: false,
  ...extra,
});

// Cartes par ordre d'importance (ordre du DOM) ; les plans (z) mêlent cartes et ornements
const free: StageContent = {
  kind: "free",
  format: "3x4",
  cards: [
    card("grande", 1, { x: 3500, y: 4000, w: 4400, rot: -6, z: 2, mount: "kakejiku" }),
    card("moyenne", 2, { x: 7000, y: 6500, w: 3000, rot: 8, z: 5, mount: "ema" }),
    card("petite", 3, { x: 2500, y: 8500, w: 1500, rot: 0, z: 1, mount: "shelf" }),
  ],
  ornaments: [
    ornament("o-washi", "WASHI", "washi-seigaiha", 3, { flip: true }),
    ornament("o-texte", "TEXT", "text-mincho-washi", 4, { text: "<b>Mes reines</b> & co" }),
    ornament("o-sceau", "SEAL", "seal-maru-shu", 6, { text: "愛" }),
    ornament("o-sticker", "STICKER", "sticker-daruma", 7),
    ornament("o-inconnu", "WASHI", "washi-inconnu", 8),
  ],
};

const view = (content: StageContent, theme: "none" | "tokonoma" = "tokonoma", isOwner = false) =>
  renderToStaticMarkup(createElement(ShowcaseView, { name: "Collage", theme, content, owned: [], linkBase: "/wiki", isOwner }));

/** Case de la carte `id`, de sa balise ouvrante jusqu'à son nom. */
const nodeOf = (html: string, id: string) => {
  const at = html.indexOf(`Carte ${id}`);
  return html.slice(html.lastIndexOf('<li class="vt-fnode"', at), at);
};

describe("scène d'une vitrine libre", () => {
  it("toile au format choisi dans la scène du décor, cartes placées par leur centre, plan en z-index", () => {
    const html = view(free);
    expect(html).toContain('class="vt-stage" data-theme="tokonoma" data-kind="free" data-format="3x4" data-media=""');
    expect(html).toContain('class="vt-free-frame" data-format="3x4" data-decor=""');
    expect(html).toContain("--free-ratio:3 / 4");
    const grande = nodeOf(html, "grande");
    expect(grande).toContain("--x:35%;--y:40%;--w:44%;--rot:-6deg;--z:2");
    // Rayon de la carte selon son palier (44 % d'une toile 3:4 : moyenne)
    expect(grande).toContain("--fc-r:10px");
    expect(nodeOf(html, "petite")).toContain("--fc-r:7px");
    expect(nodeOf(html, "petite")).toContain("--rot:0deg;--z:1");
  });

  it("ordre du DOM = importance ; un seul contexte : cartes et ornements dans la même toile", () => {
    const html = view(free);
    const order = ["grande", "moyenne", "petite"].map((id) => html.indexOf(`Carte ${id}`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const canvas = html.slice(html.indexOf('<div class="vt-free">'));
    expect(canvas.indexOf('<ol aria-label="Vitrine Collage, 3 cartes" class="vt-fcards">')).toBe(canvas.indexOf("<ol"));
    expect(canvas).toContain('<div class="vt-forns">');
    // Aucune classe des dispositions figées : ni les habillages de thème, ni le z-index de .vt-cards ne s'y appliquent
    expect(html).not.toMatch(/class="vt-(cards|slot|mount|card)"/);
  });

  it("montures par carte, avec leurs marges ; pas d'habillage du thème", () => {
    const html = view(free);
    expect(html).toContain('<div class="vt-fmount" data-mount="kakejiku" style="--m-t:0.32;--m-r:0.1;--m-b:0.42;--m-l:0.1">');
    expect(html).toContain('data-mount="ema"');
    expect(html).toContain('data-mount="shelf"');
    expect(html.match(/<span aria-hidden="true" class="vt-fm"><\/span>/g)).toHaveLength(3);
  });

  it("les deux plus grandes cartes restent vivantes, les autres figées ; effets de rareté hors galerie", () => {
    const html = view(free);
    expect(nodeOf(html, "grande")).toContain("kf-tilt");
    const petite = html.slice(html.indexOf('data-slot="3"'));
    expect(petite).not.toContain("kf-tilt");
    expect(html).toContain('class="vt-halo"');
  });

  it("étiquette échappée, sur une ligne, taille ajustée ; sceau en kanji ; ruban washi en miroir ; sticker pas prêt et style inconnu absents", () => {
    const html = view(free);
    expect(html).toContain("&lt;b&gt;Mes reines&lt;/b&gt; &amp; co");
    expect(html).not.toContain("<b>Mes reines</b>");
    expect(html).toMatch(/data-kind="TEXT" data-font="shippori" data-tone="sumi" data-backing="washi" style="[^"]*--z:4;--ar:5;--orn-fs:[\d.]+cqw;--orn-pad:7cqw"/);
    expect(html).toContain('<span lang="ja" class="vt-forn-kanji">愛</span>');
    expect(html).toMatch(/data-kind="WASHI" data-pattern="seigaiha" data-tone="ai" data-flip="true"/);
    expect(html).not.toContain("sticker");
    expect(html).not.toContain("washi-inconnu");
    expect(html.match(/class="vt-forn"/g)).toHaveLength(3);
  });

  it("« Voir en grand » sur la toile, rien pour une toile vide", () => {
    const html = view(free);
    expect(html).toContain('class="vt-free-zoom" aria-label="Voir en grand"');
    expect(html.indexOf("vt-free-zoom")).toBeGreaterThan(html.indexOf("vt-forns"));
    const empty = view({ kind: "free", format: "16x9", cards: [], ornaments: [] }, "none", true);
    expect(empty).not.toContain("vt-free-zoom");
    expect(empty).toContain('data-theme="none" data-kind="free" data-format="16x9"');
    expect(empty).not.toContain("data-media");
    expect(empty).not.toContain("data-decor");
    expect(empty).toContain('data-empty=""');
    expect(html).not.toContain("data-empty");
  });

  it("images à la taille de la carte sur les toiles de référence", () => {
    const html = view(free);
    expect(html).toMatch(/data-sizes="\(min-width: 768px\) \d+px, \d+vw"/);
  });
});

describe("ornements", () => {
  const render = (o: FreeShowcaseOrnament) => renderToStaticMarkup(createElement(FreeOrnament, { ornament: o }));

  it("étiquette sans texte ou style d'un autre genre : rien", () => {
    expect(render(ornament("a", "TEXT", "text-dela-shu", 1))).toBe("");
    expect(render(ornament("b", "SEAL", "text-dela-shu", 1, { text: "愛" }))).toBe("");
  });

  it("le miroir retourne le support, jamais les lettres", () => {
    const html = render(ornament("c", "TEXT", "text-zen-ribbon", 2, { text: "Kiraku", flip: true }));
    expect(html).toContain('data-flip="true"');
    expect(html).toContain('<span aria-hidden="true" class="vt-forn-bg"></span><span class="vt-forn-text">Kiraku</span>');
  });

  it("lettres seules : pas de support ; texte lu par les lecteurs d'écran, sceaux et rubans cachés", () => {
    const text = render(ornament("d", "TEXT", "text-dela-kin", 2, { text: "Top 3" }));
    expect(text).not.toContain("vt-forn-bg");
    expect(text).not.toContain("aria-hidden");
    expect(render(ornament("e", "SEAL", "seal-kaku-sumi", 3, { text: "龍" }))).toMatch(/^<div aria-hidden="true" class="vt-forn" data-kind="SEAL" data-shape="square" data-tone="sumi"/);
  });
});

describe("vignette d'une vitrine libre", () => {
  it("au format de la toile, nœuds dans l'ordre des plans, la plus grande carte en vedette", () => {
    const html = renderToStaticMarkup(
      createElement(FreeThumb, {
        thumb: {
          format: "1x1",
          nodes: [
            { kind: "card", x: 2000, y: 3000, w: 1500, rot: 0 },
            { kind: "ornament", ornament: "WASHI", style: "washi-kikko", x: 5000, y: 1000, w: 2400, rot: 10 },
            { kind: "card", x: 6000, y: 6000, w: 3000, rot: -4 },
            { kind: "ornament", ornament: "STICKER", style: "sticker-koi", x: 5000, y: 5000, w: 1600, rot: 0 },
          ],
        },
        className: "h-10",
      }),
    );
    expect(html).toContain('<span aria-hidden="true" class="vt-fthumb h-10" data-format="1x1" style="--free-ratio:1 / 1">');
    expect(html.match(/data-node="/g)).toHaveLength(3);
    expect(html).toContain('data-node="WASHI" style="--x:50%;--y:10%;--w:24%;--rot:10deg;z-index:2;--ar:4"');
    expect(html.match(/data-hero/g)).toHaveLength(1);
    expect(html).toContain('data-node="card" data-hero="" style="--x:60%');
  });
});

describe("habillages de thème coupés en vitrine libre", () => {
  it("chaque règle d'habillage de case exclut la vitrine libre", () => {
    const css = readFileSync(new URL("./theme-mounts.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1].split(",").map((s) => s.trim())).filter((s) => / .vt-/.test(s));
    expect(selectors.length).toBeGreaterThan(20);
    for (const selector of selectors) expect(selector, selector).toContain(':not([data-kind="free"])');
  });

  it("le décor garde son image : la toile ne remplace pas le fond", () => {
    const html = view(free);
    expect(html).toContain(`src="${SHOWCASE_THEMES.tokonoma.media!.mobile.still}"`);
  });
});
