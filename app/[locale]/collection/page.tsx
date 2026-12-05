
import { getRarities } from "@/server/catalog/rarities";
import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { AlbumFilters } from "@/components/collection/AlbumFilters";
import { AlbumList } from "@/components/collection/AlbumList";
import { CollectionFilters } from "@/components/collection/CollectionFilters";
import { CollectionList } from "@/components/collection/CollectionList";
import { CollectionStats } from "@/components/collection/CollectionStats";
import { CollectionViewToggle } from "@/components/collection/CollectionViewToggle";
import { RecycleAllSheet } from "@/components/collection/RecycleAllSheet";
import { GuestBootstrap } from "@/components/GuestBootstrap";
import { PageShell } from "@/components/PageShell";
import { SectionTitle } from "@/components/SectionTitle";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { routing } from "@/i18n/routing";
import { type Rarity } from "@/lib/catalog/rarity";
import { albumQuery, isAlbumView, parseAlbumParams } from "@/lib/collection/albums";
import { collectionQuery, hasFilters, parseCollectionParams } from "@/lib/collection/params";
import { getAlbumPage } from "@/server/collection/albums";
import { getCollectionPage, getCollectionSummary, getOwnedSeries, hasDormantCopies, hasSpecialCopies } from "@/server/collection/queries";
import { getCollectionValue } from "@/server/market/quotes";
import { getSetting } from "@/server/settings";
import { getCurrentUser } from "@/server/user";

export async function generateMetadata({ params }: PageProps<"/[locale]/collection">): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale = hasLocale(routing.locales, raw) ? raw : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: "collection" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function CollectionPage({ searchParams }: PageProps<"/[locale]/collection">) {
  const RARITIES = await getRarities();
  const [t, user, locale] = await Promise.all([getTranslations("collection"), getCurrentUser(), getLocale()]);
  if (!user) {
    return (
      <PageShell>
        <GuestBootstrap />
      </PageShell>
    );
  }

  const raw = await searchParams;
  const albumView = isAlbumView(raw);
  const params = parseCollectionParams(raw, await getRarities());
  const albumParams = parseAlbumParams(raw);
  const values = await getSetting("collection.recycleValues");
  const [summary, page, series, albums, special, dormant, worth] = await Promise.all([
    getCollectionSummary(user.id, values),
    albumView ? null : getCollectionPage(user.id, params, 0, locale),
    albumView ? [] : getOwnedSeries(user.id, locale),
    albumView ? getAlbumPage(user.id, albumParams, 0, locale) : null,
    albumView ? false : hasSpecialCopies(user.id),
    albumView ? false : hasDormantCopies(user.id),
    getCollectionValue(user.id),
  ]);
  const query = collectionQuery(params);
  // Le résumé ne porte que les raretés révélées (anti-spoil) : une rareté sans carte sortie n'a ni ligne ni compteur
  const counts = Object.fromEntries(RARITIES.flatMap((r) => (summary.byRarity[r] ? [[r, summary.byRarity[r].unique]] : []))) as Record<Rarity, number>;

  return (
    <PageShell>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SectionTitle level={1} kanji="蒐集" title={t("title")} />
        <div className="flex flex-wrap gap-2">
          <ButtonLink href={`/u/${user.username}`}>{t("myProfile")}</ButtonLink>
          <RecycleAllSheet byRarity={summary.byRarity} />
        </div>
      </div>

      <CollectionStats summary={summary} value={worth} />
      {summary.recyclable > 0 && (
        <p className="text-sm text-text-muted">
          {t("recyclableHint", { count: summary.recyclable, zeni: summary.recyclableZeni })}
        </p>
      )}

      {summary.unique === 0 ? (
        <section className="flex flex-col items-center gap-4 lacquer rounded-card p-6 text-center">
          <p className="text-text-muted">{t("empty")}</p>
          <ButtonLink href="/" variant="primary">
            {t("openBoosters")}
          </ButtonLink>
        </section>
      ) : (
        <>
          <div className="flex justify-end">
            <CollectionViewToggle view={albumView ? "albums" : "cards"} />
          </div>
          {albums ? (
            <>
              <AlbumFilters params={albumParams} total={albums.total} />
              {albums.items.length === 0 ? (
                <p className="lacquer rounded-card p-6 text-center text-text-muted">{t("albums.noMatch")}</p>
              ) : (
                <AlbumList key={JSON.stringify(albumQuery(albumParams))} initial={albums} query={albumQuery(albumParams)} />
              )}
            </>
          ) : (
            page && (
              <>
                <CollectionFilters params={params} pathname="/collection" series={series} counts={counts} special={special} dormant={dormant} />
                {page.items.length === 0 ? (
                  <p className="lacquer rounded-card p-6 text-center text-text-muted">
                    {hasFilters(params) ? t("noMatch") : t("empty")}
                  </p>
                ) : (
                  <CollectionList key={JSON.stringify(query)} initial={page} query={query} linkBase="/collection" />
                )}
              </>
            )
          )}
        </>
      )}
    </PageShell>
  );
}
