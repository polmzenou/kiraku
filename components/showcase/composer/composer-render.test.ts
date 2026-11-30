import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import fr from "@/messages/fr.json";
import type { FreeComposition, FreeShowcaseCard } from "@/lib/showcase/content";
import { compositionOf } from "@/lib/showcase/free/composer";
import type { FreeNode } from "@/lib/showcase/free/model";
import { MOUNT_IDS } from "@/lib/showcase/free/ornaments";
import { FormatPicker } from "../FormatPicker";
import { LayoutPicker } from "../LayoutPicker";
import { CardTray } from "./CardTray";
import { ContextBar, MountPicker } from "./ContextBar";
import { LayersPanel } from "./LayersPanel";
import { SelectionOverlay } from "./SelectionOverlay";
import { ShowcaseComposer } from "./ShowcaseComposer";

vi.mock("next-intl", async (importOriginal) => {
  const original = await importOriginal<typeof import("next-intl")>();
  return {
    ...original,
    useTranslations: (namespace?: string) => original.createTranslator({ locale: "fr", messages: fr, namespace: namespace as "showcase", timeZone: "Europe/Paris" }),
  };
});
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- prefetch n'est pas un attribut HTML
  Link: ({ href, children, prefetch, ...props }: { href: string; children: ReactNode; prefetch?: boolean }) => createElement("a", { ...props, href }, children),
}));
vi.mock("next/image", () => ({
  default: ({ src, alt, className }: { src: string; alt: string; className: string }) => createElement("img", { src, alt, className }),
}));
vi.mock("@/server/actions/showcases", () => ({
  saveShowcaseCompositionAction: vi.fn(),
  myThemeChoicesAction: vi.fn(),
  updateShowcaseAction: vi.fn(),
}));
vi.mock("@/server/actions/collection", () => ({ loadCollectionPage: vi.fn(() => new Promise(() => undefined)) }));

const card = (id: string, position: number, z: number, extra: Partial<FreeShowcaseCard> = {}): FreeShowcaseCard => ({
  cardId: id,
  anilistId: position,
  position,
  name: `Carte ${id}`,
  nameNative: null,
  imageUrl: `https://s4.anilist.co/${id}.png`,
  rank: 1,
  rarity: "EPIC",
  power: 50,
  ki: 50,
  appearance: {},
  series: "Série",
  spoiler: false,
  x: 3000 + position * 1000,
  y: 4000,
  w: 3000 - position * 300,
  rot: 0,
  z,
  mount: "shadow",
  ...extra,
});

const content: FreeComposition = {
  format: "3x4",
  cards: [card("a", 1, 2, { mount: "kakejiku" }), card("b", 2, 1), card("c", 3, 3)],
  ornaments: [],
};
const render = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);
const noop = () => undefined;

