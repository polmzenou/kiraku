"use client";

import { useTranslations } from "next-intl";
import { Fuda } from "@/components/fuda/Fuda";
import type { FreeComposition } from "@/lib/showcase/content";
import { nodeKey, type Composition } from "@/lib/showcase/free/model";

function Arrow({ up }: { up: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={up ? "M12 19V5M6 11l6-6 6 6" : "M12 5v14M6 13l6 6 6-6"} />
    </svg>
  );
}

/**
 * Calques : les nœuds de la toile du premier plan à l'arrière-plan. Toucher une ligne sélectionne le nœud ; les flèches
 * le font passer devant ou derrière son voisin (un pas d'annulation chacune).
 */
export function LayersPanel({
  composition,
  content,
  selection,
  onSelect,
  onMove,
}: {
  composition: Composition;
  content: FreeComposition;
  selection: readonly string[];
  onSelect: (key: string, additive: boolean) => void;
  onMove: (key: string, to: "forward" | "backward") => void;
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
        const name = view?.name ?? t("ornament");
        const active = selection.includes(key);
        return (
          <li key={key} className={`flex items-center gap-1 rounded-control px-1 ${active ? "bg-surface-2" : ""}`}>
            <button
              type="button"
              aria-pressed={active}
              onClick={(e) => onSelect(key, e.shiftKey || e.ctrlKey || e.metaKey)}
              className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-control px-1 text-left"
            >
              <span aria-hidden="true" className="w-8 shrink-0">
                {view ? <Fuda card={view} series={view.series} size="sm" still tilt={false} describeImage={false} /> : <span className="block aspect-square rounded-sm bg-surface-2" />}
              </span>
              <span className="min-w-0">
                <span className={`block truncate text-sm ${active ? "font-bold" : ""}`}>{name}</span>
                <span className="block text-xs text-text-muted tabular-nums">{t("plane", { n: plane, total })}</span>
              </span>
            </button>
            <button
              type="button"
              className="vc-tool"
              data-size="icon"
              aria-label={t("forward", { name })}
              disabled={plane === total}
              onClick={() => onMove(key, "forward")}
            >
              <Arrow up />
            </button>
            <button
              type="button"
              className="vc-tool"
              data-size="icon"
              aria-label={t("backward", { name })}
              disabled={plane === 1}
              onClick={() => onMove(key, "backward")}
            >
              <Arrow up={false} />
            </button>
          </li>
        );
      })}
    </ol>
  );
}
