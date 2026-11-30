"use client";

import { useTranslations } from "next-intl";
import { useRef, type PointerEvent } from "react";
import type { FreeTextOptions } from "@/lib/showcase/content";
import { ORNAMENT_KINDS, SEAL_ORNAMENT_KANJI, type OrnamentKind, type OrnamentsSetting, type OrnamentStyle } from "@/lib/showcase/free/ornaments";
import { paletteOf, textPalette } from "@/lib/showcase/free/palette";
import { Button } from "../../ui/Button";
import { segmentedFillClass, segmentedCompactItemClass, segmentedTrackClass } from "../../ui/Segmented";
import { OrnamentSample } from "./OrnamentSample";
import { useTrayDrag, type TrayDrag } from "./useTrayDrag";
import { styleNameKey, familyNameKey } from "./ornament-keys";

/** Ornement prêt à poser : son style et, pour un sceau, son kanji. */
export type OrnamentPick = { style: OrnamentStyle; text?: string };

const LockIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
  </svg>
);

/** Choix de la forme d'un sceau (palette, modification d'un sceau). */
export function SealShapePicker({
  setting,
  value,
  kanji,
  onChange,
}: {
  setting: OrnamentsSetting;
  value: string;
  kanji: string;
  onChange: (style: OrnamentStyle) => void;
}) {
  const t = useTranslations("showcase.composer.ornaments");
  return (
    <div role="radiogroup" aria-label={t("seal.shape")} className="flex gap-1.5 overflow-x-auto pb-1">
      {paletteOf("SEAL", setting).map(({ style, available }) => (
        <button
          key={style.id}
          type="button"
          role="radio"
          aria-checked={value === style.id}
          disabled={!available}
          title={t(styleNameKey(style.id))}
          aria-label={available ? t(styleNameKey(style.id)) : t("lockedStyle", { name: t(styleNameKey(style.id)) })}
          onClick={() => onChange(style)}
          className="vc-chip relative"
        >
          <OrnamentSample style={style} text={kanji} ratio={1} fill={0.78} className="w-9" />
          {!available && (
            <span className="absolute top-0.5 right-0.5 text-text-muted">
              <LockIcon />
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** Grille des kanji d'un sceau, avec leur sens (étiquette visible et nom accessible). */
export function KanjiGrid({
  value,
  label,
  onPick,
  drag,
  pickOf,
  disabled = false,
}: {
  value?: string | null;
  /** Nom accessible de chaque bouton. */
  label: (kanji: string, meaning: string) => string;
  onPick: (kanji: string) => void;
  /** Glisser vers la toile (palette) : le moteur du bac, et l'ornement que donne chaque kanji. */
  drag?: TrayDrag<OrnamentPick>;
  pickOf?: (kanji: string) => OrnamentPick;
  disabled?: boolean;
}) {
  const t = useTranslations("showcase.composer.ornaments");
  return (
    <ul className="grid grid-cols-5 gap-1.5 sm:grid-cols-6 lg:grid-cols-5">
      {SEAL_ORNAMENT_KANJI.map(({ kanji, key }) => {
        const meaning = t(`kanji.${key}`);
        return (
          <li key={kanji}>
            <button
              type="button"
              aria-label={label(kanji, meaning)}
              aria-pressed={value === undefined ? undefined : value === kanji}
              title={meaning}
              disabled={disabled}
              onClick={() => onPick(kanji)}
              className="vc-kanji-btn"
              onPointerDown={drag && pickOf ? (e: PointerEvent<HTMLButtonElement>) => drag.down(e, pickOf(kanji), !disabled) : undefined}
              onPointerMove={drag ? (e) => drag.move(e) : undefined}
              onPointerUp={drag ? (e) => drag.up(e) : undefined}
              onPointerCancel={drag ? () => drag.cancel() : undefined}
              onLostPointerCapture={drag ? (e) => drag.lost(e) : undefined}
              onContextMenu={drag ? (e) => e.preventDefault() : undefined}
            >
              <span lang="ja" aria-hidden="true" className="vc-kanji">
                {kanji}
              </span>
              <span aria-hidden="true" className="block w-full truncate text-[10px] leading-tight text-text-muted">
                {meaning}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Ornements du compositeur : Texte (nouvelle étiquette, par style), Sceaux (forme, puis kanji), Washi (huit motifs),
 * Stickers. Toucher un ornement le pose au centre de ce qu'on voit ; le glisser jusqu'à la toile le pose à cet
 * endroit. Les styles « bientôt » se voient mais restent verrouillés ; les étiquettes coupées par l'admin, ou
 * réservées aux comptes inscrits, sont expliquées. Au plafond d'ornements, plus rien ne se pose.
 */
export function OrnamentsPanel({
  kind,
  onKind,
  setting,
  text,
  sealStyle,
  onSealStyle,
  count,
  max,
  decor,
  onPlace,
  onDrop,
  onNewText,
  onDragging,
}: {
  kind: OrnamentKind;
  onKind: (kind: OrnamentKind) => void;
  setting: OrnamentsSetting;
  text: FreeTextOptions;
  /** Forme du sceau choisie. */
  sealStyle: OrnamentStyle;
  onSealStyle: (style: OrnamentStyle) => void;
  count: number;
  max: number;
  /** Toile sur un décor : couleurs des échantillons. */
  decor: boolean;
  onPlace: (pick: OrnamentPick) => void;
  onDrop: (pick: OrnamentPick, clientX: number, clientY: number) => boolean;
  /** Nouvelle étiquette, dans cette famille de style. */
  onNewText: (family?: string) => void;
  onDragging: (dragging: boolean) => void;
}) {
  const t = useTranslations("showcase.composer.ornaments");
  const full = count >= max;
  const scroller = useRef<HTMLDivElement>(null);
  const tray = useTrayDrag<OrnamentPick>({
    scroller,
    onDrop,
    onDragging,
    ghostClass: "vc-ghost-orn",
    ghost: (pick) => <OrnamentSample style={pick.style} text={pick.text} decor />,
  });
  const choose = (pick: OrnamentPick) => {
    if (tray.consumeClick() || full) return;
    onPlace(pick);
  };
  // Aucun sticker prêt : on dit pourquoi plutôt que d'inviter à en poser un
  const stickersSoon = kind === "STICKER" && paletteOf("STICKER", setting).every((e) => !e.available);
  const textBlocked = !text.enabled ? t("text.disabled") : !text.allowed ? t("text.guest") : null;
  const tile = "vc-orn-tile";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="px-3 pt-2">
        <div role="tablist" aria-label={t("title")} className={`${segmentedTrackClass} ${segmentedFillClass} w-full`}>
          {ORNAMENT_KINDS.map((k) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => onKind(k)} className={segmentedCompactItemClass}>
              {t(`kinds.${k}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 px-3">
        <p className={`text-xs ${full ? "font-bold text-shu" : "text-text-muted"}`}>{full ? t("full", { max }) : stickersSoon ? t("sticker.soon") : t(`hint.${kind}`)}</p>
        <p className="shrink-0 text-xs font-bold tabular-nums" aria-live="polite">
          {t("count", { count, max })}
        </p>
      </div>

      <div ref={scroller} role="tabpanel" aria-label={t(`kinds.${kind}`)} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
        {kind === "TEXT" &&
          (textBlocked ? (
            <p className="rounded-card border border-border bg-surface p-3 text-sm text-text-muted">{textBlocked}</p>
          ) : (
            <div className="flex flex-col gap-2">
              <Button type="button" variant="primary" disabled={full} onClick={() => onNewText()}>
                {t("text.new")}
              </Button>
              <ul className="grid grid-cols-2 gap-2">
                {textPalette(setting).map(({ family, entries }) => {
                  const first = entries.find((e) => e.available) ?? entries[0];
                  const open = entries.some((e) => e.available);
                  return (
                    <li key={family.key}>
                      <button
                        type="button"
                        className={tile}
                        disabled={full || !open}
                        aria-label={open ? t("text.newIn", { family: t(familyNameKey(family.key)) }) : t("lockedStyle", { name: t(familyNameKey(family.key)) })}
                        onClick={() => onNewText(family.key)}
                      >
                        <OrnamentSample style={first.style} text={t("text.sample")} ratio={3.2} decor={decor} />
                        <span className="flex items-center gap-1 text-xs font-bold">
                          {!open && <LockIcon />}
                          {t(familyNameKey(family.key))}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}

        {kind === "SEAL" && (
          <div className="flex flex-col gap-3">
            <section className="flex flex-col gap-1">
              <h3 className="text-xs font-bold">{t("seal.shape")}</h3>
              <SealShapePicker setting={setting} value={sealStyle.id} kanji="夢" onChange={onSealStyle} />
            </section>
            <section className="flex flex-col gap-1">
              <h3 className="text-xs font-bold">{t("seal.kanji")}</h3>
              <KanjiGrid
                disabled={full}
                label={(kanji, meaning) => t("seal.place", { kanji, meaning })}
                onPick={(kanji) => choose({ style: sealStyle, text: kanji })}
                drag={tray}
                pickOf={(kanji) => ({ style: sealStyle, text: kanji })}
              />
            </section>
          </div>
        )}

        {(kind === "WASHI" || kind === "STICKER") && (
          <>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
              {paletteOf(kind, setting).map(({ style, available }) => {
                const name = t(styleNameKey(style.id));
                const enabled = available && !full;
                return (
                  <li key={style.id}>
                    <button
                      type="button"
                      className={tile}
                      disabled={!enabled}
                      data-soon={!available || undefined}
                      aria-label={available ? t("place", { name }) : t("lockedStyle", { name })}
                      onClick={() => choose({ style })}
                      onPointerDown={(e) => tray.down(e, { style }, enabled)}
                      onPointerMove={(e) => tray.move(e)}
                      onPointerUp={(e) => tray.up(e)}
                      onPointerCancel={() => tray.cancel()}
                      onLostPointerCapture={(e) => tray.lost(e)}
                      onContextMenu={(e) => e.preventDefault()}
                    >
                      {style.kind === "STICKER" && !style.ready ? (
                        <span aria-hidden="true" className="vc-sticker-soon">
                          <LockIcon />
                        </span>
                      ) : (
                        <OrnamentSample style={style} ratio={kind === "WASHI" ? 3.2 : 1.6} fill={kind === "WASHI" ? 0.86 : 0.5} decor={decor} />
                      )}
                      <span className="flex items-center justify-between gap-1 text-xs font-bold">
                        <span className="truncate">{name}</span>
                        {!available && <span className="shrink-0 rounded-sm bg-surface-2 px-1 text-[10px] text-text-muted">{t("soon")}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
      {tray.ghost}
    </div>
  );
}
