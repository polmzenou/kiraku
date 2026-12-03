import { describe, expect, it } from "vitest";
import { copyLabel } from "@/lib/discord/copy-label";
import { PRESTIGE_COSMETICS } from "@/lib/prestige/cosmetics";
import en from "./en.json";
import fr from "./fr.json";

// Vocabulaire du prestige (refonte du 03/12/2026) : les textes montrés aux joueurs et à l'équipe disent « carte
// Prestige », « niveau » et « passage » (en : « Prestige card », « level », « Prestige pass »). Les anciens mots
// (« héritière », « héritage », « renaissance », « rené » ; « heir », « heirloom », « heritage », « rebirth », « reborn »)
// ne doivent plus y apparaître. Le code garde ses noms (`heritage`, `rebirth`) : seuls les textes sont lus ici.

const OLD = {
  fr: /(?<!\p{L})(h[ée]riti[èe]re?s?|h[ée]ritages?|renaiss\p{L}*|rena[iî]t\p{L}*|ren[ée]e?s?)(?!\p{L})/iu,
  en: /(?<!\p{L})(heirs?|heirlooms?|heritages?|rebirths?|reborn)(?!\p{L})/iu,
};

/** Textes qui gardent un ancien mot, chacun pour une raison. Une exception devenue inutile fait échouer le test. */
const EXCEPTIONS: Record<string, string> = {
  // Combat : la passive 復活 « Renaissance » (REVIVE) n'a rien à voir avec le prestige
  "battle.keywords.REVIVE.name": "passive de combat",
  "battle.log.revive": "passive de combat",
  "battle.rules.items.synergy": "passive de combat",
  "admin.combat.keys.revivePct": "passive de combat",
  // Noms propres de récompenses : garder ou renommer est à trancher par Tristan (lot 8)
  "achievements.items.prestige-1.name": "succès « Renaissance » / « Rebirth »",
  "profile.customize.badgeNames.REBORN": "badge 転 « René » / « Reborn »",
  "admin.prestige.cosmetics.intro": "cite les titres « René » et « Thrice reborn » du jeu de cosmétiques",
};

/** Cosmétiques du prestige dont le nom garde un ancien mot (noms propres, à trancher par Tristan). */
const COSMETIC_NAME_EXCEPTIONS = new Set(["prestige-rene", "prestige-trois-vies"]);

type Tree = { [key: string]: string | Tree };

function strings(tree: Tree, prefix = ""): [string, string][] {
  return Object.entries(tree).flatMap(([k, v]) => (typeof v === "string" ? [[`${prefix}${k}`, v] as [string, string]] : strings(v, `${prefix}${k}.`)));
}

const messages = { fr: strings(fr as unknown as Tree), en: strings(en as unknown as Tree) };

describe("vocabulaire du prestige", () => {
  it.each(["fr", "en"] as const)("aucun ancien mot dans les messages (%s)", (locale) => {
    const left = messages[locale].filter(([key, text]) => OLD[locale].test(text) && !(key in EXCEPTIONS)).map(([key, text]) => `${key} : ${text}`);
    expect(left).toEqual([]);
  });

  it("chaque exception existe encore et emploie encore un ancien mot", () => {
    const stale = Object.keys(EXCEPTIONS).filter(
      (key) => !(["fr", "en"] as const).some((locale) => messages[locale].some(([k, text]) => k === key && OLD[locale].test(text))),
    );
    expect(stale).toEqual([]);
  });

  it("les textes en dur hors messages : cosmétiques installables et exemplaires annoncés sur Discord", () => {
    const cosmetics = PRESTIGE_COSMETICS.flatMap((c) => [
      ...(COSMETIC_NAME_EXCEPTIONS.has(c.slug) ? [] : [["fr", c.label.fr], ["fr", c.label.frFem ?? ""], ["en", c.label.en]] as const),
      ["fr", c.hint.fr] as const,
      ["en", c.hint.en] as const,
    ]).filter(([locale, text]) => OLD[locale].test(text));
    expect(cosmetics).toEqual([]);
    for (const slug of COSMETIC_NAME_EXCEPTIONS) expect(PRESTIGE_COSMETICS.some((c) => c.slug === slug), slug).toBe(true);

    const labels = [
      copyLabel({ heritage: 3, printing: null, serial: null }),
      copyLabel({ heritage: 2, printing: 1, serial: 17, size: 25, seal: "初摺" }),
    ];
    for (const label of labels) expect(label ?? "").not.toMatch(OLD.fr);
  });
});
