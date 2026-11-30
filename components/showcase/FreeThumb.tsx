import type { CSSProperties } from "react";
import type { FreeThumb as FreeThumbData } from "@/lib/showcase/content";
import { ornamentStyle } from "@/lib/showcase/free/ornaments";
import { canvasRatio, pbToPercent } from "@/lib/showcase/free/render";
import "./showcase.css";

/**
 * Vignette d'une vitrine libre (étagère du profil, choix de la vitrine de l'event) : la toile à son format, ses
 * cartes (la plus grande en or) et ses ornements en touches de couleur, dans l'ordre des plans. Décorative : le nom
 * et la disposition sont écrits à côté. Sans hook. `className` règle sa hauteur ou sa largeur.
 */
export function FreeThumb({ thumb, className = "" }: { thumb: FreeThumbData; className?: string }) {
  // Vedette : la première des plus grandes cartes
  const widest = Math.max(0, ...thumb.nodes.map((n) => (n.kind === "card" ? n.w : 0)));
  const hero = thumb.nodes.findIndex((n) => n.kind === "card" && n.w === widest);
  return (
    <span aria-hidden="true" className={`vt-fthumb ${className}`} data-format={thumb.format} style={{ "--free-ratio": canvasRatio(thumb.format) } as CSSProperties}>
      {thumb.nodes.map((n, i) => {
        const place = { "--x": pbToPercent(n.x), "--y": pbToPercent(n.y), "--w": pbToPercent(n.w), "--rot": `${Math.round(n.rot)}deg`, zIndex: i + 1 };
        if (n.kind === "card") {
          return <span key={i} data-node="card" data-hero={i === hero ? "" : undefined} style={place as CSSProperties} />;
        }
        const style = ornamentStyle(n.style);
        if (!style || style.kind !== n.ornament || (style.kind === "STICKER" && !style.ready)) return null;
        return <span key={i} data-node={n.ornament} style={{ ...place, "--ar": style.ratio } as CSSProperties} />;
      })}
    </span>
  );
}