describe("compositeur : rendu des pièces", () => {
  it("fenêtre plein écran : ignorée par le balayage des onglets, barre du haut, dock, région annoncée", () => {
    const html = render(
      createElement(ShowcaseComposer, {
        showcaseId: "v1",
        name: "Mes héroïnes",
        theme: "tokonoma",
        content,
        version: 4,
        formats: ["3x4", "1x1"],
        maxCards: 20,
        onClose: noop,
      }),
    );
    expect(html).toContain("<dialog");
    expect(html).toContain("data-swipe-ignore");
    expect(html).toContain('class="vc-dialog"');
    for (const label of ["Quitter", "Annuler", "Rétablir", "Plus"]) expect(html).toContain(`aria-label="${label}"`);
    // Rien à enregistrer à l'ouverture
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Enregistré<\/button>/);
    // Dock : Cartes, Calques, Aperçu
    expect(html).toMatch(/vc-dock[\s\S]*Cartes[\s\S]*Calques[\s\S]*Aperçu/);
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Mes héroïnes");
    expect(html).toContain("3 / 20");
    // La toile : zone d'application avec son aide clavier
    expect(html).toContain('role="application"');
    expect(html).toContain("Tab passe d&#x27;une carte à l&#x27;autre");
  });

  it("barre de la sélection : outils, et Monture seulement s'il y a une carte", () => {
    const nodes = compositionOf(content).nodes;
    const html = render(
      createElement(ContextBar, {
        nodes: [nodes[0]],
        format: "3x4",
        tool: null,
        canForward: true,
        canBackward: false,
        onTool: noop,
        onReorder: noop,
        onScale: noop,
        onRotate: noop,
        onMount: noop,
        onRemove: noop,
      }),
    );
    for (const label of ["Avant", "Arrière", "Taille", "Rotation", "Monture", "Retirer"]) expect(html).toContain(`<span>${label}</span>`);
    expect(html).toMatch(/<button type="button" class="vc-tool" disabled="">[\s\S]*?<span>Arrière<\/span>/);
    const ornament: FreeNode = { kind: "ornament", id: "o1", ornament: "SEAL", style: "seal-maru-shu", text: "夢", x: 1, y: 1, w: 1000, rot: 0, flip: false };
    const onlyOrnament = render(
      createElement(ContextBar, { nodes: [ornament], format: "3x4", tool: null, canForward: true, canBackward: true, onTool: noop, onReorder: noop, onScale: noop, onRotate: noop, onMount: noop, onRemove: noop }),
    );
    expect(onlyOrnament).not.toContain("Monture");
  });

  it("taille et rotation : curseur pour une carte, boutons pour plusieurs", () => {
    const nodes = compositionOf(content).nodes;
    const base = { format: "3x4" as const, canForward: true, canBackward: true, onTool: noop, onReorder: noop, onScale: noop, onRotate: noop, onMount: noop, onRemove: noop };
    const size = render(createElement(ContextBar, { ...base, nodes: [nodes[0]], tool: "size" }));
    expect(size).toContain('type="range"');
    expect(size).toContain(`Largeur : ${Math.round(nodes[0].w / 100)} %`);
    const many = render(createElement(ContextBar, { ...base, nodes, tool: "rotate" }));
    expect(many).not.toContain('type="range"');
    expect(many).toContain("3 cartes : chacune tourne sur elle-même");
    expect(many).toContain('aria-label="Tourner de 15° vers la droite"');
  });

  it("montures : les huit, dessinées autour d'un carton, celle des cartes cochée", () => {
    const html = render(createElement(MountPicker, { value: "ema", onChange: noop }));
    for (const id of MOUNT_IDS) expect(html).toContain(`data-mount="${id}"`);
    expect(html.match(/role="radio"/g)).toHaveLength(MOUNT_IDS.length);
    expect(html).toMatch(/aria-checked="true"[^>]*>[\s\S]*?data-mount="ema"/);
    expect(html).toContain("Rouleau");
  });

  it("calques : du premier plan à l'arrière-plan, flèches bornées", () => {
    const comp = compositionOf(content);
    const html = render(createElement(LayersPanel, { composition: comp, content, selection: ["card:c"], onSelect: noop, onMove: noop }));
    // Chaque nom paraît deux fois (vignette de la fuda, puis la ligne) : l'ordre des premières apparitions
    const names = [...new Set([...html.matchAll(/>(Carte [abc])</g)].map((m) => m[1]))];
    expect(names).toEqual(["Carte c", "Carte a", "Carte b"]);
    expect(html).toContain("Plan 3 sur 3");
    expect(html).toMatch(/aria-label="Carte c : un plan devant" disabled=""/);
    expect(html).toMatch(/aria-label="Carte b : un plan derrière" disabled=""/);
    expect(html).toMatch(/aria-pressed="true"[\s\S]*?Carte c/);
  });

  it("sélection : poignées d'une carte (quatre coins, rotation), contour de plusieurs", () => {
    const view = { scale: 0.03, ox: 10, oy: 20 };
    const box = { cx: 5000, cy: 5000, w: 2000, h: 2800, rot: 0 };
    const one = render(createElement(SelectionOverlay, { boxes: [box], view }));
    expect(one.match(/class="vc-handle"/g)).toHaveLength(5);
    expect(one).toContain('data-handle="rotate"');
    expect(one).toContain('aria-hidden="true"');
    const two = render(createElement(SelectionOverlay, { boxes: [box, { ...box, cx: 8000 }], view }));
    expect(two).toContain("data-multi");
    expect(two).not.toContain("vc-handle");
  });

  it("bac de cartes : compteur, recherche, chargement", () => {
    const html = render(createElement(CardTray, { placed: new Set(["a"]), count: 3, max: 20, onAdd: noop, onDrop: () => false, onSelectPlaced: noop, onDragging: noop }));
    expect(html).toContain("3 / 20");
    expect(html).toContain('type="search"');
    expect(html).toContain("Touche une carte pour la poser, ou glisse-la sur la toile.");
    const full = render(createElement(CardTray, { placed: new Set<string>(), count: 20, max: 20, onAdd: noop, onDrop: () => false, onSelectPlaced: noop, onDragging: noop }));
    expect(full).toContain("Vitrine pleine : 20 cartes au plus.");
  });
});

describe("création et passage en libre", () => {
  it("formats proposés seulement, à leurs proportions", () => {
    const html = render(createElement(FormatPicker, { value: "1x1", formats: ["3x4", "1x1"], onChange: noop }));
    expect(html.match(/role="radio"/g)).toHaveLength(2);
    expect(html).toContain("Portrait 3:4");
    expect(html).not.toContain("Paysage");
    expect(html).toContain("aspect-ratio:1 / 1");
    expect(html).toMatch(/aria-checked="true"[\s\S]*?Carré 1:1/);
  });

  it("tuile « Libre » en tête des dispositions, avec sa vignette, seulement si elle est ouverte", () => {
    const html = render(createElement(LayoutPicker, { value: null, onChange: noop, free: { checked: true, maxCards: 20, onChoose: noop } }));
    expect(html.match(/role="radio"/g)).toHaveLength(17);
    expect(html.indexOf("Libre")).toBeLessThan(html.indexOf("Solo"));
    expect(html).toContain("vt-fthumb");
    expect(html).toContain("jusqu&#x27;à 20");
    expect(html).toMatch(/aria-checked="true"[^>]*title="Place, agrandis/);
    const closed = render(createElement(LayoutPicker, { value: "SOLO", onChange: noop }));
    expect(closed.match(/role="radio"/g)).toHaveLength(16);
    expect(closed).not.toContain("vt-fthumb");
  });
});
