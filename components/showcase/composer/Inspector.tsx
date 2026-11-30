"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type KeyboardEvent } from "react";
import type { AlignMode } from "@/lib/showcase/free/align";
import type { FreeFormat } from "@/lib/showcase/free/formats";
import { fieldBounds, fieldValue, INSPECTOR_FIELDS, parseField, type InspectorField } from "@/lib/showcase/free/inspector";
import type { FreeNode } from "@/lib/showcase/free/model";
import type { MountId } from "@/lib/showcase/free/ornaments";
import { AlignTools } from "./ContextBar";

/**
 * Champ chiffré : la valeur se tape librement et ne s'applique qu'au relâchement (sortie du champ) ou à Entrée, en un
 * pas d'annulation ; Échap rend la valeur affichée. Une saisie qui n'est pas un nombre est refusée (valeur rendue).
 */
function NumberField({
  label,
  unit,
  value,
  min,
  max,
  disabled,
  onCommit,
}: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  onCommit: (value: number) => void;
}) {
  const locale = useLocale();
  const id = useId();
  const shown = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, useGrouping: false }).format(value);
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const parsed = parseField(draft);
    setDraft(null);
    if (parsed !== null && parsed !== value) onCommit(parsed);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    } else if (e.key === "Escape" && draft !== null) {
      e.preventDefault();
      e.stopPropagation();
      setDraft(null);
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <label htmlFor={id} className="text-[11px] font-bold text-text-muted">
        {label}
      </label>
      <div className="flex items-center gap-1 rounded-control border border-border bg-surface pr-2 focus-within:border-ai">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          value={draft ?? shown}
          disabled={disabled}
          onChange={(e) => setDraft(e.currentTarget.value)}
          // La valeur entière sélectionnée : on tape directement la nouvelle
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commit}
          onKeyDown={onKeyDown}
          title={`${min} – ${max} ${unit}`}
          className="min-h-11 w-full min-w-0 bg-transparent px-2 text-sm tabular-nums outline-none disabled:opacity-60"
        />
        <span aria-hidden="true" className="text-xs text-text-muted">
          {unit}
        </span>
      </div>
    </div>
  );
}

/**
 * Inspecteur (ordinateur, colonne de droite) : la place exacte du nœud sélectionné (X et Y du centre et largeur en %
 * de la toile, rotation en degrés, plan), sa monture ou son miroir, son verrou ; pour plusieurs nœuds, aligner,
 * répartir, même taille ; sans sélection, le résumé de la composition. Chaque champ s'applique au relâchement ou à
 * Entrée, en un pas d'annulation.
 */
export function Inspector({
  nodes,
  keys,
  format,
  total,
  planeOf,
  nameOf,
  locked,
  cards,
  maxCards,
  ornaments,
  maxOrnaments,
  mountName,
  onField,
  onPlane,
  onAlign,
  onDistribute,
  onSameSize,
  onMount,
  onFlip,
  onEdit,
  onLock,
}: {
  nodes: readonly FreeNode[];
  keys: readonly string[];
  format: FreeFormat;
  total: number;
  planeOf: (key: string) => number;
  nameOf: (key: string) => string;
  /** Tous les nœuds sélectionnés sont-ils verrouillés ? */
  locked: boolean;
  cards: number;
  maxCards: number;
  ornaments: number;
  maxOrnaments: number;
  mountName: MountId | null;
  onField: (field: InspectorField, value: number) => void;
  onPlane: (plane: number) => void;
  onAlign: (mode: AlignMode) => void;
  onDistribute: (axis: "x" | "y") => void;
  onSameSize: () => void;
  onMount: () => void;
  onFlip: () => void;
  onEdit: (() => void) | null;
  onLock: () => void;
}) {
  const t = useTranslations("showcase.composer.inspector");
  const tc = useTranslations("showcase.composer");
  const single = nodes.length === 1 ? nodes[0] : null;
  const hasCards = nodes.some((n) => n.kind === "card");
  const hasOrnaments = nodes.some((n) => n.kind === "ornament");

  return (
    <aside className="vc-inspect" aria-label={t("title")}>
      <h2 className="font-title text-sm font-bold">{t("title")}</h2>
      {nodes.length === 0 ? (
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-text-muted">{t("none")}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-text-muted">{t("format")}</dt>
            <dd className="font-bold">{tc(`formatName.${format}`)}</dd>
            <dt className="text-text-muted">{t("cards")}</dt>
            <dd className="font-bold tabular-nums">{t("count", { count: cards, max: maxCards })}</dd>
            <dt className="text-text-muted">{t("ornaments")}</dt>
            <dd className="font-bold tabular-nums">{t("count", { count: ornaments, max: maxOrnaments })}</dd>
          </dl>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="truncate text-sm font-bold">{single ? nameOf(keys[0]) : t("many", { count: nodes.length })}</p>
          {locked && <p className="text-xs text-text-muted">{t("lockedHint")}</p>}
          {single && (
            <>
              <div className="grid grid-cols-2 gap-2">
                {INSPECTOR_FIELDS.map((field) => {
                  const { min, max } = fieldBounds(single, field, format);
                  return (
                    <NumberField
                      key={`${keys[0]}:${field}`}
                      label={t(`fields.${field}`)}
                      unit={field === "rot" ? "°" : "%"}
                      value={fieldValue(single, field)}
                      min={min}
                      max={max}
                      disabled={locked}
                      onCommit={(v) => onField(field, v)}
                    />
                  );
                })}
                <NumberField key={`${keys[0]}:plane`} label={t("plane")} unit={t("of", { total })} value={planeOf(keys[0])} min={1} max={total} disabled={false} onCommit={onPlane} />
              </div>
            </>
          )}
          {!single && (
            <AlignTools count={nodes.length} disabled={locked} onAlign={onAlign} onDistribute={onDistribute} onSameSize={onSameSize} layout="grid" />
          )}
          {single && !locked && (
            <div className="flex flex-col gap-1">
              <h3 className="text-[11px] font-bold text-text-muted">{t("alignCanvas")}</h3>
              <AlignTools count={1} disabled={false} onAlign={onAlign} onDistribute={onDistribute} onSameSize={onSameSize} layout="grid" />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            {hasCards && (
              <button type="button" className="vc-row-btn" onClick={onMount} aria-haspopup="dialog">
                <span>{tc("ctx.mount")}</span>
                <span className="text-text-muted">{mountName ? tc(`mounts.${mountName}.name`) : t("mixed")}</span>
              </button>
            )}
            {single && onEdit && (
              <button type="button" className="vc-row-btn" onClick={onEdit} aria-haspopup="dialog">
                <span>{tc("ctx.edit")}</span>
              </button>
            )}
            {hasOrnaments && (
              <button type="button" className="vc-row-btn" onClick={onFlip}>
                <span>{tc("ctx.flip")}</span>
              </button>
            )}
            <button type="button" className="vc-row-btn" aria-pressed={locked} onClick={onLock}>
              <span>{locked ? tc("ctx.unlock") : tc("ctx.lock")}</span>
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
