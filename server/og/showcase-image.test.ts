import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { MOUNT_IDS, ORNAMENT_STYLES } from "@/lib/showcase/free/ornaments";
import { fixedScene, freeScene, type OgCardInfo, type OgFreeCardInput, type OgOrnamentInput } from "@/lib/showcase/og";

vi.mock("server-only", () => ({}));
// Aucune illustration distante dans les tests : chaque demande échoue (la carte garde son papier)
vi.stubGlobal("fetch", async () => new Response("hors ligne", { status: 503 }));

const { illustrationWidth, loadShowcaseAssets, renderShowcaseImage, titleSize } = await import("./showcase-image");
const { mountArt, ornamentArt } = await import("./showcase-art");

const info = (i: number, over: Partial<OgCardInfo> = {}): OgCardInfo => ({
  cardId: `c${i}`,
  name: `Carte ${i}`,
  rarity: ["MYTHIC", "LEGENDARY", "EPIC", "RARE", "COMMON", "GOLD"][i % 6],
  frame: "#c8a140",
  gold: false,
  spoiler: i === 3,
  imageUrl: `https://s4.anilist.co/file/anilistcdn/character/large/b${i}.jpg`,
  ...over,
});
const labels = { kicker: "Vitrine de Tristren", title: "Mes légendes", count: "8 cartes" };

/** Toutes les montures et tous les ornements prêts, sur une toile du format donné. */
function everything(format: "3x4" | "1x1" | "16x9") {
  let z = 0;
  const cards: OgFreeCardInput[] = MOUNT_IDS.map((mount, i) => ({ ...info(i), x: 1200 + (i % 4) * 2500, y: 2500 + Math.floor(i / 4) * 5000, w: 1500, rot: (i % 3) * 7 - 7, z: ++z, mount }));
  const ornaments: OgOrnamentInput[] = ORNAMENT_STYLES.map((s, i) => ({
    id: `o${i}`,
    kind: s.kind,
    style: s.id,
    text: s.kind === "TEXT" ? "Mes favoris" : s.kind === "SEAL" ? "夢" : null,
    x: 500 + ((i * 1300) % 9000),
    y: 500 + Math.floor(i / 7) * 1800,
    w: s.defaultW / 2,
    rot: i % 2 ? 8 : -5,
    flip: i % 3 === 0,
    z: ++z,
  }));
  return freeScene({ theme: format === "1x1" ? "none" : "gold", name: "Mes légendes", owner: "Tristren" }, format, cards, ornaments);
}

describe("image de partage d'une vitrine : le dessin", () => {
  it.each(["3x4", "1x1", "16x9"] as const)("%s : une image PNG de 1200 × 630 avec toutes les montures et tous les ornements", async (format) => {
    const scene = everything(format);
    const assets = await loadShowcaseAssets(scene);
    expect(assets.images.size).toBe(0);
    expect(assets.back).toMatch(/^data:image\/jpeg;base64,/);
    if (scene.theme === "gold") expect(assets.backdrop).toMatch(/^data:image\/jpeg;base64,/);
    else expect(assets.backdrop).toBeNull();
    const png = await renderShowcaseImage(scene, labels, assets);
    const meta = await sharp(png).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["png", 1200, 630]);
  }, 30_000);

  it("une disposition figée, sans nom", async () => {
    const scene = fixedScene({ theme: "urushi", name: null, owner: "Tristren" }, "FAN", [info(1), info(2), info(3), info(4), info(5)]);
    const png = await renderShowcaseImage(scene, { kicker: null, title: "Vitrine de Tristren", count: "5 cartes" }, await loadShowcaseAssets(scene));
    expect((await sharp(png).metadata()).width).toBe(1200);
  }, 30_000);

  it("dessins SVG des montures et des ornements : valides et gardés une fois faits", () => {
    for (const mount of MOUNT_IDS) {
      const art = mountArt(mount);
      if (mount === "shadow") expect(art).toBeNull();
      else expect(Buffer.from(art!.uri.split(",")[1], "base64").toString()).toMatch(/^<svg [^>]*viewBox="[^"]+"><defs>.*<\/svg>$/);
    }
    for (const style of ORNAMENT_STYLES) {
      const art = ornamentArt(style, false);
      if (style.kind === "STICKER" || (style.kind === "TEXT" && style.backing === "none")) expect(art).toBeNull();
      else expect(art?.uri).toMatch(/^data:image\/svg\+xml;base64,/);
      expect(ornamentArt(style, false)).toBe(art);
    }
  });

  it("illustrations réduites à la taille de leur carte, jamais sous 256 px", () => {
    expect(illustrationWidth(80)).toBe(256);
    expect(illustrationWidth(300)).toBe(320);
    expect(illustrationWidth(406)).toBe(448);
  });

  it("titre de la légende : la plus grande taille qui tient", () => {
    expect(titleSize("Vedettes", 600, 3, [64, 56, 50])).toBe(64);
    expect(titleSize("Ma très grande frise des héros de l'été", 300, 1, [34, 30, 26, 22])).toBe(22);
  });
});
