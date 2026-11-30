import { afterEach, describe, expect, it, vi } from "vitest";
import { PngCache, RenderGate } from "./showcase-cache";

const png = (bytes: number) => new Uint8Array(new ArrayBuffer(bytes));

describe("cache des images de partage", () => {
  it("rend l'image d'un emplacement seulement avec la même empreinte", () => {
    const cache = new PngCache(4, 1000);
    const a = png(10);
    cache.set("v1:fr", "k1", a);
    expect(cache.get("v1:fr", "k1")).toBe(a);
    expect(cache.get("v1:fr", "k2")).toBeNull();
    expect(cache.get("v1:en", "k1")).toBeNull();
  });

  it("remplace l'image d'un emplacement quand son contenu change", () => {
    const cache = new PngCache(4, 1000);
    cache.set("v1:fr", "k1", png(100));
    cache.set("v1:fr", "k2", png(40));
    expect(cache.size).toBe(1);
    expect(cache.bytes).toBe(40);
    expect(cache.get("v1:fr", "k1")).toBeNull();
  });

  it("borne le nombre d'images : la moins récemment servie part", () => {
    const cache = new PngCache(2, 1000);
    cache.set("a", "k", png(1));
    cache.set("b", "k", png(1));
    cache.get("a", "k");
    cache.set("c", "k", png(1));
    expect(cache.get("b", "k")).toBeNull();
    expect(cache.get("a", "k")).not.toBeNull();
    expect(cache.get("c", "k")).not.toBeNull();
  });

  it("borne les octets, et ne garde jamais une image plus grosse que tout le cache", () => {
    const cache = new PngCache(10, 100);
    cache.set("a", "k", png(60));
    cache.set("b", "k", png(60));
    expect(cache.size).toBe(1);
    expect(cache.bytes).toBe(60);
    cache.set("c", "k", png(101));
    expect(cache.get("c", "k")).toBeNull();
    expect(cache.bytes).toBeLessThanOrEqual(100);
  });
});

describe("un rendu à la fois", () => {
  afterEach(() => vi.useRealTimers());

  it("fait passer les tâches l'une après l'autre, dans l'ordre d'arrivée", async () => {
    const gate = new RenderGate(4, 10_000);
    const order: string[] = [];
    let running = 0;
    let peak = 0;
    const task = (name: string) => async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      order.push(name);
      running--;
      return name;
    };
    const results = await Promise.all([gate.run(task("a")), gate.run(task("b")), gate.run(task("c"))]);
    expect(results).toEqual([{ ok: true, value: "a" }, { ok: true, value: "b" }, { ok: true, value: "c" }]);
    expect(order).toEqual(["a", "b", "c"]);
    expect(peak).toBe(1);
  });

  it("refuse au-delà de la file, et après une attente trop longue", async () => {
    vi.useFakeTimers();
    const gate = new RenderGate(1, 1_000);
    let release!: () => void;
    const first = gate.run(() => new Promise<void>((r) => (release = r)));
    const second = gate.run(async () => "b");
    expect(await gate.run(async () => "c")).toEqual({ ok: false });
    await vi.advanceTimersByTimeAsync(1_001);
    expect(await second).toEqual({ ok: false });
    expect(gate.waiting).toBe(0);
    release();
    expect(await first).toEqual({ ok: true, value: undefined });
    // La place est libre de nouveau
    expect(await gate.run(async () => "d")).toEqual({ ok: true, value: "d" });
  });

  it("libère la place quand une tâche échoue", async () => {
    const gate = new RenderGate(2, 10_000);
    const failing = gate.run(async () => {
      throw new Error("rendu");
    });
    const next = gate.run(async () => "ok");
    await expect(failing).rejects.toThrow("rendu");
    expect(await next).toEqual({ ok: true, value: "ok" });
  });
});
