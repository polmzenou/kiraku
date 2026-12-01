import { filterContext } from "@/lib/boosters/pool-filter";

// Décor de saison du site (bonnet de Noël sur le sceau du logo) : calculé à chaque requête par la mise en page, posé
// sur <html data-season>. Réglage decor.christmasHat : auto = tout le mois de décembre dans le fuseau du jeu.

export type DecorSeason = "noel";
export type ChristmasHatSetting = "auto" | "on" | "off";

/** Saison du décor à l'instant `now`, ou null hors saison. */
export function decorSeason(now: Date, timeZone: string, hat: ChristmasHatSetting): DecorSeason | null {
  if (hat === "off") return null;
  if (hat === "on") return "noel";
  return filterContext(now, timeZone).month === 12 ? "noel" : null;
}
