import "server-only";
import { createHash } from "node:crypto";
import type { Locale } from "next-intl";
import { rarityColor, resolveAppearance } from "@/lib/catalog/appearance";
import type { RarityDefinition } from "@/lib/catalog/definitions";
import type { ShowcaseCard } from "@/lib/collection/view";
import { OG_IMAGE_SIZE, ogImageUrl } from "@/lib/seo/open-graph";
import { fixedScene, freeScene, sceneKeyInput, type OgCardInfo, type OgScene } from "@/lib/showcase/og";
import { SHOWCASE_THEMES } from "@/lib/showcase/theme-registry";
import { effectiveTheme } from "@/lib/showcase/themes";
import { getRarityDefinitions } from "../catalog/rarities";
import { prisma } from "../db";
import { getSetting } from "../settings";
import { getShowcaseContent } from "../showcase/queries";
import { readShareableWith } from "./showcase-access";

// Image de partage d'une vitrine : la scène à dessiner et son empreinte, pour la route de l'image et les pages qui la
// proposent. Le droit de la montrer (showcase-access.ts) est vérifié à chaque fois : seule la vitrine principale d'un
// joueur inscrit, actif, au profil public, a la sienne. Le tout derrière l'interrupteur de la vitrine libre
// (showcase.free.enabled) : vitrines libres et figées en profitent ensemble quand l'admin l'allume.

const orientation = (look: { artTone?: string; mirror?: boolean; rotate?: number }) => ({
  gold: look.artTone === "gold",
  ...(look.mirror && { mirror: true }),
  ...(look.rotate && { rotate: look.rotate }),
});

/** Ce que l'image montre d'une carte : cadre et teinte Gold de sa rareté (registre de l'admin), puis de la carte. */
function cardInfo(card: ShowcaseCard, definitions: readonly RarityDefinition[]): OgCardInfo {
  const definition = definitions.find((d) => d.key === card.rarity);
  return {
    cardId: card.cardId,
    name: card.name,
    rarity: card.rarity,
    frame: rarityColor(card.rarity, definition?.appearance),
    ...orientation(resolveAppearance(definition?.appearance, card.appearance)),
    spoiler: card.spoiler,
    imageUrl: card.imageUrl,
  };
}

/** Scène prête à dessiner, avec son empreinte (paramètre `k` de l'adresse de l'image, clé du cache). */
export type ShareScene = OgScene & { showcaseId: string; key: string };

/**
 * Scène de l'image de partage d'une vitrine, ou null : interrupteur coupé, vitrine non partageable (readShareableWith)
 * ou sans carte. Le contenu est celui qu'un visiteur voit (étiquettes coupées par l'admin retirées).
 */
export async function shareableShowcase(showcaseId: string, locale: string): Promise<ShareScene | null> {
  if (!(await getSetting("showcase.free.enabled"))) return null;
  const showcase = await readShareableWith(prisma, showcaseId);
  if (!showcase) return null;
  const [content, themes, definitions] = await Promise.all([getShowcaseContent(showcase.id, showcase.ownerId, locale), getSetting("showcase.themes"), getRarityDefinitions()]);
  if (!content) return null;
  const head = { theme: effectiveTheme(showcase.theme, themes), name: showcase.name, owner: showcase.owner };
  const scene =
    content.kind === "free"
      ? freeScene(
          head,
          content.format,
          content.cards.map((c) => ({ ...cardInfo(c, definitions), x: c.x, y: c.y, w: c.w, rot: c.rot, z: c.z, mount: c.mount })),
          content.ornaments,
        )
      : fixedScene(head, content.layout, content.cards.map((c) => (c ? cardInfo(c, definitions) : null)));
  if (scene.count === 0) return null;
  const backdrop = SHOWCASE_THEMES[scene.theme].media?.og ?? null;
  const key = createHash("sha256").update(sceneKeyInput(scene, backdrop)).digest("base64url").slice(0, 16);
  return { ...scene, showcaseId: showcase.id, key };
}

/**
 * Image de partage d'une vitrine pour les métadonnées d'une page (vitrine, profil), ou null (la page garde son aperçu).
 * Son adresse porte l'empreinte du contenu : un aperçu en cache chez Discord ou WhatsApp change quand la vitrine change.
 */
export async function showcaseShareImage(showcaseId: string, locale: Locale, alt: string): Promise<{ url: string; width: number; height: number; alt: string } | null> {
  const scene = await shareableShowcase(showcaseId, locale).catch((e) => {
    console.error("[og] vitrine", e);
    return null;
  });
  if (!scene) return null;
  return { url: ogImageUrl(locale, `/og-image/vitrine/${scene.showcaseId}`, scene.key), ...OG_IMAGE_SIZE, alt };
}
