import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { Suspense } from "react";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { IncensePanel } from "@/components/boosters/IncensePanel";
import { PageShell } from "@/components/PageShell";
import { ProfileHeader } from "@/components/profile/ProfileHeader";
import { ProfileCustomizeButton } from "@/components/profile/ProfileCustomizeSheet";
import { ShareProfileButton } from "@/components/profile/ShareProfileButton";
import { CreateShowcaseButton } from "@/components/showcase/OwnerTools";
import { ProfileShowcases } from "@/components/showcase/ProfileShowcases";
import { ShowcaseBanner } from "@/components/showcase/ShowcaseBanner";
import { EvolveButton } from "@/components/prestige/EvolveButton";
import { PrestigeAura } from "@/components/prestige/PrestigeAura";
import { PrestigeBand } from "@/components/prestige/PrestigeBand";
import { PrestigeEmakis } from "@/components/prestige/PrestigeEmakis";
import { PrestigeSanctuary } from "@/components/prestige/PrestigeSanctuary";
import { isFrozen } from "@/lib/account/deletion";
import { eligibilityOf } from "@/lib/prestige/eligibility";
import { toRoman } from "@/lib/prestige/roman";
import { getCatalogStats } from "@/server/catalog/queries";
import { getRarities } from "@/server/catalog/rarities";
import { getPrestigeSummary } from "@/server/prestige/queries";
import { ProfileSalesSection, WishlistSection } from "@/components/profile/ProfileCardSections";
import { profileSocialBar } from "@/components/profile/ProfileSocialBar";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { getPathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { completion } from "@/lib/collection/view";
import { bypassesProfilePrivacy } from "@/lib/collection/visibility";
import { stageCards, type StageContent } from "@/lib/showcase/content";
import { DEFAULT_LAYOUT } from "@/lib/showcase/layouts";
import { effectiveTheme } from "@/lib/showcase/themes";
import { displayName, USERNAME_REGEX } from "@/lib/username";
import { anonymousAccess, findProfileOwner } from "@/server/collection/profile";
import { loadProfile } from "@/server/collection/profile-page";
import { getCollectionSummary } from "@/server/collection/queries";
import { freeShowcaseOptions, getShowcaseContent, listShowcases } from "@/server/showcase/queries";
import { showcaseFresco } from "@/server/fresco/queries";
import { getProfileSales, getWishlist } from "@/server/collection/profile-cards";
import { ownedCardIds } from "@/server/collection/owned";
import { getSetting } from "@/server/settings";
import { prisma } from "@/server/db";
import { getCosmeticProgress, getEarnedBadges, getProfileDecor } from "@/server/profile/progress";
import type { Badge } from "@/lib/profile/conditions";
import { getIncenseState } from "@/server/boosters/incense";
import { isStaff, presenceOf } from "@/lib/social/presence";
import { wrappedTeaser } from "@/server/wrapped/queries";
import { imagePreview } from "@/lib/seo/open-graph";
import { showcaseShareImage } from "@/server/og/showcase-data";
import { referralPreview } from "@/server/referral/preview";
import { ProfileReferralTree } from "@/components/profile/ReferralTree";
import { EnnichiTitles } from "@/components/ennichi/EnnichiTitles";
import { countUnlocked } from "@/server/achievements/sync";

export async function generateMetadata({ params, searchParams }: PageProps<"/[locale]/u/[username]">): Promise<Metadata> {
  const [{ locale: raw, username: rawUsername }, sp] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, raw) ? raw : routing.defaultLocale;
  const username = decodeURIComponent(rawUsername);
  const owner = USERNAME_REGEX.test(username) ? await findProfileOwner(username) : null;
  if (!owner) return {};
  const [t, tAccount] = await Promise.all([
    getTranslations({ locale, namespace: "profile" }),
    getTranslations({ locale, namespace: "account" }),
  ]);
  const name = displayName(owner.username, owner.isGuest, (code) => tAccount("guestName", { code }));
  // Profils jamais indexés (le sitemap n'expose aucun joueur) ; liens suivis seulement s'il est public
  // pour tous, et jamais pour un invité
  const followable = !owner.isGuest && anonymousAccess(owner).profile;
  const href = `/u/${owner.username}`;
  const title = t("metaTitle", { name });
  const description = t("metaDescription", { name });
  // Image de la vitrine principale (profil public d'un joueur inscrit), même pour un lien avec le code d'un parrain
  const main = followable ? (await listShowcases(owner.id))[0] : undefined;
  const image = main ? await showcaseShareImage(main.id, locale, title) : null;
  return {
    title,
    description,
    robots: { index: false, follow: followable },
    alternates: { canonical: getPathname({ href, locale }) },
    // Sans image de vitrine, lien partagé avec le code d'un parrain : aperçu de l'invitation
    ...(image ? imagePreview(locale, title, description, image) : await referralPreview(sp.ref, locale, title, description)),
  };
}

