import { useTranslations } from "next-intl";
import type { DailyPlan } from "@/lib/economy/daily";
import { ZeniCoin } from "../layout/ZeniCoin";
import { ClaimDailyButton } from "./ClaimButton";
import { DailyCountdown } from "./DailyCountdown";

/** Palier tel que l'affiche la page : Zeni bonus compris, et boosters avec le nom du type (déjà traduit). */
export type DailyTierView = { zeni: number; boosters: { count: number; name: string }[] };

/**
 * Onglet « Récompense quotidienne » de la page Missions : jour du cycle à récupérer, série et bonus de Zeni, compte à
 * rebours jusqu'à minuit (heure du jeu), grand lot du dernier jour, puis la frise des jours du cycle.
 */
export function DailyRewardPanel({
  plan,
  tiers,
  nextBonusPct,
  endsAt,
  now,
}: {
  plan: DailyPlan & { bonusPct: number };
  tiers: DailyTierView[];
  /** Bonus de la série suivante, gagnée en finissant ce cycle. */
  nextBonusPct: number;
  endsAt: Date;
  now: Date;
}) {
  const t = useTranslations("economy.missions.daily");
  const cycle = tiers.length;
  const last = tiers[cycle - 1];
  const daysToLast = cycle - plan.day;
  const cycleDone = plan.claimedToday && daysToLast === 0;

  return (
    <section aria-labelledby="quotidien-titre" className="flex flex-col overflow-hidden lacquer rounded-card">
      <div className="grid gap-6 p-5 sm:p-6 md:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold tracking-widest text-shu uppercase">
            {t("eyebrow")}
            <span aria-hidden="true" className="h-px w-6 bg-shu/60" />
            {t("dayOf", { day: plan.day, cycle })}
          </p>
          <h2 id="quotidien-titre" className="font-heading text-2xl leading-tight sm:text-3xl">
            {plan.claimedToday ? t("claimedTitle", { day: plan.day }) : t("claimTitle", { day: plan.day })}
          </h2>
          <p className="max-w-prose text-sm text-text-muted">{t("lead", { cycle })}</p>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
            {/* Série : cycles finis sans manquer un jour ; chacune ajoute un bonus sur les Zeni */}
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                lang="ja"
                className={`flex size-12 items-center justify-center rounded-control border font-seal text-2xl ${
                  plan.strike > 0 ? "border-shu/50 bg-shu/15 text-shu" : "border-border bg-surface-2 text-text-muted"
                }`}
              >
                炎
              </span>
              <p className="flex flex-col">
                <span className="font-title text-3xl leading-none font-extrabold tabular-nums">{plan.strike}</span>
                <span className="text-xs font-bold tracking-wide text-text-muted uppercase">{t("strike", { count: plan.strike })}</span>
              </p>
              {plan.bonusPct > 0 && (
                <span className="rounded-full border border-kin/50 bg-kin/10 px-2.5 py-1 text-xs font-bold text-kin tabular-nums">{t("bonus", { pct: plan.bonusPct })}</span>
              )}
            </div>
            <div className="flex flex-col gap-1 border-border sm:border-l sm:pl-6">
              <span className="text-xs font-bold tracking-wide text-text-muted uppercase">{t(plan.claimedToday ? "nextIn" : "endsIn")}</span>
              <DailyCountdown endsAt={endsAt.getTime()} initialNow={now.getTime()} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <ClaimDailyButton claimed={plan.claimedToday} label={t("claim", { day: plan.day })} />
          </div>
        </div>

        {/* Grand lot du dernier jour : le but du cycle, et la série qu'il fait gagner */}
        <aside aria-label={t("goal")} className="flex flex-col items-center justify-center gap-2 border-t border-border pt-5 text-center md:border-t-0 md:border-l md:pt-0 md:pl-6">
          <p className="text-xs font-bold tracking-wide text-text-muted uppercase">{t("goal")}</p>
          <span
            aria-hidden="true"
            lang="ja"
            className="flex size-14 items-center justify-center rounded-control border border-kin/60 bg-kin/15 font-seal text-3xl text-kin"
          >
            賞
          </span>
          <p className="font-title text-lg font-bold">{t("dayLabel", { day: cycle })}</p>
          <TierRewards tier={last} big />
          <p className="text-xs text-text-muted">{cycleDone ? t("goalDone") : daysToLast === 0 ? t("goalToday") : t("goalIn", { count: daysToLast })}</p>
          <p className="text-xs font-bold text-kin">{t("nextStrike", { strike: plan.strike + 1, pct: nextBonusPct })}</p>
        </aside>
      </div>

      <ol aria-label={t("days")} className="grid grid-cols-2 gap-2 border-t border-border p-3 min-[30rem]:grid-cols-4 sm:p-4 lg:grid-cols-7">
        {tiers.map((tier, i) => {
          const day = i + 1;
          const done = day < plan.day || (day === plan.day && plan.claimedToday);
          const current = day === plan.day && !plan.claimedToday;
          return (
            <li
              key={day}
              aria-current={current ? "step" : undefined}
              className={`relative flex flex-col items-center gap-1.5 rounded-card border p-3 text-center ${
                current
                  ? "border-kin bg-kin/10 shadow-[0_0_0_1px_var(--color-kin),0_0_24px_-10px_var(--color-kin)]"
                  : done
                    ? "border-border bg-surface opacity-70"
                    : day === cycle
                      ? "border-kin/40 bg-surface"
                      : "border-border bg-surface"
              }`}
            >
              <span className="text-xs font-bold tracking-widest uppercase">{t("dayLabel", { day })}</span>
              <TierRewards tier={tier} />
              <span className={`mt-auto flex items-center gap-1 text-xs font-bold ${current ? "text-kin" : "text-text-muted"}`}>
                {done && (
                  <span aria-hidden="true" lang="ja" className="font-seal text-shu">
                    済
                  </span>
                )}
                {t(done ? "stateDone" : current ? "stateCurrent" : "stateUpcoming")}
              </span>
            </li>
          );
        })}
      </ol>

      <p className="flex items-start gap-2 border-t border-border px-4 py-3 text-sm text-text-muted">
        <span aria-hidden="true" lang="ja" className="font-seal text-shu">
          日
        </span>
        {t("warning")}
      </p>
    </section>
  );
}

function TierRewards({ tier, big = false }: { tier: DailyTierView; big?: boolean }) {
  const t = useTranslations("economy.missions.daily");
  return (
    <span className="flex flex-col items-center gap-0.5">
      <span className={`flex items-center gap-1.5 font-bold text-kin tabular-nums ${big ? "text-2xl" : "text-lg"}`}>
        <ZeniCoin size={big ? 18 : 14} />
        {t("zeni", { amount: tier.zeni })}
      </span>
      {tier.boosters.map((b) => (
        <span key={b.name} className="text-xs leading-tight font-bold">
          {t("boosters", { count: b.count, name: b.name })}
        </span>
      ))}
    </span>
  );
}
