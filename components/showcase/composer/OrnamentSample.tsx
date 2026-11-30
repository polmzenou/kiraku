import type { CSSProperties } from "react";
import type { FreeShowcaseOrnament } from "@/lib/showcase/content";
import { type OrnamentStyle } from "@/lib/showcase/free/ornaments";
import { FreeOrnament } from "../FreeOrnament";

/**
 * Échantillon d'un ornement (palette, choix du style, aperçu d'une étiquette) : le vrai rendu de la toile, centré dans
 * une boîte au format de son style ou à `ratio`, sur le fond du décor (`decor`) ou de la page. `fill` : part de la
 * largeur de la boîte qu'il occupe ; `fit` « width » : il prend cette largeur même s'il est bien plus large que haut
 * (vignette des calques), sinon il tient aussi dans la hauteur de la boîte.
 */
export function OrnamentSample({
  style,
  text,
  flip = false,
  ratio,
  fill = 0.9,
  decor = false,
  fit = "contain",
  className = "",
}: {
  style: OrnamentStyle;
  text?: string;
  flip?: boolean;
  ratio?: number;
  fill?: number;
  decor?: boolean;
  fit?: "contain" | "width";
  className?: string;
}) {
  const box = ratio ?? style.ratio;
  // Plus haut que large dans sa boîte : sa largeur suit la hauteur de la boîte
  const w = fit === "width" ? fill : Math.min(fill, (fill * box) / style.ratio);
  const ornament: FreeShowcaseOrnament = {
    id: "sample",
    kind: style.kind,
    style: style.id,
    text: text ?? null,
    x: 5000,
    y: 5000,
    w: Math.round(w * 10_000),
    rot: 0,
    z: 1,
    flip,
  };
  return (
    <span
      aria-hidden="true"
      className={`vt-free-frame vc-orn-sample ${className}`}
      data-decor={decor ? "" : undefined}
      style={{ "--free-ratio": box } as CSSProperties}
    >
      <span className="vt-free">
        <FreeOrnament ornament={ornament} />
      </span>
    </span>
  );
}
