import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { AchievementGrid, type AchievementSection, type AchievementTileView } from "@/components/achievements/AchievementGrid";
import { ClaimAllAchievementsButton } from "@/components/economy/ClaimButton";
import { GuestBootstrap } from "@/components/GuestBootstrap";
import { PageShell } from "@/components/PageShell";
import { SectionTitle } from "@/components/SectionTitle";
import { ACHIEVEMENT_CATEGORIES, CATEGORY_KANJI, type AchievementDef } from "@/lib/achievements/catalog";
import type { AchievementProgress } from "@/lib/achievements/evaluate";
import { rewardFor } from "@/lib/achievements/rewards";
import { localize } from "@/lib/boosters/types";
import { syncAchievements } from "@/server/achievements/sync";
import { getBoosterTypeEntry } from "@/server/boosters/pools";
import { getSetting } from "@/server/settings";
import { getRevealedRarities } from "@/server/catalog/queries";
import { prisma } from "@/server/db";
import { getCurrentUser } from "@/server/user";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Succès du joueur : une grille par catégorie, l'avancée de chacun, le succès mis en avant sous l'avatar et les
 * récompenses à réclamer (une par une ou « Tout réclamer »).
 */
export default async function AchievementsPage() {
  const [t, format, user] = await Promise.all([getTranslations("achievements"), getFormatter(), getCurrentUser()]);
  if (!user) {
    return (
      <PageShell>
        <GuestBootstrap />
      </PageShell>
    );
  }

  // Le succès mis en avant ne dépend pas du calcul : les deux lectures partent ensemble
  const [board, { featuredAchievement }, rewards, rewardSlug, locale] = await Promise.all([
    syncAchievements(user.id),
    prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { featuredAchievement: true } }),
    getSetting("achievements.rewards"),
    getSetting("achievements.rewardBoosterSlug"),
    getLocale(),
  ]);
  const rewardBooster = await getBoosterTypeEntry(rewardSlug);
  const boosterName = rewardBooster ? localize(rewardBooster.type.name, locale) : rewardSlug;
  if (!board) {
    return (
      <PageShell>
        <SectionTitle level={1} kanji="実績" title={t("title")} />
        <p className="lacquer rounded-card p-6 text-center text-text-muted">{t("disabled")}</p>
      </PageShell>
    );
  }

  const tile = (a: AchievementDef, p: AchievementProgress): AchievementTileView => {
    const hidden = Boolean(a.secret) && !p.unlocked;
    const reward = rewardFor(a.rank, rewards);
    const progressLabel =
      p.kind === "count"
        ? a.metric === "CATALOG_PERCENT"
          ? t("progress.percent", { value: p.current, goal: p.goal })
          : t("progress.count", { value: p.current, goal: p.goal })
        : p.kind === "position"
          ? p.best
            ? t("progress.bestPlace", { place: p.best })
            : t("progress.noPlace")
          : p.unlocked
            ? t("progress.done")
            : t("progress.todo");
    return {
      key: a.key,
      rank: a.rank,
      name: hidden ? t("secret.name") : t(`items.${a.key}.name` as "items.booster-1.name"),
      desc: hidden ? t("secret.desc") : t(`items.${a.key}.desc` as "items.booster-1.desc", { count: p.target }),
      unlocked: p.unlocked,
      unlockedLabel: p.unlockedAt ? t("unlockedOn", { date: format.dateTime(p.unlockedAt, { day: "numeric", month: "short", year: "numeric" }) }) : null,
      progressLabel: hidden ? t("progress.hidden") : progressLabel,
      ratio: hidden ? 0 : p.ratio,
      hidden,
      reward: reward && {
        ...reward,
        label: [
          reward.zeni > 0 ? t("reward.zeni", { amount: reward.zeni }) : null,
          reward.boosters > 0 ? t("reward.boosters", { count: reward.boosters, name: boosterName }) : null,
        ]
          .filter(Boolean)
          .join(" · "),
      },
      claimed: board.claimed.has(a.key),
    };
  };

  // Anti-spoil : « Première carte <rareté> » d'une rareté sans carte sortie n'apparaît pas (sauf déjà obtenu)
  const revealed = await getRevealedRarities().catch(() => null);
  const defsByKey = new Map(board.defs.map((a) => [a.key, a]));
  const shown = (a: AchievementDef | undefined, p: AchievementProgress) =>
    !(revealed && a?.metric === "RARITY" && a.param && !revealed.includes(a.param) && !p.unlocked);
  const progress = board.progress.filter((p) => shown(defsByKey.get(p.key), p));
  const byKey = new Map(progress.map((p) => [p.key, p]));
  const sections: AchievementSection[] = ACHIEVEMENT_CATEGORIES.map((category) => ({
    category,
    kanji: CATEGORY_KANJI[category],
    title: t(`categories.${category}`),
    tiles: board.defs.filter((a) => a.category === category).flatMap((a) => {
      const p = byKey.get(a.key);
      return p ? [tile(a, p)] : [];
    }),
  })).filter((s) => s.tiles.length > 0);
  const unlocked = progress.filter((p) => p.unlocked).length;
  const claimable = sections.flatMap((s) => s.tiles).filter((x) => x.unlocked && x.reward && !x.claimed).length;
  const featured = featuredAchievement && progress.some((p) => p.key === featuredAchievement && p.unlocked) ? featuredAchievement : null;

  return (
    <PageShell>
      <SectionTitle level={1} kanji="実績" title={t("title")} subtitle={t("intro")} />
      <div className="lacquer flex flex-wrap items-center gap-4 rounded-card p-4">
        <span className="font-heading text-3xl font-extrabold text-kin tabular-nums">{format.number(unlocked)}</span>
        <div className="flex min-w-48 flex-1 flex-col gap-1.5">
          <p className="text-sm font-bold">{t("summary", { unlocked, total: progress.length })}</p>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={progress.length}
            aria-valuenow={unlocked}
            aria-label={t("summaryLabel")}
            className="h-2 overflow-hidden rounded-full bg-surface-2 shadow-[inset_0_1px_2px_rgb(0_0_0/0.35)]"
          >
            <div
              className="h-full w-full origin-left rounded-full bg-[linear-gradient(90deg,var(--color-kin),#f2d88a)]"
              style={{ transform: `scaleX(${progress.length > 0 ? unlocked / progress.length : 0})` }}
            />
          </div>
        </div>
        {/* Toujours monté : après « Tout réclamer », il garde le message de ce qui a été reçu */}
        <div className="shrink-0 empty:hidden">
          <ClaimAllAchievementsButton count={claimable} />
        </div>
      </div>
      <AchievementGrid sections={sections} featured={featured} canFeature={!user.isGuest && !user.bannedAt} />
    </PageShell>
  );
}
