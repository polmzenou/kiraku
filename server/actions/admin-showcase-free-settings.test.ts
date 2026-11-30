import { beforeEach, describe, expect, it, vi } from "vitest";
import { SETTING_DEFAULTS } from "@/lib/settings/defaults";
import { SHOWCASE_FREE_SETTING_KEYS, type ShowcaseFreeSettings } from "@/lib/settings/showcase-free-form";

// Formulaire « Vitrine libre » de /admin/vitrines : admin seul, contrôles croisés, styles sans images gardés « bientôt ».

const mocks = vi.hoisted(() => ({ admin: vi.fn(), rateLimit: vi.fn(), findMany: vi.fn(), upsert: vi.fn(), log: vi.fn() }));
vi.mock("next/cache", () => ({ updateTag: vi.fn() }));
vi.mock("../admin", () => ({ getAdmin: mocks.admin }));
vi.mock("../ratelimit", () => ({ rateLimit: mocks.rateLimit }));
vi.mock("../settings", () => ({ forgetSettings: vi.fn(), SETTINGS_TAG: "settings" }));
vi.mock("../admin/log", () => ({ writeAdminLog: mocks.log }));
vi.mock("../catalog/rarities", () => ({ getRarities: vi.fn() }));
vi.mock("../home/news", () => ({ resolveNewsVisuals: vi.fn() }));
vi.mock("../db", () => ({
  prisma: { $transaction: (fn: (tx: unknown) => unknown) => fn({ $queryRaw: vi.fn(), gameSetting: { findMany: mocks.findMany, upsert: mocks.upsert } }) },
}));
import { updateShowcaseFreeSettings } from "./admin-settings";

const defaults = Object.fromEntries(SHOWCASE_FREE_SETTING_KEYS.map((k) => [k, SETTING_DEFAULTS[k]])) as ShowcaseFreeSettings;
// Envoi du formulaire ouvert sur les valeurs par défaut (rien en base)
const input = (over: Partial<ShowcaseFreeSettings>) => ({ base: defaults, draft: { ...defaults, ...over } });
const written = (key: string) => mocks.upsert.mock.calls.find((c) => c[0].where.key === key)?.[0].update.value;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockResolvedValue({ id: "admin" });
  mocks.rateLimit.mockResolvedValue({ success: true });
  mocks.findMany.mockResolvedValue([]);
});

describe("réglages de la vitrine libre dans l'admin", () => {
  it("refuse les non-admins (le DEV lit la page sans pouvoir enregistrer)", async () => {
    mocks.admin.mockResolvedValue(null);
    expect(await updateShowcaseFreeSettings(input({ "showcase.free.enabled": true }))).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("allume la vitrine libre et journalise chaque réglage modifié", async () => {
    const res = await updateShowcaseFreeSettings(input({ "showcase.free.enabled": true, "showcase.free.formats": ["3x4", "16x9"] }));
    expect(res).toEqual({ ok: true, changed: ["showcase.free.enabled", "showcase.free.formats"] });
    expect(written("showcase.free.enabled")).toBe(true);
    expect(written("showcase.free.formats")).toEqual(["3x4", "16x9"]);
    expect(mocks.log).toHaveBeenCalledTimes(2);
  });

  it("refuse une vitrine pleine au-delà du plafond de cartes, et aucun format", async () => {
    expect(await updateShowcaseFreeSettings(input({ "showcase.free.maxCards": 4 }))).toEqual({ ok: false, error: "INVALID" });
    expect(await updateShowcaseFreeSettings(input({ "showcase.free.formats": [] }))).toEqual({ ok: false, error: "INVALID" });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("garde « bientôt » un sticker sans images, quoi qu'envoie le client ; mots bloqués sans doublon", async () => {
    const ornaments = { ...defaults["showcase.free.ornaments"], "sticker-koi": "AVAILABLE" as const, "washi-sakura": "HIDDEN" as const };
    await updateShowcaseFreeSettings(input({ "showcase.free.ornaments": ornaments, "showcase.free.blockedWords": ["idiot", "=con", "IDIOT"] }));
    const stored = written("showcase.free.ornaments") as Record<string, string>;
    expect(stored["sticker-koi"]).toBe("SOON");
    expect(stored["washi-sakura"]).toBe("HIDDEN");
    expect(written("showcase.free.blockedWords")).toEqual(["idiot", "=con"]);
  });

  it("un sticker rendu disponible seul ne change rien", async () => {
    const ornaments = { ...defaults["showcase.free.ornaments"], "sticker-koi": "AVAILABLE" as const };
    expect(await updateShowcaseFreeSettings(input({ "showcase.free.ornaments": ornaments }))).toEqual({ ok: true, changed: [] });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});
