import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ scene: vi.fn(), assets: vi.fn(), render: vi.fn(), limit: vi.fn(), network: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/og/showcase-data", () => ({ shareableShowcase: mocks.scene }));
vi.mock("@/server/og/showcase-image", () => ({ loadShowcaseAssets: mocks.assets, renderShowcaseImage: mocks.render }));
vi.mock("@/server/ratelimit", () => ({ rateLimit: mocks.limit, clientNetworkKey: mocks.network }));
vi.mock("next-intl/server", () => ({
  getTranslations: async ({ locale }: { locale: string }) => (key: string, values: Record<string, unknown>) => `${locale}:${key}:${JSON.stringify(values)}`,
}));
const { GET } = await import("./route");

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const scene = (id: string, key = "k1", name: string | null = "Mes légendes") => ({ showcaseId: id, key, name, owner: "Tristren", count: 4, format: "3x4", theme: "none", nodes: [] });
const get = (id: string, locale = "fr") => GET(new Request(`https://kiraku.test/og-image/vitrine/${id}?v=2&k=x`), { params: Promise.resolve({ locale, id }) } as never);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.limit.mockResolvedValue({ success: true });
  mocks.network.mockResolvedValue("1.2.3.4");
  mocks.assets.mockResolvedValue({});
  mocks.render.mockResolvedValue(PNG);
});

describe("route de l'image de partage d'une vitrine", () => {
  it("dessine l'image d'une vitrine partageable, en PNG, avec sa légende traduite", async () => {
    mocks.scene.mockResolvedValue(scene("a1"));
    const res = await get("a1", "en");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    expect(mocks.scene).toHaveBeenCalledWith("a1", "en");
    const labels = mocks.render.mock.calls[0][1];
    expect(labels).toEqual({ kicker: 'en:by:{"owner":"Tristren"}', title: "Mes légendes", count: 'en:cards:{"count":4}' });
  });

  it("renvoie vers l'image du site, sans cache, une vitrine qui n'a pas d'image ou un id invalide", async () => {
    mocks.scene.mockResolvedValue(null);
    for (const [id, locale, location] of [["b1", "fr", "/og-image?v="], ["b1", "en", "/en/og-image?v="], ["pas un id !", "fr", "/og-image?v="]] as const) {
      const res = await get(id, locale);
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toContain(location);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(mocks.render).not.toHaveBeenCalled();
  });

  it("contrôle l'accès à chaque demande, et sert l'image gardée tant que le contenu ne change pas", async () => {
    mocks.scene.mockResolvedValue(scene("c1", "k1"));
    await get("c1");
    await get("c1");
    expect(mocks.scene).toHaveBeenCalledTimes(2);
    expect(mocks.render).toHaveBeenCalledTimes(1);
    // Contenu changé (étiquette retirée, carte vendue) : nouvelle empreinte, nouveau rendu
    mocks.scene.mockResolvedValue(scene("c1", "k2"));
    await get("c1");
    expect(mocks.render).toHaveBeenCalledTimes(2);
    // Vitrine devenue privée : plus d'image, même gardée
    mocks.scene.mockResolvedValue(null);
    expect((await get("c1")).status).toBe(307);
  });

  it("une seule image dessinée pour des demandes simultanées, une à la fois pour des vitrines différentes", async () => {
    let running = 0;
    let peak = 0;
    mocks.render.mockImplementation(async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 10));
      running--;
      return PNG;
    });
    mocks.scene.mockImplementation(async (id: string) => scene(id));
    const responses = await Promise.all([get("d1"), get("d1"), get("d1"), get("d2"), get("d3")]);
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(mocks.render).toHaveBeenCalledTimes(3);
    expect(peak).toBe(1);
  });

  it("au-delà des limites de débit, ou si le rendu échoue, renvoie vers l'image du site", async () => {
    mocks.scene.mockResolvedValue(scene("e1"));
    mocks.limit.mockResolvedValueOnce({ success: false });
    expect((await get("e1")).status).toBe(307);
    expect(mocks.scene).not.toHaveBeenCalled();
    // Limite des rendus : la demande passe, le rendu non
    mocks.limit.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false });
    expect((await get("e1")).status).toBe(307);
    expect(mocks.render).not.toHaveBeenCalled();
    mocks.render.mockRejectedValueOnce(new Error("rendu"));
    expect((await get("e1")).status).toBe(307);
    // Le rendu suivant réussit : rien n'était resté coincé
    expect((await get("e1")).status).toBe(200);
  });

  it("sans nom de vitrine, le titre dit à qui elle est", async () => {
    mocks.scene.mockResolvedValue(scene("f1", "k1", null));
    await get("f1");
    expect(mocks.render.mock.calls[0][1]).toEqual({ kicker: null, title: 'fr:by:{"owner":"Tristren"}', count: 'fr:cards:{"count":4}' });
  });
});
