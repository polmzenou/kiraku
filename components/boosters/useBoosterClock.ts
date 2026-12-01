"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { COUNTDOWN_RETRY_MS, countdownRefreshDue, deadlineRetryDelay, viewStaleOnReturn, type RefreshSeen } from "@/lib/boosters/countdown-refresh";
import { countdownParts, countdownStep } from "@/lib/time";

// Horloge partagée à la seconde : premier rendu à l'heure du serveur (pas d'écart d'hydratation),
// puis l'heure du navigateur recalée sur celle du serveur. Le client affiche un compte à rebours, il ne
// décide jamais du stock.

// Une seule minuterie pour toute la page, quel que soit le nombre de comptes à rebours abonnés
const listeners = new Set<() => void>();
let ticker: ReturnType<typeof setInterval> | null = null;
const subscribe = (tick: () => void) => {
  listeners.add(tick);
  ticker ??= setInterval(() => {
    for (const listener of listeners) listener();
  }, 1000);
  return () => {
    listeners.delete(tick);
    if (listeners.size > 0 || !ticker) return;
    clearInterval(ticker);
    ticker = null;
  };
};
// Écart entre l'heure du serveur et celle de l'appareil. Un téléphone en avance atteignait zéro trop tôt : le serveur
// renvoyait la même échéance et l'écran restait figé. Remesuré à chaque rendu serveur plus récent que le dernier vu
// (heure de l'appareil changée, appli réveillée après une veille) ; un rendu plus ancien (retour arrière, page en
// cache) ne le décale jamais.
let skew: number | null = null;
let skewFrom = Number.NEGATIVE_INFINITY;
function syncSkew(serverNow: number) {
  if (!(serverNow > skewFrom)) return;
  skewFrom = serverNow;
  skew = serverNow - Date.now();
}
const secondNow = () => Math.floor((Date.now() + (skew ?? 0)) / 1000) * 1000;

// Abonnement qui ne fait rien : un compte à rebours sans échéance ne se rend plus à chaque seconde
const idle = () => () => {};

/** Heure du serveur à la seconde ; `live` faux : lue au rendu, sans s'abonner au tic (rien à décompter). */
export function useClock(serverNow: number, live = true) {
  useEffect(() => {
    syncSkew(serverNow);
  }, [serverNow]);
  return useSyncExternalStore(live ? subscribe : idle, secondNow, () => serverNow);
}

/** Délai maximal d'un setTimeout (environ 24 jours) : au-delà, il partirait tout de suite. */
const MAX_TIMEOUT = 2 ** 31 - 1;

/**
 * Comme useClock pour un compte à rebours vers `deadline`, mais réveillé seulement quand son texte change
 * (countdownStep) : chaque seconde sous une heure, chaque minute au-delà, chaque heure au-delà d'un jour avec `days`.
 */
export function useCountdownClock(deadline: number, serverNow: number, opts: { days?: boolean } = {}): number {
  useEffect(() => {
    syncSkew(serverNow);
  }, [serverNow]);
  const days = opts.days ?? false;
  const subscribeChange = useCallback(
    (notify: () => void) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Réarmée à chaque changement : réveil juste après la seconde où le texte change (plafonné)
      const arm = () => {
        const now = secondNow();
        const step = countdownStep(deadline - now, { days });
        if (step === 0) return;
        const wake = now + step * 1000 - (Date.now() + (skew ?? 0));
        timer = setTimeout(() => {
          notify();
          arm();
        }, Math.min(Math.max(0, wake) + 20, MAX_TIMEOUT));
      };
      arm();
      return () => clearTimeout(timer);
    },
    [deadline, days],
  );
  return useSyncExternalStore(subscribeChange, secondNow, () => serverNow);
}

/**
 * Vrai une fois `deadline` atteinte sur la même horloge que useClock (seconde entière, heure du serveur), sans
 * s'abonner au tic : un composant qui ne fait qu'attendre une échéance ne se rend qu'une fois, à l'échéance.
 */
