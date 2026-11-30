"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Rarity } from "@/lib/catalog/rarity";
import { pickerQuery } from "@/lib/collection/params";
import type { CollectionItem } from "@/lib/collection/view";
import { loadCollectionPage } from "@/server/actions/collection";

const DEBOUNCE_MS = 300;

/**
 * Sa propre collection page par page (rareté décroissante), pour choisir des cartes : recherche (attendue 300 ms),
 * puces de rareté, « Voir plus », nouvel essai. Une réponse arrivée après une recherche plus récente est ignorée.
 * `allowed` : raretés acceptées (les autres ne sont pas listées). Sert au choix d'une carte de vitrine (ShowcasePicker)
 * et au bac de cartes du compositeur.
 */
export function useCollectionPicker({ allowed }: { allowed?: readonly Rarity[] } = {}) {
  const [q, setQ] = useState("");
  const [rarities, setRaritiesState] = useState<Rarity[]>([]);
  const [items, setItems] = useState<CollectionItem[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const request = useRef(0);

  // Réponse d'une requête : ignorée si une recherche plus récente est partie entre-temps
  const apply = useCallback((id: number, offset: number, res: Awaited<ReturnType<typeof loadCollectionPage>> | null) => {
    if (id !== request.current) return;
    setLoading(false);
    if (!res || !res.ok) {
      setFailed(true);
      return;
    }
    setItems((current) => (offset === 0 ? res.items : [...current, ...res.items]));
    setNextOffset(res.nextOffset);
  }, []);

  const allowedKey = allowed?.join(",");
  const fetchPage = useCallback(
    (query: string, picked: readonly Rarity[], offset: number) => {
      const id = ++request.current;
      const only = allowedKey === undefined ? undefined : allowedKey.split(",").filter(Boolean);
      return loadCollectionPage({ query: pickerQuery(query, picked, only), offset }).then(
        (res) => apply(id, offset, res),
        () => apply(id, offset, null),
      );
    },
    [apply, allowedKey],
  );

  const load = (query: string, picked: readonly Rarity[], offset: number) => {
    setLoading(true);
    setFailed(false);
    return fetchPage(query, picked, offset);
  };

  // Le sélecteur n'est monté qu'une fois ouvert : on charge la première page
  useEffect(() => {
    void fetchPage("", [], 0);
  }, [fetchPage]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return {
    q,
    rarities,
    items,
    nextOffset,
    loading,
    failed,
    /** Nouvelle recherche, lancée 300 ms après la dernière frappe. */
    search: (value: string) => {
      setQ(value);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void load(value.trim(), rarities, 0), DEBOUNCE_MS);
    },
    setRarities: (next: Rarity[]) => {
      clearTimeout(timer.current);
      setRaritiesState(next);
      void load(q.trim(), next, 0);
    },
    /** Après un échec : la page qui manquait. */
    retry: () => void load(q.trim(), rarities, items.length === 0 ? 0 : (nextOffset ?? 0)),
    more: () => void load(q.trim(), rarities, nextOffset ?? 0),
  };
}
