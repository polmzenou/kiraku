"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition, type FormEvent } from "react";
import { Link } from "@/i18n/navigation";
import { assignSponsorAction, currentSponsorAction } from "@/server/actions/admin-referral";
import { Button } from "../../ui/Button";
import { inputClass } from "../../ui/Field";
import { FormMessage } from "../fields";

const DEBOUNCE_MS = 300;

type Current = { found: false } | { found: true; sponsor: string | null };

/**
 * Parrain attribué par l'équipe (ADMIN et DEV) : le filleul (pseudo), le nouveau parrain (pseudo ou code) et un motif.
 * Le parrain actuel du filleul s'affiche pendant la saisie, avant de le remplacer. Le serveur revérifie tout sous verrou.
 */
export function AssignSponsorForm() {
  const t = useTranslations("admin.referralV2.assign");
  const [referee, setReferee] = useState("");
  const [sponsor, setSponsor] = useState("");
  const [reason, setReason] = useState("");
  const [current, setCurrent] = useState<Current | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const request = useRef(0);
  const refereeId = useId();
  const sponsorId = useId();
  const reasonId = useId();

  useEffect(() => () => clearTimeout(timer.current), []);

  const lookup = (name: string) => {
    clearTimeout(timer.current);
    if (!name.trim()) return setCurrent(null);
    timer.current = setTimeout(() => {
      const id = ++request.current;
      void currentSponsorAction({ referee: name.trim() }).then((res) => {
        if (id !== request.current) return;
        setCurrent(res.ok ? (res.found ? { found: true, sponsor: res.sponsor } : { found: false }) : null);
      });
    }, DEBOUNCE_MS);
  };

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMessage(null);
    setLink(null);
    startTransition(async () => {
      const res = await assignSponsorAction({ referee: referee.trim(), sponsor: sponsor.trim(), reason: reason.trim() });
      if (!res.ok) return setMessage({ tone: "error", text: t(`errors.${res.error}`) });
      setMessage({ tone: "ok", text: t(res.created ? "created" : "moved") });
      setLink(`/admin/parrainage/suivi/${res.referralId}`);
      setReferee("");
      setSponsor("");
      setReason("");
      setCurrent(null);
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={refereeId} className="text-sm font-bold">
            {t("referee")}
          </label>
          <input
            id={refereeId}
            value={referee}
            maxLength={40}
            autoComplete="off"
            required
            aria-describedby={current ? `${refereeId}-current` : undefined}
            onChange={(e) => {
              setReferee(e.currentTarget.value);
              lookup(e.currentTarget.value);
            }}
            className={inputClass}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={sponsorId} className="text-sm font-bold">
            {t("sponsor")}
          </label>
          <input
            id={sponsorId}
            value={sponsor}
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            required
            onChange={(e) => setSponsor(e.currentTarget.value)}
            className={inputClass}
          />
        </div>
      </div>
      {current && (
        <p id={`${refereeId}-current`} aria-live="polite" className={`text-xs ${current.found && current.sponsor ? "text-kin" : "text-text-muted"}`}>
          {!current.found ? t("unknown") : current.sponsor ? t("current", { name: current.sponsor }) : t("none")}
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={reasonId} className="text-sm font-bold">
          {t("reason")}
        </label>
        <input id={reasonId} value={reason} maxLength={300} required onChange={(e) => setReason(e.currentTarget.value)} className={inputClass} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {t("submit")}
        </Button>
        <FormMessage message={message} />
        {link && (
          <Link href={link} className="text-sm font-bold text-link underline-offset-4 hover:underline">
            {t("open")}
          </Link>
        )}
      </div>
    </form>
  );
}
