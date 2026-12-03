import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import dynamic from "next/dynamic";
import { notFound } from "next/navigation";
import { GuestBootstrap } from "@/components/GuestBootstrap";
import { PageShell } from "@/components/PageShell";
import { contentsLabel, parseOpenChoice } from "@/lib/boosters/catalog";
import { creditPageMode } from "@/lib/boosters/credit-page";
import { eventOfType } from "@/lib/boosters/panel";
import { effectiveSlotFloors, featuredIdsOf, localize, SLUG_PATTERN } from "@/lib/boosters/types";
import { readBannerPity } from "@/server/boosters/open-core";
import { getBoosterOffers } from "@/server/boosters/pools";
import { getBoosterRules } from "@/server/boosters/rules";
import { boosterStateFrom } from "@/server/boosters/state";
import { getBoosterCredits, hadBoosterCredit } from "@/server/economy/queries";
import { findOwnSealed, findOwnSpecial } from "@/server/boosters/open";
import { getSealedDisplays } from "@/server/boosters/sealed";
import { guestInviteOf } from "@/server/referral/invite";
import { getSetting } from "@/server/settings";
import { getCurrentUser } from "@/server/user";

// La scène d'ouverture (Motion complet, gestes, sons) n'est chargée que sur cette page
const OpeningStage = dynamic(() => import("@/components/opening/OpeningStage").then((m) => m.OpeningStage));

async function loadOffer(slug: string) {
  if (!SLUG_PATTERN.test(slug)) return null;
  return (await getBoosterOffers()).find((o) => o.type.slug === slug) ?? null;
}

export async function generateMetadata({ params }: PageProps<"/[locale]/ouvrir/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const offer = await loadOffer(slug);
  if (!offer || offer.availability === "hidden") return {};
  const [t, locale] = await Promise.all([getTranslations("opening"), getLocale()]);
  return { title: t("title", { name: localize(offer.type.name, locale) }), robots: { index: false } };
}

export default async function OpenBoosterPage({ params, searchParams }: PageProps<"/[locale]/ouvrir/[slug]">) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const offer = await loadOffer(slug);
  if (!offer || offer.type.filter === null) notFound();

  const [t, user, rules, locale] = await Promise.all([
    getTranslations("opening"),
    getCurrentUser(),
    getBoosterRules(),
    getLocale(),
  ]);

  if (!user) {
    return (
      <PageShell>
        <GuestBootstrap />
      </PageShell>
    );
  }

  const { type } = offer;
  // Boosters crédités (cadeau, boutique, récompense), ouverts depuis le lien de l'accueil (?credit=1,
  // ou ?offert=1 des anciennes notifications) : ouvrables même après la fin d'un événement
  const wantsCredit = sp.credit === "1" || sp.offert === "1";
  const credits = wantsCredit ? ((await getBoosterCredits(user.id)).get(type.id) ?? 0) : 0;
  // Sachet scellé du joueur (?sachet=…, accueil ou notification) : il s'ouvre sur la page de son type.
  // Déjà ouvert, il garde la page : l'ouverture la re-rend (refresh) pendant que le récap s'affiche.
  const sachet =
    typeof sp.sachet === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(sp.sachet)
      ? await findOwnSealed(user.id, sp.sachet, { includeOpened: true })
      : null;
  const ownSachet = sachet && sachet.kind === type.slug ? sachet : null;
  const sealed = ownSachet && !ownSachet.opened ? { id: ownSachet.id, kind: ownSachet.kind } : null;
  // Booster prestige / gravé donné par l'équipe (?special=…) : il s'ouvre sur la page de son type garanti, caché
  // pour les autres. Déjà ouvert, il garde la page pendant le récap, comme un sachet.
  const found =
    typeof sp.special === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(sp.special)
      ? await findOwnSpecial(user.id, sp.special, { includeOpened: true })
      : null;
  const ownSpecial = found && found.slug === type.slug ? found : null;
  const special =
    ownSpecial && !ownSpecial.opened ? { id: ownSpecial.id, heritage: ownSpecial.heritage, printing: ownSpecial.printing, serial: ownSpecial.serial } : null;
  // Type caché dont le dernier crédit vient de s'ouvrir : le refresh() re-rend la page pendant le récap.
  // Lu seulement dans ce cas, la ligne du crédit reste à 0.
  const hadCredit =
    wantsCredit && credits === 0 && offer.availability === "hidden" && !ownSachet && !ownSpecial
      ? await hadBoosterCredit(user.id, type.id)
      : false;
  const mode = creditPageMode({ availability: offer.availability, credits, hadCredit, ownSachet: ownSachet !== null || ownSpecial !== null });
  if (!mode.show) notFound();
  const [sealedTypes, karmaThreshold] = await Promise.all([getSealedDisplays(locale), getSetting("booster.apocalypseKarma")]);
  const name = localize(type.name, locale);
  const cards = effectiveSlotFloors(type.slotFloors, rules.draw.slotFloors).length;
  // Nombre choisi dans la vitrine (?n=5, ?n=all) : seulement une valeur du sélecteur, sinon ×1
  const askedCount = parseOpenChoice(Array.isArray(sp.n) ? sp.n[0] : sp.n);
  const bannerPity = readBannerPity(user.bannerPity);

  return (
    <PageShell>
      <h1 className="sr-only">{t("title", { name })}</h1>
      <OpeningStage
        type={{
          slug: type.slug,
          family: type.family,
          shape: type.shape,
          theme: type.theme,
          emblem: type.emblem,
          name,
          tagline: localize(type.tagline, locale),
          cards,
          contents: contentsLabel(cards),
          // Caché ou réservé aux événements : rien à ouvrir ici hors crédit ou sachet, ni gratuit ni en Zeni
          usesFreeStock: mode.sellable && type.usesFreeStock,
          priceZeni: mode.sellable ? type.priceZeni : null,
          countsForPity: type.countsForPity,
          bonusEligible: type.bonusEligible,
          guaranteed: type.kind === "GUARANTEED",
          // Bannière, Focus ou sachet de fête (les cartes de la fête sont ses vedettes : pitié d'événement)
          featured:
            (featuredIdsOf(type).length > 0 || eventOfType(type) !== null) && type.featuredPity > 0
              ? { threshold: type.featuredPity, count: bannerPity[type.id] ?? 0, event: eventOfType(type) }
              : null,
        }}
        initialState={boosterStateFrom(user, rules)}
        isGuest={user.isGuest}
        guestInvite={user.isGuest ? await guestInviteOf(locale) : null}
        credits={credits}
        initialCount={askedCount}
        sealedTypes={sealedTypes}
        sealed={sealed}
        special={special}
        karma={{ current: user.apocalypseKarma, threshold: karmaThreshold }}
      />
    </PageShell>
  );
}
