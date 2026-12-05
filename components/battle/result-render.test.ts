import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import fr from "@/messages/fr.json";
import en from "@/messages/en.json";
import { BattleResult } from "./BattleResult";

vi.mock("@/i18n/navigation", async () => {
  const { createElement: h } = await import("react");
  return {
    Link: ({ href, ...props }: { href: string } & Record<string, unknown>) => h("a", { href, ...props }),
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
  };
});
vi.mock("@/server/actions/battle", () => ({ requeueAction: vi.fn() }));

const MESSAGES = { fr, en };

const providerProps = (locale: "fr" | "en") => ({
  locale,
  messages: MESSAGES[locale],
  timeZone: "UTC",
  onError: (e: Error) => {
    throw e;
  },
  children: null,
});

function render(locale: "fr" | "en", node: ReactElement) {
  return renderToStaticMarkup(createElement(NextIntlClientProvider, providerProps(locale), node));
}

const html = (text: string) => text.replace(/'/g, "&#x27;");

const reward = { zeni: 120, boosters: 2, boosterName: "Tout anime", lot: null };
const world = { zeni: 500, boosters: 0, boosterName: null, lot: null };

const result = (winner: 0 | 1, storyReward: { reward: typeof reward | null; worldReward: typeof world | null } | null) =>
  createElement(BattleResult, { winner, mySide: 0, reason: "KO", rewardZeni: 0, onDismiss: () => {}, storySlug: "kiraku-city", storyReward });

describe.each(["fr", "en"] as const)("fin d'une partie de l'histoire (%s)", (locale) => {
  const t = MESSAGES[locale];
  const zeni = (amount: number) => t.story.reward.zeni.replace("{amount, number}", String(amount));

  it("victoire : la récompense de l'étape se découvre, et celle du monde quand il est terminé", () => {
    const out = render(locale, result(0, { reward, worldReward: world }));
    expect(out).toContain(html(t.battle.result.storyWin));
    expect(out).toContain(zeni(120));
    expect(out).toContain("Tout anime");
    expect(out).toContain(html(t.battle.result.storyWorldCleared));
    expect(out).toContain(zeni(500));
  });

  it("étape déjà validée avant la partie : rien n'est annoncé", () => {
    const out = render(locale, result(0, { reward: null, worldReward: null }));
    expect(out).toContain(html(t.battle.result.storyWin));
    expect(out).not.toContain("Zeni");
  });

  it("défaite : pas de récompense, l'étape reste ouverte", () => {
    const out = render(locale, result(1, { reward, worldReward: world }));
    expect(out).toContain(html(t.battle.result.storyRetry));
    expect(out).not.toContain(zeni(120));
  });
});
