import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import fr from "@/messages/fr.json";
import type { FreeComposition, FreeShowcaseCard } from "@/lib/showcase/content";
import { compositionOf } from "@/lib/showcase/free/composer";
import type { FreeNode } from "@/lib/showcase/free/model";
import { MOUNT_IDS, ORNAMENT_STYLES, ornamentsDefault, ornamentStyle, SEAL_ORNAMENT_KANJI, TEXT_FAMILIES, type TextStyle } from "@/lib/showcase/free/ornaments";
import type { FreeOptions } from "@/lib/showcase/content";
import en from "@/messages/en.json";
import { FreeCanvas } from "../FreeCanvas";
import { FreeOrnament } from "../FreeOrnament";
import { FormatPicker } from "../FormatPicker";
import { LayoutPicker } from "../LayoutPicker";
import { CardTray } from "./CardTray";
import { Inspector } from "./Inspector";
import { MiniCanvas } from "./MiniCanvas";
import { OrnamentsPanel } from "./OrnamentsPanel";
import { TemplatesSheet } from "./TemplatesSheet";
import { TextSheet } from "./TextSheet";
import { ContextBar, MountPicker } from "./ContextBar";
import { LayersPanel } from "./LayersPanel";
import { SelectionOverlay } from "./SelectionOverlay";
import { ShowcaseComposer } from "./ShowcaseComposer";

