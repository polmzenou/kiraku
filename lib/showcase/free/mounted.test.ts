import { describe, expect, it } from "vitest";
import { LAYOUT_IDS, SHOWCASE_LAYOUTS } from "../layouts";
import { THEME_IDS } from "../theme-registry";
import { arrange, ARRANGEMENTS } from "./arrange";
import { canvasIso, FREE_FORMATS, minCardWidth, type FreeFormat } from "./formats";
import { boundsOf, boxesCollide, corners, type Box } from "./geometry";
import { nodeBox, type FreeCardNode } from "./model";
import { cardInMounted, maxMargins, mountedBox, mountMargins, NO_MARGINS, outerBox } from "./mounted";
import { MOUNT_IDS, MOUNTS, themeMount, type MountId } from "./ornaments";
import { appendCards, placeNewCards } from "./placement";
import { layoutToComposition, layoutToFree } from "./templates";

/** La boîte (et ses coins tournés) est-elle dans la toile, à `tol` près ? */
function inside(box: Box, format: FreeFormat, tol = 1): boolean {
  const { w, h } = canvasIso(format);
  const r = boundsOf(box);
  return r.minX >= -tol && r.minY >= -tol && r.maxX <= w + tol && r.maxY <= h + tol;
}

const node = (p: { x: number; y: number; w: number; rot: number }, mount: MountId, i = 0): FreeCardNode => ({ kind: "card", cardId: `c${i}`, ...p, mount });

describe("boîte montée d'une carte", () => {
  it("couvre la carte et ses marges, en fraction de sa largeur, dans son repère", () => {
    const card: Box = { cx: 1000, cy: 2000, w: 1000, h: 1400, rot: 0 };
    const m = MOUNTS.kakejiku;
    const b = mountedBox(card, m);
    expect(b.w).toBeCloseTo(1000 * (1 + m.l + m.r));
    expect(b.h).toBeCloseTo(1400 + 1000 * (m.t + m.b));
    const r = boundsOf(b);
    expect(r.minY).toBeCloseTo(2000 - 700 - 1000 * m.t);
    expect(r.maxY).toBeCloseTo(2000 + 700 + 1000 * m.b);
    expect(r.minX).toBeCloseTo(1000 - 500 - 1000 * m.l);
    // Sans monture : la carte elle-même
    expect(mountedBox(card, NO_MARGINS)).toEqual(card);
  });

  it("tourne avec la carte : la monture reste du même côté de la carte", () => {
    const card: Box = { cx: 0, cy: 0, w: 1000, h: 1400, rot: 90 };
    const b = mountedBox(card, MOUNTS.ema);
    // Tournée d'un quart de tour, le haut de l'ema (marge haute) est à droite
    const rightmost = Math.max(...corners(b).map((p) => p.x));
    expect(rightmost).toBeCloseTo(700 + 1000 * MOUNTS.ema.t);
  });

  it("cardInMounted est l'inverse de mountedBox, à toute rotation", () => {
    for (const mount of MOUNT_IDS) {
      for (const rot of [0, 15, -90, 180]) {
        const card = cardInMounted({ x: 3000, y: 4000 }, 1200, mountMargins(mount), rot);
        const b = mountedBox(card, mountMargins(mount));
        expect(b.cx).toBeCloseTo(3000);
        expect(b.cy).toBeCloseTo(4000);
        expect(card.rot).toBe(rot);
      }
    }
  });

  it("marges les plus grandes côté par côté ; ornement tel quel", () => {
    expect(maxMargins([MOUNTS.kakejiku, MOUNTS.ema, MOUNTS.shelf])).toEqual({ t: 0.32, r: 0.12, b: 0.42, l: 0.12 });
    const orn = { kind: "ornament" as const, ornament: "SEAL" as const, style: "seal-maru-shu", x: 5000, y: 5000, w: 1000, rot: 0, flip: false };
    expect(outerBox(orn, "1x1")).toEqual(nodeBox(orn, "1x1"));
  });
});

const formats = FREE_FORMATS;

