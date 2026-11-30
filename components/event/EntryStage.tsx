import { useTranslations } from "next-intl";
import { Fuda } from "@/components/fuda/Fuda";
import type { ShowcaseEntryView } from "@/lib/event/view";
import { slotsView } from "@/lib/showcase/content";
import { FREE_LAYOUT, SHOWCASE_LAYOUTS } from "@/lib/showcase/layouts";
import { cardSizing, ShowcaseStage, type StageSlot } from "../showcase/ShowcaseStage";

/**
 * Vitrine engagée, telle qu'elle a été photographiée : même disposition et même thème que sur le profil,
 * en version galerie (fond fixe, cartes figées, non cliquables). Les cases vides ne se voient pas. Vitrine libre :
 * rendu provisoire en grille, ses cartes par ordre d'importance (lib/showcase/content.ts), en attendant le rendu libre.
 */
export function EntryStage({ entry, label }: { entry: ShowcaseEntryView; label: string }) {
  const t = useTranslations("showcase");
  const view =
    entry.layout === FREE_LAYOUT
      ? slotsView({ kind: "free", cards: entry.cards.filter((c) => c !== null) })
      : { layout: entry.layout, cards: entry.cards };
  const frieze = SHOWCASE_LAYOUTS[view.layout].kind === "frieze";
  const cards = frieze ? view.cards.filter((c) => c !== null) : view.cards;
  const slots: StageSlot[] = cards.map((card, i) => {
    if (!card) return { node: <span aria-hidden="true" className="vt-empty" data-hidden />, empty: true };
    const { size, sizes } = cardSizing(view.layout, i);
    return { node: <Fuda card={card} series={card.series} size={size} sizes={sizes} still />, rarity: card.rarity };
  });
  const count = entry.cards.filter((c) => c !== null).length;
  return (
    <ShowcaseStage
      layout={view.layout}
      theme={entry.theme}
      slots={slots}
      label={t("stageLabel", { name: entry.name ?? label, count })}
      gallery
    />
  );
}
