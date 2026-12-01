import { describe, expect, it } from "vitest";
import { watchReturn } from "./refresh-on-return";

// Document et fenêtre simulés par des EventTarget, horloge à la main
function page({ hidden = false, minHiddenMs = 2_000 } = {}) {
  let t = 1_000_000;
  let returns = 0;
  const doc = Object.assign(new EventTarget(), { visibilityState: (hidden ? "hidden" : "visible") as DocumentVisibilityState });
  const win = new EventTarget();
  const stop = watchReturn(() => returns++, { minHiddenMs, doc, win, now: () => t });
  const setVisibility = (state: DocumentVisibilityState) => {
    doc.visibilityState = state;
    doc.dispatchEvent(new Event("visibilitychange"));
  };
  return {
    wait: (ms: number) => void (t += ms),
    hide: () => setVisibility("hidden"),
    show: () => setVisibility("visible"),
    pageshow: (persisted: boolean) => win.dispatchEvent(Object.assign(new Event("pageshow"), { persisted })),
    stop,
    returns: () => returns,
  };
}

describe("retour sur une page laissée ouverte", () => {
  it("relit la page à chaque retour après une vraie absence", () => {
    const p = page();
    p.hide();
    p.wait(60_000);
    p.show();
    expect(p.returns()).toBe(1);
    p.hide();
    p.wait(3 * 3_600_000);
    p.show();
    expect(p.returns()).toBe(2);
  });

  it("une bascule rapide d'appli ne relit rien", () => {
    const p = page();
    p.hide();
    p.wait(1_500);
    p.show();
    expect(p.returns()).toBe(0);
  });

  it("un « visible » sans absence avant ne relit rien", () => {
    const p = page();
    p.show();
    p.wait(10_000);
    p.show();
    expect(p.returns()).toBe(0);
  });

  it("page ouverte dans un onglet caché : son absence compte depuis le chargement", () => {
    const p = page({ hidden: true });
    p.wait(30_000);
    p.show();
    expect(p.returns()).toBe(1);
  });

  it("page restaurée du cache de navigation : relue ; premier affichage : rien", () => {
    const p = page();
    p.pageshow(false);
    expect(p.returns()).toBe(0);
    p.pageshow(true);
    expect(p.returns()).toBe(1);
  });

  it("plus rien après le nettoyage", () => {
    const p = page();
    p.stop();
    p.hide();
    p.wait(60_000);
    p.show();
    p.pageshow(true);
    expect(p.returns()).toBe(0);
  });
});
