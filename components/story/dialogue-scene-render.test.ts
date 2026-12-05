import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import fr from "@/messages/fr.json";
import en from "@/messages/en.json";
import type { StoryNodeView } from "@/lib/story/view";
import { figureOf, StoryDialogueScene } from "./StoryDialogueScene";

vi.mock("next/image", async () => {
  const { createElement: h } = await import("react");
  return { default: ({ src, alt }: { src: string; alt: string }) => h("img", { src, alt }) };
});
vi.mock("@/i18n/navigation", () => ({ Link: () => null, useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
vi.mock("@/server/actions/story", () => ({ completeStoryNodeAction: vi.fn() }));
vi.mock("@/server/actions/battle", () => ({ startStoryBattleAction: vi.fn(), teamCandidatesAction: vi.fn() }));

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

const kiraku = { name: "Kiraku-kun", role: "GUIDE" as const, portraitUrl: "/portraits/kiraku.webp" };

const dialogue = (lines: NonNullable<StoryNodeView["content"]>["lines"], state: StoryNodeView["state"] = "open"): StoryNodeView => ({
  id: "n1",
  key: "intro",
  kind: "DIALOGUE",
  x: 100,
  y: 50,
  depth: 1,
  title: "Introduction",
  state,
  content: { lines, shots: [] },
  enemies: null,
});

const scene = (node: StoryNodeView) => createElement(StoryDialogueScene, { node, backgroundUrl: "/worlds/city.webp", focusX: 25, onClose: () => {} });

describe("personnage d'une réplique", () => {
  it("l'image de la réplique, sinon le portrait de celui qui parle, sinon rien", () => {
    expect(figureOf({ imageUrl: "/lines/fox.webp", speaker: kiraku })).toBe("/lines/fox.webp");
    expect(figureOf({ imageUrl: null, speaker: kiraku })).toBe("/portraits/kiraku.webp");
    expect(figureOf({ imageUrl: null, speaker: { portraitUrl: null } })).toBeNull();
    expect(figureOf({ imageUrl: null, speaker: null })).toBeNull();
    expect(figureOf(undefined)).toBeNull();
  });
});

describe.each(["fr", "en"] as const)("scène de dialogue (%s)", (locale) => {
  const s = MESSAGES[locale].story;

  it("narration avec image : le personnage à droite, la bulle nommée « Narration », pas de récompense annoncée", () => {
    const out = render(locale, scene(dialogue([{ speaker: null, text: "Les récits se sont déchirés.", imageUrl: "/lines/fox.webp" }, { speaker: kiraku, text: "Enfin !", imageUrl: null }])));
    expect(out).toContain('role="dialog"');
    expect(out).toContain('aria-modal="true"');
    expect(out).toContain('src="/lines/fox.webp"');
    expect(out).toContain(`>${s.sheet.narrator}<`);
    expect(out).toContain("Les récits se sont déchirés.");
    expect(out).toContain(`>${s.sheet.next}<`);
    expect(out).toContain(`aria-label="${html(s.scene.close)}"`);
    // Fond du monde (mobile), cadré sur le point
    expect(out).toContain('src="/worlds/city.webp"');
    // Aucune récompense avant la fin de l'étape
    expect(out).not.toContain("Zeni");
    expect(out).not.toContain(html(s.sheet.cleared));
  });

  it("réplique d'un personnage sans image : son portrait ; dernière réplique : Terminer", () => {
    const out = render(locale, scene(dialogue([{ speaker: kiraku, text: "Tu sens le fil vibrer ?", imageUrl: null }], "done")));
    expect(out).toContain('src="/portraits/kiraku.webp"');
    expect(out).toContain(">Kiraku-kun<");
    expect(out).toContain(`>${s.sheet.finish}<`);
  });

  it("personnage sans image ni portrait : la bulle seule", () => {
    const out = render(locale, scene(dialogue([{ speaker: { ...kiraku, portraitUrl: null }, text: "…", imageUrl: null }])));
    expect(out).not.toContain("story-figure");
  });
});
