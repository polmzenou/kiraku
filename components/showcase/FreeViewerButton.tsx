"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { FreeComposition } from "@/lib/showcase/content";
import type { ShowcaseThemeId } from "@/lib/showcase/theme-registry";

// « Voir en grand » d'une vitrine libre : un bouton rond dans le coin de la toile (rendu avec la page), la visionneuse
// chargée seulement à la demande, et préchargée dès que le doigt ou la souris s'en approche (ou le focus).
const FreeViewer = dynamic(() => import("./FreeViewer").then((mod) => mod.FreeViewer), { ssr: false });

function preload() {
  void import("./FreeViewer");
}

export function FreeViewerButton({
  composition,
  theme,
  name,
  label,
}: {
  composition: FreeComposition;
  theme: ShowcaseThemeId;
  /** Nom de la vitrine (titre de la visionneuse). */
  name: string;
  /** Libellé de la toile pour les lecteurs d'écran (« Nom, n cartes »). */
  label: string;
}) {
  const t = useTranslations("showcase.viewer");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="vt-free-zoom"
        aria-label={t("open")}
        title={t("open")}
        aria-haspopup="dialog"
        onPointerEnter={preload}
        onFocus={preload}
        onClick={() => setOpen(true)}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5" />
        </svg>
      </button>
      {open && <FreeViewer composition={composition} theme={theme} name={name} label={label} onClose={() => setOpen(false)} />}
    </>
  );
}
