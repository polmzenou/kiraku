"use client";

import { LazyMotion, m } from "motion/react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Fuda } from "@/components/fuda/Fuda";
import { useRouter } from "@/i18n/navigation";
import type { CollectionItem, ShowcaseCard } from "@/lib/collection/view";
import type { FreeComposition, FreeOptions } from "@/lib/showcase/content";
import { contentOf } from "@/lib/showcase/free/composer";
import { DEFAULT_FREE_FORMAT, freeCardSizing, type FreeFormat } from "@/lib/showcase/free/formats";
import { isLiveCard } from "@/lib/showcase/free/render";
import { FREE_LAYOUT, layoutCapacity, MAX_SHOWCASE_CARDS, SHOWCASE_LAYOUTS, type LayoutChoice, type ShowcaseLayoutId } from "@/lib/showcase/layouts";
import { SHOWCASE_NAME_MAX } from "@/lib/showcase/name";
import { addToSlots, fitToCapacity, placeInSlot, slotAtPoint, swapSlots } from "@/lib/showcase/slots";
import type { ShowcaseThemeId, ThemeChoice } from "@/lib/showcase/theme-registry";
import {
  addShowcaseCardsAction,
  convertShowcaseToFreeAction,
  deleteShowcaseAction,
  fillShowcaseAction,
  myThemeChoicesAction,
  removeShowcaseCardAction,
  setShowcaseCardsAction,
  updateShowcaseAction,
  type ShowcaseActionError,
} from "@/server/actions/showcases";
import { loadDomMax } from "../motion/load-features";
import { ShareProfileButton } from "../profile/ShareProfileButton";
import { ShowcasePicker } from "../profile/ShowcasePicker";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { LayoutPicker } from "./LayoutPicker";
import { MakeMainButton } from "./MakeMainButton";
import { ShowcaseHeading } from "./ShowcaseHeading";
import { FreeViewerButton } from "./FreeViewerButton";
import { cardSizing, ShowcaseStage, type StageSlot } from "./ShowcaseStage";
import { ShowcaseCardLink } from "./ShowcaseView";
import { ThemePicker } from "./ThemePicker";
import type { FrescoView } from "@/lib/fresco/view";
import { FrescoPlate, useFrescoLabel } from "../fresco/FrescoPlate";
import { FrescoStage } from "../fresco/FrescoStage";
import { segmentedItemClass, segmentedTrackClass } from "../ui/Segmented";
import { FrescoPicker } from "./FrescoPicker";
import { FormatPicker } from "./FormatPicker";
import { preloadComposer, ShowcaseComposer } from "./OwnerTools";

type Slot = ShowcaseCard | null;
type SheetName = "layout" | "toFixed" | "toFree" | "theme" | "more" | "rename" | "delete" | "fresco" | null;
type Status = "idle" | "saving" | "saved" | "error";

const toolButton = "min-h-11 rounded-control border border-border bg-surface-2 px-3 text-sm font-bold disabled:opacity-40";

const withPositions = (list: readonly Slot[]) => list.map((s, i) => (s ? { ...s, position: i + 1 } : null));

/**
 * Vitrine de son propriétaire : lecture, puis mode édition. Chaque carte se glisse vers une autre case
 * (échange) ; toucher une carte la sélectionne (Changer, Vedette, ← →, Retirer, aussi au clavier).
 * Disposition, thème, remplissage, nom, mise à l'honneur et suppression depuis la barre d'outils.
 * Mise à jour immédiate à l'écran, enregistrement en arrière-plan, retour en arrière si refus.
 * Vitrine libre (étape 19) : sa toile telle que les visiteurs la voient (« Voir en grand » compris) ; « Composer »
 * ouvre le compositeur (chargé à la demande, aussi par `?composer=1`). En mode édition, toucher une carte la
 * sélectionne pour la retirer ; on peut en ajouter (placées par le serveur), changer son thème, ou la repasser à une
 * disposition figée après confirmation (sa composition est alors effacée). Une vitrine figée passe en libre depuis
 * le choix de la disposition (tuile « Libre », format de la toile), puis s'ouvre dans le compositeur.
 */