describe("modèles avec l'habillage des décors (image de partage des vitrines figées)", () => {
  const themed = THEME_IDS.flatMap((theme) => LAYOUT_IDS.flatMap((id) => formats.map((format) => [theme, id, format] as const)));

  it.each(themed)("%s, %s en %s : aucune monture coupée par la toile", (theme, id, format) => {
    const cap = SHOWCASE_LAYOUTS[id].capacity;
    const comp = layoutToComposition(id, format, Array.from({ length: cap }, (_, i) => `k${i}`), { mountOf: (hero) => themeMount(theme, hero) });
    for (const n of comp.nodes) {
      const tol = n.kind === "card" && n.w === minCardWidth(format) ? 400 : 1;
      expect(inside(outerBox(n, format), format, tol), `${n.kind === "card" ? n.cardId : ""}`).toBe(true);
    }
  });

  it.each(themed.filter(([, id]) => SHOWCASE_LAYOUTS[id].kind !== "fan"))("%s, %s en %s : les montures ne se chevauchent pas", (theme, id, format) => {
    const cap = SHOWCASE_LAYOUTS[id].capacity;
    const comp = layoutToComposition(id, format, Array.from({ length: cap }, (_, i) => `k${i}`), { mountOf: (hero) => themeMount(theme, hero) });
    const boxes = comp.nodes.map((n) => outerBox(n, format));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(boxesCollide(boxes[i], boxes[j]), `${i}/${j}`).toBe(false);
  });

  it("vedette au rouleau : la plus grande, et son rouleau tient dans la hauteur de ses rangées", () => {
    for (const format of formats) {
      const slots = layoutToFree("FEATURED_4", format, 5, 0, (hero) => (hero ? "kakejiku" : "shelf"));
      expect(slots[0].w).toBeGreaterThan(Math.max(...slots.slice(1).map((s) => s.w)));
      const boxes = slots.map((s, i) => outerBox(node(s, i === 0 ? "kakejiku" : "shelf", i), format));
      for (const b of boxes) expect(inside(b, format)).toBe(true);
      for (let i = 1; i < boxes.length; i++) expect(boxesCollide(boxes[0], boxes[i])).toBe(false);
    }
  });

  it("sans monture, les modèles ne changent pas (vitrines figées converties en ombre)", () => {
    for (const id of LAYOUT_IDS) {
      const cap = SHOWCASE_LAYOUTS[id].capacity;
      expect(layoutToFree(id, "3x4", cap, 0, () => "shadow")).toEqual(layoutToFree(id, "3x4", cap));
    }
  });
});

describe("rangements avec montures", () => {
  const counts = [1, 2, 3, 5, 6, 9, 12, 20];

  it.each(ARRANGEMENTS.flatMap((id) => formats.map((f) => [id, f] as const)))("%s en %s : chaque monture dans la toile", (id, format) => {
    for (const mount of MOUNT_IDS) {
      for (const n of counts) {
        const slots = arrange(id, n, format, 4, mount);
        expect(slots).toHaveLength(n);
        for (const s of slots) {
          const tol = s.w === minCardWidth(format) ? 400 : 1;
          expect(inside(outerBox(node(s, mount), format), format, tol), `${mount} ${n}`).toBe(true);
        }
      }
    }
  });

  it.each(formats.flatMap((f) => (["grid", "pyramid"] as const).map((id) => [id, f] as const)))("%s en %s : montures sans chevauchement", (id, format) => {
    for (const mount of MOUNT_IDS) {
      for (const n of counts) {
        const boxes = arrange(id, n, format, 1, mount).map((s, i) => outerBox(node(s, mount, i), format));
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(boxesCollide(boxes[i], boxes[j]), `${mount} ${n} : ${i}/${j}`).toBe(false);
      }
    }
  });

  it("montures différentes d'une carte à l'autre : chacune à sa place", () => {
    const mounts: MountId[] = ["kakejiku", "shelf", "ema", "shadow", "urushi-box", "byobu-mat"];
    const slots = arrange("grid", mounts.length, "16x9", 1, mounts);
    const boxes = slots.map((s, i) => outerBox(node(s, mounts[i], i), "16x9"));
    for (const b of boxes) expect(inside(b, "16x9")).toBe(true);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(boxesCollide(boxes[i], boxes[j])).toBe(false);
  });

  it("une monture plus grande donne des cartes plus petites, jamais l'inverse", () => {
    const plain = arrange("grid", 6, "3x4")[0].w;
    expect(arrange("grid", 6, "3x4", 1, "shadow")[0].w).toBe(plain);
    expect(arrange("grid", 6, "3x4", 1, "kakejiku")[0].w).toBeLessThan(plain);
  });
});

describe("placement des cartes ajoutées avec leur monture", () => {
  it.each(formats.flatMap((f) => (["kakejiku", "ema", "urushi-box", "byobu-mat"] as const).map((m) => [m, f] as const)))(
    "%s en %s : montures dans la toile et sans recouvrement tant qu'il y a de la place",
    (mount, format) => {
      const places = placeNewCards([], 4, format, 3, { mount });
      const boxes = places.map((p, i) => outerBox(node(p, mount, i), format));
      for (const b of boxes) expect(inside(b, format)).toBe(true);
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(boxesCollide(boxes[i], boxes[j])).toBe(false);
    },
  );

  it("évite la monture d'une carte déjà posée, pas seulement la carte", () => {
    const scroll: FreeCardNode = { kind: "card", cardId: "a", x: 5000, y: 5000, w: 3000, rot: 0, mount: "kakejiku" };
    const [p] = placeNewCards([scroll], 1, "1x1", 0, { mount: "shelf" });
    expect(boxesCollide(outerBox(node(p, "shelf"), "1x1"), outerBox(scroll, "1x1"))).toBe(false);
  });

  it("appendCards passe la monture de chaque carte au placement", () => {
    const comp = appendCards({ format: "16x9", nodes: [] }, ["a", "b", "c"], (i) => (i === 0 ? "kakejiku" : "ema"), 2);
    for (const n of comp.nodes) expect(inside(outerBox(n, "16x9"), "16x9")).toBe(true);
    const boxes = comp.nodes.map((n) => outerBox(n, "16x9"));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(boxesCollide(boxes[i], boxes[j])).toBe(false);
  });
});
