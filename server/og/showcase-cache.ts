// Images de partage des vitrines : un petit cache en mémoire et un rendu à la fois par processus. Le serveur de
// production a peu de mémoire (tas borné à 1 Go, redémarrage au-delà de 1,6 Go) : le cache est borné en nombre et en
// octets, et les rendus attendent leur tour (file bornée, attente bornée) au lieu de s'additionner. Sans base ni Next :
// testé seul (showcase-cache.test.ts).

/**
 * PNG gardés par emplacement (une vitrine dans une langue) avec l'empreinte de leur contenu : une nouvelle empreinte
 * remplace l'ancienne image de l'emplacement. Les moins récemment servis partent les premiers.
 */
export class PngCache {
  private readonly entries = new Map<string, { key: string; png: Uint8Array<ArrayBuffer> }>();
  private total = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly maxBytes: number,
  ) {}

  /** Image de l'emplacement si elle porte cette empreinte. */
  get(slot: string, key: string): Uint8Array<ArrayBuffer> | null {
    const entry = this.entries.get(slot);
    if (!entry || entry.key !== key) return null;
    // Servie à l'instant : passe en fin de liste
    this.entries.delete(slot);
    this.entries.set(slot, entry);
    return entry.png;
  }

  set(slot: string, key: string, png: Uint8Array<ArrayBuffer>): void {
    this.delete(slot);
    if (png.byteLength > this.maxBytes) return;
    this.entries.set(slot, { key, png });
    this.total += png.byteLength;
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries && this.total <= this.maxBytes) break;
      this.delete(oldest);
    }
  }

  private delete(slot: string): void {
    const entry = this.entries.get(slot);
    if (!entry) return;
    this.entries.delete(slot);
    this.total -= entry.png.byteLength;
  }

  get size(): number {
    return this.entries.size;
  }

  get bytes(): number {
    return this.total;
  }
}

type Waiter = { admit: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> };

/**
 * Une tâche à la fois. Les suivantes attendent leur tour, `maxWaiting` au plus et `maxWaitMs` chacune : au-delà, elles
 * sont refusées (l'appelant sert autre chose). La tâche suivante reçoit la place sans qu'une autre puisse la prendre.
 */
export class RenderGate {
  private busy = false;
  private readonly queue: Waiter[] = [];

  constructor(
    private readonly maxWaiting: number,
    private readonly maxWaitMs: number,
  ) {}

  async run<T>(task: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
    if (this.busy) {
      if (this.queue.length >= this.maxWaiting) return { ok: false };
      const admitted = await new Promise<boolean>((admit) => {
        const waiter: Waiter = {
          admit,
          timer: setTimeout(() => {
            const i = this.queue.indexOf(waiter);
            if (i >= 0) this.queue.splice(i, 1);
            admit(false);
          }, this.maxWaitMs),
        };
        this.queue.push(waiter);
      });
      if (!admitted) return { ok: false };
    } else {
      this.busy = true;
    }
    try {
      return { ok: true, value: await task() };
    } finally {
      const next = this.queue.shift();
      if (next) {
        clearTimeout(next.timer);
        next.admit(true);
      } else {
        this.busy = false;
      }
    }
  }

  /** Tâches qui attendent leur tour. */
  get waiting(): number {
    return this.queue.length;
  }
}
