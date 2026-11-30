"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState, type CSSProperties, type KeyboardEvent, type SyntheticEvent } from "react";
import { useRouter } from "@/i18n/navigation";
import type { CollectionItem, ShowcaseCard } from "@/lib/collection/view";
import type { FreeComposition, FreeShowcaseCard } from "@/lib/showcase/content";
import { compositionOf, contentOf, viewsOf } from "@/lib/showcase/free/composer";
import { canRedo, canUndo, editorReducer, initEditor, isDirty, type NodeGeometry } from "@/lib/showcase/free/editor";
import { BASIS, type FreeFormat, type ReferenceDevice } from "@/lib/showcase/free/formats";
import { keyCommand } from "@/lib/showcase/free/gestures";
import { compositionInput, nodeKey, refitFormat } from "@/lib/showcase/free/model";
import { defaultMount, type MountId } from "@/lib/showcase/free/ornaments";
import type { ShowcaseThemeId, ThemeChoice } from "@/lib/showcase/theme-registry";
import { myThemeChoicesAction, saveShowcaseCompositionAction, updateShowcaseAction, type ShowcaseActionError } from "@/server/actions/showcases";
import { Button } from "../../ui/Button";
import { CloseIcon, IconButton } from "../../ui/IconButton";
import { Sheet } from "../../ui/Sheet";
import { FormatPicker } from "../FormatPicker";
import { ThemePicker } from "../ThemePicker";
import { CardTray } from "./CardTray";
import { cardKey, ComposerCanvas, type CanvasHandle } from "./ComposerCanvas";
import { ComposerPreview } from "./ComposerPreview";
import { ContextBar, MountPicker, type ContextTool } from "./ContextBar";
import { LayersPanel } from "./LayersPanel";
import { useDraft } from "./useDraft";
import "./composer.css";
import "../showcase.css";

/** Entrée d'historique du compositeur : le bouton retour d'Android le referme (après confirmation s'il reste des changements). */
const HISTORY_KEY = "kirakuComposer";
/** Panneaux du dock ; le lot suivant ajoute Ornements et Modèles. */
const PANELS = ["cards", "layers"] as const;
type Panel = (typeof PANELS)[number];
type SheetName = "mount" | "more" | "format" | "quit" | "conflict" | null;
type Status = "idle" | "saving" | "saved" | "error";

const icon = (d: string) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const ICONS = {
  undo: icon("M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"),
  redo: icon("m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3"),
  more: icon("M5 12h.01M12 12h.01M19 12h.01"),
  cards: icon("M7 3h10v14H7zM4 7v14h10"),
  layers: icon("m12 3 9 5-9 5-9-5 9-5ZM3 13l9 5 9-5"),
  preview: icon("M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"),
};

