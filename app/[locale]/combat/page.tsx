import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { AbilityGuide } from "@/components/battle/AbilityGuide";
import { CombatHub } from "@/components/battle/CombatHub";
import { GuestBootstrap } from "@/components/GuestBootstrap";
import { PageShell } from "@/components/PageShell";
import { SectionTitle } from "@/components/SectionTitle";
import { playerTag } from "@/components/social/PlayerName";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { abilityRules } from "@/lib/battle/config";
import { getRevealedRarities } from "@/server/catalog/queries";
import { isBotName } from "@/lib/battle/bot-names";
import type { PlayerView } from "@/lib/battle/view";
import { battleCtx, challengeTarget, getActivity, getDecks, getHistory, sweepBattlesFor } from "@/server/battle/queries";
import { RankedBoardPanel } from "@/components/ranked/RankedBoardPanel";
import { SeasonRewardSlot } from "@/components/ranked/SeasonReward";
import { ensureSeason, getDivisionBoard, getPendingSeasonReward, getRankedLeaderboard, getRankView } from "@/server/ranked/queries";
import { getCurrentUser } from "@/server/user";

export async function generateMetadata({ params }: PageProps<"/[locale]/combat">): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale = hasLocale(routing.locales, raw) ? raw : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: "battle" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