export function ShowcaseEditor({
  id,
  username,
  ownerTitle,
  name: initialName,
  untitled,
  layout: initialLayout,
  theme: initialTheme,
  storedTheme,
  cards: initialCards,
  composition = null,
  version = 0,
  freeOptions = null,
  startComposer = false,
  hideText = false,
  showcaseIds,
  isMain,
  startEditing = false,
  fresco = null,
  frescoFirst = false,
  frescoChoices = null,
  freeMaxCards = MAX_SHOWCASE_CARDS,
}: {
  id: string;
  username: string;
  /** Titre du partage (« Vitrine de … »). */
  ownerTitle: string;
  name: string | null;
  /** Nom affiché d'une vitrine sans nom (« Vitrine 2 »). */
  untitled: string;
  layout: LayoutChoice;
  /** Thème affiché (Sans décor s'il n'est plus disponible) et thème enregistré (acquis). */
  theme: ShowcaseThemeId;
  storedTheme: ShowcaseThemeId;
  /** Cases d'une disposition figée (vide pour une vitrine libre). */
  cards: Slot[];
  /**
   * Vitrine libre : sa composition telle que le serveur l'a enregistrée (rafraîchie après chaque action), cartes par
   * ordre d'importance ; null pour une disposition figée.
   */
  composition?: FreeComposition | null;
  /** Vitrine libre : cartes au plus (réglage showcase.free.maxCards, jamais moins que celles qu'elle a). */
  freeMaxCards?: number;
  /** Version de la vitrine libre (envoyée avec chaque enregistrement du compositeur). */
  version?: number;
  /** Vitrine libre proposée (formats, cartes au plus) ; null : coupée par l'admin (ni compositeur, ni passage en libre). */
  freeOptions?: FreeOptions | null;
  /** Ouvre le compositeur dès l'arrivée (`?composer=1`). */
  startComposer?: boolean;
  /** Étiquettes coupées par l'admin : `composition` les contient (le compositeur les garde), la scène les cache. */
  hideText?: boolean;
  /** Vitrines du joueur dans l'ordre (la première est la principale). */
  showcaseIds: readonly string[];
  /** Vitrine principale : la seule affichée sur le profil et visible par les autres joueurs. */
  isMain: boolean;
  startEditing?: boolean;
  /** Fresque de la vitrine, telle que le joueur la possède (null : aucune). */
  fresco?: FrescoView | null;
  frescoFirst?: boolean;
  /** Fresques dont le joueur a des fragments ; null tant qu'aucune fresque n'est publiée (bouton caché). */
  frescoChoices?: readonly FrescoView[] | null;
}) {
  const t = useTranslations("showcase");
  const tFresco = useTranslations("fresco");
  const frescoLabel = useFrescoLabel();
  const [view, setView] = useState<"cards" | "fresco">(fresco && frescoFirst ? "fresco" : "cards");
  const router = useRouter();
  const renameId = useId();
  const startCards: Slot[] = composition ? composition.cards : initialCards;
  const [cards, setCards] = useState<Slot[]>(startCards);
  const [layout, setLayout] = useState<LayoutChoice>(initialLayout);
  const [toFixed, setToFixed] = useState<ShowcaseLayoutId | null>(null);
  const [theme, setTheme] = useState(initialTheme);
  const [owned, setOwned] = useState(storedTheme);
  const [name, setName] = useState(initialName);
  const [draftName, setDraftName] = useState(initialName ?? "");
  const saved = useRef({ cards: startCards, layout: initialLayout, theme: initialTheme, name: initialName });
  const [editing, setEditing] = useState(startEditing);
  const [selected, setSelected] = useState<number | null>(null);
  const [picking, setPicking] = useState<{ index: number } | "multi" | null>(null);
  const [sheet, setSheet] = useState<SheetName>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<ShowcaseActionError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const cells = useRef<(HTMLLIElement | null)[]>([]);
  const dragging = useRef(false);
  const [themes, setThemes] = useState<ThemeChoice[] | null>(null);
  const [composerOpen, setComposerOpen] = useState(startComposer && initialLayout === FREE_LAYOUT && freeOptions !== null);
  // Composition rendue par un passage en libre, en attendant que la page rafraîchie l'apporte
  const [converted, setConverted] = useState<{ content: FreeComposition; version: number } | null>(null);
  const [toFreeFormat, setToFreeFormat] = useState<FreeFormat | null>(freeOptions?.formats[0] ?? null);

  // Vitrine libre enregistrée ailleurs (compositeur, ajout ou retrait de cartes) : la page rafraîchie apporte la
  // nouvelle composition, les cartes affichées la suivent
  const [syncedVersion, setSyncedVersion] = useState(version);
  if (composition && version !== syncedVersion) {
    setSyncedVersion(version);
    setCards(composition.cards);
  }
  useEffect(() => {
    if (composition) saved.current.cards = composition.cards;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seulement quand la version de la vitrine change
  }, [version]);

  useEffect(() => {
    if (sheet !== "theme" || themes) return;
    void myThemeChoicesAction({}).then((res) => setThemes(res.ok ? res.themes : []));
  }, [sheet, themes]);

  const filled = cards.filter((c) => c !== null).length;
  const free = layout === FREE_LAYOUT;
  const capacity = free ? Math.max(freeMaxCards, filled) : layoutCapacity(layout);
  const shownIds = new Set(cards.flatMap((c) => (c ? [c.cardId] : [])));
  // Vitrine libre : la composition du serveur, sans les cartes retirées à l'instant (une carte ajoutée y paraît au
  // retour du serveur, placée par lui)
  // Composition du compositeur : celle de la page, ou celle d'un passage en libre tout juste fait (plus récente)
  const composerContent = converted && (!composition || converted.version > version) ? converted.content : composition;
  const composerVersion = converted && (!composition || converted.version > version) ? converted.version : version;
  const shown = composition ?? (free ? (converted?.content ?? null) : null);
  const freeView: FreeComposition | null = free
    ? {
        format: shown?.format ?? DEFAULT_FREE_FORMAT,
        cards: (shown?.cards ?? []).filter((c) => shownIds.has(c.cardId)),
        ornaments: (shown?.ornaments ?? []).filter((o) => !hideText || o.kind !== "TEXT"),
      }
    : null;
  const displayName = name ?? untitled;

  /**
   * Enregistre un changement : état affiché tout de suite, restauré si le serveur refuse. Les actions rafraîchissent
   * déjà la page (refresh côté serveur : onglets, nombre de cartes) : pas de second rendu demandé ici.
   */
  function persist(run: () => Promise<{ ok: true } | { ok: false; error: ShowcaseActionError }>, rollback: () => void) {
    setStatus("saving");
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await run().catch(() => ({ ok: false as const, error: "UNAVAILABLE" as const }));
      if (!res.ok) {
        rollback();
        setStatus("error");
        setError(res.error);
        return;
      }
      setStatus("saved");
    });
  }

  const saveCards = (next: Slot[]) => {
    const list = withPositions(next);
    setCards(list);
    persist(
      async () => {
        const res = await setShowcaseCardsAction({ showcaseId: id, slots: list.map((s) => s?.cardId ?? null) });
        if (res.ok) saved.current.cards = list;
        return res;
      },
      () => setCards(saved.current.cards),
    );
  };

  const byId = (extra: readonly ShowcaseCard[] = []) => new Map([...cards, ...extra].flatMap((c) => (c ? [[c.cardId, c] as const] : [])));

  const swap = (from: number, to: number) => {
    if (to < 0 || to >= cards.length) return;
    saveCards(swapSlots(cards, from, to));
    setSelected(to);
  };
  const remove = (index: number) => {
    setSelected(null);
    if (!free) {
      saveCards(cards.map((c, i) => (i === index ? null : c)));
      return;
    }
    // Vitrine libre : la carte quitte la toile, les autres ne bougent pas
    const card = freeView?.cards[index];
    if (!card) return;
    const next = withPositions(cards.filter((c) => c !== null && c.cardId !== card.cardId));
    setCards(next);
    persist(
      async () => {
        const res = await removeShowcaseCardAction({ showcaseId: id, cardId: card.cardId });
        if (res.ok) saved.current.cards = next;
        return res;
      },
      () => setCards(saved.current.cards),
    );
  };

  const pickOne = (item: CollectionItem) => {
    if (picking === null || picking === "multi") return;
    const ids = placeInSlot(cards.map((c) => c?.cardId ?? null), picking.index, item.cardId);
    const map = byId([{ ...item, position: picking.index + 1 }]);
    saveCards(ids.map((cardId) => (cardId ? map.get(cardId)! : null)));
    setPicking(null);
  };

  const addMany = (items: CollectionItem[]) => {
    setPicking(null);
    if (free) {
      addFree(items);
      return;
    }
    const ids = addToSlots(cards.map((c) => c?.cardId ?? null), items.map((i) => i.cardId));
    if (!ids) {
      setError("FULL");
      return;
    }
    const map = byId(items.map((i) => ({ ...i, position: 0 })));
    const next = withPositions(ids.map((cardId) => (cardId ? map.get(cardId)! : null)));
    setCards(next);
    persist(
      async () => {
        const res = await addShowcaseCardsAction({ showcaseId: id, cardIds: items.map((i) => i.cardId) });
        if (res.ok) saved.current.cards = next;
        return res;
      },
      () => setCards(saved.current.cards),
    );
  };

  /** Vitrine libre : le serveur place les cartes ajoutées et renvoie l'ordre d'importance. */
  const addFree = (items: CollectionItem[]) => {
    const fresh = items.filter((i) => !shownIds.has(i.cardId));
    if (fresh.length === 0) return;
    if (filled + fresh.length > capacity) {
      setError("FULL");
      return;
    }
    const map = byId(fresh.map((i) => ({ ...i, position: 0 })));
    setCards(withPositions([...cards, ...fresh.map((i) => map.get(i.cardId)!)]));
    persist(
      async () => {
        const res = await addShowcaseCardsAction({ showcaseId: id, cardIds: fresh.map((i) => i.cardId) });
        if (res.ok) {
          const next = withPositions(res.slots.flatMap((cardId) => (cardId && map.has(cardId) ? [map.get(cardId)!] : [])));
          setCards(next);
          saved.current.cards = next;
        }
        return res;
      },
      () => setCards(saved.current.cards),
    );
  };

  const dropAt = (from: number, point: { x: number; y: number }) => {
    const rects = cells.current.map((el) => {
      const r = el?.getBoundingClientRect();
      return r ? { left: r.left, top: r.top, width: r.width, height: r.height } : { left: 0, top: 0, width: 0, height: 0 };
    });
    // Motion donne la position dans la page ; les rectangles sont dans la fenêtre
    const to = slotAtPoint(point.x - window.scrollX, point.y - window.scrollY, rects);
    if (to >= 0 && to !== from) swap(from, to);
  };

  const chooseLayout = (next: ShowcaseLayoutId) => {
    if (free) {
      // Destructif : confirmé d'abord
      setToFixed(next);
      setSheet("toFixed");
      return;
    }
    setSheet(null);
    if (next === layout) return;
    const ids = fitToCapacity(cards.map((c) => c?.cardId ?? null), layoutCapacity(next));
    const map = byId();
    const nextCards = withPositions(ids.map((cardId) => (cardId ? map.get(cardId)! : null)));
    setLayout(next);
    setCards(nextCards);
    setSelected(null);
    persist(
      async () => {
        const res = await updateShowcaseAction({ showcaseId: id, layout: next });
        if (res.ok) saved.current = { ...saved.current, layout: next, cards: nextCards };
        return res;
      },
      () => {
        setLayout(saved.current.layout);
        setCards(saved.current.cards);
      },
    );
  };

  /**
   * Disposition figée → libre, dans le format choisi : le serveur place chaque carte à la place de sa case (montures
   * du décor), puis le compositeur s'ouvre sur cette composition.
   */
  const convertToFree = (format: FreeFormat) => {
    setSheet(null);
    setSelected(null);
    const views = byId();
    persist(
      async () => {
        const res = await convertShowcaseToFreeAction({ showcaseId: id, format });
        if (res.ok) {
          const content = contentOf(res.composition, views);
          setLayout(FREE_LAYOUT);
          setConverted({ content, version: res.version });
          setCards(content.cards);
          saved.current = { ...saved.current, layout: FREE_LAYOUT, cards: content.cards };
          setComposerOpen(true);
        }
        return res;
      },
      () => undefined,
    );
  };

  /** Vitrine libre → disposition figée : la composition s'efface, les cartes reviennent par ordre d'importance. */
  const convertToFixed = (next: ShowcaseLayoutId) => {
    setSheet(null);
    setToFixed(null);
    setSelected(null);
    const map = byId();
    persist(
      async () => {
        const res = await updateShowcaseAction({ showcaseId: id, layout: next, confirm: true });
        if (res.ok) {
          const nextCards = withPositions(res.slots.map((cardId) => (cardId ? (map.get(cardId) ?? null) : null)));
          setLayout(next);
          setCards(nextCards);
          saved.current = { ...saved.current, layout: next, cards: nextCards };
        }
        return res;
      },
      () => undefined,
    );
  };

  const chooseTheme = (next: ShowcaseThemeId) => {
    setSheet(null);
    if (next === theme) return;
    setTheme(next);
    persist(
      async () => {
        const res = await updateShowcaseAction({ showcaseId: id, theme: next });
        if (res.ok) {
          saved.current.theme = next;
          setOwned(next);
        }
        return res;
      },
      () => setTheme(saved.current.theme),
    );
  };

  const rename = () => {
    setSheet(null);
    const next = draftName.trim() === "" ? null : draftName.trim();
    setName(next);
    persist(
      async () => {
        const res = await updateShowcaseAction({ showcaseId: id, name: draftName });
        if (res.ok) saved.current.name = next;
        return res;
      },
      () => setName(saved.current.name),
    );
  };

  const fill = () =>
    persist(
      async () => {
        const res = await fillShowcaseAction({ showcaseId: id, minRarity: null });
        if (res.ok) {
          setCards(res.cards);
          saved.current.cards = res.cards;
          if (res.added === 0) setNotice(t("editor.fillNone"));
        }
        return res;
      },
      () => setCards(saved.current.cards),
    );

  const destroy = () =>
    startTransition(async () => {
      const res = await deleteShowcaseAction({ showcaseId: id });
      if (!res.ok) {
        setSheet(null);
        setStatus("error");
        setError(res.error);
        return;
      }
      router.push(`/u/${username}`);
    });

  // Vitrine libre : sa toile ; toucher une carte en mode édition la sélectionne (pour la retirer)
  const freeFormat = freeView?.format ?? DEFAULT_FREE_FORMAT;
  const freeSlots: StageSlot[] = (freeView?.cards ?? []).map((card, i) => {
    const sizing = freeCardSizing(card.w, freeFormat);
    if (!editing) {
      return {
        node: <ShowcaseCardLink card={card} sizing={sizing} linkBase="/collection" owned={false} preload={i < 2} still={!isLiveCard(card.position)} />,
        rarity: card.rarity,
      };
    }
    return {
      rarity: card.rarity,
      selected: selected === i,
      node: (
        <button
          type="button"
          onClick={() => setSelected((s) => (s === i ? null : i))}
          aria-pressed={selected === i}
          aria-label={t("editor.selectFree", { name: card.name })}
          className="block w-full rounded-[7px]"
        >
          <Fuda card={card} series={card.series} size={sizing.size} sizes={sizing.sizes} still />
        </button>
      ),
    };
  });

  // Disposition figée : ses cases (aucune en libre)
  const fixedLayout = layout === FREE_LAYOUT ? null : layout;
  const slots: StageSlot[] = (fixedLayout ? cards : []).map((card, i) => {
    const sizing = cardSizing(fixedLayout ?? "GRID_3X2", i);
    if (!editing) {
      return card
        ? { node: <ShowcaseCardLink card={card} sizing={sizing} linkBase="/collection" owned={false} preload={i < 2} />, rarity: card.rarity }
        : { node: <span aria-hidden="true" className="vt-empty" />, empty: true };
    }
    if (!card) {
      return {
        node: (
          <button type="button" className="vt-empty" onClick={() => setPicking({ index: i })} aria-label={t("addTo", { n: i + 1 })}>
            <span aria-hidden="true">+</span>
          </button>
        ),
        empty: true,
      };
    }
    return {
      rarity: card.rarity,
      selected: selected === i,
      node: (
        <m.button
          type="button"
          layoutId={`vt-${id}-${card.cardId}`}
          layout="position"
          drag
          dragSnapToOrigin
          dragElastic={0.9}
          dragMomentum={false}
          whileDrag={{ scale: 1.06, zIndex: 20 }}
          onDragStart={() => {
            dragging.current = true;
          }}
          onDragEnd={(_, info) => {
            dropAt(i, info.point);
            setTimeout(() => {
              dragging.current = false;
            }, 0);
          }}
          onClick={() => {
            if (!dragging.current) setSelected((s) => (s === i ? null : i));
          }}
          aria-pressed={selected === i}
          aria-label={t("selectCard", { name: card.name, n: i + 1 })}
          style={{ touchAction: "none" }}
          className="block w-full cursor-grab rounded-[7px] active:cursor-grabbing"
        >
          <Fuda card={card} series={card.series} size={sizing.size} sizes={sizing.sizes} tilt={false} />
        </m.button>
      ),
    };
  });

  const current = selected === null ? null : freeView ? (freeView.cards[selected] ?? null) : cards[selected];
  const hasHero = fixedLayout !== null && SHOWCASE_LAYOUTS[fixedLayout].heroes.length > 0;
  const stageLabel = t("stageLabel", { name: displayName, count: filled });

  return (
    <LazyMotion features={loadDomMax} strict>
      <div className="flex flex-col gap-4">
        <ShowcaseHeading
          name={displayName}
          count={filled}
          layout={layout}
          theme={theme}
          actions={
            <>
              <Button
                type="button"
                variant={editing ? "primary" : "secondary"}
                aria-pressed={editing}
                onClick={() => {
                  setEditing((e) => !e);
                  setSelected(null);
                }}
              >
                {editing ? t("done") : t("editor.edit")}
              </Button>
              {!editing &&
                (isMain ? (
                  <ShareProfileButton username={username} title={ownerTitle} path={`/u/${username}/vitrines/${id}`} label={t("share")} />
                ) : (
                  <MakeMainButton id={id} showcaseIds={showcaseIds} />
                ))}
            </>
          }
        />

        <p className="-mt-2 flex items-center gap-1.5 text-xs text-text-muted">
          <span aria-hidden="true" className={`size-1.5 rounded-full ${isMain ? "bg-hisui" : "bg-text-muted"}`} />
          {isMain ? t("mainBadge") : t("privateBadge")}
        </p>

        {editing && (
          <div role="toolbar" aria-label={t("editor.toolbar")} className="flex flex-wrap gap-2">
            {free && freeOptions && (
              <Button
                type="button"
                variant="primary"
                aria-haspopup="dialog"
                onPointerEnter={preloadComposer}
                onFocus={preloadComposer}
                onClick={() => setComposerOpen(true)}
              >
                {t("editor.compose")}
              </Button>
            )}
            <button type="button" className={toolButton} onClick={() => setSheet("layout")} aria-haspopup="dialog">
              {t("layoutButton")}
            </button>
            <button type="button" className={toolButton} onClick={() => setSheet("theme")} aria-haspopup="dialog">
              {t("editor.theme")}
            </button>
            <button type="button" className={toolButton} onClick={() => setPicking("multi")} disabled={filled >= capacity} aria-haspopup="dialog">
              {t("editor.addCards")}
            </button>
            <button type="button" className={toolButton} onClick={fill} disabled={filled >= capacity || pending}>
              {t("editor.fill")}
            </button>
            {frescoChoices && (
              <button type="button" className={toolButton} onClick={() => setSheet("fresco")} aria-haspopup="dialog">
                <span aria-hidden="true" lang="ja" className="mr-1 font-seal">
                  絵
                </span>
                {tFresco("picker.button")}
              </button>
            )}
            <button type="button" className={toolButton} onClick={() => setSheet("more")} aria-haspopup="dialog">
              {t("editor.more")}
            </button>
          </div>
        )}

        {fresco && !editing && (
          <div role="group" aria-label={tFresco("view.label")} className={`${segmentedTrackClass} self-start`}>
            {(["cards", "fresco"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`${segmentedItemClass} min-h-11`}>
                {tFresco(`view.${v}`)}
              </button>
            ))}
          </div>
        )}

        {fresco && view === "fresco" && !editing ? (
          <>
            <FrescoStage fresco={fresco} theme={theme} label={frescoLabel(fresco)} preload={frescoFirst} />
            <FrescoPlate fresco={fresco} />
          </>
        ) : freeView ? (
          <ShowcaseStage layout={FREE_LAYOUT} theme={theme} free={freeView} slots={freeSlots} label={stageLabel}>
            {!editing && freeView.cards.length > 0 && <FreeViewerButton composition={freeView} theme={theme} name={displayName} label={stageLabel} />}
          </ShowcaseStage>
        ) : (
          <ShowcaseStage
            layout={fixedLayout ?? "GRID_3X2"}
            theme={theme}
            slots={slots}
            label={stageLabel}
            slotRef={(i, el) => {
              cells.current[i] = el;
            }}
          />
        )}

        {editing && free && current && selected !== null && (
          <div className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface p-3">
            <p className="w-full truncate text-sm font-bold">{current.name}</p>
            <button type="button" className={`${toolButton} text-shu`} onClick={() => remove(selected)}>
              {t("removeShort")}
            </button>
          </div>
        )}

        {editing && !free && current && selected !== null && (
          <div className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface p-3">
            <p className="w-full text-sm font-bold">{t("editor.selected", { name: current.name, n: selected + 1 })}</p>
            <button type="button" className={toolButton} onClick={() => setPicking({ index: selected })}>
              {t("changeShort")}
            </button>
            {hasHero && selected !== 0 && (
              <button type="button" className={toolButton} onClick={() => swap(selected, 0)}>
                {t("editor.hero")}
              </button>
            )}
            <button type="button" className={toolButton} aria-label={t("moveLeft", { name: current.name })} disabled={selected === 0} onClick={() => swap(selected, selected - 1)}>
              <span aria-hidden="true">←</span>
            </button>
            <button
              type="button"
              className={toolButton}
              aria-label={t("moveRight", { name: current.name })}
              disabled={selected === cards.length - 1}
              onClick={() => swap(selected, selected + 1)}
            >
              <span aria-hidden="true">→</span>
            </button>
            <button type="button" className={`${toolButton} text-shu`} onClick={() => remove(selected)}>
              {t("removeShort")}
            </button>
          </div>
        )}

        <p role="status" aria-live="polite" className="min-h-5 text-sm">
          {status === "error" && error ? (
            <span className="text-shu">{t(`errors.${error}`)}</span>
          ) : notice ? (
            <span className="text-text-muted">{notice}</span>
          ) : editing ? (
            <span className="text-text-muted">{status === "saving" ? t("editor.saving") : status === "saved" ? t("editor.saved") : filled === 0 ? t("emptyOwner", { count: capacity }) : free ? t("editor.freeHint") : t("dragHint")}</span>
          ) : null}
        </p>
      </div>

      {picking !== null && (
        <ShowcasePicker
          onClose={() => setPicking(null)}
          shownIds={shownIds}
          {...(picking === "multi" ? { multiple: { max: capacity - filled, onConfirm: addMany } } : { onPick: pickOne })}
        />
      )}

      {sheet === "fresco" && frescoChoices && (
        <FrescoPicker
          showcaseId={id}
          choices={frescoChoices}
          current={fresco?.id ?? null}
          first={frescoFirst}
          onClose={() => setSheet(null)}
          onSaved={() => {
            setSheet(null);
            setNotice(tFresco("picker.saved"));
            router.refresh();
          }}
        />
      )}

      {sheet === "layout" && (
        <Sheet open onClose={() => setSheet(null)} title={free ? t("editor.toFixedTitle") : t("layoutTitle")} wide>
          <p className="text-sm text-text-muted">{free ? t("editor.toFixedHint") : t("layoutHint")}</p>
          <LayoutPicker
            value={fixedLayout}
            onChange={chooseLayout}
            filled={filled}
            free={
              freeOptions && toFreeFormat
                ? {
                    checked: free,
                    maxCards: freeOptions.maxCards,
                    onChoose: () => {
                      if (free) setSheet(null);
                      else setSheet("toFree");
                    },
                  }
                : null
            }
          />
        </Sheet>
      )}

      {sheet === "toFixed" && toFixed && (
        <Sheet
          open
          onClose={() => {
            setSheet(null);
            setToFixed(null);
          }}
          title={t("editor.toFixedTitle")}
        >
          <p className="text-sm">{t("editor.toFixedConfirm", { layout: t(`layouts.${toFixed}.name`) })}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              onClick={() => {
                setSheet(null);
                setToFixed(null);
              }}
              disabled={pending}
            >
              {t("editor.cancel")}
            </Button>
            <Button type="button" variant="primary" onClick={() => convertToFixed(toFixed)} disabled={pending}>
              {t("editor.toFixedYes", { layout: t(`layouts.${toFixed}.name`) })}
            </Button>
          </div>
        </Sheet>
      )}

      {sheet === "toFree" && freeOptions && (
        <Sheet open onClose={() => setSheet(null)} title={t("editor.toFreeTitle")}>
          <p className="text-sm">{t("editor.toFreeHint")}</p>
          <FormatPicker value={toFreeFormat} formats={freeOptions.formats} onChange={setToFreeFormat} disabled={pending} />
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" onClick={() => setSheet(null)} disabled={pending}>
              {t("editor.cancel")}
            </Button>
            <Button type="button" variant="primary" onClick={() => toFreeFormat && convertToFree(toFreeFormat)} disabled={pending || !toFreeFormat}>
              {t("editor.toFreeYes")}
            </Button>
          </div>
        </Sheet>
      )}

      {composerOpen && free && freeOptions && composerContent && (
        <ShowcaseComposer
          showcaseId={id}
          name={displayName}
          theme={theme}
          content={composerContent}
          version={composerVersion}
          formats={freeOptions.formats}
          maxCards={freeOptions.maxCards}
          onClose={() => setComposerOpen(false)}
          onThemeChange={(next) => {
            setTheme(next);
            setOwned(next);
            saved.current.theme = next;
          }}
        />
      )}

      {sheet === "theme" && (
        <Sheet open onClose={() => setSheet(null)} title={t("themeTitle")} wide>
          {themes ? (
            <ThemePicker choices={themes} value={theme} current={owned} onChange={chooseTheme} />
          ) : (
            <p className="text-sm text-text-muted">{t("loading")}</p>
          )}
        </Sheet>
      )}

      {sheet === "more" && (
        <Sheet open onClose={() => setSheet(null)} title={t("editor.more")}>
          <div className="flex flex-col gap-2">
            <Button type="button" onClick={() => setSheet("rename")}>
              {t("editor.rename")}
            </Button>
            <Button type="button" onClick={() => setSheet("delete")} className="text-shu">
              {t("editor.delete")}
            </Button>
          </div>
        </Sheet>
      )}

      {sheet === "rename" && (
        <Sheet open onClose={() => setSheet(null)} title={t("editor.rename")}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              rename();
            }}
          >
            <label htmlFor={renameId} className="flex justify-between text-sm font-bold">
              <span>{t("create.name")}</span>
              <span className="font-normal tabular-nums text-text-muted">{t("create.nameCount", { count: [...draftName].length, max: SHOWCASE_NAME_MAX })}</span>
            </label>
            <input
              id={renameId}
              value={draftName}
              maxLength={SHOWCASE_NAME_MAX}
              autoComplete="off"
              onChange={(e) => setDraftName(e.currentTarget.value)}
              placeholder={untitled}
              className="min-h-11 rounded-control border border-border bg-surface px-3 text-text placeholder:text-text-muted"
            />
            <p className="text-xs text-text-muted">{t("create.nameHint")}</p>
            <Button type="submit" variant="primary">
              {t("editor.renameSave")}
            </Button>
          </form>
        </Sheet>
      )}

      {sheet === "delete" && (
        <Sheet open onClose={() => setSheet(null)} title={t("editor.delete")}>
          <p className="text-sm">{t("editor.deleteConfirm", { name: displayName })}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" onClick={() => setSheet(null)} disabled={pending}>
              {t("editor.cancel")}
            </Button>
            <Button type="button" variant="primary" onClick={destroy} disabled={pending}>
              {t("editor.deleteYes")}
            </Button>
          </div>
        </Sheet>
      )}
    </LazyMotion>
  );
}
