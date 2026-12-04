"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Link } from "@/i18n/navigation";
import { MAX_PRINTING, MAX_SERIAL } from "@/lib/admin/users";
import { GUARANTEE_GRANT_MAX } from "@/lib/boosters/guaranteed";
import { specialGrantSchema } from "@/lib/boosters/special";
import { grantSpecialBoosterAction, revokeSpecialBoosterAction, type GrantSpecialResult } from "@/server/actions/admin-special";
import { Button } from "../ui/Button";
import { NoteField } from "../ui/NoteField";
import type { GuaranteedOption } from "./GuaranteedGrantForm";
import { FormMessage, NumberField, SelectField, TextField, Toggle } from "./fields";

/** Erreurs expliquées au formulaire ; les autres (rares) tombent sur « unexpected ». */
const ERRORS = ["FORBIDDEN", "INVALID", "RATE_LIMITED", "NO_USER", "NOT_FOUND", "NOT_GUARANTEED", "EMPTY_RARITY", "HERITAGE_CAP", "SERIAL_UNAVAILABLE"] as const;
const errorKey = (code: string) => ((ERRORS as readonly string[]).includes(code) ? (code as (typeof ERRORS)[number]) : "unexpected");

/**
 * Donner un booster prestige / gravé : tirage du booster garanti de la rareté choisie, dont la dernière carte sort avec
 * le prestige et la gravure réglés ici. Le numéro gravé est unique par carte : la carte est tirée parmi celles où il est
 * encore libre.
 */
export function SpecialGrantForm({ options, heritageMax, currentPrinting }: { options: GuaranteedOption[]; heritageMax: number; currentPrinting: number }) {
  const t = useTranslations("admin.special");
  const first = options.find((o) => o.available) ?? options[0];
  const [slug, setSlug] = useState(first?.slug ?? "");
  const [username, setUsername] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [heritage, setHeritage] = useState(Math.min(1, heritageMax));
  const [engraved, setEngraved] = useState(false);
  const [printing, setPrinting] = useState(currentPrinting);
  const [random, setRandom] = useState(true);
  const [serial, setSerial] = useState(1);
  const [reason, setReason] = useState(t("reasonDefault"));
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<GrantSpecialResult | "unexpected" | null>(null);
  const option = options.find((o) => o.slug === slug);
  const input = { slug, username, quantity, heritage, engraving: engraved ? { printing, serial: random ? null : serial } : null, reason, message };
  const valid = option?.available === true && heritage <= heritageMax && specialGrantSchema.safeParse(input).success;

  const text =
    result === "unexpected"
      ? t("errors.unexpected")
      : result?.ok
        ? t("done", { count: result.quantity, username: result.username, booster: option?.label ?? "" })
        : result
          ? t(`errors.${errorKey(result.error)}`)
          : "";

  return (
    <form
      id="special"
      aria-labelledby="special-titre"
      className="flex scroll-mt-24 flex-col gap-4 lacquer rounded-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid || pending) return;
        setResult(null);
        startTransition(async () => {
          try {
            const res = await grantSpecialBoosterAction(input);
            setResult(res);
            if (res.ok) {
              setUsername("");
              setMessage("");
            }
          } catch {
            setResult("unexpected");
          }
        });
      }}
    >
      <div className="flex flex-col gap-1">
        <h3 id="special-titre" className="flex items-center gap-2 font-title text-lg font-bold">
          <span aria-hidden="true" lang="ja" className="font-seal text-kin">
            刻
          </span>
          {t("grantTitle")}
        </h3>
        <p className="max-w-prose text-sm text-text-muted">{t("intro")}</p>
      </div>
      <fieldset disabled={pending} className="grid min-w-0 gap-4 md:grid-cols-2">
        <SelectField
          label={t("rarity")}
          value={slug}
          onChange={setSlug}
          options={options.map((o) => ({ value: o.slug, label: o.available ? o.label : `${o.label} · ${t("unavailable")}` }))}
        />
        <TextField label={t("username")} value={username} onChange={setUsername} maxLength={32} />
        <NumberField label={t("quantity")} min={1} max={GUARANTEE_GRANT_MAX} value={quantity} onChange={setQuantity} />
        <NumberField label={t("heritage")} min={0} max={heritageMax} value={heritage} onChange={setHeritage} hint={t("heritageHint", { max: heritageMax })} />
        <div className="flex flex-col gap-3 md:col-span-2">
          <Toggle label={t("engraved")} checked={engraved} onChange={setEngraved} />
          {engraved && (
            <div className="grid gap-4 border-t border-border pt-3 md:grid-cols-2">
              <NumberField label={t("printing")} min={1} max={MAX_PRINTING} value={printing} onChange={setPrinting} hint={t("printingHint", { current: currentPrinting })} />
              <div className="flex flex-col gap-3">
                <Toggle label={t("randomSerial")} checked={random} onChange={setRandom} />
                {!random && <NumberField label={t("serial")} min={1} max={MAX_SERIAL} value={serial} onChange={setSerial} hint={t("serialHint")} />}
              </div>
            </div>
          )}
        </div>
        <TextField label={t("reason")} value={reason} onChange={setReason} maxLength={300} />
        <div className="md:col-span-2">
          <NoteField label={t("message")} placeholder={t("messagePlaceholder")} value={message} onChange={setMessage} />
        </div>
      </fieldset>
      {heritage === 0 && !engraved && <p className="text-sm text-text-muted">{t("needOne")}</p>}
      <FormMessage message={result ? { tone: result !== "unexpected" && result.ok ? "ok" : "error", text } : null} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={!valid || pending}>
          {pending ? t("sending") : t("submit", { count: quantity })}
        </Button>
        {result !== null && result !== "unexpected" && result.ok && (
          <Link href={`/admin/utilisateurs?q=${encodeURIComponent(result.username)}`} className="text-sm text-link underline underline-offset-4">
            {t("seePlayer")}
          </Link>
        )}
      </div>
    </form>
  );
}

/** « Retirer » un booster prestige / gravé pas encore ouvert, après confirmation. */
export function RevokeSpecialButton({ id, label }: { id: string; label: string }) {
  const t = useTranslations("admin.special");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(false);
  return (
    <span className="flex items-center gap-2">
      <Button
        size="sm"
        disabled={pending}
        aria-label={t("revokeLabel", { booster: label })}
        onClick={() => {
          if (!window.confirm(t("revokeConfirm", { booster: label }))) return;
          setError(false);
          startTransition(async () => {
            const res = await revokeSpecialBoosterAction({ id, reason: t("revokeReason") }).catch(() => ({ ok: false as const }));
            if (!res.ok) setError(true);
          });
        }}
      >
        {t("revoke")}
      </Button>
      {error && (
        <span role="alert" className="text-xs text-shu">
          {t("revokeFailed")}
        </span>
      )}
    </span>
  );
}
