import { SpeedInsights } from "@vercel/speed-insights/next";
import type { Metadata, Viewport } from "next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { ConsentManager } from "@/components/consent/ConsentManager";
import { AppHeader } from "@/components/layout/AppHeader";
import { SwipeNav } from "@/components/layout/SwipeNav";
import { PlayerAnnouncements } from "@/components/welcome/PlayerAnnouncements";
import { AccountGate } from "@/components/legal/AccountGate";
import { ServiceWorkerRegister } from "@/components/pwa/ServiceWorkerRegister";
import { SessionRefresh } from "@/components/auth/SessionRefresh";
import { routing } from "@/i18n/routing";
import { pickClientMessages } from "@/i18n/client-messages";
import { parseTheme, THEME_COLORS, THEME_COOKIE } from "@/lib/theme";
import { MAIN_CONTENT_ID } from "@/lib/nav";
import { spoilerPrefsOf } from "@/lib/spoiler";
import { MOTION_COOKIE, parseMotionPref } from "@/lib/motion-pref";
import { NAV_LAYOUT_COOKIE, parseNavLayout } from "@/lib/nav-layout";
import { MotionPreferenceProvider } from "@/components/motion/MotionPreference";
import { SpoilerPreferenceProvider } from "@/components/spoiler/SpoilerPreference";
import { RealtimeRoot } from "@/components/realtime/RealtimeRoot";
import { fontVariables } from "../fonts";
import { appUrl } from "@/server/env";
import { baseOpenGraph, ogImageUrl } from "@/lib/seo/open-graph";
import { ADSENSE_CLIENT, ADSENSE_SCRIPT_URL, adsEnabled } from "@/lib/ads/config";
import { ShareCodeProvider } from "@/components/referral/ShareCode";
import { shareCodeOf } from "@/lib/referral/share";
import { getCurrentUser } from "@/server/user";
import { getSetting } from "@/server/settings";
import { decorSeason } from "@/lib/season";

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  const current = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: current, namespace: "metadata" });
  return {
    metadataBase: new URL(appUrl()),
    title: { default: t("title"), template: `%s · ${t("title")}` },
    description: t("description"),
    openGraph: baseOpenGraph(current),
    twitter: { card: "summary_large_image", images: [ogImageUrl(current)] },
    appleWebApp: { capable: true, title: t("title"), statusBarStyle: "black-translucent" },
    icons: {
      icon: [
        { url: "/icons/favicon-48.png", sizes: "48x48", type: "image/png" },
        { url: "/icons/favicon-96.png", sizes: "96x96", type: "image/png" },
        { url: "/icons/favicon-192.png", sizes: "192x192", type: "image/png" },
      ],
      apple: "/icons/apple-touch-icon.png",
    },
    // Validation du site par AdSense
    other: { "google-adsense-account": ADSENSE_CLIENT },
  };
}

// Barre du navigateur aux couleurs du thème choisi (cookie), comme <html data-theme> : le thème ne suit pas celui
// du système, une couleur par prefers-color-scheme peignait une barre claire au-dessus de Yoru (lib/theme-dom.ts
// la suit quand le joueur change de thème)
export async function generateViewport(): Promise<Viewport> {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: THEME_COLORS[theme] };
}

export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();

  const jar = await cookies();
  const theme = parseTheme(jar.get(THEME_COOKIE)?.value);
  const motion = parseMotionPref(jar.get(MOTION_COOKIE)?.value);
  const navLayout = parseNavLayout(jar.get(NAV_LAYOUT_COOKIE)?.value);
  const clientMessages = pickClientMessages(await getMessages());
  // Code de parrain du joueur connecté, ajouté aux liens qu'il partage (lu une fois par requête, comme l'en-tête)
  const user = await getCurrentUser();
  const shareCode = shareCodeOf(user);
  // Mode spoiler du compte : tout flouté par défaut (et sans compte), sauf les univers remis en clair par le joueur
  const spoiler = spoilerPrefsOf(user);
  // Nonce de la CSP (proxy.ts) : la feuille des univers en clair du mode spoiler, et le script AdSense quand il est actif
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const adsNonce = adsEnabled() ? nonce : undefined;
  // Décor de saison (bonnet de Noël sur le sceau du logo), à la date du jour dans le fuseau du jeu
  const [timeZone, christmasHat] = await Promise.all([getSetting("game.timeZone"), getSetting("decor.christmasHat")]);
  const season = decorSeason(new Date(), timeZone, christmasHat);

  return (
    <html lang={locale} data-theme={theme} data-motion={motion === "reduced" ? "reduced" : undefined} data-fx={motion === "lite" ? "lite" : undefined} data-spoiler={spoiler.blur ? "hide" : undefined} data-nav={navLayout === "rail" ? "rail" : undefined} data-season={season ?? undefined} className={fontVariables}>
      {/* Barre latérale (data-nav="rail", ≥ 1024 px) : le contenu et l'en-tête se décalent de sa largeur */}
      <body className="min-h-dvh lg:nav-rail:pl-24">
        <NextIntlClientProvider messages={clientMessages}>
          <ShareCodeProvider code={shareCode}>
          <MotionPreferenceProvider initial={motion}>
          <SpoilerPreferenceProvider initial={spoiler} canSave={user !== null} nonce={nonce}>
            <RealtimeRoot>
              <AppHeader theme={theme} />
              {/* Cible du lien d'évitement de l'en-tête, décalée de la hauteur de l'en-tête collant */}
              <div id={MAIN_CONTENT_ID} className="scroll-mt-[calc(4rem+env(safe-area-inset-top))]">
                <AccountGate>
                  <SwipeNav>{children}</SwipeNav>
                  <PlayerAnnouncements />
                </AccountGate>
              </div>
            </RealtimeRoot>
            <ConsentManager />
            <ServiceWorkerRegister />
            {/* Cookie de session prolongé à l'usage (un composant serveur ne peut pas le réécrire) */}
            {user && <SessionRefresh />}
          </SpoilerPreferenceProvider>
          </MotionPreferenceProvider>
          </ShareCodeProvider>
        </NextIntlClientProvider>
        {/* Mesure des performances (LCP, INP, CLS) sans cookie ni identifiant : exemptée de consentement */}
        {process.env.VERCEL === "1" && <SpeedInsights />}
        {/* AdSense (ADS_ENABLED=1) : charge aussi le message de consentement configuré dans AdSense */}
        {adsNonce && <script async src={ADSENSE_SCRIPT_URL} crossOrigin="anonymous" nonce={adsNonce} />}
      </body>
    </html>
  );
}
