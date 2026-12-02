import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

// La CSP (avec nonce) est posée par proxy.ts ; ici, les en-têtes fixes.
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    // accéléromètre et gyroscope : inclinaison des fuda (deviceorientation)
    value:
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=(), accelerometer=(self), gyroscope=(self)",
  },
];

const nextConfig: NextConfig = {
  // Le nonce CSP impose un rendu dynamique : pas de Cache Components ni de PPR.
  poweredByHeader: false,
  // Serveur autonome (.next/standalone) : deploy/deploy.sh le copie dans une release à part, si bien que
  // le build suivant ne touche jamais aux fichiers que sert le site en ligne.
  output: "standalone",
  // Le déploiement saute la vérification des types seulement quand la CI (lint + typecheck) est verte
  // pour ce commit (deploy/deploy.sh) : le même contrôle n'est pas refait sur le VPS.
  typescript: { ignoreBuildErrors: process.env.SKIP_BUILD_TYPECHECK === "1" },
  // Les métadonnées restent dans <head> pour les lecteurs HTML et les outils SEO.
  htmlLimitedBots: /.*/,
  // Images de partage : polices TrueType et sceau lus sur disque (noms dynamiques, invisibles au traçage)
  outputFileTracingIncludes: {
    "/*/og-image": ["./server/og/fonts/*.ttf", "./public/icons/icon-512.png"],
    // Vitrines : fonds des décors et dos des cartes en JPEG (scripts/vitrine-thumbs.mjs)
    "/*/og-image/**": ["./server/og/fonts/*.ttf", "./public/icons/icon-512.png", "./public/vitrines/*/og-v*.jpg", "./public/card-backs/og-*.jpg"],
    "/api/cron/discord": ["./server/og/fonts/*.ttf", "./public/icons/icon-512.png", "./public/ranks/*.png"],
    "/api/admin/discord/ranked-preview": ["./server/og/fonts/*.ttf", "./public/icons/icon-512.png", "./public/ranks/*.png"],
  },
  images: {
    // Garder les originaux pour les cartes, avatars et logos : l'optimiseur Vercel
    // renvoie 402 OPTIMIZED_IMAGE_REQUEST_PAYMENT_REQUIRED quand son quota est atteint.
    unoptimized: true,
    remotePatterns: [
      { protocol: "https", hostname: "s4.anilist.co" },
      { protocol: "https", hostname: "cdn.discordapp.com" },
      ...(process.env.BLOB_PUBLIC_HOST
        ? [
            { protocol: "https" as const, hostname: process.env.BLOB_PUBLIC_HOST, pathname: "/cards/**" },
            // Bannières Nouveautés téléversées depuis /admin/nouveautes
            { protocol: "https" as const, hostname: process.env.BLOB_PUBLIC_HOST, pathname: "/news/**" },
            // Fresques découpées depuis /admin/fresques (noms aléatoires)
            { protocol: "https" as const, hostname: process.env.BLOB_PUBLIC_HOST, pathname: "/frescoes/**" },
            // Mode histoire : fonds des mondes, portraits du casting et plans (/admin/histoire)
            { protocol: "https" as const, hostname: process.env.BLOB_PUBLIC_HOST, pathname: "/story/**" },
          ]
        : []),
    ],
  },
  async redirects() {
    // L’accueil est la vue Boosters : l’ancienne adresse y renvoie
    return [
      { source: "/boosters", destination: "/", permanent: true },
      { source: "/en/boosters", destination: "/en", permanent: true },
    ];
  },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      {
        // Images et vidéos fixes de public/ servies par Node (pas de CDN devant le VPS) : une semaine de
        // cache évite un aller-retour (304) par fichier à chaque chargement. Renommer un fichier quand il
        // change : les décors d'arène, les fonds des thèmes de vitrine et les images du prestige portent un numéro
        // de version (arenas/<id>/loop-v1.mp4, vitrines/<thème>/loop-mobile-v1.mp4, prestige/fx/baren-v1.webp,
        // frames/rang-or-192-v1.avif, expedition/emaki-dawn-v1.webp, images/referral/bon-or-v1.webp,
        // ranks/gold-2-128-v1.webp…). Les PNG de ranks/ ne servent qu'à l'image Discord, lue sur disque. fx/, aux noms
        // sans version, reste revalidé à chaque chargement : l'y ajouter après avoir renommé ses fichiers.
        source: "/:dir(brand|card-backs|icons|arenas|vitrines|casino|prestige|frames|expedition|images|ranks)/:file*",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }],
      },
      {
        // Le navigateur doit toujours revalider le service worker : une correction arrive aussitôt
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);
