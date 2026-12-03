import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import type { TradeMarks } from "@/lib/collection/copies";
import type { ReleaseActionError } from "@/server/actions/prestige";
import fr from "@/messages/fr.json";
import en from "@/messages/en.json";

// État d'une carte Prestige sur sa ligne d'exemplaire (fiche de la collection), rendu hors base : étiquette Active,
// Dormante ou Libérée (rien pour une ordinaire ou une gravée), bouton de libération ou indication sans sceau, en
// français et en anglais (aucun message manquant).

vi.mock("@/server/actions/prestige", () => ({ releaseCopyAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const { CopyStateLabel, DormantRelease } = await import("./PrestigeCopyState");

const messages = { fr, en };
const providerProps = (locale: "fr" | "en") => ({
  locale,
  messages: messages[locale],
  timeZone: "Europe/Paris",
  onError: (e: Error) => {
    throw e;
  },
  children: null,
});
const render = (element: ReactElement, locale: "fr" | "en" = "fr") => renderToStaticMarkup(createElement(NextIntlClientProvider, providerProps(locale), element));

/** Chaque erreur que l'action peut rendre, plus la coupure réseau : un code ajouté sans texte ne compile plus. */
const ERRORS: Record<ReleaseActionError | "UNAVAILABLE", true> = {
  NO_SESSION: true,
  INVALID: true,
  DISABLED: true,
  RATE_LIMITED: true,
  NO_USER: true,
  GUEST: true,
  BANNED: true,
  FROZEN: true,
  NOT_DORMANT: true,
  NO_SEAL: true,
  UNAVAILABLE: true,
};

const prestige = (tradeState: TradeMarks["tradeState"]): TradeMarks => ({ heritage: 2, printing: null, tradeState });
const label = (copy: TradeMarks, locale: "fr" | "en" = "fr") => render(createElement(CopyStateLabel, { copy }), locale);
const dormant = (seals: number, over: { sealsPerPass?: number; canRelease?: boolean } = {}, locale: "fr" | "en" = "fr") =>
  render(createElement(DormantRelease, { userCardId: "uc-1", seals, sealsPerPass: over.sealsPerPass ?? 2, canRelease: over.canRelease ?? true }), locale);

describe("état d'une carte Prestige sur la fiche", () => {
  it("étiquette Active, Dormante ou Libérée, en français et en anglais", () => {
    expect(label(prestige("ACTIVE"))).toContain(">Active<");
    expect(label(prestige("DORMANT"))).toContain(">Dormante<");
    expect(label(prestige("RELEASED"))).toContain(">Libérée<");
    expect(label(prestige("DORMANT"), "en")).toContain(">Dormant<");
    expect(label(prestige("RELEASED"), "en")).toContain(">Released<");
  });

  it("ni une ordinaire ni une gravée, même avec un niveau, n'ont d'étiquette", () => {
    expect(label({ heritage: 0, printing: null, tradeState: "FREE" })).toBe("");
    expect(label({ heritage: 3, printing: 1, tradeState: "FREE" })).toBe("");
  });

  it("dormante avec des sceaux : le bouton « Libérer (1 sceau) »", () => {
    const html = dormant(3);
    expect(html).toContain("ne se vend, ne s&#x27;échange ni ne s&#x27;offre");
    expect(html).toContain("Libérer (1 sceau)");
    expect(html).toContain('type="button"');
    expect(dormant(1, {}, "en")).toContain("Release (1 seal)");
  });

  it("dormante sans sceau : le nombre réglé reçu au prochain passage, pas de bouton", () => {
    const html = dormant(0, { sealsPerPass: 2 });
    expect(html).toContain("Plus de sceau : tu en recevras 2 au prochain passage.");
    expect(html).not.toContain("<button");
    expect(dormant(0, { sealsPerPass: 3 }, "en")).toContain("you&#x27;ll get 3 at your next Prestige pass");
    // Passage réglé sans sceau : aucune promesse
    expect(dormant(0, { sealsPerPass: 0 })).toContain("Plus de sceau de libération.");
  });

  it("prestige fermé ou invité : l'explication seule", () => {
    const html = dormant(3, { canRelease: false });
    expect(html).toContain("ne se vend");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Plus de sceau");
  });

  it.each(["fr", "en"] as const)("confirmation et erreurs de la libération complètes en %s", (locale) => {
    const t = createTranslator({ locale, messages: messages[locale], namespace: "prestige.copies", onError: (e) => { throw e; } });
    expect(t("releaseAfter", { after: 0 })).not.toMatch(/#|\{/);
    expect(t("releaseAfter", { after: 1 })).toContain("1");
    expect(t("releaseAfter", { after: 4 })).toContain("4");
    for (const code of Object.keys(ERRORS) as (keyof typeof ERRORS)[]) expect(t(`errors.${code}`).length).toBeGreaterThan(0);
  });
});
