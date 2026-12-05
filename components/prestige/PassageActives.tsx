"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { CardView } from "@/lib/boosters/view";
import type { PrestigeCopyView } from "@/server/prestige/queries";
import { Button } from "../ui/Button";
import { PassageCounter, PassageTile } from "./PassageTile";

/**
 * Deuxième étape du passage : les cartes Prestige actives. On choisit parmi les cartes Prestige actives ou dormantes
 * d'aujourd'hui, et parmi les cartes qui deviennent Prestige à ce passage (cochées à l'étape d'avant). Une libérée
 * reste cessible sans prendre de place, une gravée reste libre : ni l'une ni l'autre n'est proposée. Le reste dort
 * jusqu'au passage suivant.
 */
export function PassageActives({
  current,
  promoted,
  upgradedCopies,
  released,
  slots,
  selectedCopies,
  selectedCards,
  onToggleCopy,
  onToggleCard,
  feedback,
  pending,
  onBack,
  onNext,
}: {
  /** Cartes Prestige actives ou dormantes du joueur, en collection. */
  current: PrestigeCopyView[];
  /** Cartes cochées à l'amélioration : leur plus ancien ordinaire devient carte Prestige (niveau 1). */
  promoted: CardView[];
  /** Exemplaires désignés à l'amélioration : un niveau de plus après le passage. */
  upgradedCopies: ReadonlySet<string>;
  /** Cartes Prestige libérées (hors des places). */
  released: number;
  slots: number;
  selectedCopies: ReadonlySet<string>;
  selectedCards: ReadonlySet<string>;
  onToggleCopy: (userCardId: string) => void;
  onToggleCard: (cardId: string) => void;
  feedback: ReactNode;
  pending: boolean;
  onBack: () => void;
  onNext: () => void;
}) {
  const t = useTranslations("prestige.flow");
  const count = selectedCopies.size + selectedCards.size;
  const full = count >= slots;
  // L'ordre de la présélection : ce qu'il vient d'améliorer, puis ses autres actives d'aujourd'hui, puis les dormantes
  const rank = (c: PrestigeCopyView) => (upgradedCopies.has(c.userCardId) ? 0 : c.tradeState === "ACTIVE" ? 1 : 2);
  const ordered = [...current].sort((a, b) => rank(a) - rank(b));
  // Places toutes prises et des cartes encore décochées : elles dormiront, sauf à décocher une active pour elles
  const leftOut = promoted.some((card) => !selectedCards.has(card.cardId)) || current.some((c) => !selectedCopies.has(c.userCardId));

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-title text-lg font-extrabold">{t("actives.title")}</h2>
        <PassageCounter count={count} slots={slots} />
      </div>
      <p className="text-sm text-text-muted">{t("actives.intro", { slots })}</p>
      {released > 0 && <p className="text-sm text-text-muted">{t("actives.released", { count: released })}</p>}
      {full && leftOut && <p className="rounded-card border border-kin/45 p-3 text-sm">{t("actives.fullHint")}</p>}

      {promoted.length === 0 && ordered.length === 0 && <p className="lacquer rounded-card p-3 text-sm">{t("actives.empty")}</p>}

      {promoted.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="font-bold">{t("actives.newTitle")}</h3>
          <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5">
            {promoted.map((card) => {
              const on = selectedCards.has(card.cardId);
              return (
                <PassageTile
                  key={card.cardId}
                  card={{ ...card, copy: { heritage: 1 } }}
                  pressed={on}
                  disabled={!on && full}
                  onClick={() => onToggleCard(card.cardId)}
                  label={t("level", { level: 1 })}
                  note={t("state.NEW")}
                  description={t("actives.pick", { name: card.name })}
                />
              );
            })}
          </ul>
        </div>
      )}

      {ordered.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="font-bold">{t("actives.currentTitle")}</h3>
          <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5">
            {ordered.map((c) => {
              const on = selectedCopies.has(c.userCardId);
              const level = c.heritage + (upgradedCopies.has(c.userCardId) ? 1 : 0);
              return (
                <PassageTile
                  key={c.userCardId}
                  card={{ ...c.card, copy: { ...c.copy, heritage: level } }}
                  pressed={on}
                  disabled={!on && full}
                  onClick={() => onToggleCopy(c.userCardId)}
                  label={level > c.heritage ? t("levelUp", { before: c.heritage, after: level }) : t("level", { level })}
                  note={c.tradeState === "ACTIVE" ? t("state.ACTIVE") : t("state.DORMANT")}
                  description={t("actives.pick", { name: c.card.name })}
                />
              );
            })}
          </ul>
        </div>
      )}

      {feedback}
      <div className="sticky bottom-[calc(var(--mobile-nav-height)+0.5rem)] z-10 grid grid-cols-2 gap-2">
        <Button type="button" onClick={onBack} disabled={pending}>
          {t("back")}
        </Button>
        <Button type="button" variant="primary" onClick={onNext} disabled={pending}>
          {pending ? t("loading") : t("actives.next")}
        </Button>
      </div>
    </section>
  );
}
