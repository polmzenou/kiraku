"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { type Rarity } from "@/lib/catalog/rarity";
import { SEARCH_MAX_LENGTH } from "@/lib/catalog/search";
import {
  COLLECTION_SORTS,
  collectionQuery,
  DEFAULT_DIR,
  DEFAULT_PARAMS,
  type CollectionParams,
  type CollectionSort,
} from "@/lib/collection/params";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { chipClasses } from "../ui/Chip";
import { inputClass, selectClass } from "../ui/Field";
import { RarityChips } from "./RarityChips";

const DEBOUNCE_MS = 300;

const chip = (active: boolean) => chipClasses(active);

/**
 * Filtres de la collection : recherche, raretés, doublons, puis tri et série dans une feuille.
 * Tout l'état est dans l'URL (le serveur filtre et trie) : un lien filtré se partage tel quel.
 */
export function CollectionFilters({
  params,
  pathname,
  series,
  counts,
  special = false,
  dormant = false,
}: {
  params: CollectionParams;
  pathname: string;
  series: { id: string; title: string; cards: number }[];
  counts?: Partial<Record<Rarity, number>>;
  /** Prestige : la collection compte des héritières ou des gravées (filtres « Gravées » et « Héritières »). */
  special?: boolean;
  /** La collection compte des cartes Prestige dormantes (filtre « Dormantes »). */
  dormant?: boolean;
}) {
  const t = useTranslations("collection");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const search = useRef<HTMLInputElement>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const searchId = useId();
  const seriesId = useId();

  useEffect(() => () => clearTimeout(timer.current), []);

  function go(next: Partial<CollectionParams>) {
    clearTimeout(timer.current);
    // Recherche tapée mais pas encore partie (délai annulé ci-dessus) : elle accompagne le filtre choisi, sinon le champ
    // la montrait alors que la liste l'ignorait
    const q = next.q ?? search.current?.value.trim() ?? params.q;
    startTransition(() => {
      router.replace({ pathname, query: collectionQuery({ ...params, ...next, q }) }, { scroll: false });
    });
  }

  const currentSeries = series.find((s) => s.id === params.series);
  const sortChanged = params.sort !== DEFAULT_PARAMS.sort || params.dir !== DEFAULT_PARAMS.dir;

  return (
    <div className="flex flex-col gap-3" aria-busy={pending}>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          go({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() });
        }}
        className="flex gap-2"
      >
        <label htmlFor={searchId} className="sr-only">
          {t("searchLabel")}
        </label>
        <input
          ref={search}
          id={searchId}
          name="q"
          type="search"
          defaultValue={params.q}
          maxLength={SEARCH_MAX_LENGTH}
          placeholder={t("searchPlaceholder")}
          autoComplete="off"
          enterKeyHint="search"
          onChange={(e) => {
            const value = e.currentTarget.value.trim();
            clearTimeout(timer.current);
            timer.current = setTimeout(() => go({ q: value }), DEBOUNCE_MS);
          }}
          className={`${inputClass} flex-1`}
        />
        <Button type="button" onClick={() => setSheetOpen(true)} aria-haspopup="dialog" className="px-4">
          {t("sortAndSeries")}
          {(sortChanged || params.series) && <span aria-hidden="true" className="size-2 rounded-full bg-shu" />}
        </Button>
      </form>

      <RarityChips
        value={params.rarities}
        onChange={(rarities) => go({ rarities })}
        counts={counts}
        leading={
          <>
            <button type="button" aria-pressed={params.dupes} onClick={() => go({ dupes: !params.dupes })} className={chip(params.dupes)}>
              {t("dupesOnly")}
            </button>
            {(special || params.special !== null) && (
              <>
                <button
                  type="button"
                  aria-pressed={params.special === "engraved"}
                  onClick={() => go({ special: params.special === "engraved" ? null : "engraved" })}
                  className={chip(params.special === "engraved")}
                >
                  <span aria-hidden="true" lang="ja" className="font-seal text-shu">版</span> {t("engravedOnly")}
                </button>
                <button
                  type="button"
                  aria-pressed={params.special === "heirs"}
                  onClick={() => go({ special: params.special === "heirs" ? null : "heirs" })}
                  className={chip(params.special === "heirs")}
                >
                  <span aria-hidden="true" lang="ja" className="font-seal text-kin">継</span> {t("heirsOnly")}
                </button>
                {(dormant || params.special === "dormant") && (
                  <button
                    type="button"
                    aria-pressed={params.special === "dormant"}
                    onClick={() => go({ special: params.special === "dormant" ? null : "dormant" })}
                    className={chip(params.special === "dormant")}
                  >
                    <span aria-hidden="true" lang="ja" className="font-seal text-ai">眠</span> {t("dormantOnly")}
                  </button>
                )}
              </>
            )}
          </>
        }
      />

      {currentSeries && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-text-muted">{t("seriesActive")}</span>
          <span className="font-bold">{currentSeries.title}</span>
          <button type="button" onClick={() => go({ series: null })} className="inline-flex min-h-11 items-center text-link underline underline-offset-4">
            {t("clearSeries")}
          </button>
        </p>
      )}

      <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title={t("sortAndSeries")}>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-bold">{t("sortBy")}</legend>
          <div className="grid grid-cols-2 gap-2">
            {COLLECTION_SORTS.map((s: CollectionSort) => (
              <label key={s} className={`${chip(params.sort === s)} cursor-pointer`}>
                <input
                  type="radio"
                  name="sort"
                  value={s}
                  checked={params.sort === s}
                  onChange={() => go({ sort: s, dir: DEFAULT_DIR[s] })}
                  className="sr-only"
                />
                {t(`sorts.${s}`)}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-bold">{t("direction")}</legend>
          <div className="grid grid-cols-2 gap-2">
            {(["desc", "asc"] as const).map((d) => (
              <label key={d} className={`${chip(params.dir === d)} cursor-pointer`}>
                <input type="radio" name="dir" value={d} checked={params.dir === d} onChange={() => go({ dir: d })} className="sr-only" />
                {t(`dirs.${params.sort}.${d}`)}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col gap-2">
          <label htmlFor={seriesId} className="text-sm font-bold">
            {t("series")}
          </label>
          <select
            id={seriesId}
            value={params.series ?? ""}
            onChange={(e) => go({ series: e.target.value || null })}
            className={selectClass}
          >
            <option value="">{t("allSeries")}</option>
            {series.map((s) => (
              <option key={s.id} value={s.id}>
                {t("seriesOption", { title: s.title, count: s.cards })}
              </option>
            ))}
          </select>
        </div>

        <Button type="button" variant="primary" onClick={() => setSheetOpen(false)}>
          {t("done")}
        </Button>
      </Sheet>
    </div>
  );
}
