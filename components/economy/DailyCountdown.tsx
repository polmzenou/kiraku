"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useEffect, useState } from "react";
import { refreshWhenVisible } from "../realtime/refresh-when-visible";

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Temps restant avant minuit (heure du jeu), en grands chiffres : heures, minutes, secondes. À l'échéance, la page se
 * recharge (récompense du lendemain, ou série rompue), comme le compte à rebours des missions.
 */
export function DailyCountdown({ endsAt, initialNow }: { endsAt: number; initialNow: number }) {
  const t = useTranslations("economy.missions.daily");
  const router = useRouter();
  const [clock, setClock] = useState(initialNow);
  const now = Math.max(clock, initialNow);

  useEffect(() => {
    // Heure du serveur reportée sur l'horloge de l'appareil (un téléphone en avance ne recharge pas trop tôt)
    const skew = initialNow - Date.now();
    const serverTime = () => Date.now() + skew;
    const tick = setInterval(() => setClock(serverTime()), 1_000);
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopWaiting = () => {};
    // Léger décalage tiré au hasard (pas tous les onglets à minuit pile), jamais pendant une révélation (dialog ouvert)
    const refresh = () => {
      if (document.querySelector("dialog[open]")) retry = setTimeout(refresh, 5_000);
      else stopWaiting = refreshWhenVisible(() => router.refresh());
    };
    const reset = setTimeout(refresh, Math.max(0, endsAt - serverTime()) + 1_000 + Math.floor(Math.random() * 30_000));
    return () => {
      clearInterval(tick);
      clearTimeout(reset);
      clearTimeout(retry);
      stopWaiting();
    };
  }, [endsAt, initialNow, router]);

  const left = Math.max(0, Math.floor((endsAt - now) / 1_000));
  const parts = [
    [Math.floor(left / 3_600), t("unitH")],
    [Math.floor(left / 60) % 60, t("unitMin")],
    [left % 60, t("unitS")],
  ] as const;
  return (
    <p className="flex items-baseline gap-3 font-title tabular-nums" role="timer" aria-label={t("timeLeft", { hours: parts[0][0], minutes: parts[1][0] })}>
      {parts.map(([value, unit]) => (
        <span key={unit} aria-hidden="true" className="flex items-baseline gap-0.5">
          <span className="text-3xl font-extrabold">{pad(value)}</span>
          <span className="text-xs font-bold text-kin">{unit}</span>
        </span>
      ))}
    </p>
  );
}
