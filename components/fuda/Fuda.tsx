import { useTranslations } from "next-intl";
import Image from "next/image";
import { cardNumber } from "@/lib/catalog/display";
import { BASE_RARITIES, RARITY_SEAL, type Rarity } from "@/lib/catalog/rarity";
import { fxTier } from "@/lib/catalog/tiers";
import { FudaTilt } from "./FudaTilt";
import { artStyle as artStyleOf } from "@/lib/catalog/framing";
import { SpectralArt } from "./SpectralArt";
import { KinemaVideo } from "./KinemaVideo";
import type { CSSProperties, ReactNode } from "react";
import { resolveAppearance } from "@/lib/catalog/appearance";
import { isEngraved } from "@/lib/collection/copies";
import { useRarityDefinitions } from "@/lib/catalog/use-rarities";
import "./FudaEffects.css";
import "./FudaFace.css";
import "./FudaCopy.css";
import "./FudaSpectral.css";
import "./FudaKinema.css";

export type FudaCard = {
  name: string;
  nameNative: string | null;
  imageUrl: string;
  rank: number | null;
  rarity: Rarity;
  power: number;
  ki: number;
  appearance?: unknown;
  /** Nom de la forme d'une variante (« Gear 5 ») : remplace la série sur la ligne du bas. */
  formName?: string | null;
  /**
   * Personnage ou forme qui dévoile l'histoire : illustration floutée pour les joueurs en mode spoiler
   * (`data-spoiler="hide"` sur <html>, FudaFace.css). Le nom et les stats restent lisibles.
   */
  spoiler: boolean;
  /**
   * Clé d'univers de la carte (`series.universeId ?? series.id`, lib/spoiler.ts) : le joueur peut remettre en clair
   * les cartes spoil d'un univers. Absente (anciennes données), une carte spoil reste floutée.
   */
  spoilerKey?: string | null;
  /**
   * Exemplaire précis montré (prestige) : héritage (fleur de cerisier) et édition gravée (cartouche vermillon
   * « 初摺 17 / 25 »). Absent ou ordinaire : la fuda est inchangée, toutes les sources actuelles continuent de marcher.
   */
  copy?: FudaCopy | null;
};

/**
 * Héritage (0 à 5) et édition gravée : tirage, numéro, taille figée du tirage et sceau du tirage (« 初摺 »). Sans
 * tirage, l'exemplaire n'est pas gravé. Construit par fudaCopyOf (lib/prestige/printing.ts).
 */
export type FudaCopy = { heritage: number; printing?: number | null; serial?: number | null; size?: number | null; seal?: string | null };

/** Les cinq pétales de la fleur de cerisier, du pétale du haut dans le sens horaire. */
const PETAL_COUNT = 5;

/**
 * Pétale de cerisier pointé vers le haut (repère 100 × 100, cœur de la fleur en 50, 50) : étroit au cœur, rond et
 * large au bord, avec l'encoche en V du sakura au bout. Tourné de 72° pour chacun des cinq.
 */
const PETAL_PATH = "M50 50 C42 44 30 34 30 21 C30 12 38 7 45 9 L50 15 L55 9 C62 7 70 12 70 21 C70 34 58 44 50 50 Z";

function Petal({ index, gilded }: { index: number; gilded: boolean }) {
  return (
    <g transform={`rotate(${72 * index} 50 50)`}>
      <path d={PETAL_PATH} className={gilded ? "on" : "off"} />
      {gilded && <ellipse cx="41" cy="20" rx="3" ry="5.5" transform="rotate(-20 41 20)" className="glint" />}
      {/* Étamine sur l'axe du pétale : encre sur l'or, or sur le pétale éteint */}
      <path d="M50 50 L50 31" className={gilded ? "stamen-on" : "stamen-off"} />
      <circle cx="50" cy="30" r="3" className={gilded ? "anther-on" : "anther-off"} />
    </g>
  );
}

/**
 * Héritière : blason en fleur de cerisier au coin haut-droit, un pétale doré par prestige traversé (cinq au plus).
 * Lisible à toutes les tailles, et l'illustration reste intacte. Statique, comme toutes les marques d'exemplaire.
 */
