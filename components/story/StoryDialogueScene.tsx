"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { STORY_NODE_KANJI } from "@/lib/story/types";
import type { StoryNodeView } from "@/lib/story/view";
import { completeStoryNodeAction } from "@/server/actions/story";
import { Button } from "../ui/Button";
import { GrantedReward, UNAVAILABLE, type Granted } from "./StoryNodeSheet";

const FOCUSABLE = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/** Personnage d'une réplique : l'image de la réplique, sinon le portrait de celui qui parle. */
export function figureOf(line: { imageUrl: string | null; speaker: { portraitUrl: string | null } | null } | undefined): string | null {
  return line?.imageUrl ?? line?.speaker?.portraitUrl ?? null;
}

/**
 * Dialogue joué sur la carte du monde, façon RPG : la bulle au premier plan en bas, le personnage à droite, au-dessus
 * d'elle et un peu derrière. Grand écran : posé sur la carte (le parent est `relative`) ; mobile : plein écran, avec
 * l'image du monde en fond, cadrée sur le point. La récompense ne se montre qu'une fois l'étape validée.
 */
export function StoryDialogueScene({
  node,
  backgroundUrl,
  focusX,
  onClose,
}: {
  node: StoryNodeView;
  backgroundUrl: string | null;
  /** Position du point sur la largeur du monde (0-100), pour cadrer le fond sur mobile. */
  focusX: number;
  onClose: () => void;
}) {
  const t = useTranslations("story");
  const titleId = useId();
  const root = useRef<HTMLDivElement>(null);
  const lines = node.content?.lines ?? [];
  const [i, setI] = useState(0);
  const [granted, setGranted] = useState<Granted | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const line = lines[i];
  const last = i >= lines.length - 1;
  const figure = figureOf(line);

  // Ouverture : la scène à l'écran (grand écran, sur la carte), le focus sur « Suivant », la page figée (mobile) ;
  // fermeture : le focus revient au point de la carte
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const wide = window.matchMedia("(min-width: 768px)").matches;
    if (wide) root.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    const html = document.documentElement;
    const overflow = html.style.overflow;
    if (!wide) html.style.overflow = "hidden";
    root.current?.querySelector<HTMLButtonElement>("[data-next]")?.focus({ preventScroll: true });
    return () => {
      html.style.overflow = overflow;
      opener?.focus({ preventScroll: true });
    };
  }, []);

  const complete = () =>
    startTransition(async () => {
      setError(null);
      const res = await completeStoryNodeAction({ nodeId: node.id }).catch(() => UNAVAILABLE);
      if (!res.ok) return setError(t(`errors.${res.error}`));
      setGranted(res);
    });

  const advance = () => {
    if (pending) return;
    if (!last) return setI(i + 1);
    // Étape déjà validée : on la relit, rien n'est versé
    if (node.state === "open") complete();
    else onClose();
  };

  // Échap ferme ; Tab reste dans la scène
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== "Tab" || !root.current) return;
    const items = [...root.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const first = items[0];
    const end = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      end.focus();
    } else if (!e.shiftKey && document.activeElement === end) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-[60] flex flex-col overflow-hidden bg-sumi text-text [container-type:size] md:absolute md:z-20 md:rounded-hero md:bg-transparent"
    >
      {/* Mobile : l'image du monde en fond (grand écran : la carte elle-même, juste assombrie) */}
      {backgroundUrl && (
        <Image src={backgroundUrl} alt="" fill sizes="100vw" className="object-cover md:hidden" style={{ objectPosition: `${focusX}% 50%` }} />
      )}
      <span aria-hidden="true" className="absolute inset-0 bg-[linear-gradient(180deg,rgb(15_16_25/0.35),rgb(15_16_25/0.15)_40%,rgb(15_16_25/0.75))]" />

      <div className="relative z-30 flex items-center justify-between gap-2 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] md:pt-3">
        <p id={titleId} className="inline-flex min-w-0 items-center gap-2 rounded-full bg-sumi/75 px-3 py-1.5 font-title text-sm font-extrabold text-washi-paper">
          <span aria-hidden="true" lang="ja" className="font-seal text-shu">
            {STORY_NODE_KANJI[node.kind]}
          </span>
          <span className="truncate">{node.title}</span>
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("scene.close")}
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-sumi/75 text-xl text-washi-paper focus-visible:outline-2 focus-visible:outline-ai"
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>

      <div className="relative z-20 mt-auto p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:pb-3">
        {/* Le personnage : à droite, posé sur la bulle qui recouvre son bas ; sa hauteur suit celle de la scène */}
        {figure && (
          <div aria-hidden="true" className="pointer-events-none absolute right-[4%] bottom-[calc(100%-2.75rem)] h-[min(58cqh,30rem)] w-[min(80%,24rem)] md:w-[min(36%,24rem)]">
            <div key={figure} className="story-figure story-figure-in relative size-full">
              <Image src={figure} alt="" fill sizes="(min-width: 768px) 24rem, 80vw" className="object-contain object-right-bottom" />
            </div>
          </div>
        )}
        {granted ? (
          <GrantedReward granted={granted} onClose={onClose} className="relative mx-auto max-w-md shadow-raised" />
        ) : (
          <div className="relative rounded-card bg-surface/95 p-4 pt-6 shadow-raised lacquer">
            <p className="absolute -top-3.5 left-4 rounded-full border border-kin/60 bg-sumi px-3 py-1 font-title text-sm font-extrabold text-kin">
              {line?.speaker ? line.speaker.name : t("sheet.narrator")}
            </p>
            {line ? (
              // Appuyer sur le texte passe à la réplique suivante (la dernière se termine par le bouton)
              <p
                key={i}
                onClick={last ? undefined : advance}
                className="story-fade max-h-[30svh] overflow-y-auto text-base whitespace-pre-line md:max-h-24"
              >
                {line.text}
              </p>
            ) : (
              <p className="text-sm text-text-muted">{t("sheet.empty")}</p>
            )}
            {error && (
              <p role="alert" className="mt-2 text-sm text-shu">
                {error}
              </p>
            )}
            <div className="mt-3 flex items-center justify-between gap-2">
              <span className="text-xs text-text-muted tabular-nums">{lines.length > 0 ? t("sheet.lineCount", { current: i + 1, total: lines.length }) : ""}</span>
              <div className="flex gap-2">
                {i > 0 && (
                  <Button onClick={() => setI(i - 1)} disabled={pending}>
                    {t("sheet.previous")}
                  </Button>
                )}
                <Button data-next variant="primary" disabled={pending} onClick={advance}>
                  {last ? t("sheet.finish") : t("sheet.next")}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
