"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState, type CSSProperties, type KeyboardEvent, type SyntheticEvent } from "react";
import { useRouter } from "@/i18n/navigation";
import type { CollectionItem, ShowcaseCard } from "@/lib/collection/view";
import type { FreeComposition, FreeOptions, FreeShowcaseCard, FreeShowcaseOrnament } from "@/lib/showcase/content";
import type { AlignMode } from "@/lib/showcase/free/align";
import { compositionOf, contentOf, viewsOf } from "@/lib/showcase/free/composer";
import { canRedo, canUndo, editorReducer, initEditor, isDirty, type NodeGeometry } from "@/lib/showcase/free/editor";
import { BASIS, type FreeFormat, type ReferenceDevice } from "@/lib/showcase/free/formats";
import { keyCommand } from "@/lib/showcase/free/gestures";
import { withField, type InspectorField } from "@/lib/showcase/free/inspector";
import { compositionInput, nodeKey, refitFormat, type Composition, type FreeNode, type FreeOrnamentNode } from "@/lib/showcase/free/model";
import {
  defaultMount,
  ornamentStyle,
  SEAL_ORNAMENT_KANJI,
  type MountId,
  type OrnamentKind,
  type OrnamentStyle,
  type TextStyle,
} from "@/lib/showcase/free/ornaments";
import { newOrnament, ornamentCount, paletteOf, textPalette } from "@/lib/showcase/free/palette";
import { applyStarter, type Starter } from "@/lib/showcase/free/starters";
import { SHOWCASE_THEMES, type ShowcaseThemeId, type ThemeChoice } from "@/lib/showcase/theme-registry";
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
import { Inspector } from "./Inspector";
import { LayersPanel } from "./LayersPanel";
import { MiniCanvas } from "./MiniCanvas";
import { SealSheet, WashiSheet } from "./OrnamentEditSheets";
import { OrnamentsPanel, type OrnamentPick } from "./OrnamentsPanel";
import { TemplatesSheet } from "./TemplatesSheet";
import { TextSheet } from "./TextSheet";
import { useDraft } from "./useDraft";
import "./composer.css";
import "../showcase.css";
import { styleNameKey } from "./ornament-keys";

/** Entrée d'historique du compositeur : le bouton retour d'Android le referme (après confirmation s'il reste des changements). */
const HISTORY_KEY = "kirakuComposer";
/** Panneaux du dock (et onglets de la colonne de gauche sur ordinateur). */
const PANELS = ["cards", "ornaments", "templates", "layers"] as const;
type Panel = (typeof PANELS)[number];
type SheetName = "mount" | "more" | "format" | "quit" | "conflict" | "text" | "seal" | "washi" | "template" | null;
type Status = "idle" | "saving" | "saved" | "error";
/** Étiquette en cours de saisie : nouvelle, ou celle du nœud `key`. */
type TextDraft = { mode: "create"; style: TextStyle } | { mode: "edit"; key: string; style: TextStyle; text: string };

const WIDE = "(min-width: 64rem)";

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
  ornaments: icon("M12 3c1.5 3 4.5 4.5 7.5 4.5-1.5 3-1.5 6 0 9-3 0-6 1.5-7.5 4.5-1.5-3-4.5-4.5-7.5-4.5 1.5-3 1.5-6 0-9 3 0 6-1.5 7.5-4.5Z"),
  templates: icon("M3 4h8v7H3zM13 4h8v4h-8zM13 10h8v10h-8zM3 13h8v7H3z"),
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
  /** Règles de la vitrine libre pour ce joueur : formats, plafonds, styles d'ornements, étiquettes. */
  options: FreeOptions;
  onClose: () => void;
  /** Décor changé depuis le compositeur (déjà enregistré). */
  onThemeChange?: (theme: ShowcaseThemeId) => void;
};

/**
 * Compositeur d'une vitrine libre : plein écran dans un <dialog> natif (focus piégé, défilement de la page bloqué,
 * bouton retour d'Android), toile au centre (ComposerCanvas), barre du haut (Quitter, Annuler, Rétablir, Plus,
 * Enregistrer), barre de la sélection, dock (Cartes, Ornements, Modèles, Calques, Aperçu ; un tiroir sur téléphone,
 * une colonne sur ordinateur) et, sur ordinateur, l'inspecteur chiffré à droite. Tout se fait en local (réducteur de
 * l'éditeur, 100 pas d'annulation, brouillon dans le navigateur) jusqu'au bouton Enregistrer : une seule action par
 * enregistrement, avec la version lue ; conflit (« Recharger » ou « Garder la mienne »), cartes qui ne sont plus à soi
 * (retirées, expliqué), étiquette refusée (sélectionnée, expliquée), autres refus affichés. Clavier : flèches, + et −,
 * [ et ], Page précédente et suivante, Suppr, Ctrl + Z, Ctrl + Maj + Z, Ctrl + S, Échap ; chaque changement est
 * annoncé aux lecteurs d'écran.
 */
