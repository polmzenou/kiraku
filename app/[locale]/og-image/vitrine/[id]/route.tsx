import { hasLocale, type Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { ogImageUrl } from "@/lib/seo/open-graph";
import { PngCache, RenderGate } from "@/server/og/showcase-cache";
import { shareableShowcase, type ShareScene } from "@/server/og/showcase-data";
import { loadShowcaseAssets, renderShowcaseImage, type ShowcaseImageLabels } from "@/server/og/showcase-image";
import { clientNetworkKey, rateLimit } from "@/server/ratelimit";

// Image de partage d'une vitrine (aperçus Discord, WhatsApp, X…) : la vitrine principale d'un joueur au profil public,
// dessinée à la demande. Le droit de la montrer est vérifié à chaque demande (server/og/showcase-data.ts) ; l'empreinte
// du contenu actuel (pas le `k` de l'adresse, qui ne sert qu'aux caches des aperçus) désigne l'image gardée. Le serveur
// de production a peu de mémoire : petit cache, un rendu à la fois, limites de débit ; au-delà, ou si la vitrine n'a
// pas d'image, renvoi vers l'image du site.

export const dynamic = "force-dynamic";

const ID = /^[A-Za-z0-9_-]{1,40}$/;
/** Images gardées : une par vitrine et par langue, 16 au plus et 16 Mo en tout (~0,6 à 0,9 Mo chacune). */
const cache = new PngCache(16, 16 * 1024 * 1024);
/** Un rendu à la fois (~0,6 s pour 20 cartes) ; quatre en attente au plus, huit secondes chacun. */
const gate = new RenderGate(4, 8_000);
/** Rendus en cours, par vitrine, langue et empreinte : deux demandes de la même image n'en font qu'un. */
const inflight = new Map<string, Promise<Uint8Array<ArrayBuffer> | null>>();
/** Demandes par réseau et par minute (chacune lit la base pour le contrôle d'accès). */
const REQUESTS = { limit: 120, windowSeconds: 60 };
/** Rendus (images absentes du cache) par réseau, et pour tout le processus, par minute. */
const RENDERS_PER_NETWORK = { limit: 12, windowSeconds: 60 };
const RENDERS = { limit: 30, windowSeconds: 60 };
/**
 * Mémoire du processus au-delà de laquelle on ne dessine plus (pm2 le redémarre à 1,6 Go, deploy/deploy.sh) : un rendu
 * prend quelques dizaines de Mo le temps de se faire.
 */
const RSS_LIMIT = 1_300 * 1024 * 1024;

/** Image générique du site, sans cache : l'aperçu retentera plus tard. */
function siteImage(locale: Locale): Response {
  return new Response(null, { status: 307, headers: { Location: ogImageUrl(locale), "Cache-Control": "no-store" } });
}

function pngResponse(png: Uint8Array<ArrayBuffer>): Response {
  // Quelques minutes de cache : un profil devenu privé cesse vite d'être montré
  return new Response(png, { headers: { "Content-Type": "image/png", "Content-Length": String(png.byteLength), "Cache-Control": "public, max-age=600" } });
}

async function labelsFor(scene: ShareScene, locale: Locale): Promise<ShowcaseImageLabels> {
  const t = await getTranslations({ locale, namespace: "showcase.og" });
  const by = t("by", { owner: scene.owner });
  const count = t("cards", { count: scene.count });
  return scene.name ? { kicker: by, title: scene.name, count } : { kicker: null, title: by, count };
}

async function render(scene: ShareScene, locale: Locale, slot: string): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const turn = await gate.run(async () => {
      if (process.memoryUsage.rss() > RSS_LIMIT) return null;
      const [labels, assets] = await Promise.all([labelsFor(scene, locale), loadShowcaseAssets(scene)]);
      return renderShowcaseImage(scene, labels, assets);
    });
    if (!turn.ok || !turn.value) return null;
    cache.set(slot, scene.key, turn.value);
    return turn.value;
  } catch (e) {
    console.error("[og] vitrine", scene.showcaseId, e);
    return null;
  }
}

export async function GET(_request: Request, { params }: RouteContext<"/[locale]/og-image/vitrine/[id]">) {
  const { locale: raw, id } = await params;
  const locale = hasLocale(routing.locales, raw) ? raw : routing.defaultLocale;
  if (!ID.test(id)) return siteImage(locale);
  const network = await clientNetworkKey();
  if (!(await rateLimit(`og-vitrine:${network}`, REQUESTS, { store: "memory" })).success) return siteImage(locale);

  const scene = await shareableShowcase(id, locale).catch((e) => {
    console.error("[og] vitrine", id, e);
    return null;
  });
  if (!scene) return siteImage(locale);

  const slot = `${scene.showcaseId}:${locale}`;
  const cached = cache.get(slot, scene.key);
  if (cached) return pngResponse(cached);

  // Enregistré avant toute attente : les demandes simultanées de la même image attendent ce rendu-là
  const flightKey = `${slot}:${scene.key}`;
  let flight = inflight.get(flightKey);
  if (!flight) {
    flight = (async () => {
      const allowed =
        (await rateLimit(`og-vitrine-render:${network}`, RENDERS_PER_NETWORK, { store: "memory" })).success &&
        (await rateLimit("og-vitrine-render", RENDERS, { store: "memory" })).success;
      return allowed ? render(scene, locale, slot) : null;
    })().finally(() => inflight.delete(flightKey));
    inflight.set(flightKey, flight);
  }
  const png = await flight;
  return png ? pngResponse(png) : siteImage(locale);
}
