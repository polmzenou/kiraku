"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { CardAppearance } from "@/lib/catalog/appearance";
import { applyGesture, type Gesture } from "@/lib/catalog/framing";

/** Nouveau cadrage à partir de l'apparence la plus récente (mise à jour fonctionnelle : aucun geste perdu). */
export type FrameUpdate = (apply: (current: CardAppearance) => CardAppearance) => void;

type Point = { x: number; y: number };
const IDLE: Gesture = { dx: 0, dy: 0, scale: 1, angle: 0 };

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
const angleOf = (a: Point, b: Point) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Cadrage à la main sur l'aperçu de la carte : glisser déplace l'image, la molette ou deux doigts zooment, deux doigts
 * tournent. Au clavier : flèches (Maj : plus loin), + et − pour le zoom, [ et ] pour la rotation. Les gestes sont
 * regroupés par image affichée (une mise à jour du formulaire par frame au plus). Inactif, la carte réagit comme
 * d'habitude (reflets, inclinaison).
 */
export function FramingSurface({ active, onFrame, children }: { active: boolean; onFrame: FrameUpdate; children: ReactNode }) {
  const t = useTranslations("admin.catalog");
  const host = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const pending = useRef<Gesture>({ ...IDLE });
  const frame = useRef<number | null>(null);
  const onFrameRef = useRef(onFrame);
  useEffect(() => {
    onFrameRef.current = onFrame;
  }, [onFrame]);

  // Cadre réel de l'illustration dans la fuda (le déplacement est en % de lui), sinon toute la carte
  const artBox = () => {
    const art = host.current?.querySelector<HTMLElement>(".kn-art") ?? host.current;
    const r = art?.getBoundingClientRect();
    return { width: r?.width ?? 0, height: r?.height ?? 0 };
  };

  const flush = () => {
    frame.current = null;
    const g = pending.current;
    pending.current = { ...IDLE };
    if (g.dx === 0 && g.dy === 0 && g.scale === 1 && g.angle === 0) return;
    const box = artBox();
    onFrameRef.current((a) => applyGesture(a, g, box));
  };
  const queue = (g: Partial<Gesture>) => {
    const p = pending.current;
    pending.current = { dx: p.dx + (g.dx ?? 0), dy: p.dy + (g.dy ?? 0), scale: p.scale * (g.scale ?? 1), angle: p.angle + (g.angle ?? 0) };
    frame.current ??= requestAnimationFrame(flush);
  };

  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
  }, []);

  // Molette : écouteur non passif (sans quoi la page défile au lieu de zoomer)
  useEffect(() => {
    const el = layer.current;
    if (!active || !el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      queue({ scale: Math.exp(-e.deltaY * 0.0015) });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
    // queue ne lit que des refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const map = pointers.current;
    const before = map.get(e.pointerId);
    if (!before) return;
    const ids = [...map.keys()];
    const now = { x: e.clientX, y: e.clientY };
    if (ids.length === 1) {
      map.set(e.pointerId, now);
      return queue({ dx: now.x - before.x, dy: now.y - before.y });
    }
    // Deux doigts : l'autre doigt est l'ancre ; zoom par l'écart, rotation par l'angle, déplacement par le milieu
    const otherId = ids.find((id) => id !== e.pointerId)!;
    const other = map.get(otherId)!;
    map.set(e.pointerId, now);
    const d0 = distance(other, before);
    const d1 = distance(other, now);
    const m0 = middle(other, before);
    const m1 = middle(other, now);
    queue({ dx: m1.x - m0.x, dy: m1.y - m0.y, scale: d0 > 4 ? d1 / d0 : 1, angle: angleOf(other, now) - angleOf(other, before) });
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2;
    const box = artBox();
    const px = (pct: number, size: number) => (pct / 100) * size;
    const moves: Record<string, Partial<Gesture>> = {
      ArrowLeft: { dx: -px(step, box.width) },
      ArrowRight: { dx: px(step, box.width) },
      ArrowUp: { dy: -px(step, box.height) },
      ArrowDown: { dy: px(step, box.height) },
      "+": { scale: 1.05 },
      "=": { scale: 1.05 },
      "-": { scale: 1 / 1.05 },
      "[": { angle: e.shiftKey ? -15 : -1 },
      "]": { angle: e.shiftKey ? 15 : 1 },
    };
    const g = moves[e.key];
    if (!g) return;
    e.preventDefault();
    queue(g);
  };

  return (
    <div ref={host} className="relative">
      {children}
      {active && (
        <div
          ref={layer}
          role="application"
          tabIndex={0}
          aria-label={t("framingSurface")}
          className="absolute inset-0 z-20 cursor-grab touch-none rounded-[14px] outline-2 outline-offset-2 outline-dashed outline-kin active:cursor-grabbing focus-visible:outline-shu"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onKeyDown={key}
        />
      )}
    </div>
  );
}