export default async function ProfilePage({ params }: PageProps<"/[locale]/u/[username]">) {
  const { username } = await params;
  const locale = await getLocale();
  const { owner, viewer, access } = await loadProfile(username, locale);
  const [t, tAccount, format, onlineSeconds] = await Promise.all([
    getTranslations("profile"),
    getTranslations("account"),
    getFormatter(),
    getSetting("presence.onlineSeconds"),
  ]);
  const name = displayName(owner.username, owner.isGuest, (code) => tAccount("guestName", { code }));
  const social = await profileSocialBar({ owner, viewer, access, name });
  // Présence : visible comme le profil lui-même (public, ou amis), jamais pour un invité
  const presence = access.profile && !owner.isGuest ? presenceOf(owner, new Date(), onlineSeconds) : undefined;
  // Admin : le pseudo mène à la fiche du joueur dans l'admin (rôle lu en session)
  const nameHref = bypassesProfilePrivacy(viewer) ? `/admin/utilisateurs/${owner.id}` : undefined;

  if (!access.profile) {
    // Profil caché à ce visiteur (privé, amis seulement, banni, blocage) : le pseudo seul, comme la recherche de
    // joueurs et les listes masquées. Ni avatar (son URL Discord désigne le compte Discord), ni cadre, couleur ou prestige.
    return (
      <PageShell>
        <ProfileHeader username={owner.username} image={null} isGuest={owner.isGuest} />
        {social}
        <p className="lacquer rounded-card p-6 text-center text-text-muted">
          <span aria-hidden="true" className="mb-2 block font-seal text-3xl text-shu">秘</span>
          {t("private")}
        </p>
      </PageShell>
    );
  }

  // Lectures indépendantes en parallèle ; ne restent après que celles qui attendent la vitrine principale, le
  // barème du recyclage ou le prestige
  const [values, decor, showcases, themesSetting, maxShowcases, customize, wrappedYear, achievements, tShowcase, tWrapped, prestigeOn, freeOptions] = await Promise.all([
    getSetting("collection.recycleValues"),
    getProfileDecor(owner.id, locale),
    listShowcases(owner.id),
    getSetting("showcase.themes"),
    getSetting("showcase.maxPerPlayer"),
    // Son propre profil (compte inscrit et actif : un banni ou un compte gelé ne peut rien y enregistrer) : de quoi
    // le personnaliser
    access.isOwner && viewer && !viewer.isGuest && !viewer.bannedAt && !isFrozen(viewer) ? customizeData(owner.id, locale) : null,
    // Wrapped : bouton sur son propre profil, pendant la période ; succès : compteur sur son propre profil
    access.isOwner && viewer ? wrappedTeaser(viewer) : null,
    access.isOwner ? countUnlocked(owner.id) : null,
    getTranslations("showcase"),
    getTranslations("wrapped"),
    // Prestige : bandeau et record pour un joueur qui a renaît
    getSetting("prestige.enabled"),
    // Vitrine libre proposée au propriétaire (feuille de création)
    access.isOwner ? freeShowcaseOptions(owner.isGuest) : null,
  ]);
  const [mainContent, mainFresco, summary, wishlist, sales, incense, prestigeSummary] = await Promise.all([
    showcases[0] ? getShowcaseContent(showcases[0].id, owner.id, locale) : null,
    // Fresque de la vitrine principale : seulement les fragments du propriétaire, l'image entière une fois complète
    showcaseFresco(owner.id, showcases[0], locale),
    getCollectionSummary(owner.id, values),
    getWishlist(owner.id, locale), getProfileSales(owner.id, locale),
    // Encens : seulement sur son propre profil
    access.isOwner && viewer && !viewer.bannedAt ? getIncenseState(owner.id) : null,
    decor.prestige > 0 ? getPrestigeSummary(owner.id) : null,
  ]);
  // Vitrine principale : ses cases, ou sa composition libre
  const mainView: StageContent = mainContent ?? { kind: "slots", layout: DEFAULT_LAYOUT, cards: [] };
  const featuredCards = stageCards(mainView);
  const shelf = showcases.map((s, i) => ({
    id: s.id,
    name: s.name ?? tShowcase("untitled", { n: i + 1 }),
    layout: s.layout,
    theme: effectiveTheme(s.theme, themesSetting),
    count: s.count,
    thumb: s.thumb,
  }));
  // Profil d'un autre joueur : ses cartes que le visiteur a déjà (pastille « Acquise »)
  const owned = access.isOwner
    ? []
    : await ownedCardIds(viewer?.id, [
        ...featuredCards.map((c) => c.cardId),
        ...wishlist.map((c) => c.cardId),
        ...sales.map((c) => c.cardId),
      ]);

  // Sur son propre profil, le bouton « Évoluer » (un halo d'or quand les seuils sont atteints), tant que
  // l'interrupteur est allumé
  let evolveReady: boolean | null = null;
  if (customize && prestigeOn) {
    const [order, catalog, required] = await Promise.all([getRarities(), getCatalogStats(), getSetting("prestige.requiredCount")]);
    // Quotas du passage : cartes publiées possédées en exemplaire ordinaire (ni Prestige ni gravée), comme le serveur
    const owned = Object.fromEntries(Object.entries(summary.byRarity).map(([rarity, totals]) => [rarity, totals.quota]));
    evolveReady = eligibilityOf({ order, published: catalog.byRarity, owned, required }).eligible;
  }

  const stats = [
    [t("stats.unique"), format.number(summary.unique)],
    [t("stats.mythic"), format.number(summary.byRarity.MYTHIC.unique)],
    [t("stats.completion"), format.number(completion(summary), { style: "percent", maximumFractionDigits: 1 })],
  ] as const;

  return (
    <PageShell>
      {/* Haut du profil : le décor de la vitrine principale l'habille en bannière (dessous, bloc isolé) */}
      <div className="relative isolate flex flex-col gap-6">
        <ShowcaseBanner theme={shelf[0]?.theme ?? "none"} />
        <PrestigeAura prestige={decor.prestige} />
        <ProfileHeader
          username={owner.username}
          image={owner.image}
          isGuest={owner.isGuest}
          createdAt={owner.createdAt}
          decor={decor}
          presence={presence}
          nameHref={nameHref}
          band={<PrestigeBand prestige={decor.prestige} globalRank={prestigeSummary?.last.globalRank ?? null} />}
          action={
            customize && (
              <div className="flex flex-col gap-2">
              <ProfileCustomizeButton
                username={owner.username}
                image={owner.image}
                initial={customize.initial}
                options={customize.options}
                badges={customize.badges}
                discoveredPercent={customize.discoveredPercent}
                privacy={{ visibility: owner.profileVisibility, showCollection: owner.showCollection }}
                appearOffline={viewer && isStaff(viewer.role) ? viewer.appearOffline : null}
              />
              {evolveReady !== null && <EvolveButton ready={evolveReady} />}
              </div>
            )
          }
        />
        {social}

        <div className="flex flex-wrap gap-2">
          <ShareProfileButton username={owner.username} title={t("metaTitle", { name })} />
          {access.collection && <ButtonLink href={`/u/${owner.username}/collection`}>{t("viewCollection")}</ButtonLink>}
          {access.isOwner && <ButtonLink href="/compte">{t("accountSettings")}</ButtonLink>}
          {access.isOwner && <ButtonLink href="/amis">{t("friends")}</ButtonLink>}
          {achievements && (
            <ButtonLink href="/succes">
              <span aria-hidden="true" lang="ja" className="font-seal text-shu">
                績
              </span>
              {t("achievements", { unlocked: achievements.unlocked, total: achievements.total })}
            </ButtonLink>
          )}
          {wrappedYear !== null && <ButtonLink href="/wrapped" variant="primary">{tWrapped("profileButton", { year: wrappedYear })}</ButtonLink>}
        </div>

        {access.adminOverride && <p className="lacquer rounded-card border-ai/45 p-3 text-sm text-text-muted">{t("adminOverride")}</p>}

        {access.isOwner && owner.profileVisibility !== "PUBLIC" && (
          <p className="lacquer rounded-card p-3 text-sm text-text-muted">
            {t(`ownerNotice.${owner.profileVisibility}`)}
          </p>
        )}

        <dl className="grid grid-cols-3 gap-2 md:gap-3">
          {stats.map(([label, value]) => (
            <div key={label} className="flex min-w-0 flex-col gap-0.5 lacquer rounded-card p-3">
              <dt className="truncate text-xs text-text-muted">{label}</dt>
              <dd className="text-lg font-bold tabular-nums">{value}</dd>
            </div>
          ))}
          {prestigeSummary && (
            <div className="col-span-3 flex min-w-0 items-center gap-4 lacquer rounded-card border-kin/45 p-3">
              <span aria-hidden="true" className="min-w-11 text-center font-title text-3xl font-extrabold text-kin">
                {toRoman(decor.prestige)}
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-sm font-bold">{t("stats.cycle", { prestige: decor.prestige, cycle: decor.prestige + 1 })}</dt>
                <dd className="text-xs text-text-muted">{t("stats.cycleRecord", { count: prestigeSummary.bestUniqueCards })}</dd>
              </div>
            </div>
          )}
        </dl>
      </div>

      {incense && <IncensePanel state={incense} />}

      <ProfileShowcases
        username={owner.username}
        isOwner={access.isOwner}
        // Les vitrines privées ne quittent jamais le serveur pour un visiteur : la principale seulement
        showcases={access.isOwner ? shelf : shelf.slice(0, 1)}
        mainContent={mainView}
        owned={owned}
        linkBase={access.isOwner ? "/collection" : "/wiki"}
        create={access.isOwner ? <CreateShowcaseButton username={owner.username} count={showcases.length} max={maxShowcases} free={freeOptions} /> : undefined}
        mainFresco={mainFresco}
      />
      {/* Prestige : sanctuaire des cartes consacrées, puis rouleaux des cycles (rien avant la première renaissance) */}
      {decor.prestige > 0 && (
        <Suspense fallback={null}>
          <PrestigeSanctuary userId={owner.id} viewerId={viewer?.id ?? null} locale={locale} />
          <PrestigeEmakis userId={owner.id} locale={locale} />
        </Suspense>
      )}
      {/* Titres sumo du banzuke de l'Ennichi */}
      {!owner.isGuest && (
        <Suspense fallback={null}>
          <EnnichiTitles userId={owner.id} />
        </Suspense>
      )}
      {/* Arbre des liens du parrainage (rien pour un invité ni tant que le parrainage v2 est coupé) */}
      {!owner.isGuest && (
        <Suspense fallback={null}>
          <ProfileReferralTree ownerId={owner.id} ownerName={owner.username} viewerId={viewer?.id ?? null} isOwner={access.isOwner} />
        </Suspense>
      )}
      <WishlistSection cards={wishlist} editable={access.isOwner} owned={owned} />
      <ProfileSalesSection cards={sales} owned={owned} />
    </PageShell>
  );
}

/** Choix actuels, titres, cadres et couleurs avec leur progression, % découvert, badges obtenus. */
async function customizeData(userId: string, locale: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, bio: true, titleAgreement: true, titleId: true, frameId: true, nameColorId: true, badgeOrder: true, createdAt: true, discordLinkedAt: true, ambassadorSince: true, role: true, prestige: true },
  });
  const [{ options, stats }, badges] = await Promise.all([getCosmeticProgress(userId, locale), getEarnedBadges(user)]);
  return {
    options,
    badges,
    discoveredPercent: stats.discoveredPercent,
    initial: {
      bio: user.bio ?? "",
      titleAgreement: user.titleAgreement,
      titleId: user.titleId,
      frameId: user.frameId,
      nameColorId: user.nameColorId,
      badgeOrder: user.badgeOrder.filter((b): b is Badge => (badges as string[]).includes(b)),
    },
  };
}
