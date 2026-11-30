import { getTranslations } from "next-intl/server";
import { ReadOnly } from "@/components/admin/ReadOnly";
import { SettingLogList } from "@/components/admin/SettingLogList";
import { ShowcaseFreeForm } from "@/components/admin/ShowcaseFreeForm";
import { ShowcaseThemesForm } from "@/components/admin/ShowcaseThemesForm";
import { Link } from "@/i18n/navigation";
import { referencedSeries } from "@/lib/profile/conditions";
import { SHOWCASE_FREE_SETTING_KEYS, type ShowcaseFreeSettings } from "@/lib/settings/showcase-free-form";
import type { ShowcaseSettings } from "@/lib/settings/showcase-form";
import { FREE_LAYOUT } from "@/lib/showcase/layouts";
import { themeConditions } from "@/lib/showcase/themes";
import { recentSettingLogs, requireAdminView } from "@/server/admin";
import { prisma } from "@/server/db";
import { getSetting } from "@/server/settings";

/**
 * Vitrines des joueurs : nombre par joueur, statut et condition de déblocage de chaque thème ; vitrine libre (réglages,
 * styles d'ornements) et lien vers la modération de ses étiquettes.
 */
export default async function AdminShowcasesPage() {
  const { readOnly } = await requireAdminView();
  const [t, maxPerPlayer, themes, usage, free, ornamentUsage, freeCount, logs] = await Promise.all([
    getTranslations("admin.showcases"),
    getSetting("showcase.maxPerPlayer"),
    getSetting("showcase.themes"),
    prisma.showcase.groupBy({ by: ["theme"], _count: { _all: true } }),
    Promise.all(SHOWCASE_FREE_SETTING_KEYS.map(async (key) => [key, await getSetting(key)] as const)),
    prisma.showcaseOrnament.groupBy({ by: ["kind", "style"], _count: { _all: true } }),
    prisma.showcase.count({ where: { layout: FREE_LAYOUT } }),
    recentSettingLogs(["showcase."]),
  ]);
  const settings: ShowcaseSettings = { "showcase.maxPerPlayer": maxPerPlayer, "showcase.themes": themes };
  const counts: Record<string, number> = Object.fromEntries(usage.map((u) => [u.theme, u._count._all]));
  const freeSettings = Object.fromEntries(free) as ShowcaseFreeSettings;
  const styleCounts: Record<string, number> = Object.fromEntries(ornamentUsage.map((u) => [u.style, u._count._all]));
  const textCount = ornamentUsage.reduce((n, u) => n + (u.kind === "TEXT" ? u._count._all : 0), 0);

  // Titres des séries citées par une condition « série complétée »
  const seriesIds = referencedSeries(themeConditions(themes));
  const seriesTitles: Record<string, string> =
    seriesIds.length === 0
      ? {}
      : Object.fromEntries(
          (await prisma.series.findMany({ where: { id: { in: seriesIds } }, select: { id: true, titleRomaji: true } })).map((s) => [s.id, s.titleRomaji]),
        );

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading text-2xl font-bold">{t("title")}</h2>
        <p className="max-w-prose text-sm text-text-muted">{t("intro")}</p>
      </div>

      <ReadOnly when={readOnly}>
        <ShowcaseThemesForm initial={settings} usage={counts} seriesTitles={seriesTitles} />
      </ReadOnly>

      <section className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-heading text-2xl font-bold">{t("free.title")}</h2>
          <p className="max-w-prose text-sm text-text-muted">{t("free.intro", { count: freeCount })}</p>
        </div>
        <Link
          href="/admin/vitrines/textes"
          className="flex min-h-11 max-w-2xl flex-col gap-1 rounded-card border border-border bg-surface p-4 transition-colors hover:border-text-muted/50"
        >
          <span className="font-title text-lg font-bold">{t("free.textsLink")}</span>
          <span className="text-sm text-text-muted">{t("free.textsLinkHint", { count: textCount })}</span>
        </Link>
        <ReadOnly when={readOnly}>
          <ShowcaseFreeForm initial={freeSettings} usage={styleCounts} />
        </ReadOnly>
      </section>

      <SettingLogList logs={logs} />
    </div>
  );
}
