import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CARD_VIDEO_LIMIT } from "@/lib/catalog/media";

const mocks = vi.hoisted(() => ({ admin: vi.fn(), limit: vi.fn(), put: vi.fn(), log: vi.fn(), del: vi.fn() }));
vi.mock("@vercel/blob", () => ({ put: mocks.put, del: mocks.del }));
vi.mock("@/server/admin", () => ({ getStaff: mocks.admin }));
vi.mock("@/server/ratelimit", () => ({ rateLimit: mocks.limit }));
vi.mock("@/server/db", () => ({ prisma: {} }));
vi.mock("@/server/admin/log", () => ({ writeAdminLog: mocks.log }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/env", () => ({ appUrl: () => "https://kiraku-kun.com" }));
import { POST } from "./route";

const origin = "https://kiraku.test";
const host = "test.public.blob.vercel-storage.com";
const mp4 = new Uint8Array([0, 0, 0, 0x20, ...new TextEncoder().encode("ftypisom"), 0, 0, 2, 0, ...new Uint8Array(20)]);
function request(bytes: Uint8Array = mp4, type = "video/mp4", source = origin) {
  const body = new FormData();
  body.set("file", new File([new Uint8Array(bytes)], "kinema.mp4", { type }));
  return new Request(`${origin}/api/admin/catalogue/video`, { method: "POST", headers: { origin: source }, body });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "test-token"); vi.stubEnv("BLOB_PUBLIC_HOST", host);
  mocks.admin.mockResolvedValue({ user: { id: "admin" }, scope: "full" }); mocks.limit.mockResolvedValue({ success: true });
  mocks.put.mockResolvedValue({ url: `https://${host}/cards/unique.mp4`, pathname: "cards/unique.mp4" });
  mocks.del.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("téléversement des vidéos Kinema", () => {
  it("refuse les visiteurs, les autres origines et les envois trop rapprochés", async () => {
    mocks.admin.mockResolvedValue(null);
    expect((await POST(request())).status).toBe(403);
    mocks.admin.mockResolvedValue({ user: { id: "admin" }, scope: "full" });
    expect((await POST(request(mp4, "video/mp4", "https://other.test"))).status).toBe(403);
    mocks.limit.mockResolvedValue({ success: false });
    expect((await POST(request())).status).toBe(429);
    expect(mocks.put).not.toHaveBeenCalled();
  });
  it("signale un stockage absent sans tenter un envoi", async () => {
    vi.stubEnv("BLOB_PUBLIC_HOST", "");
    expect((await POST(request())).status).toBe(503);
    expect(mocks.put).not.toHaveBeenCalled();
  });
  it("refuse un GIF, un faux MP4 et un type annoncé qui ne correspond pas", async () => {
    const gif = new TextEncoder().encode("GIF89a\u0001\u0000\u0001\u0000\u0000\u0000");
    expect(await (await POST(request(gif, "image/gif"))).json()).toEqual({ error: "VIDEO_INVALID" });
    expect((await POST(request(gif, "video/mp4"))).status).toBe(400);
    expect((await POST(request(mp4, "video/webm"))).status).toBe(400);
    expect(mocks.put).not.toHaveBeenCalled();
  });
  it("borne la taille, même sans Content-Length", async () => {
    const response = await POST(request(new Uint8Array(CARD_VIDEO_LIMIT + 30_000)));
    expect(response.status).toBe(413); expect(await response.json()).toEqual({ error: "VIDEO_TOO_LARGE" });
    expect(mocks.put).not.toHaveBeenCalled();
  });
  it("stocke le MP4 tel quel et journalise l'envoi", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200); expect(await response.json()).toEqual({ url: `https://${host}/cards/unique.mp4` });
    expect(mocks.put).toHaveBeenCalledWith(expect.stringMatching(/^cards\/[\w-]+\.mp4$/), Buffer.from(mp4), expect.objectContaining({ access: "public", addRandomSuffix: true, contentType: "video/mp4", token: "test-token" }));
    expect(mocks.log).toHaveBeenCalledWith({}, expect.objectContaining({ adminId: "admin", action: "CARD_VIDEO_UPLOAD" }));
  });
  it("retire le fichier si le journal échoue", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.log.mockRejectedValue(new Error("db down"));
      const response = await POST(request());
      expect(response.status).toBe(500);
      expect(mocks.del).toHaveBeenCalledWith(`https://${host}/cards/unique.mp4`, { token: "test-token" });
    } finally { consoleError.mockRestore(); }
  });
});
