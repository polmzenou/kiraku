"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ShowcaseCard } from "@/lib/collection/view";
import { DRAFT_DELAY_MS, DRAFT_PREFIX, draftKey, parseDraft, serializeDraft, staleDraftKeys, type Draft } from "@/lib/showcase/free/draft";
import { compositionKey, type Composition } from "@/lib/showcase/free/model";

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Brouillon de cette vitrine à proposer : lisible, récent, et différent de ce que le serveur a (sinon effacé). */
function readPending(key: string, serverKey: string): Draft | null {
  try {
    const found = parseDraft(storage()?.getItem(key) ?? null, Date.now());
    if (found && compositionKey(found.composition) === serverKey) {
      storage()?.removeItem(key);
      return null;
    }
    return found;
  } catch {
    return null;
  }
}

/** Brouillons expirés ou illisibles de toutes les vitrines : effacés à l'ouverture du compositeur. */
function purge(now: number) {
  const store = storage();
  if (!store) return;
  try {
    const entries: [string, string | null][] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key?.startsWith(DRAFT_PREFIX)) entries.push([key, store.getItem(key)]);
    }
    for (const key of staleDraftKeys(entries, now)) store.removeItem(key);
  } catch {
    // Stockage indisponible : rien à purger
  }
}

/**
 * Brouillon du compositeur dans le navigateur (lib/showcase/free/draft.ts). À l'ouverture : purge des brouillons de
 * plus de 14 jours, puis celui de cette vitrine est proposé s'il diffère de ce que le serveur a (`pending`). Ensuite,
 * écrit environ une seconde après chaque changement tant qu'il reste des changements non enregistrés, effacé sinon.
 * Rien n'est écrit tant qu'un brouillon attend la réponse du joueur. Toujours en try/catch : navigation privée,
 * stockage plein ou bloqué, le compositeur marche sans.
 */
export function useDraft({
  showcaseId,
  composition,
  version,
  views,
  dirty,
  serverKey,
}: {
  showcaseId: string;
  composition: Composition;
  version: number;
  views: ReadonlyMap<string, ShowcaseCard>;
  dirty: boolean;
  /** Empreinte de la composition du serveur à l'ouverture (compositionKey). */
  serverKey: string;
}) {
  const key = draftKey(showcaseId);
  // Ouverture (le compositeur n'est rendu que dans le navigateur) : brouillon proposé s'il diffère de la vitrine
  // enregistrée, puis purge des brouillons expirés de toutes les vitrines
  const [pending, setPending] = useState<Draft | null>(() => readPending(key, serverKey));
  const timer = useRef(0);
  useEffect(() => purge(Date.now()), []);

  const clear = useCallback(() => {
    window.clearTimeout(timer.current);
    try {
      storage()?.removeItem(key);
    } catch {
      // Stockage indisponible
    }
  }, [key]);

  // Écriture différée après chaque changement ; effacé quand tout est enregistré
  useEffect(() => {
    if (pending) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      try {
        const store = storage();
        if (!store) return;
        if (dirty) store.setItem(key, serializeDraft(composition, version, views, Date.now()));
        else store.removeItem(key);
      } catch {
        // Stockage plein ou bloqué : le brouillon est perdu, pas le compositeur
      }
    }, DRAFT_DELAY_MS);
    return () => window.clearTimeout(timer.current);
  }, [pending, dirty, composition, version, views, key]);

  return {
    /** Brouillon à proposer (null : aucun, ou déjà tranché). */
    pending,
    /** Le joueur a répondu : reprendre (le compositeur charge `pending`) ou ignorer (effacé). */
    resolve: (keep: boolean) => {
      if (!keep) clear();
      setPending(null);
    },
    /** Enregistré, ou abandonné : plus de brouillon. */
    clear,
  };
}
