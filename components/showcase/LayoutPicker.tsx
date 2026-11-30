"use client";

import { useTranslations } from "next-intl";
import type { FreeThumb as FreeThumbData } from "@/lib/showcase/content";
import { LAYOUT_IDS, SHOWCASE_LAYOUTS, type ShowcaseLayoutId } from "@/lib/showcase/layouts";
import { FreeThumb } from "./FreeThumb";
import { LAYOUT_THUMBS, THUMB_FRAME } from "./layout-thumbs";

/** Miniature d'une disposition, comme sur la planche du design : cartes au format, vedettes en or. */
export function LayoutThumb({ layout }: { layout: ShowcaseLayoutId }) {
  return (
    <span aria-hidden="true" className="vt-thumb" data-fade={layout === "FRIEZE" || undefined}>
      {LAYOUT_THUMBS[layout].map(([x, y, w, h, hero, rotate, z], i) => (
        <span
          key={i}
          data-hero={hero ? "" : undefined}
          style={{
            left: `${(x / THUMB_FRAME.w) * 100}%`,
            top: `${(y / THUMB_FRAME.h) * 100}%`,
            width: `${(w / THUMB_FRAME.w) * 100}%`,
            height: `${(h / THUMB_FRAME.h) * 100}%`,
            transform: rotate ? `rotate(${rotate}deg)` : undefined,
            zIndex: z,
          }}
        />
      ))}
    </span>
  );
}

/** Miniature de la disposition libre : quelques cartes posées de travers, un ruban et un sceau. */
const FREE_SAMPLE: FreeThumbData = {
  format: "16x9",
  nodes: [
    { kind: "ornament", ornament: "WASHI", style: "washi-asanoha", x: 2900, y: 1500, w: 2400, rot: -9 },
    { kind: "card", x: 2300, y: 5400, w: 1600, rot: -8 },
    { kind: "card", x: 6500, y: 5400, w: 1600, rot: 7 },
    { kind: "card", x: 8300, y: 4600, w: 1200, rot: -4 },
    { kind: "card", x: 4400, y: 4700, w: 2000, rot: 0 },
    { kind: "ornament", ornament: "SEAL", style: "seal-maru-shu", x: 9000, y: 8500, w: 800, rot: 0 },
  ],
};

/**
 * Choix d'une disposition (création, mode édition). `filled` : cartes en place ; une disposition plus
 * petite annonce combien sortiront de la vitrine. `free` : la disposition libre est proposée (interrupteur de
 * l'admin) en première tuile.
 */
export function LayoutPicker({
  value,
  onChange,
  filled = 0,
  disabled = false,
  free = null,
}: {
  /** Disposition cochée ; null : aucune (vitrine libre). */
  value: ShowcaseLayoutId | null;
  onChange: (layout: ShowcaseLayoutId) => void;
  filled?: number;
  disabled?: boolean;
  free?: { checked: boolean; maxCards: number; onChoose: () => void } | null;
}) {
  const t = useTranslations("showcase");
  const tile = (checked: boolean) =>
    `flex min-h-11 flex-col gap-1.5 rounded-card border p-2 text-left transition-colors disabled:opacity-60 ${checked ? "border-shu bg-surface-2" : "border-border bg-surface hover:border-kin/60"}`;
  return (
    <div role="radiogroup" aria-label={t("layoutTitle")} className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
      {free && (
        <button
          type="button"
          role="radio"
          aria-checked={free.checked}
          disabled={disabled}
          onClick={free.onChoose}
          title={t("layouts.FREE.description")}
          className={tile(free.checked)}
        >
          <span aria-hidden="true" className="flex aspect-[2/1] items-center justify-center overflow-hidden rounded-[6px] bg-bg">
            <FreeThumb thumb={FREE_SAMPLE} className="h-[88%]" />
          </span>
          <span className="flex items-baseline justify-between gap-1">
            <span className="truncate text-xs font-bold">{t("layouts.FREE.name")}</span>
            <span className="shrink-0 text-[11px] tabular-nums text-text-muted">{t("capacityUpTo", { count: free.maxCards })}</span>
          </span>
          <span className="sr-only">{t("layouts.FREE.description")}</span>
        </button>
      )}
      {LAYOUT_IDS.map((id) => {
        const checked = id === value;
        const capacity = SHOWCASE_LAYOUTS[id].capacity;
        const dropped = Math.max(0, filled - capacity);
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={disabled}
            onClick={() => onChange(id)}
            title={t(`layouts.${id}.description`)}
            className={tile(checked)}
          >
            <LayoutThumb layout={id} />
            <span className="flex items-baseline justify-between gap-1">
              <span className="truncate text-xs font-bold">{t(`layouts.${id}.name`)}</span>
              <span className="shrink-0 text-[11px] tabular-nums text-text-muted">{id === "FRIEZE" ? t("capacityUpTo", { count: capacity }) : t("capacity", { count: capacity })}</span>
            </span>
            <span className="sr-only">{t(`layouts.${id}.description`)}</span>
            {dropped > 0 && !checked && <span className="text-[11px] leading-tight text-shu">{t("layoutDrops", { count: dropped })}</span>}
          </button>
        );
      })}
    </div>
  );
}
