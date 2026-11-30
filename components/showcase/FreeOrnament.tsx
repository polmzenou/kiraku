import type { CSSProperties } from "react";
import type { FreeShowcaseOrnament } from "@/lib/showcase/content";
import { ornamentStyle } from "@/lib/showcase/free/ornaments";
import { labelFit, nodeVars } from "@/lib/showcase/free/render";
import "./free-ornaments.css";

/**
 * Ornement d'une vitrine libre, placé sur la toile (FreeCanvas) : étiquette de texte, sceau, ruban washi ou sticker,
 * dessinés en CSS (free-ornaments.css) à partir du registre (lib/showcase/free/ornaments.ts). Sans hook : rendu par le
 * serveur, comme dans la visionneuse et le compositeur. Le miroir (`flip`) retourne le support, jamais les lettres
 * ni le kanji. Un style inconnu, ou un sticker dont les images ne sont pas prêtes, ne rend rien.
 */
export function FreeOrnament({ ornament }: { ornament: FreeShowcaseOrnament }) {
  const style = ornamentStyle(ornament.style);
  if (!style || style.kind !== ornament.kind) return null;
  const base = { ...nodeVars(ornament), "--ar": style.ratio } as Record<string, string | number>;
  const flip = ornament.flip || undefined;

  switch (style.kind) {
    case "TEXT": {
      const text = ornament.text ?? "";
      if (text === "") return null;
      const fit = labelFit(style, text);
      return (
        <div
          className="vt-forn"
          data-kind="TEXT"
          data-font={style.font}
          data-tone={style.tone}
          data-backing={style.backing}
          data-flip={flip}
          style={{ ...base, "--orn-fs": `${fit.fontSize}cqw`, "--orn-pad": `${fit.padX}cqw` } as CSSProperties}
        >
          {style.backing !== "none" && <span aria-hidden="true" className="vt-forn-bg" />}
          {/* Texte saisi par le joueur : échappé par React, sur une seule ligne */}
          <span className="vt-forn-text">{text}</span>
        </div>
      );
    }
    case "SEAL":
      return (
        <div aria-hidden="true" className="vt-forn" data-kind="SEAL" data-shape={style.shape} data-tone={style.tone} data-flip={flip} style={base as CSSProperties}>
          <span className="vt-forn-bg" />
          {ornament.text && (
            <span lang="ja" className="vt-forn-kanji">
              {ornament.text}
            </span>
          )}
        </div>
      );
    case "WASHI":
      return (
        <div aria-hidden="true" className="vt-forn" data-kind="WASHI" data-pattern={style.pattern} data-tone={style.tone} data-flip={flip} style={base as CSSProperties}>
          <span className="vt-forn-bg" />
          <span className="vt-forn-pattern" />
        </div>
      );
    case "STICKER":
      // Images pas encore générées : rien (le style reste « bientôt » dans le compositeur)
      if (!style.ready) return null;
      return (
        <div aria-hidden="true" className="vt-forn" data-kind="STICKER" data-flip={flip} style={base as CSSProperties}>
          {/* eslint-disable-next-line @next/next/no-img-element -- fichier public déjà dimensionné, sans optimisation */}
          <img src={style.assets.web} alt="" loading="lazy" decoding="async" draggable={false} className="vt-forn-img" />
        </div>
      );
  }
}
