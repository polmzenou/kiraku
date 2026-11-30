"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { styleNameKey } from "@/components/showcase/composer/ornament-keys";
import { numberBounds, type NumberSettingKey } from "@/lib/settings/form";
import {
  blockedWordsFromText,
  blockedWordsToText,
  changedShowcaseFreeKeys,
  showcaseFreeSettingsSchema,
  type ShowcaseFreeSettingKey,
  type ShowcaseFreeSettings,
} from "@/lib/settings/showcase-free-form";
import { FREE_FORMATS, type FreeFormat } from "@/lib/showcase/free/formats";
import { defaultOrnamentStatus, ORNAMENT_KINDS, ORNAMENT_STATUSES, stylesOf, type OrnamentStatus, type OrnamentStyle } from "@/lib/showcase/free/ornaments";
import { blockedWordsSchema } from "@/lib/showcase/free/settings";
import { blockedWordHit } from "@/lib/showcase/free/text";
import { updateShowcaseFreeSettings } from "@/server/actions/admin-settings";
import { textareaClass } from "../ui/Field";
import { Field, inputClass, NumberField, SelectField, Toggle } from "./fields";
import { SettingsSaveBar, useSettingsDraft } from "./SettingsSaveBar";

const LABEL_KEY = {
  "showcase.free.enabled": "enabled",
  "showcase.free.formats": "formats",
  "showcase.free.maxCards": "maxCards",
  "showcase.free.fullAt": "fullAt",
  "showcase.free.maxOrnaments": "maxOrnaments",
  "showcase.free.text.enabled": "textEnabled",
  "showcase.free.text.maxLength": "textMaxLength",
  "showcase.free.text.registeredOnly": "registeredOnly",
  "showcase.free.blockedWords": "blockedWords",
  "showcase.free.ornaments": "ornaments",
} as const satisfies Record<ShowcaseFreeSettingKey, string>;

type FreeNumberKey = Extract<ShowcaseFreeSettingKey, NumberSettingKey>;

/**
 * Mots bloqués, un par ligne. La zone garde ce qui est tapé (lignes vides comprises) ; le brouillon reçoit la liste
 * nettoyée. Une valeur changée ailleurs (page rafraîchie après un enregistrement) remplace le texte.
 */
function BlockedWordsField({ value, onChange, label, hint }: { value: string[]; onChange: (v: string[]) => void; label: string; hint: string }) {
  const [text, setText] = useState(() => blockedWordsToText(value));
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    if (JSON.stringify(blockedWordsFromText(text)) !== JSON.stringify(value)) setText(blockedWordsToText(value));
  }
  const invalid = !blockedWordsSchema.safeParse(value).success;
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <textarea
          id={id}
          value={text}
          rows={6}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-invalid={invalid || undefined}
          onChange={(e) => {
            setText(e.target.value);
            onChange(blockedWordsFromText(e.target.value));
          }}
          className={textareaClass}
        />
      )}
    </Field>
  );
}

/** Essai d'une étiquette contre la liste en cours (brouillon), avec la même normalisation que le serveur. */
function BlockedWordsTry({ words }: { words: string[] }) {
  const t = useTranslations("admin.showcases.free");
  const [sample, setSample] = useState("");
  const hit = sample.trim() ? blockedWordHit(sample, words) : null;
  return (
    <div className="flex flex-col gap-1">
      <Field label={t("tryLabel")}>
        {(id) => <input id={id} value={sample} maxLength={64} onChange={(e) => setSample(e.target.value)} className={inputClass} />}
      </Field>
      {sample.trim() && (
        <p role="status" className={`text-sm font-bold ${hit ? "text-shu" : "text-hisui"}`}>
          {hit ? t("tryBlocked", { word: hit }) : t("tryAllowed")}
        </p>
      )}
    </div>
  );
}

/**
 * Vitrine libre : interrupteur, formats de la toile, plafonds de cartes et d'ornements, vitrine « pleine »,
 * étiquettes de texte (ouvertes, longueur, comptes inscrits, mots bloqués) et statut de chaque style d'ornement,
 * comme les thèmes. Un style dont les images manquent (`ready: false` dans le registre) ne peut pas être rendu
 * disponible : seuls « bientôt » et « masqué » sont proposés, et le serveur le garde « bientôt ».
 */
