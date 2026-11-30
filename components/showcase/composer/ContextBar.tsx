"use client";

import { useTranslations } from "next-intl";
import { useId, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import { BASIS, type FreeFormat } from "@/lib/showcase/free/formats";
import { SCALE_STEP, ROTATE_STEP } from "@/lib/showcase/free/gestures";
import { widthBounds, type FreeNode } from "@/lib/showcase/free/model";
import { MOUNT_IDS, type MountId } from "@/lib/showcase/free/ornaments";
import { mountVars } from "@/lib/showcase/free/render";
import "../free-mounts.css";

export type ContextTool = "size" | "rotate";

const icon = (d: string) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const ICONS = {
  forward: icon("M4 15h9v5H4zM9 4h11v11H9z"),
  backward: icon("M11 4h9v11h-9zM4 9h11v11H4z"),
  size: icon("M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"),
  rotate: icon("M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"),
  mount: icon("M5 3h14v18H5zM8 6h8v12H8z"),
  remove: icon("M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"),
  minus: icon("M5 12h14"),
  plus: icon("M5 12h14M12 5v14"),
  ccw: icon("M4 11a8 8 0 1 1 2.3 5.7M4 4v7h7"),
  cw: icon("M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"),
};

function Tool({ label, children, ...props }: { label: string; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className="vc-tool" {...props}>
      {children}
      <span>{label}</span>
    </button>
  );
}

/**
 * Barre de la sélection : passer devant ou derrière, taille et rotation (curseur pour une carte, pas pour plusieurs),
 * monture, retirer. Taille et rotation ouvrent une rangée de réglage à la place des outils ; chaque glissement du
 * curseur se regroupe en un seul pas d'annulation (réducteur de l'éditeur).
 */
export function ContextBar({
  nodes,
  format,
  tool,
  canForward,
  canBackward,
  onTool,
  onReorder,
  onScale,
  onRotate,
  onMount,
  onRemove,
}: {
  /** Nœuds sélectionnés. */
  nodes: readonly FreeNode[];
  format: FreeFormat;
  tool: ContextTool | null;
  canForward: boolean;
  canBackward: boolean;
  onTool: (tool: ContextTool | null) => void;
  onReorder: (to: "forward" | "backward") => void;
  /** Largeur multipliée par ce facteur. */
  onScale: (factor: number) => void;
  /** Rotation ajoutée, en degrés. */
  onRotate: (delta: number) => void;
  onMount: () => void;
  onRemove: () => void;
}) {
  const t = useTranslations("showcase.composer.ctx");
  const sliderId = useId();
  const single = nodes.length === 1 ? nodes[0] : null;
  const hasCards = nodes.some((n) => n.kind === "card");

  if (tool === "size") {
    const bounds = single ? widthBounds(single, format) : null;
    return (
      <div role="toolbar" aria-label={t("size")} className="vc-ctx items-center">
        <button type="button" className="vc-tool" aria-label={t("smaller")} onClick={() => onScale(1 / SCALE_STEP)}>
          {ICONS.minus}
        </button>
        {single && bounds ? (
          <label htmlFor={sliderId} className="flex min-w-0 flex-1 flex-col gap-0.5 px-1 text-xs font-bold">
            <span className="tabular-nums">{t("width", { value: Math.round(single.w / (BASIS / 100)) })}</span>
            <input
              id={sliderId}
              type="range"
              min={bounds.minW}
              max={bounds.maxW}
              step={10}
              value={single.w}
              onChange={(e) => onScale(Number(e.currentTarget.value) / single.w)}
              className="w-full accent-shu"
            />
          </label>
        ) : (
          <span className="flex-1 px-1 text-center text-xs text-text-muted">{t("sizeMany", { count: nodes.length })}</span>
        )}
        <button type="button" className="vc-tool" aria-label={t("bigger")} onClick={() => onScale(SCALE_STEP)}>
          {ICONS.plus}
        </button>
        <button type="button" className="vc-tool" onClick={() => onTool(null)}>
          {t("done")}
        </button>
      </div>
    );
  }

  if (tool === "rotate") {
    return (
      <div role="toolbar" aria-label={t("rotation")} className="vc-ctx items-center">
        <button type="button" className="vc-tool" aria-label={t("rotateLeft", { step: ROTATE_STEP })} onClick={() => onRotate(-ROTATE_STEP)}>
          {ICONS.ccw}
        </button>
        {single ? (
          <label htmlFor={sliderId} className="flex min-w-0 flex-1 flex-col gap-0.5 px-1 text-xs font-bold">
            <span className="tabular-nums">{t("angle", { value: single.rot })}</span>
            <input
              id={sliderId}
              type="range"
              min={-180}
              max={180}
              step={1}
              value={single.rot}
              onChange={(e) => onRotate(Number(e.currentTarget.value) - single.rot)}
              className="w-full accent-shu"
            />
          </label>
        ) : (
          <span className="flex-1 px-1 text-center text-xs text-text-muted">{t("rotateMany", { count: nodes.length })}</span>
        )}
        <button type="button" className="vc-tool" aria-label={t("rotateRight", { step: ROTATE_STEP })} onClick={() => onRotate(ROTATE_STEP)}>
          {ICONS.cw}
        </button>
        {single && single.rot !== 0 && (
          <button type="button" className="vc-tool" onClick={() => onRotate(-single.rot)}>
            {t("straighten")}
          </button>
        )}
        <button type="button" className="vc-tool" onClick={() => onTool(null)}>
          {t("done")}
        </button>
      </div>
    );
  }

  return (
    <div role="toolbar" aria-label={t("label", { count: nodes.length })} className="vc-ctx">
      <Tool label={t("forward")} disabled={!canForward} onClick={() => onReorder("forward")}>
        {ICONS.forward}
      </Tool>
      <Tool label={t("backward")} disabled={!canBackward} onClick={() => onReorder("backward")}>
        {ICONS.backward}
      </Tool>
      <Tool label={t("size")} onClick={() => onTool("size")}>
        {ICONS.size}
      </Tool>
      <Tool label={t("rotation")} onClick={() => onTool("rotate")}>
        {ICONS.rotate}
      </Tool>
      {hasCards && (
        <Tool label={t("mount")} aria-haspopup="dialog" onClick={onMount}>
          {ICONS.mount}
        </Tool>
      )}
      <Tool label={t("remove")} data-tone="shu" onClick={onRemove}>
        {ICONS.remove}
      </Tool>
    </div>
  );
}

/** Une monture autour d'un petit carton gris (choix de la monture). */
export function MountSample({ mount }: { mount: MountId }) {
  return (
    <span aria-hidden="true" className="vc-mount-sample block">
      <span className="vt-fmount block" data-mount={mount} style={mountVars(mount) as CSSProperties}>
        <span className="vt-fm" />
        <span className="vt-fcard block">
          <span className="vc-mount-card block" />
        </span>
      </span>
    </span>
  );
}

/** Choix de la monture des cartes sélectionnées (celle qu'elles partagent est cochée). */
export function MountPicker({ value, onChange }: { value: MountId | null; onChange: (mount: MountId) => void }) {
  const t = useTranslations("showcase.composer.mounts");
  return (
    <div role="radiogroup" aria-label={t("title")} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {MOUNT_IDS.map((id) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={`flex min-h-11 flex-col rounded-card border p-2 text-left transition-colors ${value === id ? "border-shu bg-surface-2" : "border-border bg-surface hover:border-kin/60"}`}
        >
          <MountSample mount={id} />
          <span className="text-xs font-bold">{t(`${id}.name`)}</span>
          <span className="text-[11px] leading-tight text-text-muted">{t(`${id}.hint`)}</span>
        </button>
      ))}
    </div>
  );
}