vi.mock("next-intl", async (importOriginal) => {
  const original = await importOriginal<typeof import("next-intl")>();
  return {
    ...original,
    useLocale: () => "fr",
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
const options: FreeOptions = {
  formats: ["3x4", "1x1"],
  maxCards: 20,
  maxOrnaments: 24,
  ornaments: ornamentsDefault(),
  text: { enabled: true, maxLength: 32, allowed: true },
};
const ctxBase = {
  format: "3x4" as const,
  canForward: true,
  canBackward: true,
  locked: false,
  onTool: noop,
  onReorder: noop,
  onScale: noop,
  onRotate: noop,
  onAlign: noop,
  onDistribute: noop,
  onSameSize: noop,
  onMount: noop,
  onEdit: null,
  onFlip: noop,
  onLock: noop,
  onRemove: noop,
};

describe("compositeur : rendu des pièces", () => {
  it("fenêtre plein écran : ignorée par le balayage des onglets, barre du haut, dock, région annoncée", () => {
    const html = render(
      createElement(ShowcaseComposer, {
        showcaseId: "v1",
        name: "Mes héroïnes",
        theme: "tokonoma",
        content,
        version: 4,
        options,
        onClose: noop,
      }),
    );
    expect(html).toContain("<dialog");
    expect(html).toContain("data-swipe-ignore");
    expect(html).toContain('class="vc-dialog"');
    for (const label of ["Quitter", "Annuler", "Rétablir", "Plus"]) expect(html).toContain(`aria-label="${label}"`);
    // Rien à enregistrer à l'ouverture
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Enregistré<\/button>/);
    // Dock : Cartes, Ornements, Modèles, Calques, Aperçu
    expect(html).toMatch(/vc-dock[\s\S]*Cartes[\s\S]*Ornements[\s\S]*Modèles[\s\S]*Calques[\s\S]*Aperçu/);
    expect(html).toContain("--dock-n:5");
    // Inspecteur (ordinateur) : le résumé de la composition sans sélection
    expect(html).toContain('class="vc-inspect"');
    expect(html).toContain("Sélectionne une carte ou un ornement");
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Mes héroïnes");
    expect(html).toContain("3 / 20");
    // La toile : zone d'application avec son aide clavier
    expect(html).toContain('role="application"');
    expect(html).toContain("Tab passe d&#x27;un élément à l&#x27;autre");
  });

  it("barre de la sélection : outils, et Monture seulement s'il y a une carte", () => {
    const nodes = compositionOf(content).nodes;
    const html = render(
      createElement(ContextBar, { ...ctxBase, nodes: [nodes[0]], tool: null, canBackward: false }),
    );
    for (const label of ["Avant", "Arrière", "Taille", "Rotation", "Aligner", "Monture", "Verrouiller", "Retirer"]) expect(html).toContain(`<span>${label}</span>`);
    expect(html).not.toContain("Miroir");
    expect(html).not.toContain("Modifier");
    expect(html).toMatch(/<button type="button" class="vc-tool" disabled="">[\s\S]*?<span>Arrière<\/span>/);
    const ornament: FreeNode = { kind: "ornament", id: "o1", ornament: "SEAL", style: "seal-maru-shu", text: "夢", x: 1, y: 1, w: 1000, rot: 0, flip: false };
    const onlyOrnament = render(
      createElement(ContextBar, { ...ctxBase, nodes: [ornament], tool: null, onEdit: noop }),
    );
    expect(onlyOrnament).not.toContain("Monture");
    expect(onlyOrnament).toContain("<span>Miroir</span>");
    expect(onlyOrnament).toContain("<span>Modifier</span>");
    // Verrouillé : taille, rotation et aligner grisés, « Déverrouiller » enfoncé
    const locked = render(createElement(ContextBar, { ...ctxBase, nodes: [ornament], tool: null, locked: true }));
    expect(locked).toMatch(/disabled="">[\s\S]*?<span>Taille<\/span>/);
    expect(locked).toMatch(/aria-pressed="true"[^>]*>[\s\S]*?<span>Déverrouiller<\/span>/);
  });

  it("taille et rotation : curseur pour une carte, boutons pour plusieurs", () => {
    const nodes = compositionOf(content).nodes;
    const size = render(createElement(ContextBar, { ...ctxBase, nodes: [nodes[0]], tool: "size" }));
    expect(size).toContain('type="range"');
    expect(size).toContain(`Largeur : ${Math.round(nodes[0].w / 100)} %`);
    const many = render(createElement(ContextBar, { ...ctxBase, nodes, tool: "rotate" }));
    expect(many).not.toContain('type="range"');
    expect(many).toContain("3 éléments : chacun tourne sur lui-même");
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
    const html = render(
      createElement(LayersPanel, {
        composition: comp,
        content,
        selection: ["card:c"],
        locked: ["card:a"],
        nameOf: (key: string) => `Carte ${key.slice(5)}`,
        onSelect: noop,
        onMove: noop,
        onLock: noop,
      }),
    );
    expect(html).toContain('aria-label="Déverrouiller Carte a"');
    expect(html).toContain('aria-label="Verrouiller Carte b"');
    expect(html).toContain("Plan 2 sur 3 · verrouillé");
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
    const locked = render(createElement(SelectionOverlay, { boxes: [box], view, locked: true }));
    expect(locked).not.toContain("vc-handle");
    expect(locked).toContain("vc-lock-badge");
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

describe("compositeur v2 : ornements, modèles, inspecteur", () => {
  const seal = ornamentStyle("seal-maru-shu")!;
  const panel = (extra: Partial<Parameters<typeof OrnamentsPanel>[0]> = {}) =>
    render(
      createElement(OrnamentsPanel, {
        kind: "TEXT",
        onKind: noop,
        setting: ornamentsDefault(),
        text: options.text,
        sealStyle: seal,
        onSealStyle: noop,
        count: 2,
        max: 24,
        decor: true,
        onPlace: noop,
        onDrop: () => false,
        onNewText: noop,
        onDragging: noop,
        ...extra,
      }),
    );

  it("ornements : quatre onglets, compteur, étiquettes par style", () => {
    const html = panel();
    expect(html.match(/role="tab"/g)).toHaveLength(4);
    expect(html).toMatch(/aria-selected="true"[^>]*>Texte</);
    expect(html).toContain("2 / 24");
    expect(html).toContain("Nouvelle étiquette");
    for (const f of TEXT_FAMILIES) expect(html).toContain(fr.showcase.composer.ornaments.families[f.key as keyof typeof fr.showcase.composer.ornaments.families]);
  });

  it("étiquettes coupées par l'admin, ou réservées aux comptes inscrits : expliquées, sans bouton", () => {
    const closed = panel({ text: { enabled: false, maxLength: 32, allowed: true } });
    expect(closed).toContain("Les étiquettes de texte sont fermées pour le moment.");
    expect(closed).not.toContain("Nouvelle étiquette");
    const guest = panel({ text: { enabled: true, maxLength: 32, allowed: false } });
    expect(guest).toContain("réservées aux comptes inscrits");
  });

  it("sceaux : formes et les kanji avec leur sens, nom accessible", () => {
    const html = panel({ kind: "SEAL" });
    expect(html.match(/class="vc-kanji-btn"/g)).toHaveLength(SEAL_ORNAMENT_KANJI.length);
    expect(html).toContain('aria-label="Poser le sceau 夢 : rêve"');
    expect(html).toContain('title="rêve"');
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*title="Rond vermillon"/);
  });

  it("washi : huit motifs à poser ; stickers « bientôt » verrouillés ; plafond atteint", () => {
    const washi = panel({ kind: "WASHI" });
    expect(washi.match(/aria-label="Poser /g)).toHaveLength(8);
    expect(washi).toContain('data-pattern="seigaiha"');
    const stickers = panel({ kind: "STICKER" });
    expect(stickers).toContain("Les stickers arrivent bientôt");
    expect(stickers.match(/data-soon="true"/g)).toHaveLength(ORNAMENT_STYLES.filter((s) => s.kind === "STICKER").length);
    expect(stickers).toContain('aria-label="Carpe koï : bientôt disponible"');
    const full = panel({ kind: "WASHI", count: 24 });
    expect(full).toContain("24 ornements au plus");
    expect(full.match(/disabled=""/g)!.length).toBeGreaterThanOrEqual(8);
  });

  it("étiquette : compteur, aperçu, styles et couleurs, caractères refusés expliqués", () => {
    const style = ornamentStyle("text-dela-shu") as TextStyle;
    const html = render(
      createElement(TextSheet, { mode: "edit", initialText: "Mes reines ✨", initialStyle: style, setting: ornamentsDefault(), options: options.text, decor: true, onClose: noop, onSubmit: noop }),
    );
    expect(html).toContain("Modifier l&#x27;étiquette");
    expect(html).toContain("12 / 32");
    expect(html).toContain("Caractères non pris en charge : ✨");
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('maxLength="32"');
    expect(html).toContain("Vermillon");
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>[\s\S]*?Affiche/);
    // Texte saisi : échappé, jamais du HTML
    const xss = render(
      createElement(TextSheet, { mode: "edit", initialText: "<b>x</b>", initialStyle: style, setting: ornamentsDefault(), options: options.text, decor: false, onClose: noop, onSubmit: noop }),
    );
    expect(xss).not.toContain("<b>x</b>");
    // Invité : le texte reste figé, seul le style change
    const guest = render(
      createElement(TextSheet, { mode: "edit", initialText: "Kiraku", initialStyle: style, setting: ornamentsDefault(), options: { ...options.text, allowed: false }, decor: false, onClose: noop, onSubmit: noop }),
    );
    expect(guest).toMatch(/<input[^>]*disabled=""/);
    expect(guest).toContain("réservées aux comptes inscrits");
  });

  it("ornement saisissable : bouton nommé, clé du nœud, sélection et verrou ; décoratif ailleurs", () => {
    const o = { id: "o1", kind: "SEAL" as const, style: "seal-maru-shu", text: "夢", x: 5000, y: 5000, w: 1000, rot: 10, z: 3, flip: true };
    const edit = render(createElement(FreeOrnament, { ornament: o, edit: { nodeKey: "ornament:o1", label: "Sceau 夢", selected: true, locked: true, tabIndex: 0 } }));
    expect(edit).toContain('role="button"');
    expect(edit).toContain('data-node-key="ornament:o1"');
    expect(edit).toContain('aria-label="Sceau 夢"');
    expect(edit).toContain('aria-pressed="true"');
    expect(edit).toContain('data-locked="true"');
    expect(edit).toContain('data-flip="true"');
    expect(edit).not.toMatch(/^<div aria-hidden="true"/);
    const plain = render(createElement(FreeOrnament, { ornament: o }));
    expect(plain).toMatch(/^<div aria-hidden="true"/);
    expect(plain).not.toContain("data-node-key");
    // Dans la toile : le compositeur fournit les attributs, plans partagés avec les cartes
    const canvas = render(
      createElement(FreeCanvas, {
        composition: { ...content, ornaments: [o] },
        slots: [],
        label: "Toile",
        ornamentEdit: (x: { id: string }) => ({ nodeKey: `ornament:${x.id}`, label: "Sceau", selected: false, locked: false, tabIndex: -1 }),
      }),
    );
    expect(canvas).toContain('data-node-key="ornament:o1"');
    expect(canvas).toContain("--z:3");
  });

  it("modèles : cinq rangements avec miniature, seize dispositions ; grisés sans carte", () => {
    const html = render(createElement(TemplatesSheet, { format: "3x4", cards: 4, onPick: noop }));
    expect(html.match(/vt-fthumb/g)).toHaveLength(5);
    expect(html.match(/class="vt-thumb"/g)?.length ?? html.match(/vt-thumb/g)!.length).toBeGreaterThanOrEqual(16);
    for (const name of ["Grille", "Collage", "Éventail", "Pyramide", "Spirale", "Solo", "Frise"]) expect(html).toContain(name);
    const none = render(createElement(TemplatesSheet, { format: "16x9", cards: 0, onPick: noop }));
    expect(none).toContain("Pose d&#x27;abord des cartes");
    expect(none.match(/disabled=""/g)).toHaveLength(21);
  });

  it("inspecteur : champs chiffrés d'un nœud, outils d'alignement de plusieurs", () => {
    const comp = compositionOf(content);
    const keys = comp.nodes.map((n) => (n.kind === "card" ? `card:${n.cardId}` : ""));
    const base = {
      format: "3x4" as const,
      total: 3,
      planeOf: () => 2,
      nameOf: () => "Carte a",
      locked: false,
      cards: 3,
      maxCards: 20,
      ornaments: 0,
      maxOrnaments: 24,
      mountName: "kakejiku" as const,
      onField: noop,
      onPlane: noop,
      onAlign: noop,
      onDistribute: noop,
      onSameSize: noop,
      onMount: noop,
      onFlip: noop,
      onEdit: null,
      onLock: noop,
    };
    const one = render(createElement(Inspector, { ...base, nodes: [comp.nodes[0]], keys: [keys[0]] }));
    for (const label of ["X (centre)", "Y (centre)", "Largeur", "Rotation", "Plan"]) expect(one).toContain(label);
    expect(one).toContain('inputMode="decimal"');
    expect(one).toContain("Rouleau");
    expect(one).toContain("Sur la toile");
    const many = render(createElement(Inspector, { ...base, nodes: comp.nodes, keys, mountName: null }));
    expect(many).toContain("3 éléments sélectionnés");
    expect(many).toContain('aria-label="Répartir à l&#x27;horizontale, à écarts égaux"');
    expect(many).toContain("Différentes");
    const locked = render(createElement(Inspector, { ...base, nodes: [comp.nodes[0]], keys: [keys[0]], locked: true }));
    expect(locked.match(/<input[^>]*disabled=""/g)).toHaveLength(4);
  });

  it("aperçu réduit : cartes figées, sans halo", () => {
    const html = render(createElement(MiniCanvas, { content, label: "Toile" }));
    expect(html).toContain('class="vc-mini');
    expect(html).toContain("vt-free-frame");
    expect(html).not.toContain("<video");
  });

  it("chaque style et chaque famille d'ornement a un nom en français et en anglais", () => {
    for (const messages of [fr, en]) {
      const o = messages.showcase.composer.ornaments;
      for (const s of ORNAMENT_STYLES) expect(o.styles[s.id as keyof typeof o.styles], s.id).toBeTruthy();
      for (const f of TEXT_FAMILIES) expect(o.families[f.key as keyof typeof o.families], f.key).toBeTruthy();
      for (const k of SEAL_ORNAMENT_KANJI) expect(o.kanji[k.key as keyof typeof o.kanji], k.key).toBeTruthy();
    }
  });
});