export function ShowcaseFreeForm({ initial, usage }: { initial: ShowcaseFreeSettings; usage: Record<string, number> }) {
  const t = useTranslations("admin.showcases.free");
  const tFormats = useTranslations("showcase.formats");
  const tOrnaments = useTranslations("showcase.composer.ornaments");
  const formatsLabel = useId();
  const { draft, base, setDraft, saved } = useSettingsDraft(initial);
  const valid = showcaseFreeSettingsSchema.safeParse(draft).success;
  const changed = valid ? changedShowcaseFreeKeys(base, draft) : [];
  const label = (k: ShowcaseFreeSettingKey) => t(`keys.${LABEL_KEY[k]}`);
  const formats = draft["showcase.free.formats"];
  const statuses = draft["showcase.free.ornaments"];
  const fullTooHigh = draft["showcase.free.fullAt"] > draft["showcase.free.maxCards"];

  const set = <K extends ShowcaseFreeSettingKey>(key: K, value: ShowcaseFreeSettings[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const num = (key: FreeNumberKey) => {
    const [min, max] = numberBounds(key);
    return <NumberField key={key} label={label(key)} hint={t(`hints.${LABEL_KEY[key]}`)} value={draft[key]} min={min} max={max} onChange={(v) => set(key, v)} />;
  };

  const toggleFormat = (format: FreeFormat, on: boolean) => set("showcase.free.formats", FREE_FORMATS.filter((f) => (f === format ? on : formats.includes(f))));

  // Statut affiché : celui du réglage (un style jamais réglé prend son défaut) ; jamais « disponible » sans ses images
  const statusOf = (style: OrnamentStyle): OrnamentStatus => {
    const status = statuses[style.id] ?? defaultOrnamentStatus(style);
    return status === "AVAILABLE" && !style.ready ? "SOON" : status;
  };
  const setStatus = (id: string, status: OrnamentStatus) => setDraft((d) => ({ ...d, "showcase.free.ornaments": { ...d["showcase.free.ornaments"], [id]: status } }));

  return (
    <form className="flex flex-col gap-6" onSubmit={(e) => e.preventDefault()}>
      <fieldset className="flex max-w-2xl min-w-0 flex-col gap-4 lacquer rounded-card p-4">
        <legend className="px-1 font-title text-lg font-bold">{t("openSection")}</legend>
        <Toggle label={label("showcase.free.enabled")} checked={draft["showcase.free.enabled"]} onChange={(v) => set("showcase.free.enabled", v)} />
        <p className="-mt-2 text-xs text-text-muted">{t("hints.enabled")}</p>
        <div role="group" aria-labelledby={formatsLabel} className="flex flex-col gap-1">
          <p id={formatsLabel} className="text-sm">
            {label("showcase.free.formats")}
          </p>
          {FREE_FORMATS.map((format) => (
            <label key={format} className="flex min-h-11 items-center gap-3">
              <input type="checkbox" className="choice" checked={formats.includes(format)} onChange={(e) => toggleFormat(format, e.target.checked)} />
              <span>{tFormats(`${format}.name`)}</span>
            </label>
          ))}
          <p className={`text-xs ${formats.length === 0 ? "font-bold text-shu" : "text-text-muted"}`} role={formats.length === 0 ? "alert" : undefined}>
            {formats.length === 0 ? t("formatsEmpty") : t("hints.formats")}
          </p>
        </div>
      </fieldset>

      <fieldset className="flex max-w-2xl min-w-0 flex-col gap-4 lacquer rounded-card p-4">
        <legend className="px-1 font-title text-lg font-bold">{t("limitsSection")}</legend>
        {num("showcase.free.maxCards")}
        {num("showcase.free.fullAt")}
        {fullTooHigh && (
          <p role="alert" className="-mt-2 text-sm font-bold text-shu">
            {t("fullTooHigh")}
          </p>
        )}
        {num("showcase.free.maxOrnaments")}
      </fieldset>

      <fieldset className="flex max-w-2xl min-w-0 flex-col gap-4 lacquer rounded-card p-4">
        <legend className="px-1 font-title text-lg font-bold">{t("textSection")}</legend>
        <Toggle label={label("showcase.free.text.enabled")} checked={draft["showcase.free.text.enabled"]} onChange={(v) => set("showcase.free.text.enabled", v)} />
        <p className="-mt-2 text-xs text-text-muted">{t("hints.textEnabled")}</p>
        {num("showcase.free.text.maxLength")}
        <Toggle
          label={label("showcase.free.text.registeredOnly")}
          checked={draft["showcase.free.text.registeredOnly"]}
          onChange={(v) => set("showcase.free.text.registeredOnly", v)}
        />
        <p className="-mt-2 text-xs text-text-muted">{t("hints.registeredOnly")}</p>
        <BlockedWordsField
          label={label("showcase.free.blockedWords")}
          hint={t("hints.blockedWords", { count: draft["showcase.free.blockedWords"].length })}
          value={draft["showcase.free.blockedWords"]}
          onChange={(v) => set("showcase.free.blockedWords", v)}
        />
        <BlockedWordsTry words={draft["showcase.free.blockedWords"]} />
      </fieldset>

      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="font-title text-lg font-bold">{t("ornamentsSection")}</h3>
          <p className="max-w-prose text-sm text-text-muted">{t("ornamentsHint")}</p>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {ORNAMENT_KINDS.map((kind) => (
            <fieldset key={kind} className="flex min-w-0 flex-col gap-3 lacquer rounded-card p-4">
              <legend className="px-1 font-title text-base font-bold">{tOrnaments(`kinds.${kind}`)}</legend>
              {stylesOf(kind).map((style) => (
                <SelectField
                  key={style.id}
                  label={tOrnaments(styleNameKey(style.id))}
                  value={statusOf(style)}
                  options={ORNAMENT_STATUSES.filter((s) => style.ready || s !== "AVAILABLE").map((s) => ({ value: s, label: t(`statuses.${s}`) }))}
                  hint={[t("usage", { count: usage[style.id] ?? 0 }), style.ready ? null : t("notReady")].filter(Boolean).join(" · ")}
                  onChange={(status) => setStatus(style.id, status)}
                />
              ))}
            </fieldset>
          ))}
        </div>
      </section>

      <SettingsSaveBar valid={valid} changedLabels={changed.map(label)} base={base} draft={draft} saved={saved} save={updateShowcaseFreeSettings} />
    </form>
  );
}
