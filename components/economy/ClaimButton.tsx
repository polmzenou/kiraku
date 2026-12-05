"use client";

import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useState, useTransition } from "react";
import type { OpenedCardView } from "@/lib/boosters/view";
import { claimAllAchievementsAction } from "@/server/actions/achievements";
import {
  claimAllMissionsAction,
  claimDailyAction,
  claimMissionAction,
  claimReferralAction,
  claimReferralMilestoneAction,
  type EconomyActionError,
  type RewardSummary,
} from "@/server/actions/economy";
import { Button } from "../ui/Button";
import { RewardText } from "./RewardText";

// La scène de révélation (Motion) n'est chargée que lorsqu'une carte est gagnée
const CardReveal = dynamic(() => import("./CardReveal").then((m) => m.CardReveal), { ssr: false });

type ClaimOutcome = { ok: true; reward: RewardSummary } | { ok: false; error: EconomyActionError };

/**
 * Bouton « Réclamer » : le serveur recalcule tout, le bouton n'affiche que la réponse. Il reste
 * monté une fois la récompense reçue (`claimed`) : le rafraîchissement de la page ne coupe ni le
 * message ni la révélation des cartes gagnées.
 */
function ClaimButton({
  claim,
  claimed,
  claimedLabel,
  label,
}: {
  claim: () => Promise<ClaimOutcome>;
  claimed: boolean;
  /** Sans libellé, rien n'est affiché une fois réclamé (hors récompense tout juste reçue). */
  claimedLabel?: string;
  label?: string;
}) {
  const t = useTranslations("economy");
  const [pending, startTransition] = useTransition();
  const [reward, setReward] = useState<RewardSummary | null>(null);
  const [reveal, setReveal] = useState<OpenedCardView[] | null>(null);
  const [error, setError] = useState<EconomyActionError | "unexpected" | null>(null);

  const run = () =>
    startTransition(async () => {
      setError(null);
      try {
        const res = await claim();
        if (res.ok) {
          setReward(res.reward);
          if (res.reward.cards.length > 0) setReveal(res.reward.cards);
        } else {
          setError(res.error);
        }
      } catch {
        setError("unexpected");
      }
    });

  return (
    <>
      {reward ? (
        <p className="flex items-center gap-1.5 text-sm font-bold text-kin" role="status">
          <span aria-hidden="true" lang="ja" className="font-seal">
            済
          </span>
          <RewardText reward={reward} />
        </p>
      ) : claimed ? (
        claimedLabel && <p className="flex items-center gap-1.5 text-sm font-bold text-text-muted">
          <span aria-hidden="true" lang="ja" className="font-seal text-shu">
            済
          </span>
          {claimedLabel}
        </p>
      ) : (
        <div className="flex flex-col items-stretch gap-1 sm:items-end">
          <Button type="button" variant="primary" onClick={run} disabled={pending} className="min-w-32">
            {pending ? t("claiming") : (label ?? t("claim"))}
          </Button>
          {error && (
            <p className="text-sm text-shu" role="alert">
              {t(`errors.${error}`)}
            </p>
          )}
        </div>
      )}
      {reveal && <CardReveal cards={reveal} onClose={() => setReveal(null)} />}
    </>
  );
}

export function ClaimMissionButton({ missionId, claimed }: { missionId: string; claimed: boolean }) {
  const t = useTranslations("economy.missions");
  return <ClaimButton claim={() => claimMissionAction({ missionId })} claimed={claimed} claimedLabel={t("claimed")} />;
}

/** Récompense quotidienne : une fois prise, « Réclamée » jusqu'à minuit (heure du jeu). */
export function ClaimDailyButton({ claimed, label }: { claimed: boolean; label?: string }) {
  const t = useTranslations("economy.missions");
  return <ClaimButton claim={() => claimDailyAction()} claimed={claimed} claimedLabel={t("claimed")} label={label} />;
}

/** « Tout réclamer (3) » : reste monté après le versement pour garder le message et la révélation. */
export function ClaimAllMissionsButton({ count }: { count: number }) {
  const t = useTranslations("economy.missions");
  return <ClaimButton claim={() => claimAllMissionsAction()} claimed={count < 2} label={t("claimAll", { count })} />;
}

export function ClaimReferralButton({ referralId, claimed }: { referralId: string; claimed: boolean }) {
  const t = useTranslations("economy.referral");
  return <ClaimButton claim={() => claimReferralAction({ referralId })} claimed={claimed} claimedLabel={t("claimed")} />;
}

/** Palier de parrainage atteint. Une fois réclamé, n'affiche plus que la récompense tout juste reçue. */
export function ClaimMilestoneButton({ referrals, claimed, label }: { referrals: number; claimed: boolean; label: string }) {
  return <ClaimButton claim={() => claimReferralMilestoneAction({ referrals })} claimed={claimed} label={label} />;
}

/** « Tout réclamer (5) » des succès : reste monté après le versement pour garder le message. */
export function ClaimAllAchievementsButton({ count }: { count: number }) {
  const t = useTranslations("achievements.grid");
  return <ClaimButton claim={() => claimAllAchievementsAction()} claimed={count < 2} label={t("claimAll", { count })} />;
}
