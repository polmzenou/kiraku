"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { CollectionItem } from "@/lib/collection/view";
import { canUpgrade } from "@/lib/prestige/passage";
import type { PrestigeCopyView } from "@/server/prestige/queries";
import { CardPickGrid } from "../collection/CardPickGrid";
import { Button } from "../ui/Button";
import { PassageCounter, PassageTile, sealTag } from "./PassageTile";

/** Groupes de l'étape, dans l'ordre : cartes Prestige par état, puis les gravées (toujours libres). */
const GROUPS = ["ACTIVE", "DORMANT", "RELEASED", "ENGRAVED"] as const;
type Group = (typeof GROUPS)[number];

const groupOf = (c: PrestigeCopyView): Group => (c.printing !== null || c.tradeState === "FREE" ? "ENGRAVED" : c.tradeState);

/**
 * Première étape du passage : les améliorations. Une carte Prestige ou une gravée désignée monte d'un niveau (grisée
 * au niveau maximum) ; une carte ordinaire cochée devient carte Prestige avec son plus ancien exemplaire ordinaire
 * (grisée sans exemplaire ordinaire). Compteur x / places ; le serveur revérifie tout.
 */
export function PassageUpgrades({
  copies,
  slots,
  heritageMax,
  selectedCopies,
  selectedCards,
  onToggleCopy,
  onToggleCard,
  feedback,
  pending,
  nextLabel,
  onCancel,
  onNext,
}: {
  copies: PrestigeCopyView[];
  slots: number;
  heritageMax: number;
  selectedCopies: ReadonlySet<string>;
  selectedCards: ReadonlySet<string>;
  onToggleCopy: (userCardId: string) => void;
  onToggleCard: (card: CollectionItem) => void;
  /** Cartes décochées par le serveur, erreur. */
  feedback: ReactNode;
  pending: boolean;
  /** Suite : le choix des actives, ou directement le récapitulatif quand le réglage n'en permet aucune. */
  nextLabel: string;
  onCancel: () => void;
  onNext: () => void;
}) {
  const t = useTranslations("prestige.flow");
  const count = selectedCopies.size + selectedCards.size;
  const full = count >= slots;
  const groups = GROUPS.map((key) => ({ key, copies: copies.filter((c) => groupOf(c) === key) })).filter((g) => g.copies.length > 0);

  const label = (c: PrestigeCopyView, on: boolean, max: boolean): ReactNode => {
    const edition =
      c.printing === null
        ? null
        : c.copy?.size != null
          ? t.rich("engravedCopyOf", { serial: c.serial ?? 0, size: c.copy.size, seal: sealTag(c.copy.seal) })
          : t("engravedCopy", { serial: c.serial ?? 0 });
    const level = max ? t("levelMax") : on ? t("levelUp", { before: c.heritage, after: c.heritage + 1 }) : c.heritage > 0 ? t("level", { level: c.heritage }) : null;
    return (
      <>
        {edition}
        {edition && level && " · "}
        {level}
      </>
    );
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-title text-lg font-extrabold">{t("upgrades.title")}</h2>
        <PassageCounter count={count} slots={slots} />
      </div>
      <p className="text-sm text-text-muted">{t("upgrades.intro", { slots, max: heritageMax })}</p>

      {groups.map((g) => (
        <div key={g.key} className="flex flex-col gap-2">
          <h3 className="font-bold">{t(`upgrades.groups.${g.key}`)}</h3>
          <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5">
            {g.copies.map((c) => {
              const on = selectedCopies.has(c.userCardId);
              const max = !canUpgrade(c, { heritageMax });
              const away = c.status !== "COLLECTION";
              return (
                <PassageTile
                  key={c.userCardId}
                  card={{ ...c.card, copy: c.copy ?? { heritage: c.heritage } }}
                  pressed={on}
                  disabled={!on && (full || max || away)}
                  onClick={() => onToggleCopy(c.userCardId)}
                  label={label(c, on, max)}
                  note={away ? t("unavailable") : undefined}
                  description={t("upgrades.pick", { name: c.card.name })}
                />
              );
            })}
          </ul>
        </div>
      ))}

      <div className="flex flex-col gap-2">
        <h3 className="font-bold">{t("upgrades.cardsTitle")}</h3>
        <p className="text-xs text-text-muted">{t("upgrades.cardsIntro")}</p>
        <CardPickGrid
          selected={selectedCards}
          onPick={onToggleCard}
          pickLabel={(name) => t("upgrades.pick", { name })}
          // Une carte cochée donne son plus ancien exemplaire ordinaire : sans ordinaire, rien à améliorer par elle
          unavailable={(card) => !selectedCards.has(card.cardId) && (full || (card.ordinary ?? 0) === 0)}
        />
      </div>

      {feedback}
      <div className="sticky bottom-[calc(var(--mobile-nav-height)+0.5rem)] z-10 grid grid-cols-2 gap-2">
        <Button type="button" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button type="button" variant="primary" onClick={onNext} disabled={pending}>
          {pending ? t("loading") : nextLabel}
        </Button>
      </div>
    </section>
  );
}
