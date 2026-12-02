import type { Metadata } from "next";
import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { GuestBootstrap } from "@/components/GuestBootstrap";
import { PageShell } from "@/components/PageShell";
import { SectionTitle } from "@/components/SectionTitle";
import { Link } from "@/i18n/navigation";
import { isFrozen } from "@/lib/account/deletion";
import { getSetting } from "@/server/settings";
import { getStoryChapters } from "@/server/story/queries";
import { getCurrentUser } from "@/server/user";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("story");
  return { title: t("metaTitle"), robots: { index: false, follow: false } };
}

/**
 * Mode histoire : les chapitres (un monde par élément ou région), dans l'ordre. Caché tant que l'admin ne l'allume
 * pas (404, rien dans la nav), sauf pour l'admin, qui voit aussi les mondes coupés (aperçu).
 */
export default async function StoryPage() {
  const [user, t, locale, enabled] = await Promise.all([getCurrentUser(), getTranslations("story"), getLocale(), getSetting("story.enabled")]);
  if (!user) {
    if (!enabled) notFound();
    return (
      <PageShell>
        <GuestBootstrap />
      </PageShell>
    );
  }
  if (user.bannedAt || isFrozen(user)) notFound();
  const admin = user.role === "ADMIN";
  if (!enabled && !admin) notFound();
  const chapters = await getStoryChapters(user.id, locale, admin);

  return (
    <PageShell>
      <SectionTitle level={1} kanji="旅" title={t("title")} subtitle={t("subtitle")} />
      {!enabled && (
        <p role="status" className="rounded-control border border-kin/60 bg-kin/10 p-3 text-sm font-bold text-kin">
          {t("previewBanner")}
        </p>
      )}
      {chapters.length === 0 ? (
        <p className="rounded-card border border-dashed border-border p-6 text-sm text-text-muted">{t("empty")}</p>
      ) : (
        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {chapters.map((c, i) => {
            const card = (
              <>
                <div className="relative aspect-[16/9] overflow-hidden bg-sumi">
                  {c.backgroundUrl && (
                    <Image src={c.backgroundUrl} alt="" fill sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw" className={`object-cover ${c.open ? "" : "opacity-40 grayscale"}`} />
                  )}
                  <span aria-hidden="true" className="absolute inset-0 bg-[linear-gradient(0deg,rgb(15_16_25/0.75),transparent_60%)]" />
                  <span className="absolute bottom-2 left-3 font-title text-xs font-bold tracking-wider text-washi-paper/85 uppercase">
                    {t("chapter", { number: i + 1 })}
                    {c.theme && ` · ${c.theme}`}
                  </span>
                </div>
                <div className="flex flex-col gap-1 p-4">
                  <h2 className="font-title text-lg font-extrabold">{c.name}</h2>
                  {c.lore && <p className="line-clamp-2 text-sm text-text-muted">{c.lore}</p>}
                  <p className="text-xs font-bold tabular-nums text-text-muted">
                    {c.completed ? t("chapterDone") : c.open ? t("chapterProgress", { done: c.done, total: c.nodes }) : t("chapterLocked")}
                  </p>
                </div>
              </>
            );
            return (
              <li key={c.id}>
                {c.open ? (
                  <Link href={`/histoire/${c.slug}`} className="flex h-full flex-col overflow-hidden rounded-card border border-border bg-surface transition-colors hover:border-kin/60">
                    {card}
                  </Link>
                ) : (
                  <div aria-disabled="true" className="flex h-full flex-col overflow-hidden rounded-card border border-border bg-surface opacity-80">
                    {card}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </PageShell>
  );
}
