// Vitrine libre, éditeur : état du compositeur et son réducteur pur (sélection, déplacements, plans, ajouts,
// retraits, historique). Chaque changement est un pas d'annulation (100 au plus) ; les petits pas répétés au
// clavier (flèches, taille, rotation) sur la même sélection se regroupent en un seul pas tant qu'ils se suivent à
// moins d'une seconde. Un geste au doigt ou à la souris n'arrive ici qu'au relâchement (« commit »). L'horloge
// est passée dans l'action (`at`, ms) : le réducteur reste pur. Un nœud verrouillé (`locked`, propre au compositeur,
// jamais enregistré ni annulé) garde sa place, sa taille et sa rotation : déplacements, taille, rotation, gestes,
// alignements l'ignorent ; on peut encore le sélectionner, changer son plan, sa monture, son miroir ou le retirer.
import { alignNodes, distributeNodes, sameSize, type AlignMode } from "./align";
import { normalizeAngle } from "./geometry";
import { compositionKey, NEW_ORNAMENT_PREFIX, nodeKey, normalizeComposition, settle, type Composition, type FreeNode, type FreeOrnamentNode } from "./model";
import type { MountId } from "./ornaments";
import { appendCards, appendCardsAt } from "./placement";

export const HISTORY_LIMIT = 100;
export const MERGE_WINDOW_MS = 1000;

export type EditorState = {
  composition: Composition;
  /** Clés des nœuds sélectionnés (nodeKey), dans l'ordre de sélection. */
  selection: string[];
  past: Composition[];
  future: Composition[];
  /** Dernier petit pas du clavier, pour regrouper les suivants. */
  merge: { tag: string; at: number } | null;
  /** Empreinte de la dernière version enregistrée (ou chargée). */
  saved: string;
  /** Prochain numéro d'id local d'un nouvel ornement. */
  nextId: number;
  /** Clés des nœuds verrouillés (hors historique). */
  locked: string[];
};

export type NodeGeometry = { key: string; x: number; y: number; w: number; rot: number };

export type EditorAction =
  | { type: "select"; keys: readonly string[]; mode?: "replace" | "add" | "toggle" }
  | { type: "selectAll" }
  | { type: "deselect" }
  /** Petit pas du clavier (pb) : regroupé avec les précédents. */
  | { type: "nudge"; dx: number; dy: number; at: number }
  /** Taille au clavier : largeur multipliée par `factor`, centre immobile. */
  | { type: "scale"; factor: number; at: number }
  /** Rotation au clavier, en degrés. */
  | { type: "rotate"; delta: number; at: number }
  /** Fin d'un geste : la géométrie de chaque nœud touché. */
  | { type: "commit"; nodes: readonly NodeGeometry[] }
  /** Cartes ajoutées au-dessus des autres : placées automatiquement, ou déposées au point `at` (pb) ; sélectionnées. */
  | { type: "addCards"; cardIds: readonly string[]; mount: MountId; seed?: number; at?: { x: number; y: number } }
  | { type: "addOrnament"; node: Omit<FreeOrnamentNode, "id"> }
  | { type: "updateOrnament"; key: string; patch: Partial<Pick<FreeOrnamentNode, "style" | "text" | "flip">> }
  | { type: "setMount"; mount: MountId }
  /** Miroir des ornements sélectionnés : tous retournés, ou tous remis à l'endroit s'ils l'étaient déjà tous. */
  | { type: "flip" }
  /** Aligner : sur la boîte commune de la sélection (deux nœuds ou plus), sur la toile pour un seul nœud. */
  | { type: "align"; mode: AlignMode }
  /** Répartir à écarts égaux (trois nœuds ou plus). */
  | { type: "distribute"; axis: "x" | "y" }
  /** Même largeur : celle du plus grand nœud sélectionné. */
  | { type: "sameSize" }
  /** Nœud amené au plan `plane` (1 = tout au fond). */
  | { type: "setPlane"; key: string; plane: number }
  /** Verrouiller ou déverrouiller des nœuds (sans pas d'annulation). */
  | { type: "lock"; keys: readonly string[]; locked: boolean }
  | { type: "remove"; keys?: readonly string[] }
  | { type: "reorder"; to: "forward" | "backward" | "front" | "back" }
  /** Composition entière remplacée (modèle, rangement, alignement, format) : un seul pas. */
  | { type: "replace"; composition: Composition }
  | { type: "undo" }
  | { type: "redo" }
  /** Nouvelle base (ouverture, « Recharger ») : historique vidé. */
  | { type: "load"; composition: Composition }
  /** Enregistrée : la version canonique du serveur (ids des nouveaux ornements) devient la base, l'historique reste. */
  | { type: "saved"; composition: Composition };

