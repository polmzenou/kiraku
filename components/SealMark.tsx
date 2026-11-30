/**
 * Sceau carré vermillon (hanko) portant des kanji, ex. 気楽 pour le logo. `hat` : le sceau du logo porte un petit bonnet
 * de Noël, affiché seulement quand la mise en page pose data-season="noel" (réglage decor.christmasHat, lib/season.ts).
 */
export function SealMark({ glyphs, size = 44, hat = false }: { glyphs: string; size?: number; hat?: boolean }) {
  const vertical = glyphs.length > 1;
  return (
    <span
      aria-hidden="true"
      className="relative inline-flex shrink-0 items-center justify-center rounded-[4px] bg-shu-btn font-seal leading-none text-washi-paper"
      style={{
        width: size,
        height: size,
        fontSize: vertical ? size * 0.4 : size * 0.62,
        writingMode: vertical ? "vertical-rl" : undefined,
      }}
    >
      {glyphs}
      {hat && <ChristmasHat size={size} />}
    </span>
  );
}

/** Bonnet posé de biais sur le coin haut droit du sceau : laine rouge profond, bordure et pompon en crème washi. */
function ChristmasHat({ size }: { size: number }) {
  return (
    <svg
      viewBox="0 0 40 32"
      aria-hidden="true"
      focusable="false"
      className="seal-hat pointer-events-none absolute hidden noel:block"
      style={{ width: size * 0.82, height: size * 0.66, top: -size * 0.36, right: -size * 0.3, transform: "rotate(16deg)" }}
    >
      <path d="M4 25C7 14 14 6.5 24.5 5c5.5-.7 10 1.5 11.9 6-3.4-.8-6 1.4-5.8 5.8L32.5 25Z" fill="#A3212B" />
      <path d="M4 25C7 14 14 6.5 24.5 5 17.5 9 12.5 16 11.5 25Z" fill="#7C1820" fillOpacity=".55" />
      <rect x="1.5" y="21.5" width="34" height="8.5" rx="4.25" fill="#F3ECDF" stroke="#1F1B17" strokeOpacity=".22" strokeWidth=".8" />
      <circle cx="36" cy="11.5" r="3.8" fill="#F3ECDF" stroke="#1F1B17" strokeOpacity=".22" strokeWidth=".8" />
    </svg>
  );
}