export function ShowcaseComposer(props: ShowcaseComposerProps) {
  const { showcaseId, name, options, onClose, onThemeChange } = props;
  const { formats } = options;
  const t = useTranslations("showcase");
  const tc = useTranslations("showcase.composer");
  const to = useTranslations("showcase.composer.ornaments");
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
  // Refus affiché tant que la composition n'a pas changé (une étiquette refusée, modifiée, efface le message)
  const [failure, setFailure] = useState<{ error: ShowcaseActionError; composition: Composition } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [preview, setPreview] = useState(false);
  const [device, setDevice] = useState<ReferenceDevice>("phone");
  const [tool, setTool] = useState<ContextTool | null>(null);
  const [sheet, setSheet] = useState<SheetName>(null);
  const [pendingFormat, setPendingFormat] = useState<FreeFormat | null>(null);
  const [pendingStarter, setPendingStarter] = useState<Starter | null>(null);
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const [ornKind, setOrnKind] = useState<OrnamentKind>("TEXT");
  const [sealStyle, setSealStyle] = useState<OrnamentStyle>(() => (paletteOf("SEAL", options.ornaments).find((e) => e.available) ?? paletteOf("SEAL", {})[0]).style);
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
  const error = failure && failure.composition === state.composition ? failure.error : null;
  const count = content.cards.length;
  const maxCards = Math.max(options.maxCards, count);
  const ornaments = ornamentCount(state.composition);
  // Plafond acquis : ce que la vitrine avait déjà à l'ouverture reste permis (comme le serveur)
  const maxOrnaments = Math.max(options.maxOrnaments, props.content.ornaments.length);
  const decor = Boolean(SHOWCASE_THEMES[theme].media);
  const selected = useMemo(() => new Set(state.selection), [state.selection]);
  const keysOf = state.composition.nodes.map((n, i) => nodeKey(n, i));
  const selectedNodes = state.composition.nodes.filter((n, i) => selected.has(keysOf[i]));
  const selectedKeys = keysOf.filter((k) => selected.has(k));
  const allLocked = state.selection.length > 0 && state.selection.every((k) => state.locked.includes(k));
  const isSaving = status === "saving";

  useEffect(() => {
    latest.current = { state, version, content };
  });
  const shown = useRef(state.composition);
  useEffect(() => {
    shown.current = state.composition;
  });
  /** Refus : lié à la composition affichée, il s'efface dès qu'elle change. */
  const setError = useCallback((next: ShowcaseActionError | null) => setFailure(next ? { error: next, composition: shown.current } : null), []);

  const draft = useDraft({ showcaseId, composition: state.composition, version, views, dirty, serverKey: initial.saved });

  /** Annonce polie aux lecteurs d'écran (une espace insécable de plus pour relire un même message). */
  const announce = useCallback((message: string) => setLive((prev) => (prev === message ? `${message} ` : message)), []);

  /** Nom d'un ornement : son texte, son kanji et son sens, son motif. */
  const ornamentName = useCallback(
    (o: Pick<FreeOrnamentNode, "ornament" | "style" | "text">) => {
      const style = ornamentStyle(o.style);
      if (o.ornament === "TEXT") return tc("nodeName.TEXT", { text: o.text ?? "" });
      if (o.ornament === "SEAL") {
        const key = SEAL_ORNAMENT_KANJI.find((k) => k.kanji === o.text)?.key;
        return tc("nodeName.SEAL", { kanji: o.text ?? "", meaning: key ? to(`kanji.${key}`) : "" });
      }
      return style ? tc(`nodeName.${o.ornament}`, { name: to(styleNameKey(style.id)) }) : tc("node");
    },
    [tc, to],
  );

  const nameOf = useCallback(
    (key: string) => {
      if (key.startsWith("card:")) {
        const id = key.slice(5);
        return latest.current.content.cards.find((c) => c.cardId === id)?.name || tc("node");
      }
      const comp = latest.current.state.composition;
      const node = comp.nodes.find((n, i) => nodeKey(n, i) === key);
      return node && node.kind === "ornament" ? ornamentName(node) : tc("node");
    },
    [tc, ornamentName],
  );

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
      // Nœud fautif (une étiquette refusée…) : sélectionné, pour le modifier ou le retirer
      const node = res.index === undefined ? undefined : sent.nodes[res.index];
      if (node) dispatch({ type: "select", keys: [nodeKey(node, res.index!)] });
    },
    [showcaseId, draft, announce, tc, t, close, setError],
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

  /** Pose un ornement : au point déposé, sinon au centre de ce qu'on voit ; sur téléphone, le tiroir se ferme pour le montrer. */
  const placeOrnament = (pick: OrnamentPick, at?: { x: number; y: number }) => {
    const comp = latest.current.state.composition;
    if (ornamentCount(comp) >= maxOrnaments) {
      setNotice(to("full", { max: maxOrnaments }));
      return false;
    }
    const point = at ?? canvas.current?.visibleCenter() ?? { x: BASIS / 2, y: BASIS / 2 };
    const node = newOrnament(pick.style, point, comp, pick.text);
    dispatch({ type: "addOrnament", node });
    announce(tc("live.ornamentAdded", { name: ornamentName(node) }));
    if (!at && !window.matchMedia(WIDE).matches) setPanel(null);
    return true;
  };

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

  const toggleLock = (keys: readonly string[], lock: boolean) => {
    if (keys.length === 0) return;
    dispatch({ type: "lock", keys, locked: lock });
    if (lock) setTool(null);
    announce(lock ? tc("live.locked", { count: keys.length }) : tc("live.unlocked", { count: keys.length }));
  };

  // --- Ornements : étiquette, sceau, ruban ---
  const textStyles = textPalette(options.ornaments);
  const firstTextStyle = (family?: string) => {
    const pool = family ? textStyles.filter((f) => f.family.key === family) : textStyles;
    return pool.flatMap((f) => f.entries).find((e) => e.available)?.style ?? null;
  };

  const newText = (family?: string) => {
    const style = firstTextStyle(family);
    if (!style) return;
    setTextDraft({ mode: "create", style });
    setSheet("text");
  };

  const single = selectedNodes.length === 1 ? selectedNodes[0] : null;
  const singleOrnament = single && single.kind === "ornament" ? single : null;
  const singleStyle = singleOrnament ? ornamentStyle(singleOrnament.style) : undefined;
  const editSelected =
    singleOrnament && singleStyle && singleStyle.kind !== "STICKER"
      ? () => {
          if (singleStyle.kind === "TEXT") {
            setTextDraft({ mode: "edit", key: selectedKeys[0], style: singleStyle, text: singleOrnament.text ?? "" });
            setSheet("text");
          } else setSheet(singleStyle.kind === "SEAL" ? "seal" : "washi");
        }
      : null;

  const updateSelectedOrnament = (patch: { style: string; text?: string }) => {
    const key = latest.current.state.selection[0];
    if (!key) return;
    dispatch({ type: "updateOrnament", key, patch });
    announce(tc("live.ornamentEdited"));
  };

  // --- Modèles ---
  const applyPending = () => {
    if (!pendingStarter) return;
    dispatch({ type: "replace", composition: applyStarter(latest.current.state.composition, pendingStarter, theme) });
    announce(tc("live.template", { name: starterName(pendingStarter) }));
    setSheet(null);
    setPendingStarter(null);
    if (!window.matchMedia(WIDE).matches) setPanel(null);
  };
  const starterName = (s: Starter) => (s.type === "layout" ? t(`layouts.${s.id}.name`) : tc(`templates.arrange.${s.id}.name`));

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

  const planeLabel = useCallback(
    (key: string, plane: number) => {
      const s = latest.current.state;
      const base = tc("cardLabel", { name: nameOf(key), plane, total: s.composition.nodes.length });
      return s.locked.includes(key) ? tc("lockedLabel", { label: base }) : base;
    },
    [tc, nameOf],
  );
  const cardLabel = useCallback((card: FreeShowcaseCard) => planeLabel(cardKey(card.cardId), card.z), [planeLabel]);
  const ornamentLabel = useCallback((o: FreeShowcaseOrnament) => planeLabel(`ornament:${o.id}`, o.z), [planeLabel]);

  const commonMount = (() => {
    const mounts = new Set(selectedNodes.flatMap((n) => (n.kind === "card" ? [n.mount] : [])));
    return mounts.size === 1 ? ([...mounts][0] as MountId) : null;
  })();
  const canForward = keysOf.some((k, i) => selected.has(k) && keysOf.slice(i + 1).some((x) => !selected.has(x)));
  const canBackward = keysOf.some((k, i) => selected.has(k) && keysOf.slice(0, i).some((x) => !selected.has(x)));
  const tab: Panel = panel ?? "cards";
  const label = t("stageLabel", { name, count });
  const saveLabel = isSaving ? tc("saving") : dirty ? tc("save") : tc("saved");

  const togglePanel = (p: Panel) => {
    setPreview(false);
    setPanel((cur) => (cur === p ? null : p));
  };

  // Aperçus : format proposé, modèle proposé
  const formatPreview = useMemo(
    () => (sheet === "format" && pendingFormat ? contentOf(refitFormat(state.composition, pendingFormat), views) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- viewsTick suit les vues
    [sheet, pendingFormat, state.composition, views, viewsTick],
  );
  const starterPreview = useMemo(
    () => (sheet === "template" && pendingStarter ? contentOf(applyStarter(state.composition, pendingStarter, theme), views) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- viewsTick suit les vues
    [sheet, pendingStarter, state.composition, theme, views, viewsTick],
  );

  const align = {
    onAlign: (mode: AlignMode) => {
      dispatch({ type: "align", mode });
      announce(tc("live.aligned", { mode: tc(`ctx.alignModes.${mode}`) }));
    },
    onDistribute: (axis: "x" | "y") => {
      dispatch({ type: "distribute", axis });
      announce(tc("live.distributed"));
    },
    onSameSize: () => {
      dispatch({ type: "sameSize" });
      announce(tc("live.sameSize"));
    },
  };
  const flip = () => {
    dispatch({ type: "flip" });
    announce(tc("live.flipped"));
  };
  const lockSelection = () => toggleLock(latest.current.state.selection, !allLocked);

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
            <div className="vc-side-tabs">
              {PANELS.map((p) => (
                <button key={p} type="button" className="vc-tool" aria-pressed={tab === p} onClick={() => setPanel(p)}>
                  {ICONS[p]}
                  <span>{tc(`dock.${p}`)}</span>
                </button>
              ))}
              <span className="flex-1" />
              <IconButton aria-label={tc("closePanel")} onClick={() => setPanel(null)} className="lg:hidden">
                <CloseIcon />
              </IconButton>
            </div>
            {tab === "cards" && (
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
                  if (!window.matchMedia(WIDE).matches) setPanel(null);
                }}
                onDragging={setDragging}
              />
            )}
            {tab === "ornaments" && (
              <OrnamentsPanel
                kind={ornKind}
                onKind={setOrnKind}
                setting={options.ornaments}
                text={options.text}
                sealStyle={sealStyle}
                onSealStyle={setSealStyle}
                count={ornaments}
                max={maxOrnaments}
                decor={decor}
                onPlace={(pick) => placeOrnament(pick)}
                onDrop={(pick, x, y) => {
                  const at = canvas.current?.dropPoint(x, y);
                  return at ? placeOrnament(pick, at) : false;
                }}
                onNewText={newText}
                onDragging={setDragging}
              />
            )}
            {tab === "templates" && (
              <TemplatesSheet
                format={state.composition.format}
                cards={count}
                onPick={(starter) => {
                  setPendingStarter(starter);
                  setSheet("template");
                }}
              />
            )}
            {tab === "layers" && (
              <LayersPanel
                composition={state.composition}
                content={content}
                selection={state.selection}
                locked={state.locked}
                nameOf={nameOf}
                onSelect={(key, additive) => select([key], additive ? "toggle" : "replace")}
                onMove={(key, to) => {
                  dispatch({ type: "select", keys: [key] });
                  reorder(to);
                }}
                onLock={(key, lock) => toggleLock([key], lock)}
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
                locked={state.locked}
                theme={theme}
                label={label}
                magnet={magnet}
                grid={grid}
                disabled={isSaving}
                cardLabel={cardLabel}
                ornamentLabel={ornamentLabel}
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
                locked={allLocked}
                onTool={setTool}
                onReorder={reorder}
                onScale={(factor) => dispatch({ type: "scale", factor, at: performance.now() })}
                onRotate={(delta) => dispatch({ type: "rotate", delta, at: performance.now() })}
                {...align}
                onMount={() => setSheet("mount")}
                onEdit={editSelected}
                onFlip={flip}
                onLock={lockSelection}
                onRemove={removeSelection}
              />
            )}
          </div>

          {!preview && (
            <Inspector
              nodes={selectedNodes}
              keys={selectedKeys}
              format={state.composition.format}
              total={state.composition.nodes.length}
              planeOf={(key) => keysOf.indexOf(key) + 1}
              nameOf={nameOf}
              locked={allLocked}
              cards={count}
              maxCards={maxCards}
              ornaments={ornaments}
              maxOrnaments={maxOrnaments}
              mountName={commonMount}
              onField={(field: InspectorField, value: number) => {
                const index = keysOf.indexOf(selectedKeys[0]);
                const node: FreeNode | undefined = state.composition.nodes[index];
                if (!node) return;
                commit([withField(node, index, field, value, state.composition.format)], field === "rot" ? "rotate" : field === "w" ? "resize" : "move");
              }}
              onPlane={(plane) => {
                dispatch({ type: "setPlane", key: selectedKeys[0], plane });
                announce(tc("live.plane", { n: Math.min(state.composition.nodes.length, Math.max(1, Math.round(plane))) }));
              }}
              {...align}
              onMount={() => setSheet("mount")}
              onFlip={flip}
              onEdit={editSelected}
              onLock={lockSelection}
            />
          )}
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
          <p className="text-sm text-text-muted">{selectedNodes.filter((n) => n.kind === "card").length > 1 ? tc("mounts.hintMany", { count: selectedNodes.filter((n) => n.kind === "card").length }) : tc("mounts.hint")}</p>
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

      {sheet === "text" && textDraft && (
        <TextSheet
          mode={textDraft.mode}
          initialText={textDraft.mode === "edit" ? textDraft.text : ""}
          initialStyle={textDraft.style}
          setting={options.ornaments}
          options={options.text}
          decor={decor}
          onClose={() => {
            setSheet(null);
            setTextDraft(null);
          }}
          onSubmit={(style, text) => {
            if (textDraft.mode === "create") placeOrnament({ style, text });
            else {
              dispatch({ type: "updateOrnament", key: textDraft.key, patch: { style: style.id, text } });
              announce(tc("live.ornamentEdited"));
            }
            setSheet(null);
            setTextDraft(null);
          }}
        />
      )}

      {sheet === "seal" && singleOrnament && singleStyle?.kind === "SEAL" && (
        <SealSheet
          setting={options.ornaments}
          style={singleStyle}
          kanji={singleOrnament.text ?? SEAL_ORNAMENT_KANJI[0].kanji}
          decor={decor}
          onClose={() => setSheet(null)}
          onSubmit={(style, kanji) => {
            updateSelectedOrnament({ style: style.id, text: kanji });
            setSheet(null);
          }}
        />
      )}

      {sheet === "washi" && singleOrnament && singleStyle?.kind === "WASHI" && (
        <WashiSheet
          setting={options.ornaments}
          value={singleStyle.id}
          decor={decor}
          onClose={() => setSheet(null)}
          onSubmit={(style) => {
            updateSelectedOrnament({ style: style.id });
            setSheet(null);
          }}
        />
      )}

      {sheet === "template" && pendingStarter && starterPreview && (
        <Sheet open onClose={() => setSheet(null)} title={tc("templates.confirmTitle", { name: starterName(pendingStarter) })}>
          <MiniCanvas content={starterPreview} label={label} className="mx-auto w-full max-w-64" />
          <p className="text-sm">{tc("templates.confirmBody", { count })}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" onClick={() => setSheet(null)}>
              {tc("cancel")}
            </Button>
            <Button type="button" variant="primary" onClick={applyPending}>
              {tc("templates.apply")}
            </Button>
          </div>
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

      {sheet === "format" && pendingFormat && formatPreview && (
        <Sheet open onClose={() => setSheet(null)} title={tc("format.title", { format: tc(`formatName.${pendingFormat}`) })}>
          <FormatPicker
            value={pendingFormat}
            formats={(formats.includes(state.composition.format) ? formats : [state.composition.format, ...formats]).filter((f) => f !== state.composition.format)}
            onChange={setPendingFormat}
          />
          <div className="grid grid-cols-2 items-end gap-3">
            <figure className="flex flex-col items-center gap-1">
              <MiniCanvas content={content} label={label} className="w-full" />
              <figcaption className="text-xs text-text-muted">{tc("format.before", { format: tc(`formatName.${state.composition.format}`) })}</figcaption>
            </figure>
            <figure className="flex flex-col items-center gap-1">
              <MiniCanvas content={formatPreview} label={label} className="w-full" />
              <figcaption className="text-xs font-bold">{tc("format.after", { format: tc(`formatName.${pendingFormat}`) })}</figcaption>
            </figure>
          </div>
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