/** Ornements sans id : un id local, pour les sélectionner. */
function withLocalIds(comp: Composition, nextId: number): { composition: Composition; nextId: number } {
  let n = nextId;
  const nodes = comp.nodes.map((node) => (node.kind === "ornament" && !node.id ? { ...node, id: `${NEW_ORNAMENT_PREFIX}${n++}` } : node));
  return { composition: { format: comp.format, nodes }, nextId: n };
}

export function initEditor(composition: Composition): EditorState {
  const { composition: comp, nextId } = withLocalIds(normalizeComposition(composition), 1);
  return { composition: comp, selection: [], past: [], future: [], merge: null, saved: compositionKey(comp), nextId, locked: [] };
}

/** Le nœud est-il verrouillé ? */
export function isLocked(state: Pick<EditorState, "locked">, key: string): boolean {
  return state.locked.includes(key);
}

/** Nœuds sélectionnés qui peuvent bouger (non verrouillés). */
export function movableSelection(state: Pick<EditorState, "selection" | "locked">): string[] {
  return state.selection.filter((k) => !state.locked.includes(k));
}

export function isDirty(state: EditorState): boolean {
  return compositionKey(state.composition) !== state.saved;
}

export const canUndo = (state: EditorState) => state.past.length > 0;
export const canRedo = (state: EditorState) => state.future.length > 0;

function keysOf(comp: Composition): string[] {
  return comp.nodes.map((n, i) => nodeKey(n, i));
}

/** Sélection limitée aux nœuds présents. */
function pruned(selection: readonly string[], comp: Composition): string[] {
  const present = new Set(keysOf(comp));
  return selection.filter((k) => present.has(k));
}

/** Applique un changement : un pas d'historique, ou regroupé avec le précédent petit pas de même `tag`. */
function change(state: EditorState, next: Composition, merge?: { tag: string; at: number }, selection = state.selection): EditorState {
  const normalized = normalizeComposition(next);
  if (compositionKey(normalized) === compositionKey(state.composition)) {
    return { ...state, selection: pruned(selection, state.composition), merge: merge ?? null };
  }
  const merging = merge && state.merge && state.merge.tag === merge.tag && merge.at - state.merge.at <= MERGE_WINDOW_MS && merge.at >= state.merge.at;
  const past = merging ? state.past : [...state.past, state.composition].slice(-HISTORY_LIMIT);
  return { ...state, composition: normalized, past, future: [], merge: merge ?? null, selection: pruned(selection, normalized) };
}

/** Applique `fn` aux nœuds sélectionnés ; `movable` : seulement à ceux qui ne sont pas verrouillés. */
function mapSelected(state: EditorState, fn: (node: FreeNode) => FreeNode, movable = false): Composition {
  const wanted = new Set(movable ? movableSelection(state) : state.selection);
  const comp = state.composition;
  return { format: comp.format, nodes: comp.nodes.map((n, i) => (wanted.has(nodeKey(n, i)) ? settle(fn(n), comp.format) : n)) };
}

