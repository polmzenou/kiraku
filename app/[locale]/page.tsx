
import { getRarities } from "@/server/catalog/rarities";
import { isFrozen } from "@/lib/account/deletion";
import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { BoosterShowcase } from "@/components/boosters/showcase/BoosterShowcase";
import type { ShowcaseFamily, ShowcaseItem } from "@/components/boosters/showcase/types";
import { EventGauge, type EventGaugeCta } from "@/components/home/EventGauge";
import { WrappedBanner } from "@/components/home/WrappedBanner";
import { KyaraImportBanner } from "@/components/kyara/KyaraImportBanner";
import { NewsPanel } from "@/components/home/NewsPanel";
import { RecentPulls } from "@/components/home/RecentPulls";
import { ReviewsSection, type ReviewViewer } from "@/components/home/ReviewsSection";
import { TopCollectors } from "@/components/home/TopCollectors";
import { HomeShowcaseEvent } from "@/components/home/HomeShowcaseEvent";
import { PageShell } from "@/components/PageShell";
import { SectionTitle } from "@/components/SectionTitle";
import { routing } from "@/i18n/routing";
import { JsonLd } from "@/components/seo/JsonLd";
import { localeAlternates, localePath } from "@/lib/seo/alternates";
import { baseOpenGraph, ogImageUrl } from "@/lib/seo/open-graph";
import { homeGraph } from "@/lib/seo/structured-data";
import { appUrl } from "@/server/env";
import { contentsLabel } from "@/lib/boosters/catalog";
import { poolCounts } from "@/lib/boosters/draw";
import { drawFeaturedIds, eventRaritiesOf } from "@/lib/boosters/events";
import { boosterPanelData, wishlistInPool, type WishlistInPool } from "@/lib/boosters/panel";
import { isRotatingFamily } from "@/lib/boosters/rotation";
import { currentFocus, initialSelection } from "@/lib/boosters/showcase";
import { BOOSTER_FAMILIES, FAMILY_KANJI, featuredIdsOf, localize, type BoosterTypeView } from "@/lib/boosters/types";
import { type Rarity } from "@/lib/catalog/rarity";
import { canReview, pinnedFirst } from "@/lib/social/reviews";
import { readBannerPity } from "@/server/boosters/open-core";
import {
  getBoosterOffers,
  getDisplayPool,
  getBoosterRotation,
  getBoosterTypeEntry,
  getBoosterTypes,
  getFilterContext,
} from "@/server/boosters/pools";
import { getBoosterRules } from "@/server/boosters/rules";
import { boosterStateFrom } from "@/server/boosters/state";
import { getTopCollectors } from "@/server/collection/leaderboard";
import { getWishlistCardIds } from "@/server/collection/profile-cards";
import { getEventGauge } from "@/server/home/event-gauge";
import { wrappedBannerFor } from "@/server/wrapped/queries";
import { getHomeShowcaseEvent } from "@/server/home/showcase-event";
import { getRecentPulls } from "@/server/home/pulls";
import { ownedCardIds } from "@/server/collection/owned";
import { getBoosterCredits, getSealedDrops, getSpecialBoosters } from "@/server/economy/queries";
import { getSealedDisplays } from "@/server/boosters/sealed";
import type { CreditedBooster } from "@/components/boosters/CreditStrip";
import { InventoryDock, type SpecialBoosterItem } from "@/components/inventory/InventoryDock";
import { getIncenseState } from "@/server/boosters/incense";
import { getOwnReview, getReviewSample, getReviewSummary } from "@/server/social/reviews";
import { getCurrentUser } from "@/server/user";
import { kyaraBannerFor } from "@/server/kyara/queries";
import { getAmbassadorPack } from "@/server/ambassador/queries";
import { getSetting } from "@/server/settings";
import { EnnichiBanner } from "@/components/ennichi/EnnichiBanner";
import { Suspense } from "react";

