"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { releaseCopyAction } from "@/server/actions/prestige";
import { Button } from "../ui/Button";

/**
 * « Libérer (1 sceau) » sur la ligne d'une carte Prestige dormante de la fiche : une première pression explique ce que
 * change la libération et ce qu'il restera de sceaux, la seconde confirme. Le serveur relit l'exemplaire et les
 * sceaux sous le verrou du joueur ; réussie, la fiche rafraîchie affiche l'étiquette « Libérée ».
 */
export function ReleaseCopyButton({ userCardId, seals }: { userCardId: string; seals: number }) {
  const t = useTranslations("prestige.copies");
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const release = () =>
    startTransition(async () => {
      // Coupure réseau ou erreur relancée par l'action : un message, et la fiche relue (la libération a pu passer)
      const res = await releaseCopyAction({ userCardId }).catch(() => null);
      setConfirming(false);
      if (!res) {
        setError(t("errors.UNAVAILABLE"));
        router.refresh();
        return;
      }
      if (!res.ok) setError(t(`errors.${res.error}`));
    });

  if (!confirming) {
    return (
      <div className="flex flex-col gap-1">
        <Button
          type="button"
          size="sm"
          className="self-start"
          onClick={() => {
            setConfirming(true);
            setError(null);
          }}
          disabled={pending}
        >
          {t("release")}
        </Button>
        {error && (
          <p role="alert" className="text-sm text-shu">
            {error}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm">{t("releaseIntro")}</p>
      <p className="text-sm text-text-muted">{t("releaseAfter", { after: Math.max(0, seals - 1) })}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" size="sm" onClick={() => setConfirming(false)} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button type="button" size="sm" variant="primary" onClick={release} disabled={pending}>
          {pending ? t("pending") : t("confirm")}
        </Button>
      </div>
    </div>
  );
}
