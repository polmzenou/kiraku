import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import fr from "@/messages/fr.json";
import { SETTING_DEFAULTS } from "@/lib/settings/defaults";
import { SHOWCASE_FREE_SETTING_KEYS, type ShowcaseFreeSettings } from "@/lib/settings/showcase-free-form";
import { ORNAMENT_STYLES } from "@/lib/showcase/free/ornaments";

vi.mock("@/server/actions/admin-settings", () => ({ updateShowcaseFreeSettings: vi.fn() }));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
const { ShowcaseFreeForm } = await import("./ShowcaseFreeForm");
const providerProps = { locale: "fr" as const, messages: fr, timeZone: "Europe/Paris", children: null };

const defaults = Object.fromEntries(SHOWCASE_FREE_SETTING_KEYS.map((k) => [k, SETTING_DEFAULTS[k]])) as ShowcaseFreeSettings;
const render = (initial: ShowcaseFreeSettings, usage: Record<string, number> = {}) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, providerProps, createElement(ShowcaseFreeForm, { initial, usage })));

/** Texte tel que React l'écrit dans le HTML. */
const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/</g, "&lt;");

/** Options proposées par le menu de statut qui suit le libellé d'un style. */
function statusOptions(html: string, label: string): string[] {
  const at = html.indexOf(`>${escaped(label)}</label>`);
  expect(at, label).toBeGreaterThan(-1);
  const select = html.slice(at, html.indexOf("</select>", at));
  return [...select.matchAll(/<option value="([A-Z]+)"/g)].map((m) => m[1]);
}

describe("formulaire admin de la vitrine libre", () => {
  it("présente chaque style du registre, nommé, avec son usage", () => {
    const html = render(defaults, { "text-dela-shu": 3 });
    const names: Record<string, string> = fr.showcase.composer.ornaments.styles;
    for (const style of ORNAMENT_STYLES) expect(html).toContain(`>${escaped(names[style.id])}</label>`);
    expect(html).toContain("Posé 3 fois");
    expect(html).toContain("Jamais posé");
  });

  it("un style sans ses images ne peut pas être rendu disponible : bientôt ou masqué, signalé", () => {
    const html = render({ ...defaults, "showcase.free.ornaments": { ...defaults["showcase.free.ornaments"], "sticker-koi": "AVAILABLE" } });
    expect(statusOptions(html, "Carpe koï")).toEqual(["SOON", "HIDDEN"]);
    expect(html).toMatch(/<option value="SOON" selected="">Bientôt<\/option><option value="HIDDEN">Masqué<\/option><\/select><p[^>]*>Jamais posé · images en préparation/);
    expect(statusOptions(html, "Affiche · vermillon")).toEqual(["AVAILABLE", "SOON", "HIDDEN"]);
  });

  it("formats en cases à cocher, mots bloqués un par ligne", () => {
    const html = render({ ...defaults, "showcase.free.formats": ["3x4"], "showcase.free.blockedWords": ["idiot", "=con"] });
    expect(html).toMatch(/<input type="checkbox" class="choice" checked=""\/><span>Portrait 3:4<\/span>/);
    expect(html).toMatch(/<input type="checkbox" class="choice"\/><span>Paysage 16:9<\/span>/);
    expect(html).toContain("idiot\n=con</textarea>");
    expect(html).toContain("2 mots bloqués.");
  });
});
