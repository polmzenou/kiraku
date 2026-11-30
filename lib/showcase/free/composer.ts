// Vitrine libre, compositeur : passage entre le contenu qu'envoie le serveur (FreeComposition : cartes avec leur vue,
// par ordre d'importance, et leur plan z) et la composition de l'éditeur (nœuds dans l'ordre des plans), et cadre de
// l'aperçu visiteur (téléphone ou ordinateur). Sans React ni base.
import type { ShowcaseCard } from "@/lib/collection/view";
import type { FreeComposition, FreeShowcaseCard, FreeShowcaseOrnament } from "../content";
import { formatRatio, REFERENCE_STAGES, referenceCanvas, type FreeFormat, type ReferenceDevice } from "./formats";
import { importanceOrder, type Composition, type FreeNode, type FreeOrnamentNode } from "./model";

/** Composition de l'éditeur : cartes et ornements du contenu dans l'ordre des plans (à plan égal, cartes d'abord). */
export function compositionOf(content: FreeComposition): Composition {
  type Ranked = { z: number; order: number; node: FreeNode };
  const ranked: Ranked[] = [
    ...content.cards.map((c) => ({ z: c.z, order: 0, node: { kind: "card" as const, cardId: c.cardId, x: c.x, y: c.y, w: c.w, rot: c.rot, mount: c.mount } })),
    ...content.ornaments.map((o) => {
      const node: FreeOrnamentNode = { kind: "ornament", id: o.id, ornament: o.kind, style: o.style, x: o.x, y: o.y, w: o.w, rot: o.rot, flip: o.flip };
      if (o.text !== null) node.text = o.text;
      return { z: o.z, order: 1, node };
    }),
  ];
  ranked.sort((a, b) => a.z - b.z || a.order - b.order);
  return { format: content.format, nodes: ranked.map((r) => r.node) };
}

/** Vues des cartes du contenu, par id. */
export function viewsOf(content: FreeComposition): Map<string, ShowcaseCard> {
  return new Map(content.cards.map((c) => [c.cardId, c]));
}

/**
 * Contenu à dessiner (FreeCanvas) : cartes par ordre d'importance (position = rang, 1 = la plus grande) avec leur
 * vue, plan z = rang dans l'ordre des nœuds + 1 ; ornements dans l'ordre des plans. Une carte sans vue est omise.
 */
export function contentOf(comp: Composition, views: ReadonlyMap<string, ShowcaseCard>): FreeComposition {
  const cards: FreeShowcaseCard[] = [];
  const ornaments: FreeShowcaseOrnament[] = [];
  comp.nodes.forEach((n, i) => {
    const z = i + 1;
    if (n.kind === "card") {
      const view = views.get(n.cardId);
      if (view) cards.push({ ...view, x: n.x, y: n.y, w: n.w, rot: n.rot, z, mount: n.mount });
      return;
    }
    ornaments.push({ id: n.id ?? `#${i}`, kind: n.ornament, style: n.style, text: n.text ?? null, x: n.x, y: n.y, w: n.w, rot: n.rot, z, flip: n.flip });
  });
  return { format: comp.format, cards: importanceOrder(cards).map((c, i) => ({ ...c, position: i + 1 })), ornaments };
}

/**
 * Cadre de l'aperçu visiteur, en px : la scène de référence (téléphone de 375 px ou colonne d'ordinateur) et la toile
 * centrée dedans, comme ShowcaseStage. Avec un décor, la scène garde son format (3:4 ou 16:9) et ses marges ; sans
 * décor, elle prend le format de la toile, à la taille qu'elle aurait dans un décor (showcase.css).
 */
export function previewFrame(
  format: FreeFormat,
  device: ReferenceDevice,
  decor: boolean,
): { stage: { width: number; height: number }; canvas: { width: number; height: number; left: number; top: number } } {
  const ref = REFERENCE_STAGES[device];
  if (decor) {
    const stage = { width: ref.width, height: ref.width / ref.aspect };
    const canvas = referenceCanvas(format, device);
    return { stage, canvas: { ...canvas, left: (stage.width - canvas.width) / 2, top: (stage.height - canvas.height) / 2 } };
  }
  const ratio = formatRatio(format);
  const width = Math.min(ref.width, (ref.width / ref.aspect) * ratio);
  const canvas = { width, height: width / ratio };
  return { stage: canvas, canvas: { ...canvas, left: 0, top: 0 } };
}
