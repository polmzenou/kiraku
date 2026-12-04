"use client";

import { useTranslations } from "next-intl";
import { APPEARANCE_DEFAULTS, EFFECTS, type CardAppearance } from "@/lib/catalog/appearance";
import { clampFraming, PAN_LIMIT, ZOOM_MAX, ZOOM_MIN } from "@/lib/catalog/framing";
import { Field, inputClass, SelectField, TextField } from "../fields";

export function AppearanceFields({ value, defaults, onChange, animation = false }: { value: CardAppearance; defaults?: CardAppearance; onChange: (v: CardAppearance) => void; animation?: boolean }) {
  const t = useTranslations("admin.catalog");
  const displayed = { ...defaults, ...value };
  const set = (v: Partial<CardAppearance>) => onChange({ ...value, ...v });
  type RangeKey = "focalX" | "focalY" | "zoom" | "intensity" | "speed" | "tilt" | "duration" | "delay" | "spectralStrength" | "spectralGrain" | "spectralIdle";
  const range = (key: RangeKey, min: number, max: number, step: number) => (
    <Field key={key} label={`${t(key)} · ${displayed[key] ?? APPEARANCE_DEFAULTS[key]}`}>
      {(id) => <input id={id} type="range" className="min-h-11 w-full accent-shu" min={min} max={max} step={step} value={displayed[key] ?? APPEARANCE_DEFAULTS[key]} onChange={(e) => set({ [key]: e.target.valueAsNumber })} />}
    </Field>
  );
  return <div className="grid gap-4 sm:grid-cols-2">
    {animation ? <>
      {range("tilt", 0, 30, 1)}
      <SelectField label={t("reveal")} value={displayed.reveal ?? "flip"} onChange={(reveal) => set({ reveal })} options={(["flip", "fade", "zoom"] as const).map((v) => ({ value: v as "flip" | "fade" | "zoom", label: t(v) }))} />
      {range("duration", 0.1, 3, 0.1)}{range("delay", 0, 3, 0.1)}
      <SelectField label={t("easing")} value={displayed.easing ?? "easeOut"} onChange={(easing) => set({ easing })} options={(["easeOut", "easeInOut", "linear"] as const).map((v) => ({ value: v as "easeOut" | "easeInOut" | "linear", label: t(v) }))} />
    </> : <>
      {(["frame", "paper", "ink", "effectColor"] as const).map((key) => <Field key={key} label={t(key)}>
        {(id) => <div className="flex gap-2"><input id={id} type="color" value={displayed[key] ?? (key === "ink" ? "#241e1a" : key === "paper" ? "#f4ede0" : "#c8a35b")} onChange={(e) => set({ [key]: e.target.value })} className="h-11 w-16 rounded-control border border-border" /><button type="button" className="min-h-11 text-xs underline" onClick={() => { const next = { ...value }; delete next[key]; onChange(next); }}>{t("inherit")}</button></div>}
      </Field>)}
      <TextField label={t("seal")} maxLength={8} value={value.seal ?? ""} onChange={(seal) => set({ seal: seal || undefined })} />
      <SelectField label={t("artTone")} hint={t("artToneHint")} value={value.artTone ?? ""} onChange={(artTone) => { const next = { ...value }; if (artTone) next.artTone = artTone; else delete next.artTone; onChange(next); }}
        options={[{ value: "" as const, label: `${t("inherit")}${defaults ? ` (${t(`artTones.${defaults.artTone ?? "natural"}`)})` : ""}` }, { value: "natural" as const, label: t("artTones.natural") }, { value: "gold" as const, label: t("artTones.gold") }]} />
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={displayed.fullArt ?? false} onChange={(e) => set({ fullArt: e.target.checked })} />{t("fullArt")}</label>
      <div className="sm:col-span-2">
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={displayed.spectral ?? false} onChange={(e) => set({ spectral: e.target.checked })} />{t("spectral")}</label>
        <p className="text-xs text-text-muted">{t("spectralHint")}</p>
      </div>
      <div className="sm:col-span-2">
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={displayed.kinema ?? false} onChange={(e) => set({ kinema: e.target.checked })} />{t("kinema")}</label>
        <p className="text-xs text-text-muted">{t("kinemaHint")}</p>
      </div>
      {displayed.spectral && <>{range("spectralStrength", 0, 2, 0.05)}{range("spectralGrain", 0, 1, 0.05)}{range("spectralIdle", 0, 1, 0.05)}</>}
      <fieldset className="sm:col-span-2"><legend className="mb-2 text-sm">{t("effects")}</legend><div className="flex flex-wrap gap-2">
        {EFFECTS.map((effect) => <label key={effect} className="flex min-h-11 items-center gap-2 rounded-control border border-border px-3 text-sm"><input type="checkbox" checked={displayed.effects?.includes(effect) ?? false} onChange={(e) => set({ effects: e.target.checked ? [...displayed.effects ?? [], effect] : (displayed.effects ?? []).filter((v) => v !== effect) })} />{t(effect)}</label>)}
        <button type="button" className="min-h-11 text-xs underline" onClick={() => { const next = { ...value }; delete next.effects; onChange(next); }}>{t("inherit")}</button>
      </div></fieldset>
      {range("intensity", 0, 1, 0.05)}{range("speed", 0.2, 5, 0.1)}
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={displayed.reactive ?? true} onChange={(e) => set({ reactive: e.target.checked })} />{t("reactive")}</label>
    </>}
  </div>;
}

