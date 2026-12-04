// Graphe d'un monde de l'histoire : quels points le joueur peut jouer, d'après ceux qu'il a validés.
//
// - Un point de départ (aucune entrée) est ouvert dès que le monde l'est.
// - Un autre point s'ouvre quand l'un de ses prédécesseurs est validé.
// - Embranchement exclusif : un point `exclusive` dont une sortie est validée ferme ses autres sorties (sauf si
//   un autre prédécesseur, non exclusif ou sans choix fait, les ouvre).
// - Un monde est terminé quand l'un de ses points d'arrivée (aucune sortie) est validé ; le monde suivant
//   (ordre de l'admin, mondes actifs seulement) s'ouvre alors.

export type GraphNode = { id: string; exclusive: boolean };
export type GraphEdge = { from: string; to: string };

export type NodeState = "done" | "open" | "locked" | "closed";

export type Graph = {
  preds: Map<string, string[]>;
  succs: Map<string, string[]>;
};

export function buildGraph(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): Graph {
  const preds = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const succs = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    if (!preds.has(e.to) || !succs.has(e.from)) continue;
    preds.get(e.to)!.push(e.from);
    succs.get(e.from)!.push(e.to);
  }
  return { preds, succs };
}

export const startIds = (nodes: readonly GraphNode[], g: Graph) => nodes.filter((n) => (g.preds.get(n.id) ?? []).length === 0).map((n) => n.id);
export const endIds = (nodes: readonly GraphNode[], g: Graph) => nodes.filter((n) => (g.succs.get(n.id) ?? []).length === 0).map((n) => n.id);

/** État de chaque point pour un joueur. `worldOpen` : le monde est accessible (premier, ou précédent terminé). */
export function nodeStates(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  done: ReadonlySet<string>,
  worldOpen: boolean,
): Map<string, NodeState> {
  const g = buildGraph(nodes, edges);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const states = new Map<string, NodeState>();
  for (const n of nodes) {
    if (done.has(n.id)) {
      states.set(n.id, "done");
      continue;
    }
    if (!worldOpen) {
      states.set(n.id, "locked");
      continue;
    }
    const preds = g.preds.get(n.id) ?? [];
    if (preds.length === 0) {
      states.set(n.id, "open");
      continue;
    }
    const donePreds = preds.filter((p) => done.has(p));
    if (donePreds.length === 0) {
      states.set(n.id, "locked");
      continue;
    }
    // Ouvert si au moins un prédécesseur validé n'a pas déjà fait un autre choix exclusif
    const reachable = donePreds.some((p) => {
      if (!byId.get(p)?.exclusive) return true;
      return !(g.succs.get(p) ?? []).some((s) => s !== n.id && done.has(s));
    });
    states.set(n.id, reachable ? "open" : "closed");
  }
  return states;
}

/** Le monde est terminé : un point d'arrivée est validé. Un monde vide ne se termine jamais. */
export function worldCompleted(nodes: readonly GraphNode[], edges: readonly GraphEdge[], done: ReadonlySet<string>): boolean {
  if (nodes.length === 0) return false;
  const g = buildGraph(nodes, edges);
  return endIds(nodes, g).some((id) => done.has(id));
}

/**
 * Accès aux mondes : le premier monde actif est ouvert, chacun des suivants l'est quand le précédent est terminé.
 * `completed[i]` : le monde i (dans l'ordre) est terminé.
 */
export function worldsOpen(completed: readonly boolean[]): boolean[] {
  return completed.map((_, i) => i === 0 || completed[i - 1]);
}

export type GraphError =
  | "EMPTY"
  | "DUPLICATE_KEY"
  | "UNKNOWN_NODE"
  | "SELF_LOOP"
  | "DUPLICATE_EDGE"
  | "CYCLE"
  | "OUT_OF_BOUNDS";

/** Contrôle du graphe envoyé par l'éditeur (clés de points). Renvoie la première erreur, ou null. */
export function validateGraph(
  nodes: readonly { key: string; x: number; y: number }[],
  edges: readonly { from: string; to: string; waypoints: readonly (readonly [number, number])[] }[],
  size: { width: number; height: number },
): GraphError | null {
  if (nodes.length === 0) return "EMPTY";
  const keys = new Set<string>();
  for (const n of nodes) {
    if (keys.has(n.key)) return "DUPLICATE_KEY";
    keys.add(n.key);
    if (n.x < 0 || n.y < 0 || n.x > size.width || n.y > size.height) return "OUT_OF_BOUNDS";
  }
  const pairs = new Set<string>();
  for (const e of edges) {
    if (!keys.has(e.from) || !keys.has(e.to)) return "UNKNOWN_NODE";
    if (e.from === e.to) return "SELF_LOOP";
    const pair = `${e.from}>${e.to}`;
    if (pairs.has(pair)) return "DUPLICATE_EDGE";
    pairs.add(pair);
    if (e.waypoints.some(([x, y]) => x < 0 || y < 0 || x > size.width || y > size.height)) return "OUT_OF_BOUNDS";
  }
  // Pas de cycle (parcours en profondeur) : sinon un monde pourrait n'avoir aucun départ ou boucler
  const succs = new Map<string, string[]>([...keys].map((k) => [k, []]));
  for (const e of edges) succs.get(e.from)!.push(e.to);
  const state = new Map<string, 1 | 2>();
  const visit = (k: string): boolean => {
    if (state.get(k) === 2) return false;
    if (state.get(k) === 1) return true;
    state.set(k, 1);
    for (const s of succs.get(k)!) if (visit(s)) return true;
    state.set(k, 2);
    return false;
  };
  for (const k of keys) if (visit(k)) return "CYCLE";
  return null;
}
