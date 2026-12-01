"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Absence sous laquelle un retour sur la page ne la relit pas (simple bascule d'une appli à l'autre). */
export const RETURN_MIN_HIDDEN_MS = 2_000;

type Doc = EventTarget & { visibilityState: DocumentVisibilityState };

/**
 * Appelle `onReturn` à chaque fois que le joueur revient sur la page : onglet ou appli remis au premier plan après au
 * moins `minHiddenMs` d'absence, ou page restaurée du cache de navigation du navigateur (retour arrière, onglet rouvert
 * sur téléphone : `pageshow` avec `persisted`). Renvoie le nettoyage des écouteurs. Document, fenêtre et horloge
 * injectables pour les tests.
 */
export function watchReturn(
  onReturn: () => void,
  { minHiddenMs = RETURN_MIN_HIDDEN_MS, doc = document, win = window, now = Date.now }: { minHiddenMs?: number; doc?: Doc; win?: EventTarget; now?: () => number } = {},
): () => void {
  // Page chargée dans un onglet caché : son absence compte depuis maintenant
  let hiddenAt = doc.visibilityState === "hidden" ? now() : null;
  const onVisibility = () => {
    if (doc.visibilityState === "hidden") {
      hiddenAt = now();
      return;
    }
    if (hiddenAt !== null && now() - hiddenAt >= minHiddenMs) onReturn();
    hiddenAt = null;
  };
  const onPageShow = (event: Event) => {
    if ((event as PageTransitionEvent).persisted) onReturn();
  };
  doc.addEventListener("visibilitychange", onVisibility);
  win.addEventListener("pageshow", onPageShow);
  return () => {
    doc.removeEventListener("visibilitychange", onVisibility);
    win.removeEventListener("pageshow", onPageShow);
  };
}

/**
 * Relit la page (router.refresh : nouveau rendu serveur, l'état des composants client est gardé) quand le joueur y
 * revient, pour qu'une page laissée ouverte ne montre pas un état périmé (ventes finies, expédition rentrée…).
 * `enabled` faux : rien, par exemple pendant un parcours qu'un nouveau rendu ne doit pas déranger.
 */
export function useRefreshOnReturn(enabled = true): void {
  const router = useRouter();
  useEffect(() => (enabled ? watchReturn(() => router.refresh()) : undefined), [enabled, router]);
}
