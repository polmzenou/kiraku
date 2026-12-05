import { coinCount, coinPath, landsAt, type Point } from "@/lib/economy/zeni-flight";
import { liteFx, prefersReducedMotion } from "@/lib/motion-pref-dom";

// Pièces de Zeni qui volent d'un bouton « Réclamer » jusqu'au solde de l'en-tête (HeaderBalance). Le solde affiché
// est figé dès le clic (le refresh() de l'action apporte le nouveau solde avant le vol), puis il monte quand les
// pièces arrivent. Web Animations, transform et opacity seulement ; le CSS du mouvement réduit ne couvrant pas
// element.animate(), le réglage est lu ici.

/** Diffusé sur `window` : le solde affiché de l'en-tête attend. */
export const ZENI_HOLD = "kiraku:zeni-hold";
/** Diffusé sur `window` : le solde rattrape la vraie valeur, en montant sur `countMs` (0 : d'un coup). */
export const ZENI_RELEASE = "kiraku:zeni-release";
export type ZeniReleaseDetail = { countMs: number };

export type ZeniRelease = (countMs?: number) => void;

/** Fige le solde de l'en-tête ; la fonction rendue le libère (une seule fois). */
export function holdBalance(): ZeniRelease {
  window.dispatchEvent(new Event(ZENI_HOLD));
  let done = false;
  return (countMs = 0) => {
    if (done) return;
    done = true;
    window.dispatchEvent(new CustomEvent<ZeniReleaseDetail>(ZENI_RELEASE, { detail: { countMs } }));
  };
}

const COIN = 20;
const HALO = 64;

const centerOf = (r: DOMRect): Point => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

function coinNode(layer: HTMLElement): HTMLSpanElement {
  // Même dessin que ZeniCoin : pièce ronde et dorée, percée d'un trou carré
  const coin = document.createElement("span");
  coin.className = "absolute top-0 left-0 flex items-center justify-center rounded-full bg-kin opacity-0 shadow-[inset_0_-2px_0_rgb(0_0_0/0.25),0_2px_6px_rgb(0_0_0/0.3)]";
  coin.style.width = coin.style.height = `${COIN}px`;
  const hole = document.createElement("span");
  hole.className = "rounded-[1px] bg-bg";
  hole.style.width = hole.style.height = `${COIN * 0.3}px`;
  coin.appendChild(hole);
  layer.appendChild(coin);
  return coin;
}

/**
 * Lance les pièces depuis `from` (zone du bouton, repère de la fenêtre). Sans solde visible dans l'en-tête ou en
 * mouvement réduit, rien ne vole et le solde est libéré tout de suite.
 */
export function flyZeni(from: DOMRect, amount: number, release: ZeniRelease) {
  const target = document.querySelector<HTMLElement>("[data-zeni-target]");
  const box = target?.getBoundingClientRect();
  if (!target || !box || box.width === 0 || amount <= 0 || prefersReducedMotion()) return release(0);

  const lite = liteFx();
  const n = coinCount(amount, lite ? "lite" : "full");
  const start = centerOf(from);
  const end = centerOf(box);
  const paths = Array.from({ length: n }, (_, i) => coinPath(i, n, start, end));
  const first = Math.min(...paths.map(landsAt));
  const last = Math.max(...paths.map(landsAt));

  // Calque posé dans <body> : il survit au démontage du bouton et au changement d'onglet
  const layer = document.createElement("div");
  layer.className = "pointer-events-none fixed inset-0 z-50 overflow-hidden";
  layer.setAttribute("aria-hidden", "true");
  document.body.appendChild(layer);

  const anims = paths.map((path) =>
    coinNode(layer).animate(
      path.frames.map((f) => ({
        transform: `translate(${f.x - COIN / 2}px, ${f.y - COIN / 2}px) rotate(${f.rotate}deg) scale(${f.scale})`,
        opacity: f.opacity,
        offset: f.offset,
      })),
      { duration: path.duration, delay: path.delay, fill: "both", easing: "linear" },
    ),
  );

  // Arrivée : la pièce de l'en-tête rebondit dans un halo doux (dégradé qui s'efface, sans bord)
  target.animate([{ transform: "scale(1)" }, { transform: "scale(1.35)", offset: 0.3 }, { transform: "scale(1)" }], {
    duration: last - first + 380,
    delay: first,
    easing: "cubic-bezier(.2,.8,.25,1)",
  });
  if (!lite) {
    const halo = document.createElement("span");
    halo.className = "absolute top-0 left-0 rounded-full bg-[radial-gradient(circle,var(--color-kin)_0%,transparent_68%)] opacity-0";
    halo.style.width = halo.style.height = `${HALO}px`;
    layer.appendChild(halo);
    const at = `translate(${end.x - HALO / 2}px, ${end.y - HALO / 2}px)`;
    anims.push(
      halo.animate(
        [
          { transform: `${at} scale(.3)`, opacity: 0 },
          { transform: `${at} scale(1)`, opacity: 0.55, offset: 0.3 },
          { transform: `${at} scale(1.3)`, opacity: 0 },
        ],
        { duration: last - first + 600, delay: first, fill: "both", easing: "ease-out" },
      ),
    );
  }

  // Le chiffre monte pendant que les pièces arrivent
  setTimeout(() => release(last - first + 250), first);
  void Promise.allSettled(anims.map((a) => a.finished)).then(() => layer.remove());
}