export function HeritageMon({ level }: { level: number }) {
  const gilded = Math.min(Math.max(level, 0), PETAL_COUNT);
  if (gilded === 0) return null;
  return (
    <svg aria-hidden="true" className="fuda-mon" viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="48" className="disc" />
      {Array.from({ length: PETAL_COUNT }, (_, k) => (
        <Petal key={k} index={k} gilded={k < gilded} />
      ))}
      <circle cx="50" cy="50" r="6" className="heart" />
    </svg>
  );
}

/**
 * Le pétale que le rite de renaissance dore sur une héritière (le `index`-ième en partant du haut), posé exactement
 * sur le blason : à passer en `overlay` de la fuda.
 */
export function HeritagePetal({ index, className = "" }: { index: number; className?: string }) {
  return (
    <svg aria-hidden="true" className={`fuda-mon ${className}`} viewBox="0 0 100 100">
      <Petal index={Math.min(Math.max(index, 0), PETAL_COUNT - 1)} gilded />
      <circle cx="50" cy="50" r="6" className="heart" />
    </svg>
  );
}

/** Cartouche d'édition vermillon « 初摺 17 / 25 », accroché au bord du shikishi en miroir du numéro ; le n° 1 est à la feuille d'or. */
export function EditionCartouche({ copy }: { copy: FudaCopy }) {
  if (!isEngraved(copy)) return null;
  return (
    <span aria-hidden="true" className={`kn-ed${copy.serial === 1 ? " kn-ed-first" : ""}`}>
      {copy.seal && <i lang="ja" className="font-seal">{copy.seal}</i>}
      <span>{copy.size != null ? `${copy.serial} / ${copy.size}` : copy.serial}</span>
    </span>
  );
}

type FudaSize = "sm" | "md" | "lg";

// Cadre et papier par taille ; le contenu de la face suit la largeur réelle (container queries de FudaFace.css)
const layout: Record<FudaSize, { frame: string; inset: string; inner: string; sizes: string }> = {
  sm: {
    frame: "rounded-[7px]",
    inset: "inset-[3px]",
    inner: "rounded-[4px]",
    sizes: "(min-width: 1280px) 140px, (min-width: 1024px) 180px, (min-width: 768px) 25vw, 33vw",
  },
  md: {
    frame: "rounded-fuda",
    inset: "inset-1",
    inner: "rounded-[7px]",
    sizes: "(min-width: 768px) 240px, 50vw",
  },
  lg: {
    frame: "rounded-[14px]",
    inset: "inset-1.5",
    inner: "rounded-[9px]",
    sizes: "(min-width: 768px) 320px, 80vw",
  },
};

/** Sens du banc de nuées, stable pour un personnage (FNV-1a de son nom) : une grille ne se répète pas. */
function flipBank(name: string) {
  let h = 2166136261;
  for (const c of name) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 16777619);
  return (h >>> 0) % 2 === 1;
}

/**
 * Anneau lumineux (meilleure carte du récap, liseré BR). Une carte spectrale n'a pas de cadre : l'anneau
 * dessinerait un rectangle arrondi autour d'elle, la lueur suit donc les bords dissous de l'image.
 */
function glowStyle(glow: string | undefined, spectral: boolean): CSSProperties | undefined {
  if (!glow) return undefined;
  return spectral
    ? { filter: `drop-shadow(0 0 3px ${glow}) drop-shadow(0 0 18px ${glow})` }
    : { boxShadow: `0 0 0 2px ${glow}, 0 0 28px ${glow}` };
}

/** Colonnes du tanzaku : à partir de cinq signes, le nom japonais se coupe à son dernier séparateur. */
function tanzakuColumns(name: string) {
  if (name.length < 5) return [name];
  const at = Math.max(name.lastIndexOf("・"), name.lastIndexOf(" "), name.lastIndexOf("　"));
  return at > 0 && at < name.length - 1 ? [name.slice(0, at), name.slice(at + 1)] : [name];
}

