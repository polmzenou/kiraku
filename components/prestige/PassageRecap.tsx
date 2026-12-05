"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { RebirthPreviewView } from "@/server/actions/prestige";
import { Button } from "../ui/Button";
import { HoldButton } from "../ui/HoldButton";
import { departedByRarity, type RarityInfo } from "./rarities";

/** Une case du récapitulatif (libellé et valeur), en laque ; `wide` : sur toute la largeur, en or. */
function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`flex flex-col gap-0.5 lacquer rounded-card p-3 ${wide ? "col-span-2 border-kin/45" : ""}`}>
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className={`text-lg font-bold tabular-nums ${wide ? "text-kin" : ""}`}>{children}</dd>
    </div>
  );
}

/**
 * Dernière étape avant le rite : le récapitulatif calculé par le serveur (améliorations, actives, dormantes,
 * libérées, ordinaires recyclées, Zeni, sceaux, booster offert), puis la confirmation maintenue. Le serveur relit tout
 * sous verrou et refuse un récapitulatif périmé (STALE).
 */
export function PassageRecap({
  preview,
  dormantNames,
  activeSlots,
  rarities,
  live,
  pending,
  reduced,
  feedback,
  onHold,
  onBack,
}: {
  preview: RebirthPreviewView;
  /** Cartes Prestige qui dormiront après le passage (non cochées actives), pour qu'aucune ne s'endorme sans être nommée. */
  dormantNames: readonly string[];
  activeSlots: number;
  rarities: RarityInfo[];
  /** Faux : aperçu de l'équipe, prestige coupé ; pas de bouton. */
  live: boolean;
  pending: boolean;
  reduced: boolean;
  feedback: ReactNode;
  onHold: () => void;
  onBack: () => void;
}) {
  const t = useTranslations("prestige.flow");
  const p = preview;
  const byRarity = departedByRarity(rarities, p.departed);
  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-title text-lg font-extrabold">{t("recap.title")}</h2>
      <dl className="grid grid-cols-2 gap-2">
        <Fact label={t("recap.upgradedLabel")}>{t("recap.upgraded", { count: p.upgrades.length })}</Fact>
        <Fact label={t("recap.activesLabel")}>{t("recap.actives", { count: p.actives.length, slots: activeSlots })}</Fact>
        <Fact label={t("recap.dormantLabel")}>{t("recap.cardsCount", { count: p.dormant })}</Fact>
        {p.released > 0 && <Fact label={t("recap.releasedLabel")}>{t("recap.cardsCount", { count: p.released })}</Fact>}
        <Fact label={t("recap.leavingLabel")}>{t("recap.cardsCount", { count: p.leaving })}</Fact>
        {p.seals > 0 && <Fact label={t("recap.sealsLabel")}>{t("recap.seals", { count: p.seals })}</Fact>}
        <Fact label={t("recap.zeniLabel")} wide>
          {t("recap.zeni", { zeni: p.zeni })}
        </Fact>
        {p.booster && (
          <Fact label={t("recap.boosterLabel")} wide>
            {t("recap.booster", { count: p.booster.count, name: p.booster.name })}
          </Fact>
        )}
      </dl>
      {byRarity.length > 0 && (
        <ul className="flex flex-wrap gap-2 text-xs">
          {byRarity.map((r) => (
            <li key={r.key} className="inline-flex items-center gap-1.5 rounded-pill border border-border px-2.5 py-1 tabular-nums">
              <span aria-hidden="true" lang="ja" className="font-seal" style={{ color: r.color }}>
                {r.seal}
              </span>
              {r.name} · {r.count}
            </li>
          ))}
        </ul>
      )}

      {/* Le détail, replié : sur téléphone, le récapitulatif tient en un écran */}
      {p.upgrades.length > 0 && (
        <details className="lacquer rounded-card px-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">{t("recap.upgradesList")}</summary>
          <ul className="flex flex-col gap-1 pb-3 text-sm">
            {p.upgrades.map((u) => (
              <li key={u.userCardId} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate">
                  {u.name}
                  {u.engraved && <span className="text-text-muted"> · {t("recap.engraved")}</span>}
                </span>
                <span className="shrink-0 text-kin tabular-nums">{t("levelUp", { before: u.before, after: u.after })}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {p.actives.length > 0 && (
        <details className="lacquer rounded-card px-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">{t("recap.activesList")}</summary>
          <ul className="flex flex-col gap-1 pb-3 text-sm">
            {p.actives.map((a) => (
              <li key={a.userCardId} className="truncate">
                {a.name}
              </li>
            ))}
          </ul>
        </details>
      )}
      {dormantNames.length > 0 && (
        <details className="lacquer rounded-card px-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">
            {t("recap.dormantList", { count: dormantNames.length })}
          </summary>
          <ul className="flex flex-col gap-1 pb-3 text-sm">
            {dormantNames.map((name, i) => (
              <li key={`${i}-${name}`} className="truncate">
                {name}
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="text-sm text-text-muted">{t("recap.final")}</p>
      {feedback}
      <div className="sticky bottom-[calc(var(--mobile-nav-height)+0.5rem)] z-10 flex flex-col gap-2">
        {live ? (
          <HoldButton
            label={t("recap.hold")}
            kanji="転生"
            pendingLabel={t("recap.holding")}
            confirmLabel={t("recap.holdConfirm")}
            hint={t("recap.holdHint")}
            disabled={false}
            pending={pending}
            reduced={reduced}
            onHold={onHold}
          />
        ) : (
          <p className="lacquer rounded-card border-ai/50 p-3 text-sm text-ai">{t("recap.previewOnly")}</p>
        )}
        <Button type="button" onClick={onBack} disabled={pending}>
          {t("recap.back")}
        </Button>
      </div>
    </section>
  );
}
