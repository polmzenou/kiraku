"use client";

import { useTranslations } from "next-intl";
import type { StoryRewardView } from "@/lib/story/view";
import { ZeniCoin } from "../layout/ZeniCoin";

/** Récompense d'un point ou d'un monde : Zeni, boosters, lot. */
export function RewardLine({ reward, className = "" }: { reward: StoryRewardView; className?: string }) {
  const t = useTranslations("story.reward");
  const parts = [
    reward.zeni > 0 && (
      <span key="z" className="inline-flex items-center gap-1 tabular-nums">
        <ZeniCoin size={14} />
        {t("zeni", { amount: reward.zeni })}
      </span>
    ),
    reward.boosters > 0 && (
      <span key="b">{reward.boosterName ? t("boosters", { count: reward.boosters, name: reward.boosterName }) : t("boostersPlain", { count: reward.boosters })}</span>
    ),
    reward.lot && <span key="l">{t("lot", { name: reward.lot })}</span>,
  ].filter(Boolean);
  if (parts.length === 0) return <p className={`text-xs text-text-muted ${className}`}>{t("none")}</p>;
  return <p className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-bold text-kin ${className}`}>{parts}</p>;
}