/** Combat : exhibition, salle d'amis (code), classé à l'étape 9b, dernières parties et règles. */
export default async function CombatPage({ searchParams }: PageProps<"/[locale]/combat">) {
  const [t, tRanked, format, user] = await Promise.all([getTranslations("battle"), getTranslations("ranked"), getFormatter(), getCurrentUser()]);
  if (!user) {
    return (
      <PageShell>
        <GuestBootstrap />
      </PageShell>
    );
  }

  const ctx = await battleCtx();
  const header = <SectionTitle level={1} title={t("title")} subtitle={t("intro")} />;

  if (user.isGuest || !ctx.rules.enabled) {
    let reward = null;
    if (!user.isGuest) {
      // Clôture éventuelle avant la lecture pour rendre le lot disponible dès la première visite.
      await ensureSeason(ctx.ranked);
      reward = await getPendingSeasonReward(user.id);
    }
    return (
      <PageShell>
        {header}
        <SeasonRewardSlot reward={reward} />
        <aside className="flex flex-col items-start gap-3 lacquer rounded-card p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">{user.isGuest ? t("guest") : t("disabled")}</p>
          {user.isGuest && (
            <ButtonLink href="/inscription" variant="primary">
              {t("signUp")}
            </ButtonLink>
          )}
        </aside>
        {user.isGuest && ctx.rules.enabled && <AbilityGuide rules={ctx.rules} />}
      </PageShell>
    );
  }

  await sweepBattlesFor(user.id);
  // ?defier=pseudo (bouton du profil) : seulement un ami accepté, la salle le revérifie à la création
  const { defier } = await searchParams;
  // Les cartes du choix d'équipe ne partent plus avec la page : le sélecteur les charge à son ouverture
  const [activity, decks, history, rank, pendingReward, challenge] = await Promise.all([
    getActivity(user.id, ctx.rules.queueSeconds),
    getDecks(user.id, ctx.rules),
    getHistory(user.id),
    ctx.ranked.enabled ? getRankView(user.id, ctx.ranked, await getLocale()) : null,
    // Classé fermé, combat ouvert : le cron continue de clore les saisons, le lot reste à réclamer ici
    ctx.ranked.enabled ? null : ensureSeason(ctx.ranked).then(() => getPendingSeasonReward(user.id)),
    typeof defier === "string" ? challengeTarget(user.id, defier) : null,
  ]);
  // Classement à droite des règles : top de la saison et division du joueur
  const board = rank ? await Promise.all([getRankedLeaderboard(ctx.ranked, rank.season?.number ?? null), getDivisionBoard(user.id, rank, ctx.ranked)]) : null;
  // Adversaire du mode histoire : le titre du point, tel quel
  const name = (p: PlayerView | null) =>
    !p ? "—" : "bot" in p ? (isBotName(p.bot) ? t("board.bot", { name: t(`bots.${p.bot}`) }) : p.bot) : p.username;

  return (
    <PageShell>
      {header}
      <CombatHub
        activity={activity}
        decks={decks}
        abilities={abilityRules(ctx.rules, await getRevealedRarities().catch(() => null))}
        queueSeconds={ctx.rules.queueSeconds}
        queuePollSeconds={ctx.rules.queuePollSeconds}
        rankedBotOnDemand={ctx.ranked.botOnDemand}
        challenge={challenge}
        rank={rank}
        reward={rank ? rank.reward : pendingReward}
        serverNow={ctx.now.getTime()}
        atelier={ctx.rules.abilityShopEnabled}
      />

      <div className={`grid gap-6 ${board ? "md:grid-cols-2 md:items-start" : ""}`}>
        <section className="flex min-w-0 flex-col gap-3">
          <SectionTitle title={t("rules.title")} />
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-text-muted">
            <li>{t("rules.items.turn")}</li>
            <li>{t("rules.items.orbs", { start: ctx.rules.orbs.start, perTurn: ctx.rules.orbs.perTurn, max: ctx.rules.orbs.max })}</li>
            <li>{t("rules.items.damage", { critPct: ctx.rules.damage.critPermille / 10 })}</li>
            <li>{t("rules.items.timer", { seconds: ctx.rules.turnSeconds, missed: ctx.rules.maxMissedTurns })}</li>
            {ctx.rules.synergyAtkPct > 0 && <li>{t("rules.items.synergy", { pct: ctx.rules.synergyAtkPct })}</li>}
            <li>{t("rules.items.end")}</li>
          </ul>
        </section>

        {board && (
          <section className="flex min-w-0 flex-col gap-3">
            <SectionTitle title={tRanked("panel.title")} />
            <RankedBoardPanel top={board[0]} division={board[1]} viewer={user.username} />
          </section>
        )}
      </div>

      <AbilityGuide rules={ctx.rules} />

      <section className="flex flex-col gap-3">
        <SectionTitle title={t("history.title")} />
        {/* Liste défilante : quelques parties visibles, le reste au défilement */}
        {history.length === 0 ? (
          <p className="text-sm text-text-muted">{t("history.empty")}</p>
        ) : (
          <ul
            tabIndex={0}
            aria-label={t("history.title")}
            className="flex max-h-[26rem] flex-col gap-2 overflow-y-auto overscroll-contain rounded-card pr-1 [scrollbar-gutter:stable]"
          >
            {history.map((h) => (
              <li key={h.id}>
                <Link
                  href={`/combat/${h.id}`}
                  className="flex min-h-11 items-center justify-between gap-3 rounded-control border border-border bg-surface px-3 py-2 text-sm"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 truncate">
                      <strong className={h.result === "WIN" ? "text-kin" : h.result === "LOSS" ? "text-shu" : "text-text-muted"}>{t(`history.${h.result}`)}</strong> {t.rich("history.vs", {
                        name: name(h.opponent),
                        player: playerTag(h.opponent && "decor" in h.opponent ? h.opponent.decor.nameColor : null),
                      })}
                      <span className="text-text-muted"> · {t(`modes.${h.mode}`)}</span>
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end text-xs">
                    {h.rewardZeni > 0 && <span className="font-bold tabular-nums text-kin">{t("history.zeni", { amount: h.rewardZeni })}</span>}
                    {h.pcDelta !== null && (
                      <span className={`font-bold tabular-nums ${h.pcDelta >= 0 ? "text-[#8fc06a]" : "text-shu"}`}>
                        {tRanked("result.delta", { value: `${h.pcDelta >= 0 ? "+" : "−"}${Math.abs(h.pcDelta)}` })}
                      </span>
                    )}
                    <span className="text-text-muted">{format.dateTime(new Date(h.endedAt), { dateStyle: "short", timeStyle: "short" })}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </PageShell>
  );
}
