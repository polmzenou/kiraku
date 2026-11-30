"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { removeShowcaseTextAction } from "@/server/actions/admin-showcases";
import { Button } from "../ui/Button";

/**
 * Retrait d'une étiquette par l'équipe, irréversible : un premier appui demande confirmation. La page se rafraîchit
 * après le retrait (l'action la relit).
 */
export function ShowcaseTextActions({ ornamentId, text }: { ornamentId: string; text: string }) {
  const t = useTranslations("admin.showcaseTexts");
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const remove = () =>
    startTransition(async () => {
      try {
        const res = await removeShowcaseTextAction({ ornamentId, text });
        setConfirming(false);
        setMessage(res.ok ? { ok: true, text: t("removed", { count: res.entries }) } : { ok: false, text: t(`errors.${res.error}`) });
      } catch {
        setMessage({ ok: false, text: t("errors.unexpected") });
      }
    });

  return (
    <div className="flex flex-col gap-2 sm:items-end">
      {confirming ? (
        <div className="flex flex-wrap gap-2 sm:justify-end" role="group" aria-label={t("confirmLabel", { text })}>
          <Button type="button" onClick={() => setConfirming(false)} disabled={pending}>
            {t("cancel")}
          </Button>
          <Button type="button" variant="primary" onClick={remove} disabled={pending}>
            {t("confirm")}
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="danger"
          onClick={() => {
            setMessage(null);
            setConfirming(true);
          }}
          aria-label={t("removeLabel", { text })}
        >
          {t("remove")}
        </Button>
      )}
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-text-muted" : "text-shu"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
