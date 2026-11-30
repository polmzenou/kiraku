"use client";

import { useTranslations } from "next-intl";
import { Fuda } from "@/components/fuda/Fuda";
import type { FreeComposition } from "@/lib/showcase/content";
import { nodeKey, type Composition } from "@/lib/showcase/free/model";
import { ornamentStyle } from "@/lib/showcase/free/ornaments";
import { OrnamentSample } from "./OrnamentSample";

function Arrow({ up }: { up: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={up ? "M12 19V5M6 11l6-6 6 6" : "M12 5v14M6 13l6 6 6-6"} />
    </svg>
  );
}

function Lock({ closed }: { closed: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={closed ? "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" : "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 6.8-1.2"} />
    </svg>
  );
}

/**
 * Calques : les nœuds de la toile du premier plan à l'arrière-plan. Toucher une ligne sélectionne le nœud ; les flèches
 * le font passer devant ou derrière son voisin (un pas d'annulation chacune) ; le cadenas le verrouille (il ne bouge
 * plus aux gestes ni au lasso).
 */
export function LayersPanel({
  composition,
  content,
  selection,
  locked,
  nameOf,
  onSelect,
  onMove,
  onLock,
}: {
  composition: Composition;
  content: FreeComposition;
  selection: readonly string[];
  locked: readonly string[];
  nameOf: (key: string) => string;
  onSelect: (key: string, additive: boolean) => void;
  onMove: (key: string, to: "forward" | "backward") => void;
  onLock: (key: string, locked: boolean) => void;
}) {
  const t = useTranslations("showcase.composer.layers");
  const views = new Map(content.cards.map((c) => [c.cardId, c]));
  const total = composition.nodes.length;
  const rows = composition.nodes.map((node, i) => ({ node, key: nodeKey(node, i), plane: i + 1 })).reverse();
  if (rows.length === 0) return <p className="px-4 py-6 text-center text-sm text-text-muted">{t("empty")}</p>;
  return (
    <ol aria-label={t("title")} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
      {rows.map(({ node, key, plane }) => {
        const view = node.kind === "card" ? views.get(node.cardId) : undefined;
        const style = node.kind === "ornament" ? ornamentStyle(node.style) : undefined;
        const name = nameOf(key);
        const active = selection.includes(key);
        const isLocked = locked.includes(key);
        return (
          <li key={key} className={`flex items-center gap-1 rounded-control px-1 ${active ? "bg-surface-2" : ""}`}>
            <button
              type="button"
              aria-pressed={active}
              onClick={(e) => onSelect(key, e.shiftKey || e.ctrlKey || e.metaKey)}
              className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-control px-1 text-left"
            >
              <span aria-hidden="true" className="w-8 shrink-0">
                {view ? (
                  <Fuda card={view} series={view.series} size="sm" still tilt={false} describeImage={false} />
                ) : style && node.kind === "ornament" ? (
                  <OrnamentSample style={style} text={node.text} ratio={1} fill={0.96} fit="width" decor className="rounded-sm" />
                ) : (
                  <span className="block aspect-square rounded-sm bg-surface-2" />
                )}
              </span>
              <span className="min-w-0">
                <span className={`block truncate text-sm ${active ? "font-bold" : ""}`}>{name}</span>
                <span className="block text-xs text-text-muted tabular-nums">
                  {t("plane", { n: plane, total })}
                  {isLocked && ` · ${t("lockedTag")}`}
                </span>
              </span>
            </button>
            <button
              type="button"
              className="vc-tool"
              data-size="icon"
              aria-pressed={isLocked}
              aria-label={isLocked ? t("unlock", { name }) : t("lock", { name })}
              onClick={() => onLock(key, !isLocked)}
            >
              <Lock closed={isLocked} />
            </button>
            <button type="button" className="vc-tool" data-size="icon" aria-label={t("forward", { name })} disabled={plane === total} onClick={() => onMove(key, "forward")}>
              <Arrow up />
            </button>
            <button type="button" className="vc-tool" data-size="icon" aria-label={t("backward", { name })} disabled={plane === 1} onClick={() => onMove(key, "backward")}>
              <Arrow up={false} />
            </button>
          </li>
        );
      })}
    </ol>
  );
}