export async function generateMetadata({ params }: PageProps<"/[locale]">): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale = hasLocale(routing.locales, raw) ? raw : routing.defaultLocale;
  const [t, rules, offers] = await Promise.all([
    getTranslations({ locale, namespace: "boosters" }),
    getBoosterRules(),
    getBoosterOffers(),
  ]);
  const title = t("metaTitle");
  const description = t("metaDescription", {
    minutes: rules.intervalMinutes,
    count: offers.filter((o) => o.availability !== "hidden").length,
  });
  return {
    title: { absolute: title },
    description,
    alternates: localeAlternates("/", locale),
    // Titre et texte de l'aperçu (Discord, WhatsApp…) avec l'image de partage du site
    openGraph: { ...baseOpenGraph(locale), title, description },
    twitter: { card: "summary_large_image", title, description, images: [ogImageUrl(locale)] },
  };
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Accueil : vitrine des boosters (planche « B · Intégrée à l’app »), puis gros tirages, avis et podium. */
export default async function BoostersPage({ searchParams }: PageProps<"/[locale]">) {
  const RARITIES = await getRarities();
  const [t, format, user, rules, offers, rotation, ctx, query, locale] = await Promise.all([
    getTranslations("boosters"),
    getFormatter(),
    getCurrentUser(),
    getBoosterRules(),
    getBoosterOffers(),
    getBoosterRotation(),
    getFilterContext(),
    searchParams,
    getLocale(),
  ]);

  // Le catalogue est public. Créer l'invité au moment de jouer évite de remplacer tout l'écran
  // après hydratation (LCP/CLS) et de créer un compte pour chaque simple consultation.
  const state = boosterStateFrom(user ?? {
    boosterStock: rules.stock.max, boosterAnchor: new Date(), coins: await getSetting("economy.startingZeni"), pityCount: 0, standardCount: 0, ambassadorSince: null,
  }, rules);
  const visible = offers.filter((o) => o.availability !== "hidden");
  // Hors rotation : affichés grisés dans la vitrine, jamais sélectionnables
  const shown = offers.filter((o) => o.availability !== "hidden" || o.rotation === "resting");
  const families = BOOSTER_FAMILIES.filter((f) => shown.some((o) => o.type.family === f));

  // Boosters crédités (cadeaux d'amis, boutique, récompenses), par type, à ouvrir en premier ;
  // en bas de page, avis des joueurs et podium des collectionneurs
  const member = user !== null && canReview(user);
  // Tout ce qui ne dépend que du joueur part en une seule vague (avant : trois allers-retours de suite)
  const [
    credits, allTypes, reviews, reviewSummary, ownReview, collectors, [pulls, pullsOwned], pullRefresh,
    sealedDrops, sealedDisplays, apocalypseKarma, ambassadorPack, incense, wished, gauge, gaugeRefresh, referralEnabled, showcaseEvent, wrappedYear,
    kyaraBanner, specialRows,
  ] = await Promise.all([
    user ? getBoosterCredits(user.id) : new Map<string, number>(),
    getBoosterTypes(),
    getReviewSample(),
    getReviewSummary(),
    member && user ? getOwnReview(user.id) : null,
    getTopCollectors(3, { raw: user?.role === "DEV" }),
    // Tirages récents, puis ceux que le joueur possède déjà
    getRecentPulls(locale, user && !user.bannedAt && !isFrozen(user) ? user.id : null).then(async (rows) => [rows, rows ? await ownedCardIds(user?.id, rows.map((p) => p.card.cardId)) : []] as const),
    getSetting("home.pullFeed.refreshSeconds"),
    // Sachets scellés (Divin, Apocalyptique) gardés pour plus tard
    user ? getSealedDrops(user.id) : [],
    getSealedDisplays(locale),
    getSetting("booster.apocalypseKarma"),
    // Pack hebdomadaire des ambassadeurs (inventaire)
    user && !user.bannedAt ? getAmbassadorPack(user, locale) : null,
    user && !user.bannedAt ? getIncenseState(user.id) : null,
    user ? getWishlistCardIds(user.id) : [],
    getEventGauge(),
    getSetting("home.eventGauge.refreshSeconds"),
    getSetting("referral.enabled"),
    // Event vitrines (caché tant que l'admin ne l'allume pas) : invitation, puis podium après la clôture
    getHomeShowcaseEvent(),
    // Wrapped de l'année : seulement pendant la période, pour qui a ouvert des boosters cette année et ne l'a pas masqué
    wrappedBannerFor(user ?? null),
    // Import Kyara : pendant la fenêtre du joueur, tant qu'il n'a rien demandé
    kyaraBannerFor(user ?? null, state.serverNow),
    // Boosters prestige / gravés donnés par l'équipe (inventaire)
    user ? getSpecialBoosters(user.id) : [],
  ]);
  // Seuls les inscrits comptent : les autres sont invités à créer un compte, les inscrits à amener du monde
  const gaugeCta: EventGaugeCta = !user || user.isGuest ? "signup" : !user.bannedAt && referralEnabled ? "invite" : null;
  const reviewViewer: ReviewViewer = member
    ? { kind: "member", own: ownReview }
    : !user || (user.isGuest && !user.bannedAt)
      ? { kind: "guest" }
      : { kind: "none" };
  const cardsOf = (o: { type: BoosterTypeView }) => (o.type.slotFloors.length > 0 ? o.type.slotFloors.length : rules.draw.slotFloors.length);
  const credited: CreditedBooster[] = allTypes
    .filter((e) => (credits.get(e.type.id) ?? 0) > 0 && e.type.filter !== null)
    .map((e) => ({
      slug: e.type.slug,
      name: localize(e.type.name, locale),
      count: credits.get(e.type.id)!,
      shape: e.type.shape,
      theme: e.type.theme,
      emblem: e.type.emblem,
      contents: contentsLabel(cardsOf(e)),
      guarantee: e.type.kind === "GUARANTEED",
    }));

  const typeById = new Map(allTypes.map((e) => [e.type.id, e]));
  const specials: SpecialBoosterItem[] = specialRows.flatMap((r) => {
    const e = typeById.get(r.boosterTypeId);
    if (!e || e.type.filter === null) return [];
    return [{
      id: r.id,
      slug: e.type.slug,
      name: localize(e.type.name, locale),
      shape: e.type.shape,
      theme: e.type.theme,
      emblem: e.type.emblem,
      contents: contentsLabel(cardsOf(e)),
      heritage: r.heritage,
      printing: r.printing,
      serial: r.serial,
    }];
  });

  const bannerPity = readBannerPity(user?.bannerPity ?? {});
  const userCounters = { stock: state.stock, pityCount: user?.pityCount ?? 0, standardCount: user?.standardCount ?? 0 };

  // Tous les boosters sont envoyés d'un coup : la vitrine change de booster sans rechargement.
  // Les pools sont en cache (lecture en mémoire) ; on ne les lit que pour les souhaits et les vedettes.
  // Le client ne lit jamais focusCardIds (toutes les cartes d'une série, par booster) : il ne part pas
  const forClient = (type: BoosterTypeView): BoosterTypeView => (type.focusCardIds.length > 0 ? { ...type, focusCardIds: [] } : type);
  const items: ShowcaseItem[] = await Promise.all(
    shown.map(async (offer): Promise<ShowcaseItem> => {
      const selectable = offer.availability !== "hidden";
      if (!selectable) return { type: forClient(offer.type), cards: cardsOf(offer), selectable, panel: null, wishlist: null };
      let featuredCounts: Record<Rarity, number> | undefined;
      let wishlist: WishlistInPool | null = null;
      const featuredIds = featuredIdsOf(offer.type);
      // Sachet de fête : les cartes de la fête du pool sont ses vedettes (chance et pitié d'événement)
      const festive = eventRaritiesOf(offer.type.rateOverrides).length > 0;
      if (featuredIds.length > 0 || festive || wished.length > 0) {
        const entry = await getBoosterTypeEntry(offer.type.slug);
        const pool = entry ? await getDisplayPool(entry) : null;
        if (pool && wished.length > 0) wishlist = wishlistInPool(pool, wished);
        if (pool && (featuredIds.length > 0 || festive)) {
          const wanted = new Set(drawFeaturedIds(featuredIds, offer.type.rateOverrides, pool));
          featuredCounts = poolCounts(
            Object.fromEntries(RARITIES.map((r) => [r, pool[r].filter((id) => wanted.has(id))])) as Record<Rarity, string[]>,
          );
        }
      }
      const panel = boosterPanelData({
        type: offer.type,
        counts: offer.counts,
        rules: rules.draw,
        availability: offer.availability,
        user: { ...userCounters, bannerPity: bannerPity[offer.type.id] ?? 0 },
        featuredCounts,
      });
      return { type: forClient(offer.type), cards: cardsOf(offer), selectable, panel, wishlist };
    }),
  );

  const initial = initialSelection(
    items.map((i) => ({ slug: i.type.slug, family: i.type.family, name: "", tagline: "", selectable: i.selectable })),
    { slug: first(query.b), family: first(query.f) },
  );
  const showcaseFamilies: ShowcaseFamily[] = families.map((family) => ({
    family,
    kanji: FAMILY_KANJI[family],
    title: t(`families.${family}.title`),
    short: t(`families.${family}.short`),
    subtitle: t(`families.${family}.subtitle`),
    rotating: isRotatingFamily(family),
  }));

  // Pastille de la bannière vedette ouverte (la plus proche de sa fin)
  const banner = visible
    .filter((o) => o.type.kind === "BANNER" && o.type.featuredCardIds.length > 0)
    .sort((a, b) => (a.type.endsAt?.getTime() ?? Infinity) - (b.type.endsAt?.getTime() ?? Infinity))[0];

  // Focus série annoncé au-dessus de la vitrine : le premier activé parmi ceux qu'on peut ouvrir
  const focusOffer = currentFocus(visible);
  const focus =
    focusOffer && focusOffer.type.endsAt
      ? {
          slug: focusOffer.type.slug,
          count: visible.filter((o) => o.type.kind === "FOCUS" && o.availability === "open").length,
          endsAt: focusOffer.type.endsAt.getTime(),
          theme: focusOffer.type.theme,
          emblem: focusOffer.type.emblem,
        }
      : null;

  const tMeta = await getTranslations("metadata");
  const structuredData = homeGraph(appUrl(), localePath("/", hasLocale(routing.locales, locale) ? locale : routing.defaultLocale), { name: tMeta("title"), description: tMeta("description"), language: locale });

  return (
    <PageShell>
      <JsonLd data={structuredData} />
      <NewsPanel />

      {/* Événements en cours (Ennichi : la rue des lanternes, puis les résultats ; jauge communautaire), puis tout de
          suite les boosters */}
      <Suspense fallback={null}>
        <EnnichiBanner locale={locale} userId={user && !user.isGuest ? user.id : null} />
      </Suspense>
      {gauge && <EventGauge key={gauge.phase} initial={gauge} refreshSeconds={gaugeRefresh} serverNow={state.serverNow} cta={gaugeCta} />}

      {initial && (
        <div id="boosters" className="scroll-mt-20">
          <BoosterShowcase
            items={items}
            families={showcaseFamilies}
            initial={initial}
            state={state}
            ctx={ctx}
            rotationNote={t("rotationNext", { when: format.relativeTime(rotation.window.endsAt, state.serverNow) })}
            focus={focus}
            banner={
              banner
                ? {
                    slug: banner.type.slug,
                    name: localize(banner.type.name, locale),
                    days: banner.type.endsAt ? Math.max(1, Math.ceil((banner.type.endsAt.getTime() - state.serverNow) / 86_400_000)) : null,
                  }
                : null
            }
            heading={
              <SectionTitle
                level={1}
                kanji="開封"
                title={t("title")}
                subtitle={t("intro", {
                  count: visible.length,
                  families: families.length,
                  minutes: rules.intervalMinutes,
                  max: state.max,
                })}
              />
            }
          />
        </div>
      )}

      {wrappedYear !== null && <WrappedBanner year={wrappedYear} />}
      {kyaraBanner && <KyaraImportBanner kind={kyaraBanner.kind} deadline={kyaraBanner.deadline} />}

      {pulls && <RecentPulls initial={pulls} initialOwned={pullsOwned} refreshSeconds={pullRefresh} serverNow={state.serverNow} />}
      <ReviewsSection reviews={pinnedFirst(reviews)} summary={reviewSummary} viewer={reviewViewer} />
      {showcaseEvent && <HomeShowcaseEvent event={showcaseEvent} />}
      <TopCollectors collectors={collectors} />

      {/* Inventaire : pack Ambassadeur, boosters à ouvrir (sachets scellés compris) et Encens, derrière la bulle 蔵 */}
      {user && (
        <InventoryDock
          credits={credited}
          specials={specials}
          sealed={{ drops: sealedDrops, displays: sealedDisplays, karma: { current: user.apocalypseKarma ?? 0, threshold: apocalypseKarma } }}
          incense={incense}
          ambassador={ambassadorPack}
        />
      )}
    </PageShell>
  );
}
