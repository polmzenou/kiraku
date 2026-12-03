import { useTranslations } from "next-intl";
import type { FudaCopy } from "@/components/fuda/Fuda";
import { isPrestigeCopy } from "@/lib/collection/copies";

// Avant d'acquérir un exemplaire précis (vente du Marché, annonce d'échange, échange ou offre reçus, table de casino) :
// une carte Prestige qui change de main arrive dormante chez son nouveau propriétaire (déclencheur usercard_copy_state).
// Une ordinaire ou une gravée (toujours libre) n'affiche rien.

/** Mention « arrivera dormante » sous un exemplaire proposé, s'il s'agit d'une carte Prestige ; rien sinon. */
export function DormantArrivalNote({ copy, className = "" }: { copy?: FudaCopy | null; className?: string }) {
  const t = useTranslations("prestige.copies");
  if (!copy || !isPrestigeCopy({ heritage: copy.heritage, printing: copy.printing ?? null })) return null;
  return (
    <p className={`flex items-start gap-2 rounded-control border border-border bg-surface px-3 py-2 text-xs text-text-muted ${className}`}>
      <span aria-hidden="true" lang="ja" className="font-seal text-sm leading-4 text-ai">
        眠
      </span>
      <span className="min-w-0">{t("arrivesDormant")}</span>
    </p>
  );
}
