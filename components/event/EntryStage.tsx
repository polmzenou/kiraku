import { useTranslations } from "next-intl";
import { Fuda } from "@/components/fuda/Fuda";
import { entryFallbackComposition } from "@/lib/event/showcase";
import type { ShowcaseEntryView } from "@/lib/event/view";
import { freeCardSizing } from "@/lib/showcase/free/formats";
import { FREE_LAYOUT, SHOWCASE_LAYOUTS } from "@/lib/showcase/layouts";
import { FreeViewerButton } from "../showcase/FreeViewerButton";
import { cardSizing, ShowcaseStage, type StageSlot } from "../showcase/ShowcaseStage";

/**
 * Vitrine engagée, telle qu'elle a été photographiée : même disposition et même thème que sur le profil,
 * en version galerie (fond fixe, cartes figées, non cliquables, sans effet de rareté). Les cases vides ne se voient
 * pas. Vitrine libre : sa composition photographiée (ou, illisible, ses cartes rangées en grille), avec « Voir en
 * grand » pour la regarder de près avant de voter.
 */
export function EntryStage({ entry, label }: { entry: ShowcaseEntryView; label: string }) {
  const t = useTranslations("showcase");
  const name = entry.name ?? label;
  if (entry.layout === FREE_LAYOUT) {
    const free = entry.composition ?? entryFallbackComposition(entry.cards);
    const stageLabel = t("stageLabel", { name, count: free.cards.length });
    const slots: StageSlot[] = free.cards.map((card) => {
      const { size, sizes } = freeCardSizing(card.w, free.format);
      return { node: <Fuda card={card} series={card.series} size={size} sizes={sizes} still />, rarity: card.rarity };
    });
    return (
      <ShowcaseStage layout={FREE_LAYOUT} theme={entry.theme} free={free} slots={slots} label={stageLabel} gallery>
        {free.cards.length > 0 && <FreeViewerButton composition={free} theme={entry.theme} name={name} label={stageLabel} />}
      </ShowcaseStage>
    );
  }
  const layout = entry.layout;
  const frieze = SHOWCASE_LAYOUTS[layout].kind === "frieze";
  const cards = frieze ? entry.cards.filter((c) => c !== null) : entry.cards;
  const slots: StageSlot[] = cards.map((card, i) => {
    if (!card) return { node: <span aria-hidden="true" className="vt-empty" data-hidden />, empty: true };
    const { size, sizes } = cardSizing(layout, i);
    return { node: <Fuda card={card} series={card.series} size={size} sizes={sizes} still />, rarity: card.rarity };
  });
  const count = entry.cards.filter((c) => c !== null).length;
  return <ShowcaseStage layout={layout} theme={entry.theme} slots={slots} label={t("stageLabel", { name, count })} gallery />;
}
