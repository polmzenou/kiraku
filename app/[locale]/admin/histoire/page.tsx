import { getTranslations } from "next-intl/server";
import { NewWorldForm, StoryCast, StorySettingsForm } from "@/components/admin/story/StoryAdminHome";
import { Link } from "@/i18n/navigation";
import { STORY_SETTING_KEYS, type StorySettings } from "@/lib/settings/story-form";
import { requireAdmin } from "@/server/admin";
import { getSetting } from "@/server/settings";
import { adminStoryCharacters, adminStoryWorlds } from "@/server/story/queries";

/** Mode histoire : interrupteur, mondes (chapitres) dans l'ordre, et casting original. */
export default async function AdminStoryPage() {
  // Réservé aux admins complets (le rôle DEV n'y a pas accès)
  await requireAdmin();
  const [t, values, worlds, characters] = await Promise.all([
    getTranslations("admin.story"),
    Promise.all(STORY_SETTING_KEYS.map((k) => getSetting(k))),
    adminStoryWorlds(),
    adminStoryCharacters(),
  ]);
  const settings = Object.fromEntries(STORY_SETTING_KEYS.map((k, i) => [k, values[i]])) as StorySettings;
  const enabled = settings["story.enabled"];

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading text-2xl font-bold">{t("title")}</h2>
        <p className="max-w-prose text-sm text-text-muted">{t("intro")}</p>
        <p className="text-sm font-bold" role="status">
          {t(enabled ? "statusOn" : "statusOff")}
        </p>
        <Link href="/histoire" prefetch={false} className="inline-flex min-h-11 items-center self-start text-sm text-link underline">
          {t(enabled ? "openPage" : "previewPage")}
        </Link>
      </div>

      <StorySettingsForm initial={settings} />

      <section className="flex flex-col gap-3">
        <h3 className="font-title text-xl font-bold">{t("worldsTitle", { count: worlds.length })}</h3>
        <p className="max-w-prose text-sm text-text-muted">{t("worldsHint")}</p>
        <ol className="flex flex-col gap-2">
          {worlds.map((w, i) => (
            <li key={w.id} className="flex flex-col gap-2 lacquer rounded-card p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-col">
                <p className="font-bold">
                  <span className="mr-2 text-xs text-text-muted tabular-nums">{t("chapter", { number: i + 1 })}</span>
                  {w.name.fr}
                  {!w.active && <span className="ml-2 text-xs text-text-muted">{t("inactive")}</span>}
                  {!w.backgroundUrl && <span className="ml-2 text-xs text-shu">{t("noBackground")}</span>}
                </p>
                <p className="text-xs text-text-muted">
                  {w.slug}
                  {w.theme && ` · ${w.theme}`} · {t("nodeCount", { count: w._count.nodes })}
                </p>
              </div>
              <Link href={`/admin/histoire/${w.id}`} className="inline-flex min-h-11 items-center text-sm text-link underline">
                {t("edit")}
              </Link>
            </li>
          ))}
        </ol>
        <NewWorldForm nextOrder={worlds.length} />
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="font-title text-xl font-bold">{t("cast.title")}</h3>
        <p className="max-w-prose text-sm text-text-muted">{t("cast.hint")}</p>
        <StoryCast characters={characters} />
      </section>
    </div>
  );
}
