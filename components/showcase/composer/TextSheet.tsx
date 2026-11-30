"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from "react";
import type { FreeTextOptions } from "@/lib/showcase/content";
import { ORNAMENT_TONES, textFamilyKey, type OrnamentsSetting, type TextStyle } from "@/lib/showcase/free/ornaments";
import { textPalette } from "@/lib/showcase/free/palette";
import { cleanOrnamentText, textLength } from "@/lib/showcase/free/text";
import { Button } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import { OrnamentSample } from "./OrnamentSample";
import { familyNameKey } from "./ornament-keys";

/**
 * Étiquette de texte : saisie sur une ligne (longueur du réglage, compteur), style (police et support) et couleur,
 * aperçu en direct. Contrôle avant l'envoi : vide, trop long, caractères que les polices ne tracent pas (lesquels) ;
 * les mots bloqués sont vérifiés par le serveur à l'enregistrement. Pour une étiquette existante dont le texte ne peut
 * plus changer (étiquettes coupées, compte invité), seul le style se règle.
 */
export function TextSheet({
  mode,
  initialText,
  initialStyle,
  setting,
  options,
  decor,
  onClose,
  onSubmit,
}: {
  mode: "create" | "edit";
  initialText: string;
  initialStyle: TextStyle;
  setting: OrnamentsSetting;
  options: FreeTextOptions;
  decor: boolean;
  onClose: () => void;
  /** Style et texte nettoyé. */
  onSubmit: (style: TextStyle, text: string) => void;
}) {
  const t = useTranslations("showcase.composer.textSheet");
  const to = useTranslations("showcase.composer.ornaments");
  const inputId = useId();
  const hintId = useId();
  const families = textPalette(setting);
  const [raw, setRaw] = useState(initialText);
  const input = useRef<HTMLInputElement>(null);
  const [style, setStyle] = useState<TextStyle>(initialStyle);
  const writable = options.enabled && options.allowed;
  const max = options.maxLength;
  const familyKey = textFamilyKey(style);
  const family = families.find((f) => f.family.key === familyKey);
  const check = cleanOrnamentText(raw, max);
  // Étiquette existante figée : son texte reste tel qu'enregistré
  const finalText = writable ? (check.ok ? check.text : null) : initialText;
  const length = textLength(raw);
  const previewText = writable ? (check.ok ? check.text : raw.replace(/\s+/g, " ").trim()) : initialText;
  const problem = !writable
    ? null
    : !check.ok && check.error === "CHARSET"
      ? t("charset", { chars: (check.chars ?? []).join(" ") })
      : !check.ok && check.error === "TOO_LONG"
        ? t("tooLong", { max })
        : null;

  // Nouvelle étiquette : on écrit tout de suite (la feuille donne d'abord le focus à son bouton Fermer)
  useEffect(() => {
    if (mode !== "create" || !writable) return;
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [mode, writable]);

  const chooseFamily = (key: string) => {
    const next = families.find((f) => f.family.key === key);
    if (!next) return;
    const available = next.entries.filter((e) => e.available);
    const same = available.find((e) => e.style.tone === style.tone) ?? available[0];
    if (same) setStyle(same.style);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (finalText === null) return;
    onSubmit(style, finalText);
  };

  return (
    <Sheet open onClose={onClose} title={mode === "create" ? t("titleNew") : t("titleEdit")} wide>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="vc-text-preview" data-decor={decor ? "" : undefined}>
          {previewText ? (
            <OrnamentSample style={style} text={previewText} ratio={3.4} decor={decor} />
          ) : (
            <span className="px-4 text-center text-sm text-text-muted">{t("previewEmpty")}</span>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor={inputId} className="text-sm font-bold">
              {t("label")}
            </label>
            {writable && (
              <span className={`text-xs tabular-nums ${length > max ? "font-bold text-shu" : "text-text-muted"}`} aria-hidden="true">
                {t("counter", { count: length, max })}
              </span>
            )}
          </div>
          <input
            ref={input}
            id={inputId}
            type="text"
            value={writable ? raw : initialText}
            onChange={(e) => setRaw(e.currentTarget.value)}
            disabled={!writable}
            maxLength={max}
            placeholder={t("placeholder")}
            autoComplete="off"
            autoCapitalize="sentences"
            spellCheck={false}
            enterKeyHint="done"
            aria-describedby={hintId}
            aria-invalid={problem ? true : undefined}
            className="min-h-11 w-full rounded-control border border-border bg-surface px-3 text-text placeholder:text-text-muted disabled:opacity-60"
          />
          <p id={hintId} aria-live="polite" className={`text-xs ${problem ? "font-bold text-shu" : "text-text-muted"}`}>
            {!writable ? (options.enabled ? to("text.guest") : to("text.disabled")) : (problem ?? t("hint", { max }))}
          </p>
        </div>

        <section className="flex flex-col gap-1.5">
          <h3 className="text-sm font-bold">{t("style")}</h3>
          <div role="radiogroup" aria-label={t("style")} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {families.map(({ family: f, entries }) => {
              const open = entries.some((e) => e.available);
              const sample = entries.find((e) => e.style.tone === style.tone && e.available) ?? entries.find((e) => e.available) ?? entries[0];
              return (
                <button
                  key={f.key}
                  type="button"
                  role="radio"
                  aria-checked={f.key === familyKey}
                  disabled={!open}
                  onClick={() => chooseFamily(f.key)}
                  className="vc-orn-tile"
                >
                  <OrnamentSample style={sample.style} text={to("text.sample")} ratio={3.2} decor={decor} />
                  <span className="text-xs font-bold">{to(familyNameKey(f.key))}</span>
                </button>
              );
            })}
          </div>
        </section>

        {family && family.entries.length > 1 && (
          <section className="flex flex-col gap-1.5">
            <h3 className="text-sm font-bold">{t("color")}</h3>
            <div role="radiogroup" aria-label={t("color")} className="flex flex-wrap gap-2">
              {family.entries.map(({ style: s, available }) => (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={s.id === style.id}
                  disabled={!available}
                  onClick={() => setStyle(s)}
                  className="vc-chip"
                >
                  <span aria-hidden="true" className="vc-swatch" style={{ "--swatch": ORNAMENT_TONES[s.tone].yoru } as CSSProperties} />
                  <span className="text-xs font-bold">{to(`tones.${s.tone}`)}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <div className="grid grid-cols-2 gap-2">
          <Button type="button" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={finalText === null}>
            {mode === "create" ? t("place") : t("apply")}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
