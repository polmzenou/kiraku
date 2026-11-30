// Vignettes des thèmes de vitrine (public/vitrines/<thème>/thumb-v<version>.webp), réduites depuis l'image fixe 3:4 du
// thème (still-mobile-v<version>.webp, 1086 × 1448, refaite par npm run vitrines:assets), et fonds des images de partage
// (public/vitrines/<thème>/og-v<version>.jpg, 1200 × 630), recadrés depuis l'image fixe 16:9 (still-desktop-v<version>.webp).
//   npm run vitrines:thumbs   (à relancer après npm run vitrines:assets)
// Le choix du thème (vignettes de 68 px de haut) et l'étagère du profil (cartes de 160 px de large) affichaient
// l'image fixe entière : 900 Ko pour les sept vignettes du sélecteur. 480 px de large couvrent ces deux tailles sur un
// écran à 3 pixels par point. Vignette et fond de partage portent la version de l'image fixe ; les anciens sont retirés.
// Les images de partage (server/og/showcase-image.tsx) lisent leurs fonds et le dos des cartes en JPEG : Satori ne
// décode pas le WebP, et aucune conversion par sharp n'a lieu au moment du rendu.
import { readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const WIDTH = 480;
const OG = { width: 1200, height: 630 };
/** Dos des cartes retournées (spoilers) dans les images de partage : public/card-backs/og-standard-v1.jpg. */
const OG_BACK = { source: "standard.webp", name: "og-standard-v1.jpg", width: 320 };
const ROOT = path.join(import.meta.dirname, "..");
const DIR = path.join(ROOT, "public", "vitrines");

/** Écrit `name` dans `dir` et retire ses anciennes versions (même motif, autre nom). */
function replace(dir, name, buffer, pattern) {
  writeFileSync(path.join(dir, name), buffer);
  for (const old of readdirSync(dir)) if (pattern.test(old) && old !== name) unlinkSync(path.join(dir, old));
}

let before = 0;
let after = 0;
for (const theme of readdirSync(DIR)) {
  const dir = path.join(DIR, theme);
  const still = readdirSync(dir).find((name) => /^still-mobile-v\d+\.webp$/.test(name));
  if (!still) continue;
  const version = /-v(\d+)\.webp$/.exec(still)[1];
  const name = `thumb-v${version}.webp`;
  const buffer = await sharp(path.join(dir, still)).resize({ width: WIDTH }).webp({ quality: 78, effort: 6 }).toBuffer();
  replace(dir, name, buffer, /^thumb-v\d+\.webp$/);
  before += statSync(path.join(dir, still)).size;
  after += buffer.length;
  console.log(`${theme} : ${name}, ${(buffer.length / 1024).toFixed(1)} Ko`);

  const desktop = `still-desktop-v${version}.webp`;
  const og = `og-v${version}.jpg`;
  const jpeg = await sharp(path.join(dir, desktop)).resize({ ...OG, fit: "cover" }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
  replace(dir, og, jpeg, /^og-v\d+\.jpg$/);
  console.log(`${theme} : ${og}, ${(jpeg.length / 1024).toFixed(1)} Ko`);
}
console.log(`Images fixes ${(before / 1024).toFixed(0)} Ko → vignettes ${(after / 1024).toFixed(0)} Ko`);

const backs = path.join(ROOT, "public", "card-backs");
const back = await sharp(path.join(backs, OG_BACK.source)).resize({ width: OG_BACK.width }).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
writeFileSync(path.join(backs, OG_BACK.name), back);
console.log(`Dos des cartes : ${OG_BACK.name}, ${(back.length / 1024).toFixed(1)} Ko`);
