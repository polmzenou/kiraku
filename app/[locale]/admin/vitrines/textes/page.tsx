import { getFormatter, getTranslations } from "next-intl/server";
import { ShowcaseTextActions } from "@/components/admin/ShowcaseTextActions";
import { styleNameKey } from "@/components/showcase/composer/ornament-keys";
import { PlayerAvatar } from "@/components/social/PlayerAvatar";
import { Link } from "@/i18n/navigation";
import { parseShowcaseTextsPage, SHOWCASE_TEXTS_PAGE_SIZE } from "@/lib/admin/showcase-texts";
import { ornamentStyle } from "@/lib/showcase/free/ornaments";
import { requireAdminView } from "@/server/admin";
import { prisma } from "@/server/db";
import { listShowcaseTextsWith } from "@/server/showcase/moderation";

const pageHref = (page: number) => ({ pathname: "/admin/vitrines/textes", query: page > 0 ? { page: String(page) } : {} });

/**
 * Étiquettes de texte des vitrines libres, les plus récentes d'abord : auteur, vitrine (« publique » si c'est sa
 * vitrine principale), date ; l'admin les retire (le DEV les lit). Les retraits sont au journal de l'équipe.
 */
export default async function AdminShowcaseTextsPage({ searchParams }: PageProps<"/[locale]/admin/vitrines/textes">) {
  const { readOnly } = await requireAdminView();
  const page = parseShowcaseTextsPage((await searchParams).page);
  const [t, tOrnaments, format, { items, hasMore }] = await Promise.all([
    getTranslations("admin.showcaseTexts"),
    getTranslations("showcase.composer.ornaments"),
    getFormatter(),
    listShowcaseTextsWith(prisma, { page, pageSize: SHOWCASE_TEXTS_PAGE_SIZE }),
  ]);
  const styleName = (id: string) => (ornamentStyle(id) ? tOrnaments(styleNameKey(id)) : id);
  const navLink = "inline-flex min-h-11 items-center rounded-control border border-border bg-surface-2 px-4 text-sm";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Link href="/admin/vitrines" className="inline-flex min-h-11 w-fit items-center text-sm text-text-muted underline-offset-4 hover:underline">
          {t("back")}
        </Link>
        <h2 className="font-heading text-2xl font-bold">{t("title")}</h2>
        <p className="max-w-prose text-sm text-text-muted">{t("intro")}</p>
        <Link
          href={{ pathname: "/admin/journal", query: { action: "SHOWCASE_ORNAMENT_REMOVE" } }}
          className="inline-flex min-h-11 w-fit items-center text-sm font-bold text-ai underline-offset-4 hover:underline"
        >
          {t("journal")}
        </Link>
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-text-muted">{page > 0 ? t("emptyPage") : t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-3 rounded-control border border-border bg-surface p-3 text-sm sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <p className="font-title text-lg font-bold break-words">{t("quote", { text: item.text })}</p>
                <div className="flex items-center gap-2">
                  <PlayerAvatar username={item.author.username} image={item.author.image} size={32} />
                  <div className="flex min-w-0 flex-col">
                    <Link href={`/admin/utilisateurs/${item.author.id}`} className="truncate font-bold underline-offset-4 hover:underline">
                      {item.author.username}
                    </Link>
                    <span className="truncate text-xs text-text-muted">{item.showcase.name ?? t("untitled")}</span>
                  </div>
                </div>
                <p className="flex flex-wrap gap-x-2 text-xs text-text-muted">
                  <time dateTime={item.textAt.toISOString()}>{format.dateTime(item.textAt, { dateStyle: "short", timeStyle: "short" })}</time>
                  <span>{styleName(item.style)}</span>
                  {item.showcase.main ? <span className="font-bold text-kin">{t("public")}</span> : <span>{t("private")}</span>}
                  {item.author.bannedAt && <span className="font-bold text-shu">{t("banned")}</span>}
                </p>
              </div>
              {!readOnly && <ShowcaseTextActions ornamentId={item.id} text={item.text} />}
            </li>
          ))}
        </ul>
      )}

      {(page > 0 || hasMore) && (
        <nav aria-label={t("pagination")} className="flex items-center justify-between gap-2">
          {page > 0 ? (
            <Link href={pageHref(page - 1)} className={navLink}>
              {t("previous")}
            </Link>
          ) : (
            <span />
          )}
          <span className="text-sm text-text-muted tabular-nums">{t("page", { page: page + 1 })}</span>
          {hasMore ? (
            <Link href={pageHref(page + 1)} className={navLink}>
              {t("next")}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
