import { useTranslations } from "next-intl";

// Carte d'un sélecteur de cession (vente, annonce, offre, échange, cadeau, mise) qui n'a en collection que des cartes
// Prestige dormantes (untradable : "dormant") : un voile d'encre l'assombrit un peu, sans la faire disparaître comme une
// carte indisponible, et l'étiquette « Dormante » dit pourquoi on ne peut pas la choisir. À poser dans le bouton
// désactivé de la carte, positionné (relative) : le voile en suit les coins arrondis.

/** Voile, étiquette visible « Dormante » et phrase pour les lecteurs d'écran. */
export function DormantPickMark() {
  const t = useTranslations("prestige.copies");
  return (
    <>
      {/* Encre fixe (sumi) : la carte s'assombrit en Yoru comme en Washi */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[inherit] bg-sumi/40" />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-pill bg-surface px-2 text-xs leading-6 font-bold whitespace-nowrap text-text shadow-raised ring-1 ring-border ring-inset"
      >
        <span lang="ja" className="font-seal text-ai">
          眠
        </span>
        {t("state.DORMANT")}
      </span>
      <span className="sr-only">{t("pickDormant")}</span>
    </>
  );
}
