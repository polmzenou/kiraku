"use client";

import { useTranslations } from "next-intl";
import { isBotName } from "@/lib/battle/bot-names";
import type { PlayerView } from "@/lib/battle/view";

/**
 * Nom affiché d'un joueur : son pseudo, « Bot · Tengu » pour un bot, le titre du point pour un adversaire du mode
 * histoire (déjà écrit par l'admin), un tiret pour une place encore libre.
 */
export function usePlayerName() {
  const t = useTranslations("battle");
  return (p: PlayerView | null) =>
    !p ? "—" : "bot" in p ? (isBotName(p.bot) ? t("board.bot", { name: t(`bots.${p.bot}`) }) : p.bot) : p.username;
}