/** Interrupteur (aimantation, grille). */
function Switch({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex min-h-11 w-full items-center justify-between gap-3 text-left">
      <span className="min-w-0">
        <span className="block text-sm font-bold">{label}</span>
        <span className="block text-xs text-text-muted">{hint}</span>
      </span>
      <span aria-hidden="true" className={`relative h-6 w-11 shrink-0 rounded-full transition-colors motion-reduce:transition-none ${checked ? "bg-shu" : "bg-surface-2"}`}>
        <span className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-washi-paper shadow transition-transform motion-reduce:transition-none ${checked ? "translate-x-5" : ""}`} />
      </span>
    </button>
  );
}

export type ShowcaseComposerProps = {
  showcaseId: string;
  /** Nom affiché de la vitrine. */
  name: string;
  theme: ShowcaseThemeId;
  /** Composition du serveur (textes compris), et sa version ; relues seulement à l'ouverture et après « Recharger ». */
  content: FreeComposition;
  version: number;
  /** Formats proposés (showcase.free.formats) et cartes au plus (showcase.free.maxCards). */
  formats: readonly FreeFormat[];
  maxCards: number;
  onClose: () => void;
  /** Décor changé depuis le compositeur (déjà enregistré). */
  onThemeChange?: (theme: ShowcaseThemeId) => void;
};

/**
 * Compositeur d'une vitrine libre, cartes seulement : plein écran dans un <dialog> natif (focus piégé, défilement de
 * la page bloqué, bouton retour d'Android), toile au centre (ComposerCanvas), barre du haut (Quitter, Annuler,
 * Rétablir, Plus, Enregistrer), barre de la sélection, dock (Cartes, Calques, Aperçu ; un tiroir sur téléphone, une
 * colonne sur ordinateur). Tout se fait en local (réducteur de l'éditeur, 100 pas d'annulation, brouillon dans le
 * navigateur) jusqu'au bouton Enregistrer : une seule action par enregistrement, avec la version lue ; conflit
 * (« Recharger » ou « Garder la mienne »), cartes qui ne sont plus à soi (retirées, expliqué), autres refus affichés.
 * Clavier : flèches, + et −, [ et ], Page précédente et suivante, Suppr, Ctrl + Z, Ctrl + Maj + Z, Ctrl + S, Échap ;
 * chaque changement est annoncé aux lecteurs d'écran.
 */
export function ShowcaseComposer(props: ShowcaseComposerProps) {
  const { showcaseId, name, formats, onClose, onThemeChange } = props;
  const t = useTranslations("showcase");
  const tc = useTranslations("showcase.composer");
  const router = useRouter();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<CanvasHandle>(null);
  const [views] = useState(() => viewsOf(props.content));
  const [viewsTick, setViewsTick] = useState(0);
  const [initial] = useState(() => initEditor(compositionOf(props.content)));
  const [state, dispatch] = useReducer(editorReducer, initial);
  const [version, setVersion] = useState(props.version);
  const [theme, setTheme] = useState(props.theme);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<ShowcaseActionError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [preview, setPreview] = useState(false);
  const [device, setDevice] = useState<ReferenceDevice>("phone");
  const [tool, setTool] = useState<ContextTool | null>(null);
  const [sheet, setSheet] = useState<SheetName>(null);
  const [pendingFormat, setPendingFormat] = useState<FreeFormat | null>(null);
  const [conflict, setConflict] = useState<number | null>(null);
  const [magnet, setMagnet] = useState(true);
  const [grid, setGrid] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [themes, setThemes] = useState<ThemeChoice[] | null>(null);
  const [live, setLive] = useState("");
  const awaitingReload = useRef<number | null>(null);
  const saving = useRef(false);
  const popped = useRef(false);
  const closing = useRef(false);
  const latest = useRef({ state, version, content: props.content });

  const content = useMemo(
    () => contentOf(state.composition, views),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- viewsTick suit les vues ajoutées à la carte des vues
    [state.composition, views, viewsTick],
  );
  const dirty = isDirty(state);
  const count = content.cards.length;
  const maxCards = Math.max(props.maxCards, count);
  const selected = useMemo(() => new Set(state.selection), [state.selection]);
  const selectedNodes = state.composition.nodes.filter((n, i) => selected.has(nodeKey(n, i)));
  const isSaving = status === "saving";

  useEffect(() => {
    latest.current = { state, version, content };
  });

  const draft = useDraft({ showcaseId, composition: state.composition, version, views, dirty, serverKey: initial.saved });

  /** Annonce polie aux lecteurs d'écran (une espace insécable de plus pour relire un même message). */
  const announce = useCallback((message: string) => setLive((prev) => (prev === message ? `${message} ` : message)), []);

  const nameOf = useCallback((key: string) => {
    const id = key.startsWith("card:") ? key.slice(5) : null;
    return (id && latest.current.content.cards.find((c) => c.cardId === id)?.name) || tc("node");
  }, [tc]);

  // --- Ouverture : fenêtre modale, historique, défilement de la page bloqué ---
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    // Focus sur la toile (et non sur « Quitter », premier bouton) : Tab y mène aux cartes
    canvas.current?.focusStage();
    if (!(window.history.state as Record<string, unknown> | null)?.[HISTORY_KEY]) window.history.pushState({ [HISTORY_KEY]: true }, "");
    const onPop = () => {
      if (isDirty(latest.current.state) && !closing.current) {
        // Des changements non enregistrés : on reste, et l'on demande
        window.history.pushState({ [HISTORY_KEY]: true }, "");
        setSheet("quit");
        return;
      }
      popped.current = true;
      dialog.current?.close();
    };
    window.addEventListener("popstate", onPop);
    const html = document.documentElement;
    const overflow = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      window.removeEventListener("popstate", onPop);
      html.style.overflow = overflow;
    };
  }, []);

  // « Recharger » après un conflit : la page rafraîchie apporte la version du serveur
  useEffect(() => {
    const wanted = awaitingReload.current;
    if (wanted === null || props.version < wanted) return;
    awaitingReload.current = null;
    for (const c of props.content.cards) views.set(c.cardId, c);
    dispatch({ type: "load", composition: compositionOf(props.content) });
    setVersion(props.version);
    draft.clear();
    setNotice(tc("reloaded"));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seulement quand la page rafraîchie arrive
  }, [props.version, props.content]);

  // Décors proposés : chargés à la première ouverture de « Plus »
  useEffect(() => {
    if (sheet !== "more" || themes) return;
    void myThemeChoicesAction({}).then(
      (res) => setThemes(res.ok ? res.themes : []),
      () => setThemes([]),
    );
  }, [sheet, themes]);

  const close = useCallback(() => {
    closing.current = true;
    dialog.current?.close();
  }, []);

  const requestClose = useCallback(() => {
    if (isDirty(latest.current.state)) setSheet("quit");
    else close();
  }, [close]);

  const handleClose = (e: SyntheticEvent<HTMLDialogElement>) => {
    // React fait remonter la fermeture d'une feuille ouverte par-dessus : seule la nôtre compte
    if (e.target !== dialog.current) return;
    // Fermé autrement que par le bouton retour : on retire l'entrée d'historique ajoutée à l'ouverture
    if (!popped.current && (window.history.state as Record<string, unknown> | null)?.[HISTORY_KEY]) window.history.back();
    onClose();
  };

  // --- Enregistrement ---
  const save = useCallback(
    async (opts: { then?: "close"; version?: number } = {}) => {
      if (saving.current) return;
      saving.current = true;
      setStatus("saving");
      setError(null);
      setNotice(null);
      const sent = latest.current.state.composition;
      const res = await saveShowcaseCompositionAction({
        showcaseId,
        version: opts.version ?? latest.current.version,
        composition: compositionInput(sent),
      }).catch(() => ({ ok: false as const, error: "UNAVAILABLE" as const, version: undefined, missing: undefined, index: undefined }));
      saving.current = false;
      if (res.ok) {
        dispatch({ type: "saved", composition: res.composition });
        setVersion(res.version);
        draft.clear();
        setStatus("saved");
        announce(tc("live.saved"));
        if (opts.then === "close") close();
        return;
      }
      if (res.error === "STALE") {
        setStatus("idle");
        setConflict(res.version ?? null);
        setSheet("conflict");
        return;
      }
      if (res.error === "NOT_OWNED" && res.missing && res.missing.length > 0) {
        // Cartes parties (marché, échange, cadeau…) : retirées de la composition, à enregistrer de nouveau
        dispatch({ type: "remove", keys: res.missing.map(cardKey) });
        setStatus("idle");
        setNotice(tc("notOwned", { count: res.missing.length }));
        announce(tc("notOwned", { count: res.missing.length }));
        return;
      }
      setStatus("error");
      setError(res.error);
      announce(t(`errors.${res.error}`));
      const node = res.index === undefined ? undefined : sent.nodes[res.index];
      if (node) dispatch({ type: "select", keys: [nodeKey(node, res.index!)] });
    },
    [showcaseId, draft, announce, tc, t, close],
  );

  const reload = () => {
    awaitingReload.current = conflict ?? latest.current.version + 1;
    setSheet(null);
    setNotice(tc("reloading"));
    router.refresh();
  };

  // --- Changements ---
  const select = useCallback(
    (keys: readonly string[], mode: "replace" | "add" | "toggle") => {
      dispatch({ type: "select", keys, mode });
      if (mode === "replace" && keys.length === 1) announce(tc("live.selected", { name: nameOf(keys[0]) }));
    },
    [announce, nameOf, tc],
  );
  const deselect = useCallback(() => dispatch({ type: "deselect" }), []);

  const commit = useCallback(
    (nodes: NodeGeometry[], kind: "move" | "resize" | "rotate" | "pinch") => {
      dispatch({ type: "commit", nodes });
      const [first] = nodes;
      if (!first) return;
      if (nodes.length > 1) announce(tc("live.movedMany", { count: nodes.length }));
      else if (kind === "resize") announce(tc("live.resized", { name: nameOf(first.key), value: Math.round(first.w / (BASIS / 100)) }));
      else if (kind === "rotate") announce(tc("live.rotated", { name: nameOf(first.key), value: first.rot }));
      else if (kind === "pinch") announce(tc("live.transformed", { name: nameOf(first.key), value: Math.round(first.w / (BASIS / 100)), angle: first.rot }));
      else announce(tc("live.moved", { name: nameOf(first.key), x: Math.round(first.x / 100), y: Math.round(first.y / 100) }));
    },
    [announce, nameOf, tc],
  );

  const addCard = useCallback(
    (item: CollectionItem, at?: { x: number; y: number }) => {
      if (latest.current.content.cards.length >= maxCards) {
        setNotice(tc("tray.full", { max: maxCards }));
        return;
      }
      const view: ShowcaseCard = { ...item, position: 0 };
      views.set(item.cardId, view);
      setViewsTick((n) => n + 1);
      dispatch({ type: "addCards", cardIds: [item.cardId], mount: defaultMount(theme, false), ...(at ? { at } : {}) });
      announce(tc("live.added", { name: item.name }));
    },
    [maxCards, views, theme, announce, tc],
  );

  const removeSelection = () => {
    const names = latest.current.state.selection.map(nameOf);
    if (names.length === 0) return;
    dispatch({ type: "remove" });
    setTool(null);
    announce(names.length === 1 ? tc("live.removed", { name: names[0] }) : tc("live.removedMany", { count: names.length }));
    canvas.current?.focusStage();
  };

  const reorder = (to: "forward" | "backward" | "front" | "back") => {
    dispatch({ type: "reorder", to });
    announce(tc(`live.${to}`));
  };

  const undo = () => {
    if (!canUndo(latest.current.state)) return;
    dispatch({ type: "undo" });
    announce(tc("live.undone"));
  };
  const redo = () => {
    if (!canRedo(latest.current.state)) return;
    dispatch({ type: "redo" });
    announce(tc("live.redone"));
  };

  const chooseTheme = (next: ShowcaseThemeId) => {
    setSheet(null);
    if (next === theme) return;
    const before = latest.current.version;
    void updateShowcaseAction({ showcaseId, theme: next }).then(
      (res) => {
        if (!res.ok) {
          setStatus("error");
          setError(res.error);
          return;
        }
        setTheme(next);
        onThemeChange?.(next);
        // La version suit le changement de décor, sauf si autre chose a été enregistré entre-temps (conflit gardé)
        if (res.version === before + 1) setVersion(res.version);
        announce(tc("live.theme"));
      },
      () => {
        setStatus("error");
        setError("UNAVAILABLE");
      },
    );
  };

  // --- Clavier ---
  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    const target = e.target as HTMLElement;
    // Feuilles ouvertes par-dessus (leur propre <dialog>) et champs de saisie : leurs touches
    if (target.closest("dialog") !== dialog.current || target.matches("input, textarea, select, [contenteditable]")) return;
    const cmd = keyCommand(e);
    if (!cmd) return;
    const onCanvas = target === dialog.current || target.closest(".vc-stage") !== null;
    const editing = !preview && !isSaving && onCanvas && latest.current.state.selection.length > 0;
    const at = e.timeStamp;
    switch (cmd.type) {
      case "nudge":
        if (!editing) return;
        e.preventDefault();
        dispatch({ type: "nudge", dx: cmd.dx, dy: cmd.dy, at });
        return;
      case "scale":
        if (!editing) return;
        e.preventDefault();
        dispatch({ type: "scale", factor: cmd.factor, at });
        return;
      case "rotate":
        if (!editing) return;
        e.preventDefault();
        dispatch({ type: "rotate", delta: cmd.delta, at });
        return;
      case "reorder":
        if (!editing) return;
        e.preventDefault();
        reorder(cmd.to);
        return;
      case "remove":
        if (!editing) return;
        e.preventDefault();
        removeSelection();
        return;
      case "undo":
      case "redo":
        if (preview || isSaving) return;
        e.preventDefault();
        if (cmd.type === "undo") undo();
        else redo();
        return;
      case "save":
        e.preventDefault();
        if (isDirty(latest.current.state)) void save();
        return;
      case "selectAll":
        if (preview || !onCanvas) return;
        e.preventDefault();
        dispatch({ type: "selectAll" });
        announce(tc("live.selectedMany", { count: latest.current.state.composition.nodes.length }));
        return;
      case "escape":
        e.preventDefault();
        escape();
        return;
    }
  };

  /** Échap : ferme ce qui est ouvert (réglage, panneau), puis désélectionne, puis propose de quitter. */
  const escape = () => {
    if (tool) setTool(null);
    else if (panel) setPanel(null);
    else if (latest.current.state.selection.length > 0) deselect();
    else requestClose();
  };

  // Échap natif du <dialog> : passe par la même confirmation
  const onCancel = (e: SyntheticEvent<HTMLDialogElement>) => {
    if (e.target !== dialog.current) return;
    e.preventDefault();
    escape();
  };

  const cardLabel = useCallback(
    (card: FreeShowcaseCard) => tc("cardLabel", { name: card.name, plane: card.z, total: latest.current.state.composition.nodes.length }),
    [tc],
  );

  const commonMount = (() => {
    const mounts = new Set(selectedNodes.flatMap((n) => (n.kind === "card" ? [n.mount] : [])));
    return mounts.size === 1 ? ([...mounts][0] as MountId) : null;
  })();
  const keysOf = state.composition.nodes.map((n, i) => nodeKey(n, i));
  const canForward = keysOf.some((k, i) => selected.has(k) && keysOf.slice(i + 1).some((x) => !selected.has(x)));
  const canBackward = keysOf.some((k, i) => selected.has(k) && keysOf.slice(0, i).some((x) => !selected.has(x)));
  const tab: Panel = panel ?? "cards";
  const label = t("stageLabel", { name, count });
  const saveLabel = isSaving ? tc("saving") : dirty ? tc("save") : tc("saved");

  const togglePanel = (p: Panel) => {
    setPreview(false);
    setPanel((cur) => (cur === p ? null : p));
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      data-swipe-ignore
      className="vc-dialog"
      onKeyDown={onKeyDown}
      onCancel={onCancel}
      onClose={handleClose}
    >
      <div className="vc-root">
        <header className="vc-top">
          <IconButton aria-label={tc("quit")} onClick={requestClose}>
            <CloseIcon />
          </IconButton>
          <IconButton aria-label={tc("undo")} disabled={!canUndo(state) || isSaving} onClick={undo} className="disabled:opacity-35">
            {ICONS.undo}
          </IconButton>
          <IconButton aria-label={tc("redo")} disabled={!canRedo(state) || isSaving} onClick={redo} className="disabled:opacity-35">
            {ICONS.redo}
          </IconButton>
          <div className="vc-top-title">
            <h2 id={titleId} className="truncate font-title text-sm font-bold">
              <span className="sr-only">{tc("title")} : </span>
              {name}
            </h2>
            <p className="truncate text-xs text-text-muted tabular-nums">{tc("subtitle", { count, max: maxCards })}</p>
          </div>
          <button type="button" className="vc-tool" data-wide-only aria-pressed={preview} onClick={() => setPreview((p) => !p)}>
            {ICONS.preview}
            <span>{tc("dock.preview")}</span>
          </button>
          <IconButton aria-label={tc("more.title")} aria-haspopup="dialog" onClick={() => setSheet("more")}>
            {ICONS.more}
          </IconButton>
          <Button type="button" size="sm" variant={dirty ? "primary" : "secondary"} disabled={!dirty || isSaving} onClick={() => void save()} className="ml-1">
            {saveLabel}
          </Button>
        </header>

        <div className="vc-body">
          <aside className="vc-side" aria-label={tc(`dock.${tab}`)} data-open={panel !== null || undefined} data-dragging={dragging || undefined}>
            <div className="flex items-center gap-1 border-b border-border px-2 py-1">
              {PANELS.map((p) => (
                <button key={p} type="button" className="vc-tool" data-row aria-pressed={tab === p} onClick={() => setPanel(p)}>
                  {ICONS[p]}
                  <span>{tc(`dock.${p}`)}</span>
                </button>
              ))}
              <span className="flex-1" />
              <IconButton aria-label={tc("closePanel")} onClick={() => setPanel(null)} className="lg:hidden">
                <CloseIcon />
              </IconButton>
            </div>
            {tab === "cards" ? (
              <CardTray
                placed={new Set(content.cards.map((c) => c.cardId))}
                count={count}
                max={maxCards}
                onAdd={(item) => addCard(item)}
                onDrop={(item, x, y) => {
                  const at = canvas.current?.dropPoint(x, y);
                  if (!at) return false;
                  addCard(item, at);
                  return true;
                }}
                onSelectPlaced={(cardId) => {
                  select([cardKey(cardId)], "replace");
                  if (!window.matchMedia("(min-width: 64rem)").matches) setPanel(null);
                }}
                onDragging={setDragging}
              />
            ) : (
              <LayersPanel
                composition={state.composition}
                content={content}
                selection={state.selection}
                onSelect={(key, additive) => select([key], additive ? "toggle" : "replace")}
                onMove={(key, to) => {
                  dispatch({ type: "select", keys: [key] });
                  reorder(to);
                }}
              />
            )}
          </aside>

          <div className="vc-main">
            {preview ? (
              <ComposerPreview content={content} theme={theme} label={label} device={device} onDevice={setDevice} />
            ) : (
              <ComposerCanvas
                ref={canvas}
                composition={state.composition}
                content={content}
                selection={state.selection}
                theme={theme}
                label={label}
                magnet={magnet}
                grid={grid}
                disabled={isSaving}
                cardLabel={cardLabel}
                onSelect={select}
                onDeselect={deselect}
                onCommit={commit}
                empty={
                  <div className="flex max-w-72 flex-col items-center gap-3 rounded-card border border-border bg-surface/95 p-4 text-center shadow-float">
                    <p className="font-title font-bold">{tc("empty.title")}</p>
                    <p className="text-sm text-text-muted">{tc("empty.body")}</p>
                    <Button type="button" variant="primary" onClick={() => setPanel("cards")}>
                      {tc("empty.add")}
                    </Button>
                  </div>
                }
              />
            )}
            {(error || notice) && (
              <div className="vc-status" role="status">
                <p className={`rounded-pill border border-border bg-surface/95 px-3 py-1.5 text-center text-xs font-bold shadow-float ${error ? "text-shu" : "text-text"}`}>
                  {error ? t(`errors.${error}`) : notice}
                </p>
              </div>
            )}
            {!preview && selectedNodes.length > 0 && (
              <ContextBar
                nodes={selectedNodes}
                format={state.composition.format}
                tool={tool}
                canForward={canForward}
                canBackward={canBackward}
                onTool={setTool}
                onReorder={reorder}
                onScale={(factor) => dispatch({ type: "scale", factor, at: performance.now() })}
                onRotate={(delta) => dispatch({ type: "rotate", delta, at: performance.now() })}
                onMount={() => setSheet("mount")}
                onRemove={removeSelection}
              />
            )}
          </div>
        </div>

        <nav className="vc-dock" aria-label={tc("dock.label")} style={{ "--dock-n": PANELS.length + 1 } as CSSProperties}>
          {PANELS.map((p) => (
            <button key={p} type="button" className="vc-tool" aria-pressed={panel === p && !preview} onClick={() => togglePanel(p)}>
              {ICONS[p]}
              <span>{tc(`dock.${p}`)}</span>
            </button>
          ))}
          <button
            type="button"
            className="vc-tool"
            aria-pressed={preview}
            onClick={() => {
              setPanel(null);
              setPreview((p) => !p);
            }}
          >
            {ICONS.preview}
            <span>{tc("dock.preview")}</span>
          </button>
        </nav>
      </div>

      <p aria-live="polite" className="sr-only">
        {live}
      </p>

      {sheet === "mount" && (
        <Sheet open onClose={() => setSheet(null)} title={tc("mounts.title")} wide>
          <p className="text-sm text-text-muted">{tc("mounts.hint")}</p>
          <MountPicker
            value={commonMount}
            onChange={(mount) => {
              dispatch({ type: "setMount", mount });
              setSheet(null);
              announce(tc("live.mount", { mount: tc(`mounts.${mount}.name`) }));
            }}
          />
        </Sheet>
      )}

      {sheet === "more" && (
        <Sheet open onClose={() => setSheet(null)} title={tc("more.title")} wide>
          <section className="flex flex-col gap-2">
            <h3 className="font-title text-sm font-bold">{tc("more.format")}</h3>
            <FormatPicker
              value={state.composition.format}
              formats={formats.includes(state.composition.format) ? formats : [state.composition.format, ...formats]}
              onChange={(format) => {
                if (format === state.composition.format) return;
                setPendingFormat(format);
                setSheet("format");
              }}
            />
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="font-title text-sm font-bold">{tc("more.theme")}</h3>
            {themes ? <ThemePicker choices={themes} value={theme} current={props.theme} onChange={chooseTheme} /> : <p className="text-sm text-text-muted">{t("loading")}</p>}
          </section>
          <section className="flex flex-col gap-1">
            <h3 className="font-title text-sm font-bold">{tc("more.helpers")}</h3>
            <Switch label={tc("more.magnet")} hint={tc("more.magnetHint")} checked={magnet} onChange={setMagnet} />
            <Switch label={tc("more.grid")} hint={tc("more.gridHint")} checked={grid} onChange={setGrid} />
          </section>
        </Sheet>
      )}

      {sheet === "format" && pendingFormat && (
        <Sheet open onClose={() => setSheet(null)} title={tc("format.title", { format: tc(`formatName.${pendingFormat}`) })}>
          <p className="text-sm">{tc("format.body")}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" onClick={() => setSheet(null)}>
              {tc("cancel")}
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                dispatch({ type: "replace", composition: refitFormat(state.composition, pendingFormat) });
                setSheet(null);
                announce(tc("live.format", { format: tc(`formatName.${pendingFormat}`) }));
              }}
            >
              {tc("format.yes")}
            </Button>
          </div>
        </Sheet>
      )}

      {sheet === "quit" && (
        <Sheet open onClose={() => setSheet(null)} title={tc("quitSheet.title")}>
          <p className="text-sm">{tc("quitSheet.body")}</p>
          <div className="flex flex-col gap-2">
            <Button type="button" variant="primary" disabled={isSaving} onClick={() => {
                setSheet(null);
                void save({ then: "close" });
              }}
            >
              {tc("quitSheet.save")}
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={() => {
                draft.clear();
                setSheet(null);
                close();
              }}
            >
              {tc("quitSheet.discard")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setSheet(null)}>
              {tc("quitSheet.stay")}
            </Button>
          </div>
        </Sheet>
      )}

      {sheet === "conflict" && (
        <Sheet open onClose={() => setSheet(null)} title={tc("conflict.title")}>
          <p className="text-sm">{tc("conflict.body")}</p>
          <div className="flex flex-col gap-2">
            <Button type="button" variant="primary" onClick={reload}>
              {tc("conflict.reload")}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setSheet(null);
                if (conflict !== null) {
                  setVersion(conflict);
                  void save({ version: conflict });
                }
              }}
            >
              {tc("conflict.keep")}
            </Button>
          </div>
        </Sheet>
      )}

      {draft.pending && sheet === null && (
        <Sheet open onClose={() => draft.resolve(false)} title={tc("draft.title")}>
          <p className="text-sm">{tc("draft.body", { date: new Date(draft.pending.savedAt) })}</p>
          {draft.pending.version !== props.version && <p className="text-sm text-text-muted">{tc("draft.changed")}</p>}
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" onClick={() => draft.resolve(false)}>
              {tc("draft.ignore")}
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                const pending = draft.pending!;
                for (const [id, view] of Object.entries(pending.cards)) if (!views.has(id)) views.set(id, view);
                setViewsTick((n) => n + 1);
                dispatch({ type: "replace", composition: pending.composition });
                draft.resolve(true);
                announce(tc("live.draft"));
              }}
            >
              {tc("draft.restore")}
            </Button>
          </div>
        </Sheet>
      )}
    </dialog>
  );
}

