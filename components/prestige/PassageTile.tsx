"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Fuda, type FudaCard } from "../fuda/Fuda";

/** Sceau du tirage d'une gravée, à côté de son numéro (un deuxième tirage redonne les mêmes numéros). */
export function sealTag(seal: string | null | undefined) {
  return function SealTag() {
    return seal ? (
      <span lang="ja" className="font-seal">
        {seal}{" "}
      </span>
    ) : null;
  };
}

/** Compteur d'une étape du passage (« 12 / 20 »), en or quand toutes les places sont prises. */
export function PassageCounter({ count, slots }: { count: number; slots: number }) {
  const t = useTranslations("prestige.flow");
  return (
    <output aria-live="polite" className={`shrink-0 font-bold tabular-nums ${count >= slots ? "text-kin" : "text-text-muted"}`}>
      {t("count", { count, slots })}
    </output>
  );
}

/**
 * Exemplaire à cocher dans le parcours du passage : la fuda, le nom et une ou deux lignes (niveau, édition, état).
 * Toute la tuile est le bouton (zone tactile bien au-delà de 44 px) ; cochée, elle porte l'anneau d'or.
 */
export function PassageTile({
  card,
  pressed,
  disabled,
  onClick,
  label,
  note,
  description,
}: {
  card: FudaCard;
  pressed: boolean;
  disabled: boolean;
  onClick: () => void;
  /** Ligne en or sous le nom (niveau, édition). */
  label: ReactNode;
  /** Seconde ligne, discrète (état, « Nouvelle »). */
  note?: ReactNode;
  /** Ce que fait le bouton, pour les lecteurs d'écran (« Améliorer Gojo »). */
  description: string;
}) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={pressed}
        disabled={disabled}
        onClick={onClick}
        className="flex w-full flex-col gap-1 rounded-card p-1 text-left text-xs outline-offset-2 transition-transform active:scale-[0.97] disabled:opacity-40 aria-pressed:ring-2 aria-pressed:ring-kin motion-reduce:transition-none"
      >
        <Fuda card={card} size="sm" still describeImage />
        <span className="sr-only">{description}</span>
        <span aria-hidden="true" className="truncate font-bold">
          {card.name}
        </span>
        <span className="text-kin">{label}</span>
        {note && <span className="text-text-muted">{note}</span>}
      </button>
    </li>
  );
}