export function useDeadlinePassed(deadline: number | null, serverNow: number): boolean {
  useEffect(() => {
    syncSkew(serverNow);
  }, [serverNow]);
  const subscribeDeadline = useCallback(
    (notify: () => void) => {
      if (deadline === null) return () => {};
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Réarmée tant que l'échéance n'est pas passée (minuterie plafonnée, réveil un peu en avance)
      const arm = () => {
        const left = Math.ceil(deadline / 1000) * 1000 - (Date.now() + (skew ?? 0));
        if (left <= 0) return notify();
        timer = setTimeout(() => {
          notify();
          arm();
        }, Math.min(left + 20, MAX_TIMEOUT));
      };
      arm();
      return () => clearTimeout(timer);
    },
    [deadline],
  );
  return useSyncExternalStore(
    subscribeDeadline,
    () => deadline !== null && secondNow() >= deadline,
    () => deadline !== null && serverNow >= deadline,
  );
}

// Échéances déjà rafraîchies, pour toute la page : plusieurs comptes à rebours sur le même `nextAt`
// (panneau, vitrine, récap) ne demandent qu'un seul nouveau rendu serveur. Si le serveur renvoie encore
// la même échéance, nouvel essai un peu plus tard, trois fois au plus (lib/boosters/countdown-refresh.ts).
const refreshed = new Map<number, RefreshSeen>();

/**
 * Temps restant avant `nextAt` (null si le stock est plein, et alors aucun rendu à chaque seconde). À zéro,
 * redemande la page au serveur, qui recalcule le stock ; onglet caché, au retour seulement.
 */
export function useBoosterCountdown(nextAt: number | null, serverNow: number) {
  const now = useClock(serverNow, nextAt !== null);
  const router = useRouter();
  const remaining = nextAt === null ? null : Math.max(0, nextAt - now);

  useEffect(() => {
    if (nextAt === null || remaining !== 0) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const go = () => {
      const seen = refreshed.get(nextAt);
      if (!countdownRefreshDue(seen, Date.now(), document.visibilityState === "visible")) return;
      refreshed.set(nextAt, { at: Date.now(), count: (seen?.count ?? 0) + 1 });
      router.refresh();
      retry = setTimeout(go, COUNTDOWN_RETRY_MS);
    };
    go();
    document.addEventListener("visibilitychange", go);
    return () => {
      clearTimeout(retry);
      document.removeEventListener("visibilitychange", go);
    };
  }, [nextAt, remaining, router]);

  return remaining;
}

/**
 * Écran qui attend qu'une échéance passe côté serveur (expédition rentrée, fin du repos, nouveau jour) : tant que
 * `waiting` est vrai, redemande la page avec des essais espacés (1,5 s, 5 s, 15 s, 30 s, puis chaque minute), et tout
 * de suite au retour sur l'onglet. Rien tant que l'onglet est caché. S'arrête quand le serveur a répondu autre chose
 * (`waiting` repasse à faux, ou l'écran disparaît) ; `key` repart de zéro pour une nouvelle échéance.
 */
export function useRefreshWhileWaiting(waiting: boolean, key: string | number | null) {
  const router = useRouter();
  useEffect(() => {
    if (!waiting) return;
    let attempt = 0;
    let lastAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function tick() {
      if (document.visibilityState === "visible") {
        lastAt = Date.now();
        router.refresh();
      }
      schedule();
    }
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(tick, deadlineRetryDelay(attempt++));
    }
    // Retour sur l'onglet : un essai tout de suite (sauf s'il vient d'en partir un), puis la suite reprend
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastAt > 2_000) tick();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [waiting, key, router]);
}

/**
 * Retour sur l'onglet ou l'appli (mise en veille, autre appli) : si le rendu serveur a 30 s ou plus, la page est
 * redemandée. Le temps restant, le plateau et la lettre de retour suivent ainsi l'état du serveur sans recharger.
 */
export function useRefreshOnReturn(serverNow: number) {
  const router = useRouter();
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      if (viewStaleOnReturn(serverNow, Date.now() + (skew ?? 0))) router.refresh();
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) onReturn();
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [serverNow, router]);
}

/** « 8 min 15 s » dans la langue courante ; `days` : « 2 j 4 h » au-delà de 24 h. */
export function useFormatCountdown(opts: { days?: boolean } = {}) {
  const t = useTranslations("time");
  const days = opts.days ?? false;
  return (ms: number) => {
    const p = countdownParts(ms, { days });
    if (p.unit === "dayHour") return t("dayHour", { days: p.days, hours: p.hours });
    if (p.unit === "hourMin") return t("hourMin", { hours: p.hours, minutes: p.minutes });
    if (p.unit === "minSec") return t("minSec", { minutes: p.minutes, seconds: p.seconds });
    return t("sec", { seconds: p.seconds });
  };
}