function reorder(comp: Composition, selected: ReadonlySet<string>, to: "forward" | "backward" | "front" | "back"): Composition {
  const items = comp.nodes.map((node, i) => ({ node, sel: selected.has(nodeKey(node, i)) }));
  if (to === "front" || to === "back") {
    const chosen = items.filter((it) => it.sel);
    const rest = items.filter((it) => !it.sel);
    const ordered = to === "front" ? [...rest, ...chosen] : [...chosen, ...rest];
    return { format: comp.format, nodes: ordered.map((it) => it.node) };
  }
  // Un plan : chaque nœud sélectionné passe au-dessus (ou au-dessous) de son voisin non sélectionné
  const arr = [...items];
  if (to === "forward") {
    for (let i = arr.length - 2; i >= 0; i--) if (arr[i].sel && !arr[i + 1].sel) [arr[i], arr[i + 1]] = [arr[i + 1], arr[i]];
  } else {
    for (let i = 1; i < arr.length; i++) if (arr[i].sel && !arr[i - 1].sel) [arr[i], arr[i - 1]] = [arr[i - 1], arr[i]];
  }
  return { format: comp.format, nodes: arr.map((it) => it.node) };
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  const comp = state.composition;
  switch (action.type) {
    case "select": {
      const present = new Set(keysOf(comp));
      const keys = action.keys.filter((k) => present.has(k));
      const mode = action.mode ?? "replace";
      if (mode === "replace") return { ...state, selection: [...new Set(keys)], merge: null };
      if (mode === "add") return { ...state, selection: [...new Set([...state.selection, ...keys])], merge: null };
      const toggled = new Set(state.selection);
      for (const k of keys) {
        if (toggled.has(k)) toggled.delete(k);
        else toggled.add(k);
      }
      return { ...state, selection: [...toggled], merge: null };
    }
    case "selectAll":
      return { ...state, selection: keysOf(comp), merge: null };
    case "deselect":
      return { ...state, selection: [], merge: null };
    case "nudge":
      if (movableSelection(state).length === 0) return state;
      return change(
        state,
        mapSelected(state, (n) => ({ ...n, x: n.x + action.dx, y: n.y + action.dy }), true),
        { tag: `nudge:${state.selection.join(",")}`, at: action.at },
      );
    case "scale":
      if (movableSelection(state).length === 0) return state;
      return change(
        state,
        mapSelected(state, (n) => ({ ...n, w: n.w * action.factor }), true),
        { tag: `scale:${state.selection.join(",")}`, at: action.at },
      );
    case "rotate":
      if (movableSelection(state).length === 0) return state;
      return change(
        state,
        mapSelected(state, (n) => ({ ...n, rot: normalizeAngle(n.rot + action.delta) }), true),
        { tag: `rotate:${state.selection.join(",")}`, at: action.at },
      );
    case "commit": {
      const byKey = new Map(action.nodes.filter((g) => !state.locked.includes(g.key)).map((g) => [g.key, g]));
      const nodes = comp.nodes.map((n, i) => {
        const g = byKey.get(nodeKey(n, i));
        return g ? { ...n, x: g.x, y: g.y, w: g.w, rot: g.rot } : n;
      });
      return change(state, { format: comp.format, nodes });
    }
    case "addCards": {
      const next = action.at
        ? appendCardsAt(comp, action.cardIds, action.mount, action.at)
        : appendCards(comp, action.cardIds, action.mount, action.seed ?? comp.nodes.length);
      const added = next.nodes.slice(comp.nodes.length).map((n, i) => nodeKey(n, comp.nodes.length + i));
      return change(state, next, undefined, added.length > 0 ? added : state.selection);
    }
    case "addOrnament": {
      const id = `${NEW_ORNAMENT_PREFIX}${state.nextId}`;
      const node = settle<FreeOrnamentNode>({ ...action.node, kind: "ornament", id }, comp.format);
      return change({ ...state, nextId: state.nextId + 1 }, { format: comp.format, nodes: [...comp.nodes, node] }, undefined, [`ornament:${id}`]);
    }
    case "updateOrnament": {
      const nodes = comp.nodes.map((n, i) => {
        if (n.kind !== "ornament" || nodeKey(n, i) !== action.key) return n;
        const updated: FreeOrnamentNode = { ...n, ...action.patch };
        if (action.patch.text === undefined && "text" in action.patch) delete updated.text;
        return settle(updated, comp.format);
      });
      return change(state, { format: comp.format, nodes });
    }
    case "setMount":
      return change(state, mapSelected(state, (n) => (n.kind === "card" ? { ...n, mount: action.mount } : n)));
    case "flip": {
      const wanted = new Set(state.selection);
      const chosen = comp.nodes.filter((n, i): n is FreeOrnamentNode => n.kind === "ornament" && wanted.has(nodeKey(n, i)));
      if (chosen.length === 0) return state;
      const flip = !chosen.every((n) => n.flip);
      return change(state, mapSelected(state, (n) => (n.kind === "ornament" ? { ...n, flip } : n)));
    }
    case "align": {
      const fixed = new Set(state.locked);
      const to = state.selection.length >= 2 ? "selection" : "canvas";
      return change(state, alignNodes(comp, state.selection, action.mode, to, fixed));
    }
    case "distribute":
      return change(state, distributeNodes(comp, state.selection, action.axis, new Set(state.locked)));
    case "sameSize":
      return change(state, sameSize(comp, state.selection, "largest", new Set(state.locked)));
    case "setPlane": {
      const from = comp.nodes.findIndex((n, i) => nodeKey(n, i) === action.key);
      if (from < 0) return state;
      const to = Math.min(comp.nodes.length, Math.max(1, Math.round(action.plane))) - 1;
      const nodes = [...comp.nodes];
      const [moved] = nodes.splice(from, 1);
      nodes.splice(to, 0, moved);
      return change(state, { format: comp.format, nodes });
    }
    case "lock": {
      const keys = new Set(action.keys);
      const locked = action.locked ? [...new Set([...state.locked, ...action.keys])] : state.locked.filter((k) => !keys.has(k));
      return { ...state, locked, merge: null };
    }
    case "remove": {
      const gone = new Set(action.keys ?? state.selection);
      if (gone.size === 0) return state;
      return change(state, { format: comp.format, nodes: comp.nodes.filter((n, i) => !gone.has(nodeKey(n, i))) });
    }
    case "reorder":
      if (state.selection.length === 0) return state;
      return change(state, reorder(comp, new Set(state.selection), action.to));
    case "replace": {
      const { composition, nextId } = withLocalIds(action.composition, state.nextId);
      return change({ ...state, nextId }, composition);
    }
    case "undo": {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      return {
        ...state,
        composition: previous,
        past: state.past.slice(0, -1),
        future: [state.composition, ...state.future].slice(0, HISTORY_LIMIT),
        merge: null,
        selection: pruned(state.selection, previous),
      };
    }
    case "redo": {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      return {
        ...state,
        composition: next,
        past: [...state.past, state.composition].slice(-HISTORY_LIMIT),
        future: state.future.slice(1),
        merge: null,
        selection: pruned(state.selection, next),
      };
    }
    case "load": {
      const fresh = initEditor(action.composition);
      // Les verrous des nœuds encore présents restent
      return { ...fresh, nextId: Math.max(fresh.nextId, state.nextId), locked: pruned(state.locked, fresh.composition) };
    }
    case "saved": {
      const { composition, nextId } = withLocalIds(normalizeComposition(action.composition), state.nextId);
      // Mêmes nœuds dans le même ordre : la sélection et les verrous suivent, les ids locaux devenant ceux de la base
      const before = keysOf(comp);
      const after = keysOf(composition);
      const follow = (keys: readonly string[]) =>
        before.length === after.length ? keys.flatMap((k) => (before.includes(k) ? [after[before.indexOf(k)]] : [])) : [];
      const locked = before.length === after.length ? follow(state.locked) : pruned(state.locked, composition);
      return { ...state, composition, selection: follow(state.selection), locked, merge: null, saved: compositionKey(composition), nextId };
    }
  }
}
