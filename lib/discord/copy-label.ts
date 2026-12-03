import type { FudaCopy } from "@/components/fuda/Fuda";
import { isEngraved } from "@/lib/collection/copies";

// Exemplaire spécial annoncé sur Discord (les messages du salon sont en français, comme le reste de lib/discord).

/**
 * « Carte Prestige, niveau 3 », « Gravée 初摺 n° 17 / 25 » ou « Gravée 初摺 n° 17 / 25 · niveau 3 » (une gravée qui a un
 * niveau reste une gravée) ; null pour un exemplaire ordinaire.
 */
export function copyLabel(copy: FudaCopy | null | undefined): string | null {
  if (!copy) return null;
  const parts: string[] = [];
  if (isEngraved(copy)) {
    const seal = copy.seal ? `${copy.seal} ` : "";
    parts.push(`Gravée ${seal}n° ${copy.serial}${copy.size != null ? ` / ${copy.size}` : ""}`);
    if (copy.heritage > 0) parts.push(`niveau ${copy.heritage}`);
  } else if (copy.heritage > 0) parts.push(`Carte Prestige, niveau ${copy.heritage}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}
