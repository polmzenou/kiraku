"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { backdropMode } from "@/lib/battle/arena-backdrop";
import { acquireVideo } from "@/lib/fx/video-budget";
import { useFxLevel } from "@/components/motion/MotionPreference";
import { useSpoilerBlurred } from "@/components/spoiler/SpoilerPreference";

// Boucle vidéo d'une carte Kinema, posée sur son image fixe (même cadrage) : même logique que les fonds vidéo des
// vitrines (components/showcase/ThemeBackdrop.tsx). La vidéo n'est créée qu'après l'hydratation et à l'approche de
// l'écran, joue seulement visible et onglet affiché, dans la limite du budget (lib/fx/video-budget.ts), et apparaît en
// fondu une fois lancée. Image seule en mouvement réduit, en économie de données, carte floutée (mode spoiler) ou si la
// lecture est refusée.

const subscribeNothing = () => () => {};

/** Le navigateur demande d'économiser les données (Chrome, Android) ; l'information manque ailleurs. */
function saveDataWanted() {
  return (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
}

type Props = {
  src: string;
  /** Cadrage de l'image fixe (position, zoom), repris tel quel. */
  style: CSSProperties;
  spoiler: boolean;
  spoilerKey?: string | null;
};

export function KinemaVideo({ src, style, spoiler, spoilerKey }: Props) {
  const level = useFxLevel();
  // Faux au rendu serveur et pendant l'hydratation, vrai ensuite
  const mounted = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const saveData = useSyncExternalStore(subscribeNothing, saveDataWanted, () => false);
  const blurred = useSpoilerBlurred(spoiler, spoilerKey);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [readySrc, setReadySrc] = useState<string | null>(null);
  const [near, setNear] = useState(false);
  const holder = useRef<HTMLSpanElement>(null);
  const video = useRef<HTMLVideoElement>(null);

  const on = mounted && failedSrc !== src && !blurred && backdropMode(level, saveData) === "video";

  // La vidéo n'existe qu'une fois la carte à l'approche de l'écran (grilles longues, vitrines)
  useEffect(() => {
    const box = holder.current;
    if (!on || near || !box) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setNear(true);
    }, { rootMargin: "25% 0px" });
    observer.observe(box);
    return () => observer.disconnect();
  }, [on, near]);

  useEffect(() => {
    const v = video.current;
    const box = holder.current;
    if (!on || !near || !v || !box) return;
    v.muted = true;
    let visible = false;
    let release: (() => void) | null = null;
    const stop = () => {
      v.pause();
      release?.();
      release = null;
    };
    const sync = () => {
      if (!visible || document.hidden) return stop();
      // Budget plein : la carte garde son image fixe jusqu'à ce qu'une autre vidéo s'arrête ou sorte de l'écran
      release ??= acquireVideo();
      if (!release) return;
      v.play().catch((e: unknown) => {
        // Une pause demandée pendant le lancement n'est pas un refus
        if (!(e instanceof DOMException && e.name === "AbortError")) {
          stop();
          setFailedSrc(src);
        }
      });
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    }, { threshold: 0.2 });
    observer.observe(box);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      stop();
    };
  }, [on, near, src]);

  return (
    <span ref={holder} aria-hidden="true" className="kn-video-holder">
      {on && near && (
        <video
          key={src}
          ref={video}
          className="kn-video"
          src={src}
          style={style}
          muted
          loop
          playsInline
          preload="auto"
          disablePictureInPicture
          disableRemotePlayback
          tabIndex={-1}
          data-ready={readySrc === src || undefined}
          onPlaying={() => setReadySrc(src)}
          onError={() => setFailedSrc(src)}
        />
      )}
    </span>
  );
}
