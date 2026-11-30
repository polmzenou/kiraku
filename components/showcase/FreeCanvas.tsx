import type { CSSProperties, ReactNode, Ref } from "react";
import type { FreeComposition, FreeShowcaseOrnament } from "@/lib/showcase/content";
import { freeCardSizing } from "@/lib/showcase/free/formats";
import { canvasRatio, mountVars, nodeVars } from "@/lib/showcase/free/render";
import { FreeOrnament, type OrnamentEdit } from "./FreeOrnament";
import { CARD_RADIUS_PX, RarityHalo } from "./RarityHalo";
import "./free-mounts.css";
import "./showcase.css";

/** Contenu d'une carte de la toile, dans l'ordre de `composition.cards` (importance). */
export type FreeSlot = {
  node: ReactNode;
  /** Clé de rareté de la carte (effet autour d'elle). */
  rarity?: string | null;
  selected?: boolean;
};

/**
 * Toile d'une vitrine libre, au format choisi : cartes (avec leur monture) et ornements placés par leur centre, en %
 * de la toile, tournés et rangés par plan (z-index) dans un seul contexte d'empilement ; ce qui dépasse est coupé.
 * L'ordre du DOM est celui d'importance (lecteurs d'écran), le dessin suit les plans. Sans hook : la scène la rend
 * côté serveur, la visionneuse et le compositeur côté client avec leurs propres cartes. Elle prend toute la largeur
 * de son parent, au format de la toile (la scène l'ajuste dans son décor, showcase.css).
 */
export function FreeCanvas({
  composition,
  slots,
  label,
  halo = false,
  decor = false,
  listRef,
  slotRef,
  ornamentEdit,
  children,
}: {
  composition: FreeComposition;
  slots: readonly FreeSlot[];
  label: string;
  /** Effet de rareté autour des cartes (pas en galerie ni dans la visionneuse). */
  halo?: boolean;
  /** Toile posée sur un décor (couleurs des ornements prévues pour un fond sombre), sinon sur la page. */
  decor?: boolean;
  listRef?: Ref<HTMLOListElement>;
  slotRef?: (index: number, el: HTMLLIElement | null) => void;
  /** Compositeur : chaque ornement devient un bouton saisissable. */
  ornamentEdit?: (ornament: FreeShowcaseOrnament) => OrnamentEdit;
  /** Par-dessus la toile, dans son cadre (bouton « Voir en grand »…) : jamais coupé par ses bords. */
  children?: ReactNode;
}) {
  const { format, cards, ornaments } = composition;
  return (
    <div
      className="vt-free-frame"
      data-format={format}
      data-decor={decor ? "" : undefined}
      // Toile vide (seul son propriétaire la voit) : ses bords en pointillés
      data-empty={cards.length === 0 && ornaments.length === 0 ? "" : undefined}
      style={{ "--free-ratio": canvasRatio(format) } as CSSProperties}
    >
      <div className="vt-free">
        <ol ref={listRef} aria-label={label} className="vt-fcards">
          {cards.map((card, i) => {
            const slot = slots[i];
            const radius = CARD_RADIUS_PX[freeCardSizing(card.w, format).size];
            return (
              <li
                key={card.cardId}
                ref={slotRef ? (el) => slotRef(i, el) : undefined}
                className="vt-fnode"
                data-slot={i + 1}
                style={{ ...nodeVars(card), "--fc-r": `${radius}px` } as CSSProperties}
              >
                <div className="vt-fmount" data-mount={card.mount} style={mountVars(card.mount) as CSSProperties}>
                  <span aria-hidden="true" className="vt-fm" />
                  <div className="vt-fcard" data-selected={slot?.selected || undefined}>
                    {halo ? (
                      <RarityHalo rarity={slot?.rarity} delay={i * 0.83} radius={radius}>
                        {slot?.node}
                      </RarityHalo>
                    ) : (
                      slot?.node
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
        {ornaments.length > 0 && (
          <div className="vt-forns">
            {ornaments.map((o) => (
              <FreeOrnament key={o.id} ornament={o} edit={ornamentEdit?.(o)} />
            ))}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
