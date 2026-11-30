"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Fuda } from "@/components/fuda/Fuda";
import type { FreeComposition } from "@/lib/showcase/content";
import { previewFrame } from "@/lib/showcase/free/composer";
import { freeCardSizing, type ReferenceDevice } from "@/lib/showcase/free/formats";
import { SHOWCASE_THEMES, type ShowcaseThemeId } from "@/lib/showcase/theme-registry";
import { segmentedItemClass, segmentedTrackClass } from "../../ui/Segmented";
import { FreeCanvas, type FreeSlot } from "../FreeCanvas";

/** Marge autour du cadre de l'aperçu (px). */
const MARGIN = 16;

/**
 * Aperçu visiteur : la vitrine telle qu'elle paraîtra, sans poignées ni sélection, sur la scène d'un téléphone de
 * 375 px ou de la colonne d'un ordinateur (au choix), décor en image fixe, effets de rareté compris ; réduite pour
 * tenir dans l'écran. Les cartes y restent figées (pas d'illustration animée).
 */
export function ComposerPreview({
  content,
  theme,
  label,
  device,
  onDevice,
}: {
  content: FreeComposition;
  theme: ShowcaseThemeId;
  label: string;
  device: ReferenceDevice;
  onDevice: (device: ReferenceDevice) => void;
}) {
  const t = useTranslations("showcase.composer.preview");
  const area = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const media = SHOWCASE_THEMES[theme].media;
  const frame = previewFrame(content.format, device, Boolean(media));
  const decor = media ? (device === "desktop" ? media.desktop.still : media.mobile.still) : null;

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const scale = size ? Math.min(1, (size.width - 2 * MARGIN) / frame.stage.width, (size.height - 2 * MARGIN) / frame.stage.height) : 0;
  const slots: FreeSlot[] = useMemo(
    () =>
      content.cards.map((card) => {
        const { size: s, sizes } = freeCardSizing(card.w, content.format);
        return { rarity: card.rarity, node: <Fuda card={card} series={card.series} size={s} sizes={sizes} still tilt={false} describeImage /> };
      }),
    [content],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex justify-center px-3 pt-3">
        <div role="group" aria-label={t("device")} className={segmentedTrackClass}>
          {(["phone", "desktop"] as const).map((d) => (
            <button key={d} type="button" aria-pressed={device === d} onClick={() => onDevice(d)} className={segmentedItemClass}>
              {t(d)}
            </button>
          ))}
        </div>
      </div>
      <div ref={area} className="vc-preview">
        {scale > 0 && (
          <div
            className="vc-preview-frame"
            data-decor={decor ? "" : undefined}
            style={
              {
                width: frame.stage.width,
                height: frame.stage.height,
                transform: `translate(${(-frame.stage.width * scale) / 2}px, ${(-frame.stage.height * scale) / 2}px) scale(${scale})`,
              } as CSSProperties
            }
          >
            {decor && (
              // eslint-disable-next-line @next/next/no-img-element -- fichier public déjà dimensionné, sans optimisation
              <img src={decor} alt="" decoding="async" draggable={false} className="vc-preview-decor" />
            )}
            <div className="vc-preview-canvas" style={{ left: frame.canvas.left, top: frame.canvas.top, width: frame.canvas.width }}>
              <FreeCanvas composition={content} slots={slots} label={label} halo decor={decor !== null} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
