"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { activateIncenseAction, activateSuperIncenseAction } from "@/server/actions/incense";
import type { IncenseState, SuperIncenseState } from "@/server/boosters/incense";
import { Button } from "../ui/Button";
import { useBoosterCountdown } from "./useBoosterClock";

/** « 11:59:42 » : heures, minutes, secondes (les heures peuvent dépasser 24 après plusieurs Encens). */
function clock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/**
 * Encens du joueur (inventaire de l'accueil) : nombre d'Encens à activer, progression vers le prochain,
 * bouton d'activation et minuteur du boost en cours. Le serveur décide de tout : le client n'envoie
 * que l'intention d'activer et n'affiche qu'un compte à rebours.
 */
export function IncensePanel({ state }: { state: IncenseState }) {
  const t = useTranslations("incense");
  const tRarity = useTranslations("rarity");
  const format = useFormatter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const remaining = useBoosterCountdown(state.activeUntil, state.serverNow);
  const active = remaining !== null && remaining > 0;
  const progress = state.cardStep > 0 ? (state.cardStep - state.toNext) / state.cardStep : 0;
  const boost = t("boost", { rarity: tRarity(state.boostFrom), factor: format.number(state.factor, { maximumFractionDigits: 1 }) });

  const activate = () =>
    startTransition(async () => {
      setError(null);
      try {
        const res = await activateIncenseAction({});
        if (!res.ok) setError(t(`errors.${res.error}`));
      } catch {
        setError(t("errors.UNAVAILABLE"));
      }
    });

  return (
    <section
      aria-labelledby="incense-title"
      className={`flex flex-col gap-3 rounded-card border p-3 md:p-4 ${
        active || state.available > 0
          ? "border-kin/60 bg-[radial-gradient(80%_160%_at_100%_0%,color-mix(in_srgb,var(--color-kin)_12%,transparent),transparent_60%),var(--color-surface)]"
          : "border-border bg-surface"
      }`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span
          aria-hidden="true"
          lang="ja"
          className="flex size-11 shrink-0 items-center justify-center rounded-control border border-kin/50 bg-kin/10 font-seal text-2xl text-kin md:size-12"
        >
          香
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 id="incense-title" className="flex flex-wrap items-baseline gap-2 font-title font-extrabold md:text-lg">
            {t("title")}
            <span className="rounded-pill bg-kin/15 px-2 py-0.5 text-xs font-bold text-kin tabular-nums">{t("count", { count: state.available })}</span>
          </h3>
          {active ? (
            <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-bold text-kin">
              <span>{t("active", { boost })}</span>
              <span className="tabular-nums" role="timer" aria-label={t("timerLabel")}>
                {clock(remaining)}
              </span>
            </p>
          ) : (
            <p className="text-xs text-text-muted md:text-sm">{t("hint", { hours: state.durationHours, boost, step: state.cardStep })}</p>
          )}
        </div>
        <Button type="button" variant="primary" disabled={pending || state.available < 1} onClick={activate} className="max-sm:w-full">
          {active ? t("extend", { hours: state.durationHours }) : t("activate")}
        </Button>
      </div>

      <div className="flex flex-col gap-1">
        <div
          role="progressbar"
          aria-label={t("progressLabel")}
          aria-valuemin={0}
          aria-valuemax={state.cardStep}
          aria-valuenow={state.cardStep - state.toNext}
          className="h-1.5 overflow-hidden rounded-pill bg-surface-2"
        >
          <div
            className="h-full origin-left rounded-pill bg-[linear-gradient(90deg,color-mix(in_srgb,var(--color-kin)_70%,black),var(--color-kin))] transition-transform duration-500 motion-reduce:transition-none"
            style={{ transform: `scaleX(${progress})` }}
          />
        </div>
        <p className="text-xs text-text-muted tabular-nums">{t("next", { count: state.toNext, step: state.cardStep })}</p>
      </div>

      {error && (
        <p role="alert" className="text-sm text-shu">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * Super Encens (prestige requis, sinon le panneau n'est pas rendu) : même boost des raretés que l'Encens,
 * et boosters Divin / Apocalyptique plus fréquents. Un tous les `every` Encens gagnés. Il remplace
 * l'Encens tant qu'il brûle : les deux ne se cumulent pas.
 */
export function SuperIncensePanel({ state, incense }: { state: SuperIncenseState; incense: Pick<IncenseState, "boostFrom" | "factor" | "serverNow"> }) {
  const t = useTranslations("incense.super");
  const tRarity = useTranslations("rarity");
  const format = useFormatter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const remaining = useBoosterCountdown(state.activeUntil, incense.serverNow);
  const active = remaining !== null && remaining > 0;
  const progress = state.every > 0 ? (state.every - state.toNext) / state.every : 0;
  const boost = t("boost", {
    rarity: tRarity(incense.boostFrom),
    factor: format.number(incense.factor, { maximumFractionDigits: 1 }),
    drop: format.number(state.dropFactor, { maximumFractionDigits: 1 }),
  });

  const activate = () =>
    startTransition(async () => {
      setError(null);
      try {
        const res = await activateSuperIncenseAction({});
        if (!res.ok) setError(t(`errors.${res.error}`));
      } catch {
        setError(t("errors.UNAVAILABLE"));
      }
    });

  return (
    <section
      aria-labelledby="super-incense-title"
      className={`flex flex-col gap-3 rounded-card border p-3 md:p-4 ${
        active || state.available > 0
          ? "border-ai/60 bg-[radial-gradient(80%_160%_at_100%_0%,color-mix(in_srgb,var(--color-ai)_14%,transparent),transparent_60%),radial-gradient(70%_140%_at_0%_100%,color-mix(in_srgb,var(--color-kin)_10%,transparent),transparent_60%),var(--color-surface)]"
          : "border-border bg-surface"
      }`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span
          aria-hidden="true"
          lang="ja"
          className="flex size-11 shrink-0 items-center justify-center rounded-control border border-ai/50 bg-ai/10 font-seal text-2xl text-ai md:size-12"
        >
          極
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 id="super-incense-title" className="flex flex-wrap items-baseline gap-2 font-title font-extrabold md:text-lg">
            {t("title")}
            <span className="rounded-pill bg-ai/15 px-2 py-0.5 text-xs font-bold text-ai tabular-nums">
              {t("count", { count: state.available })}
            </span>
          </h3>
          {active ? (
            <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-bold text-ai">
              <span>{t("active", { boost })}</span>
              <span className="tabular-nums" role="timer" aria-label={t("timerLabel")}>
                {clock(remaining)}
              </span>
            </p>
          ) : (
            <p className="text-xs text-text-muted md:text-sm">{t("hint", { hours: state.durationHours, boost, every: state.every })}</p>
          )}
        </div>
        <Button type="button" variant="primary" disabled={pending || state.available < 1} onClick={activate} className="max-sm:w-full">
          {active ? t("extend", { hours: state.durationHours }) : t("activate")}
        </Button>
      </div>

      <div className="flex flex-col gap-1">
        <div
          role="progressbar"
          aria-label={t("progressLabel")}
          aria-valuemin={0}
          aria-valuemax={state.every}
          aria-valuenow={state.every - state.toNext}
          className="h-1.5 overflow-hidden rounded-pill bg-surface-2"
        >
          <div
            className="h-full origin-left rounded-pill bg-[linear-gradient(90deg,var(--color-kin),var(--color-ai))] transition-transform duration-500 motion-reduce:transition-none"
            style={{ transform: `scaleX(${progress})` }}
          />
        </div>
        <p className="text-xs text-text-muted tabular-nums">{t("next", { count: state.toNext, every: state.every })}</p>
      </div>

      {error && (
        <p role="alert" className="text-sm text-shu">
          {error}
        </p>
      )}
    </section>
  );
}
