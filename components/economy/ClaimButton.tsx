"use client";

import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useTransition, type MouseEvent } from "react";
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
import { flyZeni, holdBalance, type ZeniRelease } from "./zeni-flight";

// La scène de révélation (Motion) n'est chargée que lorsqu'une carte est gagnée
const CardReveal = dynamic(() => import("./CardReveal").then((m) => m.CardReveal), { ssr: false });

type ClaimOutcome = { ok: true; reward: RewardSummary } | { ok: false; error: EconomyActionError };

/** Position d'un élément encore affiché, sinon rien. */
const rectOf = (el: Element | null) => (el?.isConnected ? el.getBoundingClientRect() : null);

/**
 * Bouton « Réclamer » : le serveur recalcule tout, le bouton n'affiche que la réponse. Il reste
 * monté une fois la récompense reçue (`claimed`) : le rafraîchissement de la page ne coupe ni le
 * message ni la révélation des cartes gagnées. Avec `fly`, les Zeni gagnés volent du bouton
 * jusqu'au solde de l'en-tête, qui attend leur arrivée pour monter.
 */
function ClaimButton({
  claim,
  claimed,
  claimedLabel,
  label,
  fly = false,
}: {
  claim: () => Promise<ClaimOutcome>;
  claimed: boolean;
  /** Sans libellé, rien n'est affiché une fois réclamé (hors récompense tout juste reçue). */
  claimedLabel?: string;
  label?: string;
  fly?: boolean;
}) {
  const t = useTranslations("economy");
  const [pending, startTransition] = useTransition();
  const [reward, setReward] = useState<RewardSummary | null>(null);
  const [reveal, setReveal] = useState<OpenedCardView[] | null>(null);
  const [error, setError] = useState<EconomyActionError | "unexpected" | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  // Vol remis à la fermeture de la révélation des cartes (sinon les pièces passeraient sous la fenêtre)
  const afterReveal = useRef<{ from: DOMRect; zeni: number; release: ZeniRelease } | null>(null);
  // Démonté avant la fin de la révélation : le solde n'attend plus
  useEffect(() => () => afterReveal.current?.release(0), []);

  const run = (e: MouseEvent<HTMLButtonElement>) => {
    const button = e.currentTarget;
    const origin = button.getBoundingClientRect();
    // Le solde de l'en-tête attend dès le clic : le refresh() de l'action le met à jour avant le vol
    const release = fly ? holdBalance() : null;
    startTransition(async () => {
      setError(null);
      try {
        const res = await claim();
        if (res.ok) {
          setReward(res.reward);
          const { zeni, cards } = res.reward;
          if (release && zeni > 0) {
            // Bouton re-mesuré s'il est encore là (page défilée pendant l'attente)
            if (cards.length > 0) afterReveal.current = { from: origin, zeni, release };
            else flyZeni(rectOf(button) ?? origin, zeni, release);
          } else release?.();
          if (cards.length > 0) setReveal(cards);
        } else {
          release?.();
          setError(res.error);
        }
      } catch {
        release?.();
        setError("unexpected");
      }
    });
  };

  const closeReveal = () => {
    setReveal(null);
    const flight = afterReveal.current;
    afterReveal.current = null;
    if (flight) flyZeni(rectOf(status.current) ?? flight.from, flight.zeni, flight.release);
  };

  return (
    <>
      {reward ? (
        <p ref={status} className="flex items-center gap-1.5 text-sm font-bold text-kin" role="status">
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
      {reveal && <CardReveal cards={reveal} onClose={closeReveal} />}
    </>
  );
}

export function ClaimMissionButton({ missionId, claimed }: { missionId: string; claimed: boolean }) {
  const t = useTranslations("economy.missions");
  return <ClaimButton fly claim={() => claimMissionAction({ missionId })} claimed={claimed} claimedLabel={t("claimed")} />;
}

/**
 * Sur /missions sans onglet choisi, la page ouvre la récompense du jour tant qu'elle n'est pas prise, puis les
 * missions : l'onglet est inscrit dans l'adresse avant de réclamer, pour que le rafraîchissement qui suit garde le
 * panneau (message « 済 », compte à rebours) au lieu de basculer sur les missions.
 */
function keepDailyTab() {
  const url = new URL(window.location.href);
  if (url.searchParams.has("vue")) return;
  url.searchParams.set("vue", "quotidien");
  window.history.replaceState(null, "", url);
}

/** Récompense quotidienne : une fois prise, « Réclamée » jusqu'à minuit (heure du jeu). */
export function ClaimDailyButton({ claimed, label }: { claimed: boolean; label?: string }) {
  const t = useTranslations("economy.missions");
  const claim = () => {
    keepDailyTab();
    return claimDailyAction();
  };
  return <ClaimButton fly claim={claim} claimed={claimed} claimedLabel={t("claimed")} label={label} />;
}

/** « Tout réclamer (3) » : reste monté après le versement pour garder le message et la révélation. */
export function ClaimAllMissionsButton({ count }: { count: number }) {
  const t = useTranslations("economy.missions");
  return <ClaimButton fly claim={() => claimAllMissionsAction()} claimed={count < 2} label={t("claimAll", { count })} />;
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
