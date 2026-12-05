"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { countUp } from "@/lib/economy/zeni-flight";
import { ZENI_HOLD, ZENI_RELEASE, type ZeniReleaseDetail } from "../economy/zeni-flight";
import { ZeniCoin } from "./ZeniCoin";

/** Un gel jamais libéré (onglet fermé en plein vol, révélation laissée ouverte) ne fige pas le solde plus longtemps. */
const SAFETY_MS = 15_000;

/**
 * Pièce et chiffre du solde dans l'en-tête. Le chiffre attend les pièces d'une réclamation (components/economy/
 * zeni-flight.ts) puis monte jusqu'au vrai solde ; le lien qui l'entoure garde, pour les lecteurs d'écran, le vrai
 * solde rendu au serveur.
 */
export function HeaderBalance({ coins }: { coins: number }) {
  const t = useTranslations("common");
  // null : le vrai solde ; un nombre : le chiffre figé, ou en train de monter
  const [shown, setShown] = useState<number | null>(null);
  const value = shown ?? coins;
  const latest = useRef(coins);
  const displayed = useRef(value);
  useEffect(() => {
    latest.current = coins;
    displayed.current = value;
  });

  useEffect(() => {
    let holds = 0;
    let frame = 0;
    let safety: ReturnType<typeof setTimeout> | undefined;
    const settle = (countMs: number) => {
      cancelAnimationFrame(frame);
      const from = displayed.current;
      const to = latest.current;
      if (countMs <= 0 || from === to) return setShown(null);
      const start = performance.now();
      const step = (now: number) => {
        const progress = (now - start) / countMs;
        if (progress >= 1) return setShown(null);
        setShown(countUp(from, to, progress));
        frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };
    const onHold = () => {
      holds += 1;
      cancelAnimationFrame(frame);
      setShown(displayed.current);
      clearTimeout(safety);
      safety = setTimeout(() => {
        holds = 0;
        settle(0);
      }, SAFETY_MS);
    };
    const onRelease = (e: Event) => {
      if (holds === 0) return;
      holds -= 1;
      if (holds > 0) return;
      clearTimeout(safety);
      settle((e as CustomEvent<ZeniReleaseDetail>).detail?.countMs ?? 0);
    };
    window.addEventListener(ZENI_HOLD, onHold);
    window.addEventListener(ZENI_RELEASE, onRelease);
    return () => {
      window.removeEventListener(ZENI_HOLD, onHold);
      window.removeEventListener(ZENI_RELEASE, onRelease);
      cancelAnimationFrame(frame);
      clearTimeout(safety);
    };
  }, []);

  return (
    <>
      {/* Cible des pièces qui volent : inline-flex pour que son rebond (transform) s'applique */}
      <span data-zeni-target className="inline-flex shrink-0">
        <ZeniCoin size={16} />
      </span>
      <span aria-hidden="true" className="whitespace-nowrap tabular-nums">
        {t("number", { value })}
      </span>
    </>
  );
}
