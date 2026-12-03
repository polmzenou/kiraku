import { useTranslations } from "next-intl";
import { isPrestigeCopy, type TradeMarks } from "@/lib/collection/copies";

// Étiquette d'état d'une carte Prestige (fiche de la collection, choix de l'exemplaire qui part). À part de la
// libération (PrestigeCopyState) : un sélecteur qui ne montre que l'état n'embarque pas le bouton et son action.

const TONE = {
  ACTIVE: "border-ai/50 text-ai",
  DORMANT: "border-border text-text-muted",
  RELEASED: "border-kin/50 text-kin",
} as const;

/** Étiquette Active, Dormante ou Libérée d'une carte Prestige ; rien pour une ordinaire ou une gravée. */
export function CopyStateLabel({ copy }: { copy: TradeMarks }) {
  const t = useTranslations("prestige.copies");
  if (!isPrestigeCopy(copy) || copy.tradeState === "FREE") return null;
  return <span className={`rounded-pill border px-2 text-xs leading-5 font-bold ${TONE[copy.tradeState]}`}>{t(`state.${copy.tradeState}`)}</span>;
}
