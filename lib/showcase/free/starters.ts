// Vitrine libre, compositeur : modèles de départ appliqués à une composition existante. Les cartes déjà posées, par
// ordre d'importance (la plus grande d'abord), prennent les places d'une des 16 dispositions figées (templates.ts) ou
// d'un des 5 rangements (arrange.ts), sans monture (ombre : aucune monture n'est ajoutée d'office, le joueur la
// choisit carte par carte) ; les ornements restent où ils sont, au-dessus des cartes, dans leur ordre. Le compositeur
// l'applique en un seul pas d'annulation (qui rend aussi les montures d'avant).
import type { ShowcaseLayoutId } from "../layouts";
import { arrange, type ArrangementId } from "./arrange";
import { importanceOrder, settle, type Composition, type FreeCardNode, type FreeNode } from "./model";
import { DEFAULT_MOUNT } from "./ornaments";
import { layoutToComposition } from "./templates";

/** Un modèle : une disposition figée convertie, ou un rangement. */
export type Starter = { type: "layout"; id: ShowcaseLayoutId } | { type: "arrange"; id: ArrangementId };

/** Graine du collage : le même modèle donne la même composition. */
export const STARTER_SEED = 7;

/** Cartes de la composition, par ordre d'importance (ids). */
export function cardsByImportance(comp: Composition): string[] {
  return importanceOrder(comp.nodes.filter((n): n is FreeCardNode => n.kind === "card")).map((c) => c.cardId);
}

/**
 * La composition avec ses cartes rangées selon le modèle : même format, mêmes cartes, sans monture, plans du modèle
 * (la carte mise en avant prend la place de la vedette) ; ornements inchangés, au-dessus. Sans carte, la composition
 * est rendue telle quelle.
 */
export function applyStarter(comp: Composition, starter: Starter, seed = STARTER_SEED): Composition {
  const cards = cardsByImportance(comp);
  if (cards.length === 0) return comp;
  const ornaments = comp.nodes.filter((n) => n.kind === "ornament");
  let placed: FreeNode[];
  if (starter.type === "layout") {
    placed = layoutToComposition(starter.id, comp.format, cards, { seed }).nodes;
  } else {
    const mounts = cards.map(() => DEFAULT_MOUNT);
    const slots = arrange(starter.id, cards.length, comp.format, seed, mounts);
    placed = cards
      .map((cardId, i) => {
        const { x, y, w, rot, layer } = slots[i];
        return { i, layer, node: settle<FreeCardNode>({ kind: "card", cardId, x, y, w, rot, mount: mounts[i] }, comp.format) };
      })
      .sort((a, b) => a.layer - b.layer || a.i - b.i)
      .map((p) => p.node);
  }
  return { format: comp.format, nodes: [...placed, ...ornaments] };
}