/**
 * Carte (fuda) « Les Nuées d'or » : l'illustration couvre le papier 5:7 ; un banc de nuées dans la matière
 * de la rareté porte le shikishi (numéro, nom latin, série et stats 力 / 気), une nuée porte le sceau kanji et
 * un tanzaku le nom japonais vertical. `locked` affiche une silhouette sans jamais envoyer l'URL de l'image
 * au navigateur (fiches non découvertes, étape 3).
 */
export function Fuda({
  card,
  series,
  size = "md",
  variant = "default",
  locked = false,
  monochrome = false,
  preload = false,
  tilt = true,
  still = false,
  sizes,
  overlay,
  corner,
  glow,
  describeImage = size !== "sm",
  appear,
}: {
  card: FudaCard;
  series?: string;
  size?: FudaSize;
  /** En combat, les stats utilisent des libellés traduits et la rareté s'écrit sous le nom. */
  variant?: "default" | "battle";
  locked?: boolean;
  monochrome?: boolean;
  preload?: boolean;
  /** Désactivé pendant le glisser-déposer ou pour un préchargement invisible. */
  tilt?: boolean;
  /**
   * Carte figée (emplacements de la pile, grilles du récap) : ni inclinaison, ni reflets animés,
   * aucun écouteur. Les petites cartes nombreuses ne coûtent ainsi plus rien pendant les animations.
   */
  still?: boolean;
  sizes?: string;
  /** Posé sur la carte (pastilles, reflets de révélation) : il s'incline avec elle. */
  overlay?: ReactNode;
  /** Pastilles à droite, juste au-dessus du numéro (×2, « Acquise »). */
  corner?: ReactNode;
  /** Anneau lumineux (meilleure carte du récap) : porté par la carte, il suit son inclinaison. */
  glow?: string;
  /**
   * Texte alternatif « nom du personnage ». Vide par défaut en petite taille (le nom est déjà lu par
   * le lien parent) ; à activer quand la carte est dans un lien étiqueté ou masqué (`aria-hidden`),
   * pour la recherche d'images sans double lecture.
   */
  describeImage?: boolean;
  /**
   * Carte spectrale (Esprit) dans la révélation : « hidden » la tient invisible, « now » joue son apparition
   * fantôme dans le canvas. Sans effet sur les autres raretés.
   */
  appear?: "hidden" | "now";
}) {
  const t = useTranslations("fuda");
  const rarity = useTranslations("rarity");
  const battle = useTranslations("battle.board");
  const l = layout[size];
  const definitions = useRarityDefinitions();
  const definition = definitions.find((r) => r.key === card.rarity);
  const tier = BASE_RARITIES.indexOf(fxTier(card.rarity, definitions));
  const visual = resolveAppearance(definition?.appearance, card.appearance);
  // Esprit : illustration spectrale, même en gris (carte pas encore découverte du wiki, vente close) : la forme
  // reste celle de l'Esprit, seul le gris s'y ajoute. Le canvas WebGL ne vit que sur les grandes cartes animées.
  const spectral = !locked && visual.spectral === true;
  // Kinema : la pellicule se voit partout ; la vidéo et ses effets (grain, poussières, lumière) seulement sur une carte
  // vivante, pas en petite taille ni en gris (fiches pas découvertes, ventes closes)
  const kinema = !locked && visual.kinema === true;
  const kinemaLive = kinema && !still && size !== "sm" && !monochrome;
  const customStyle = {
    ...(visual.frame && { "--fuda-frame": visual.frame, "--fuda-frame-bg": visual.frame }),
    // Papier et encre réglés dans l'admin : le shikishi devient uni, dans ce papier
    ...(visual.paper && { "--kn-paper": visual.paper, "--kn-washi": visual.paper }),
    ...(visual.ink && { "--kn-ink": visual.ink, "--kn-muted": visual.ink, "--kn-kanji": visual.ink }),
    "--fx-color": visual.effectColor, "--fx-intensity": visual.intensity,
    "--fx-duration": `${8 / visual.speed}s`,
    ...glowStyle(glow, spectral),
  } as CSSProperties;
  const inBattle = variant === "battle";
  const native = !inBattle && !locked && card.nameNative ? tanzakuColumns(card.nameNative) : null;
  const longest = native ? Math.max(...native.map((part) => part.length)) : 0;
  const gilded = !locked && !monochrome && visual.artTone === "gold";
  const fullArt = !locked && visual.fullArt === true;
  const artStyle = artStyleOf(visual);
  const subtitle = (!locked && card.formName) || series || (inBattle ? rarity(card.rarity) : undefined);
  const flip = flipBank(card.name) ? " kn-flip" : "";
  // Anciennes données (copie d'un combat d'avant le mode spoiler) : champ absent = pas spoil
  const spoiler = !locked && card.spoiler === true;
  const spoilerAttr = spoiler ? { "data-spoiler": "" } : undefined;
  // Clé d'univers sur la fuda : les variables --kn-spoiler-* de la feuille des univers en clair héritent jusqu'à l'image
  const spoilerKey = spoiler && card.spoilerKey ? card.spoilerKey : undefined;
  // Exemplaire précis (prestige) : héritière et gravée ; rien pour une silhouette ni un exemplaire ordinaire
  const copy = !locked ? card.copy ?? null : null;
  const engraved = isEngraved(copy);
  const seal = visual.seal || definition?.seal || RARITY_SEAL[card.rarity];

  const content = (
    <div className={`fuda relative isolate aspect-[5/7] w-full overflow-hidden ${l.frame}`} data-rarity={card.rarity} data-full-art={fullArt || undefined} data-spectral={spectral || undefined} data-kinema={kinema || undefined} data-monochrome={(spectral && monochrome) || undefined} data-spoiler-u={spoilerKey} style={customStyle}>
      {/* Papier posé en absolu dans le cadre : sa hauteur ne dépend pas d'un pourcentage (WebKit la résolvait mal sous aspect-ratio) */}
      <div className={`fuda-paper absolute ${l.inset} overflow-hidden ${l.inner}`}>
        <div className="kn-art">
          {locked ? (
            <div className="kn-lock font-title text-sumi-muted/50">
              <span aria-hidden="true">?</span>
              <span className="sr-only">{t("locked")}</span>
            </div>
          ) : (
            <Image
              src={card.imageUrl}
              alt={describeImage ? t("imageAlt", { name: card.name }) : ""}
              fill
              sizes={sizes ?? l.sizes}
              preload={preload}
              draggable={false}
              className={`object-cover object-top${monochrome ? " grayscale" : ""}${gilded ? " fuda-art-gold" : ""}`}
              style={artStyle}
              {...spoilerAttr}
            />
          )}
          {gilded && <span aria-hidden="true" className="fuda-gilt" />}
          {spectral && !still && size !== "sm" && (
            <SpectralArt
              src={card.imageUrl}
              name={card.name}
              focalX={visual.focalX}
              focalY={visual.focalY}
              zoom={visual.zoom}
              mirror={visual.mirror}
              rotate={visual.rotate}
              panX={visual.panX}
              panY={visual.panY}
              strength={visual.spectralStrength}
              grain={visual.spectralGrain}
              idle={visual.spectralIdle}
              tint={visual.frame}
              veil={fullArt}
              spoiler={spoiler}
              spoilerKey={spoilerKey}
              appear={appear}
            />
          )}
          {kinemaLive && visual.videoUrl && <KinemaVideo src={visual.videoUrl} style={artStyle} spoiler={spoiler} spoilerKey={spoilerKey} />}
          <span aria-hidden="true" className="kn-grain" />
          {/* Étiquette visible seulement en mode spoiler (display: none sinon, donc muette aussi pour les lecteurs d'écran) */}
          {spoiler && <span className="kn-spoiler"><span className="font-title">{t("spoiler")}</span></span>}
        </div>

        {/* Banc de nuées dans la matière de la rareté : trait du contour et poudre d'or */}
        <span aria-hidden="true" className={`kn-bank${flip}`}>
          <i className="kn-ln" />
          <i className="kn-sn" />
        </span>
        {card.rarity === "AR" && <span aria-hidden="true" className={`kn-ar${flip}`} />}
        {kinema && (
          <span aria-hidden="true" className="kn-film">
            <i className="kn-perf kn-perf-l"><b className="kn-code">{`${seal} 35 ▸ ${card.rank === null ? "—" : cardNumber(card.rank)}`}</b></i>
            <i className="kn-perf kn-perf-r"><b className="kn-code">▸ 24 ▸ 25 ▸ 26</b></i>
            {kinemaLive && <><i className="kn-leak" /><i className="kn-fgrain" /><i className="kn-dust" /><i className="kn-dust" /><i className="kn-dust" /></>}
          </span>
        )}
        {/* Carte spectrale (Esprit) : ni cadre ni sceau, seule l'illustration flotte */}
        {!spectral && (
          <span aria-hidden="true" className="kn-sc">
            <i className="kn-ln" />
            <span className="kn-seal font-seal">{seal}</span>
          </span>
        )}
        {native && (
          <span lang="ja" className="kn-tz" style={longest > 7 ? ({ "--kn-tzl": longest } as CSSProperties) : undefined}>
            {native.map((part, i) => (
              <b key={i}>{part}</b>
            ))}
          </span>
        )}

        <div className="kn-shk">
          {card.rank === null ? (
            <span lang="ja" className="kn-no">
              {t("unnumbered")}
            </span>
          ) : (
            <span className="kn-no">{t("number", { number: cardNumber(card.rank) })}</span>
          )}
          {engraved && <EditionCartouche copy={copy} />}
          <p className="kn-name font-title">{locked ? t("unknown") : card.name}</p>
          <p className="kn-l2">
            {subtitle && <span className="kn-sub">{subtitle}</span>}
            {!locked && (
              <span className="kn-st">
                <span>
                  <span className="sr-only">{t("power", { value: card.power })}</span>
                  <span aria-hidden="true">
                    <i className={inBattle ? undefined : "font-seal"}>{inBattle ? battle("attackShort") : "力"}</i>
                    {card.power}
                  </span>
                </span>
                <span>
                  <span className="sr-only">{t("ki", { value: card.ki })}</span>
                  <span aria-hidden="true">
                    <i className={inBattle ? undefined : "font-seal"}>{inBattle ? battle("defenseShort") : "気"}</i>
                    {card.ki}
                  </span>
                </span>
              </span>
            )}
          </p>
        </div>
        {corner && <span className="kn-corner">{corner}</span>}
      </div>
      {/* Full Art : le personnage détouré passe devant le cadre, sous le nom et les reflets */}
      {fullArt && visual.cutoutUrl && <span aria-hidden="true" className="kn-cutout" {...spoilerAttr}><Image src={visual.cutoutUrl} alt="" fill sizes={sizes ?? l.sizes} draggable={false} className="object-cover object-top" style={artStyle} /></span>}
      {/* Effet de matière (laque, or, nacre) au-dessus de la carte, à partir d'Épique */}
      {!locked && !monochrome && visual.effects === undefined && tier >= BASE_RARITIES.indexOf("EPIC") && (
        <span aria-hidden="true" className="fuda-sheen" />
      )}
      {!locked && !monochrome && visual.effects?.map((effect) => <span key={effect} aria-hidden="true" className={`fuda-effect fuda-effect-${effect}`} />)}
      {copy && copy.heritage > 0 && (
        <>
          <HeritageMon level={copy.heritage} />
          {/* Une gravée qui a un niveau reste une gravée : elle n'est pas lue « carte Prestige » */}
          <span className="sr-only">{t(engraved ? "level" : "heritage", { level: copy.heritage })}</span>
        </>
      )}
      {engraved && (
        <span className="sr-only">
          {copy.size != null
            ? t("printing", { seal: copy.seal ?? "", serial: copy.serial, size: copy.size })
            : t("printingShort", { seal: copy.seal ?? "", serial: copy.serial })}
        </span>
      )}
      {/* Gravée en tout petit format (sans shikishi) : un coin vermillon */}
      {engraved && <span aria-hidden="true" className="fuda-ed-pin" />}
      {overlay && <div className="pointer-events-none absolute inset-0 z-30">{overlay}</div>}
    </div>
  );

  if (still) return content;
  return tilt || visual.effects?.length ? <FudaTilt rotate={tilt && visual.tilt > 0} angle={visual.tilt} reactive={visual.reactive}>{content}</FudaTilt> : content;
}