/**
 * Cadrage de l'image, non destructif (l'image envoyée reste intacte) : miroir, quarts de tour, rotation fine, zoom de
 * 0,5 à 4 et Recentrer ; point focal et déplacement au réglage fin. Le cadrage à la main se fait sur l'aperçu.
 */
export function ImageFramingFields({ value, onChange }: { value: CardAppearance; onChange: (v: CardAppearance) => void }) {
  const t = useTranslations("admin.catalog");
  const set = (patch: Partial<CardAppearance>) => onChange(clampFraming({ ...value, ...patch }));
  const rotate = value.rotate ?? 0;
  const zoom = value.zoom ?? APPEARANCE_DEFAULTS.zoom;
  const mirror = value.mirror ?? false;
  const recenter = () => {
    const next = { ...value };
    for (const key of ["mirror", "rotate", "panX", "panY", "zoom"] as const) delete next[key];
    onChange(next);
  };
  const tool = "inline-flex min-h-11 items-center gap-2 rounded-control border px-3 text-sm font-bold";
  type Key = "rotate" | "zoom" | "focalX" | "focalY" | "panX" | "panY";
  const range = (key: Key, min: number, max: number, step: number, shown: string) => <Field key={key} label={`${t(key)} · ${shown}`}>
    {(id) => <input id={id} type="range" className={`${inputClass} accent-shu`} min={min} max={max} step={step} value={value[key] ?? APPEARANCE_DEFAULTS[key]} onChange={(e) => set({ [key]: e.target.valueAsNumber })} />}
  </Field>;
  return <div className="grid gap-3">
    <p className="text-xs text-text-muted">{t("framingHint")}</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" aria-pressed={mirror} onClick={() => set({ mirror: !mirror })} className={`${tool} ${mirror ? "border-kin bg-kin/10 text-kin" : "border-border"}`}><span aria-hidden="true">⇋</span>{t("mirror")}</button>
      <button type="button" onClick={() => set({ rotate: rotate - 90 })} className={`${tool} border-border`}><span aria-hidden="true">⟲</span>{t("rotateLeft")}</button>
      <button type="button" onClick={() => set({ rotate: rotate + 90 })} className={`${tool} border-border`}><span aria-hidden="true">⟳</span>{t("rotateRight")}</button>
      <button type="button" onClick={recenter} className={`${tool} border-border`}>{t("recenter")}</button>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      {range("rotate", -180, 180, 1, `${rotate}°`)}
      {range("zoom", ZOOM_MIN, ZOOM_MAX, 0.05, `×${zoom}`)}
    </div>
    <details className="rounded-control border border-border p-3">
      <summary className="min-h-11 cursor-pointer content-center text-sm font-bold">{t("fineTuning")}</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {range("focalX", 0, 100, 1, `${value.focalX ?? APPEARANCE_DEFAULTS.focalX} %`)}
        {range("focalY", 0, 100, 1, `${value.focalY ?? APPEARANCE_DEFAULTS.focalY} %`)}
        {range("panX", -PAN_LIMIT, PAN_LIMIT, 0.5, `${value.panX ?? 0} %`)}
        {range("panY", -PAN_LIMIT, PAN_LIMIT, 0.5, `${value.panY ?? 0} %`)}
      </div>
    </details>
  </div>;
}
