"use client";

import { useTranslations } from "next-intl";
import type { CSSProperties } from "react";
import { FORMAT_DEFS, type FreeFormat } from "@/lib/showcase/free/formats";

/**
 * Format de la toile d'une vitrine libre (création, passage en libre, compositeur) : un cadre à ses proportions, son
 * nom et son usage. Seuls les formats proposés par l'admin (showcase.free.formats) sont listés.
 */
export function FormatPicker({
  value,
  formats,
  onChange,
  disabled = false,
}: {
  value: FreeFormat | null;
  formats: readonly FreeFormat[];
  onChange: (format: FreeFormat) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("showcase.formats");
  return (
    <div role="radiogroup" aria-label={t("label")} className="grid grid-cols-3 gap-2">
      {formats.map((id) => {
        const def = FORMAT_DEFS[id];
        const checked = id === value;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={disabled}
            onClick={() => onChange(id)}
            className={`flex min-h-11 flex-col items-center gap-1.5 rounded-card border p-2 text-center transition-colors disabled:opacity-60 ${checked ? "border-shu bg-surface-2" : "border-border bg-surface hover:border-kin/60"}`}
          >
            <span aria-hidden="true" className="flex h-12 w-full items-center justify-center">
              <span
                className="block max-h-full max-w-[3.25rem] rounded-[3px] border-2 border-current bg-surface-2 text-text-muted"
                style={{ aspectRatio: `${def.w} / ${def.h}`, width: def.w >= def.h ? "3.25rem" : "auto", height: def.w >= def.h ? "auto" : "3rem" } as CSSProperties}
              />
            </span>
            <span className="text-xs font-bold">{t(`${id}.name`)}</span>
            <span className="text-[11px] leading-tight text-text-muted">{t(`${id}.hint`)}</span>
          </button>
        );
      })}
    </div>
  );
}
