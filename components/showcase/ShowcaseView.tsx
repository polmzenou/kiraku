import { useTranslations } from "next-intl";
import { Fuda } from "@/components/fuda/Fuda";
import { Link } from "@/i18n/navigation";
import type { ShowcaseCard } from "@/lib/collection/view";
import type { StageContent } from "@/lib/showcase/content";
import { freeCardSizing, type FudaSize } from "@/lib/showcase/free/formats";
import { isLiveCard } from "@/lib/showcase/free/render";
import { FREE_LAYOUT, SHOWCASE_LAYOUTS } from "@/lib/showcase/layouts";
import type { ShowcaseThemeId } from "@/lib/showcase/theme-registry";
import { OwnedBadge } from "../collection/OwnedBadge";
import { FreeViewerButton } from "./FreeViewerButton";
import { cardSizing, ShowcaseStage, type StageSlot } from "./ShowcaseStage";

/** Carte d'une vitrine en lecture : lien vers sa fiche (collection du propriétaire, ou wiki). */
export function ShowcaseCardLink({
  card,
  sizing,
  linkBase,
  owned,
  preload,
  still = false,
}: {
  card: ShowcaseCard;
  /** Taille de la fuda et attribut `sizes` de son image (cardSizing, freeCardSizing). */
  sizing: { size: FudaSize; sizes: string };
  linkBase: "/collection" | "/wiki";
  owned: boolean;
  preload: boolean;
  /** Carte figée (vitrine libre, hors des plus grandes) : ni reflets animés ni WebGL. */
  still?: boolean;
}) {
  return (
    <Link href={`${linkBase}/${card.anilistId}`} prefetch={false} className="block rounded-[7px]">
      <Fuda card={card} series={card.series} size={sizing.size} sizes={sizing.sizes} preload={preload} still={still} corner={owned && <OwnedBadge />} />
    </Link>
  );
}

/**
 * Vitrine en lecture (profil, page de la vitrine, visiteur). Disposition figée : les cases vides restent en
 * pointillés pour le propriétaire et deviennent invisibles pour un visiteur ; la Frise ne garde que ses cartes.
 * Vitrine libre : sa toile, ses montures et ses ornements, avec « Voir en grand » ; seules ses deux plus grandes
 * cartes restent vivantes (budget WebGL).
 */
export function ShowcaseView({
  name,
  theme,
  content,
  owned = [],
  linkBase,
  isOwner,
  preload = false,
}: {
  name: string;
  theme: ShowcaseThemeId;
  content: StageContent;
  owned?: readonly string[];
  linkBase: "/collection" | "/wiki";
  isOwner: boolean;
  /** Vitrine en haut de page : ses premières images se chargent tout de suite. */
  preload?: boolean;
}) {
  const t = useTranslations("showcase");

  if (content.kind === "free") {
    const free = { format: content.format, cards: content.cards, ornaments: content.ornaments };
    const label = t("stageLabel", { name, count: free.cards.length });
    const slots: StageSlot[] = free.cards.map((card, i) => ({
      node: (
        <ShowcaseCardLink
          card={card}
          sizing={freeCardSizing(card.w, free.format)}
          linkBase={linkBase}
          owned={owned.includes(card.cardId)}
          preload={preload && i < 2}
          still={!isLiveCard(card.position)}
        />
      ),
      rarity: card.rarity,
    }));
    return (
      <ShowcaseStage layout={FREE_LAYOUT} theme={theme} free={free} slots={slots} label={label}>
        {free.cards.length > 0 && <FreeViewerButton composition={free} theme={theme} name={name} label={label} />}
      </ShowcaseStage>
    );
  }

  const { layout, cards } = content;
  const frieze = SHOWCASE_LAYOUTS[layout].kind === "frieze";
  const list = frieze && !isOwner ? cards.filter((c) => c !== null) : cards;
  const slots: StageSlot[] = list.map((card, i) =>
    card
      ? {
          node: <ShowcaseCardLink card={card} sizing={cardSizing(layout, i)} linkBase={linkBase} owned={owned.includes(card.cardId)} preload={preload && i < 2} />,
          rarity: card.rarity,
        }
      : { node: <span aria-hidden="true" className="vt-empty" data-hidden={!isOwner || undefined} />, empty: true },
  );
  const count = cards.filter((c) => c !== null).length;
  return <ShowcaseStage layout={layout} theme={theme} slots={slots} label={t("stageLabel", { name, count })} />;
}
