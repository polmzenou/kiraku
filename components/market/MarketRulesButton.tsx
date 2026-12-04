"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { rarityColor } from "@/lib/catalog/appearance";
import { useRarityDefinitions } from "@/lib/catalog/use-rarities";
import { guideRows, type PriceGuide } from "@/lib/market/price-guide";
import { useRarityName } from "../battle/AbilityGuide";
import { ZeniCoin } from "../layout/ZeniCoin";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";

const FACTORS = [
  { key: "coveted", seal: "望" },
  { key: "engraved", seal: "刻" },
  { key: "prestige", seal: "誉" },
] as const;

/**
 * « Règles du marché » : prix moyens constatés par rareté (un ordre d'idée, jamais un prix imposé), ce qui les fait
 * varier, puis les vraies règles des ventes (taxe, plafond). Les fourchettes viennent du réglage market.priceGuide.
 */
export function MarketRulesButton({ guide, feeBp, maxPrice }: { guide: PriceGuide; feeBp: number; maxPrice: number }) {
  const t = useTranslations("market.guide");
  const format = useFormatter();
  const rarityName = useRarityName();
  const definitions = useRarityDefinitions();
  const [open, setOpen] = useState(false);
  const rows = guideRows(guide, definitions.map((d) => d.key));
  const byKey = new Map(definitions.map((d) => [d.key, d]));
  const zeni = (n: number) => format.number(n);

  return (
    <>
      <Button type="button" variant="secondary" className="self-start" onClick={() => setOpen(true)}>
        <span aria-hidden="true" lang="ja" className="font-seal text-kin">
          相
        </span>
        {t("button")}
      </Button>
      {open && (
        <Sheet open onClose={() => setOpen(false)} title={t("title")} wide>
          <div className="flex flex-col gap-5">
            <div className="relative overflow-hidden rounded-card border border-kin/40 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_srgb,var(--color-kin)_14%,transparent),transparent_60%)] p-4">
              <span aria-hidden="true" lang="ja" className="pointer-events-none absolute -top-6 right-2 font-seal text-[7rem] leading-none text-kin/10">
                相場
              </span>
              <p className="relative text-xs font-bold tracking-[0.2em] text-kin uppercase">{t("kicker")}</p>
              <p className="relative mt-1 max-w-prose text-sm">{t("intro")}</p>
            </div>

            <ul className="flex flex-col gap-1.5" aria-label={t("listLabel")}>
              {rows.map((row) => {
                const def = byKey.get(row.rarity);
                const color = rarityColor(row.rarity, def?.appearance);
                const price =
                  row.max === null
                    ? t("orMore", { min: zeni(row.min) })
                    : row.max === row.min
                      ? t("single", { price: zeni(row.min) })
                      : t("range", { min: zeni(row.min), max: zeni(row.max) });
                return (
                  <li
                    key={row.rarity}
                    className="grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-control px-2 py-2 transition-colors hover:bg-surface-2/60 md:grid-cols-[2.75rem_10rem_minmax(0,1fr)_9.5rem]"
                  >
                    <span
                      aria-hidden="true"
                      lang="ja"
                      className="flex size-11 items-center justify-center rounded-control border font-seal text-xl"
                      style={{ color, borderColor: `color-mix(in srgb, ${color} 55%, transparent)`, background: `color-mix(in srgb, ${color} 12%, transparent)` }}
                    >
                      {def?.seal ?? "?"}
                    </span>
                    <span className="truncate font-bold">{rarityName(row.rarity)}</span>
                    <span className="col-span-2 col-start-2 row-start-2 md:col-span-1 md:col-start-auto md:row-start-auto" aria-hidden="true">
                      <span className="relative block h-2 rounded-full bg-surface-2">
                        <span
                          className="absolute inset-y-0 min-w-2 rounded-full"
                          style={{
                            left: `${row.from * 100}%`,
                            width: `${Math.max(row.to - row.from, 0) * 100}%`,
                            background: row.max === null ? `linear-gradient(90deg, ${color}, transparent)` : color,
                            boxShadow: `0 0 12px -2px ${color}`,
                          }}
                        />
                      </span>
                    </span>
                    <span className="flex items-center justify-end gap-1.5 text-sm font-bold whitespace-nowrap tabular-nums">
                      {price}
                      <ZeniCoin size={16} />
                    </span>
                  </li>
                );
              })}
            </ul>

            <section className="flex flex-col gap-2" aria-labelledby="market-guide-factors">
              <h3 id="market-guide-factors" className="font-title text-base font-bold">
                {t("factorsTitle")}
              </h3>
              <ul className="grid gap-2 sm:grid-cols-3">
                {FACTORS.map((f) => (
                  <li key={f.key} className="flex gap-3 lacquer rounded-card p-3">
                    <span aria-hidden="true" lang="ja" className="font-seal text-2xl leading-none text-shu">
                      {f.seal}
                    </span>
                    <span className="flex flex-col gap-0.5">
                      <span className="text-sm font-bold">{t(`factors.${f.key}.title`)}</span>
                      <span className="text-xs text-text-muted">{t(`factors.${f.key}.text`)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="flex flex-col gap-1.5 border-t border-border pt-4 text-sm text-text-muted" aria-labelledby="market-guide-rules">
              <h3 id="market-guide-rules" className="font-title text-base font-bold text-text">
                {t("rulesTitle")}
              </h3>
              <p>{t("fee", { percent: format.number(feeBp / 10_000, { style: "percent", maximumFractionDigits: 2 }) })}</p>
              <p>{t("cap", { max: zeni(maxPrice) })}</p>
              <p>{t("free")}</p>
            </section>
          </div>
        </Sheet>
      )}
    </>
  );
}
