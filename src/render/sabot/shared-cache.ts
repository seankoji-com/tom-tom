// Things that are costly to make and hold GPU memory (a boat's painted textures), made once per key and
// shared by whoever is drawing that boat. Pure bookkeeping: no Three.js, no DOM.

interface Disposable {
  dispose(): void;
}

interface Held<T> {
  value: T;
  users: number;
}

/**
 * Hands out one value per key and counts who holds it. When the last holder lets go the value is kept for
 * a while, since the same boats usually come back in the next race, but only the `keepIdle` most recently
 * released are kept; older ones are disposed. Every acquire must be matched by one release.
 */
export class SharedCache<T extends Disposable> {
  private readonly held = new Map<string, Held<T>>();
  /** Keys nobody holds, oldest first. */
  private idle: string[] = [];
  /** Running totals, for checks. */
  made = 0;
  disposed = 0;

  constructor(private readonly keepIdle: number) {}

  acquire(key: string, make: () => T): T {
    let entry = this.held.get(key);
    if (!entry) {
      entry = { value: make(), users: 0 };
      this.held.set(key, entry);
      this.made++;
    } else if (entry.users === 0) {
      this.idle = this.idle.filter((other) => other !== key);
    }
    entry.users++;
    return entry.value;
  }

  release(key: string) {
    const entry = this.held.get(key);
    if (!entry || entry.users === 0) return;
    entry.users--;
    if (entry.users > 0) return;
    this.idle.push(key);
    while (this.idle.length > this.keepIdle) this.drop(this.idle.shift()!);
  }

  /** Disposes everything nobody holds. */
  trim() {
    for (const key of this.idle.splice(0)) this.drop(key);
  }

  private drop(key: string) {
    this.held.get(key)?.value.dispose();
    this.held.delete(key);
    this.disposed++;
  }

  /** How many values exist, how many of those are in use, and the totals so far. */
  get stats() {
    return { held: this.held.size, inUse: this.held.size - this.idle.length, made: this.made, disposed: this.disposed };
  }
}
