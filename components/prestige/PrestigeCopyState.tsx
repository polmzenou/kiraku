import { useTranslations } from "next-intl";
import { isPrestigeCopy, type TradeMarks } from "@/lib/collection/copies";
import { ReleaseCopyButton } from "./ReleaseCopyButton";

// État de cession d'une carte Prestige sur sa ligne d'exemplaire (fiche de la collection) : l'étiquette, et sous une
// dormante, sa libération par un sceau. Une ordinaire ou une gravée (FREE, toujours cessible) n'affiche rien.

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

/**
 * Sous une carte Prestige dormante : ce qu'elle peut faire, puis le bouton de libération s'il reste des sceaux, ou quand
 * en recevoir. `canRelease` : prestige ouvert et compte inscrit (sinon l'explication seule).
 */
export function DormantRelease({
  userCardId,
  seals,
  sealsPerPass,
  canRelease,
}: {
  userCardId: string;
  /** Sceaux de libération du joueur. */
  seals: number;
  /** Sceaux donnés par un passage (prestige.releaseSealsPerPass). */
  sealsPerPass: number;
  canRelease: boolean;
}) {
  const t = useTranslations("prestige.copies");
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-text-muted">{t("dormantHint")}</p>
      {canRelease &&
        (seals > 0 ? <ReleaseCopyButton userCardId={userCardId} seals={seals} /> : <p className="text-xs text-text-muted">{t("noSeal", { count: sealsPerPass })}</p>)}
    </div>
  );
}
