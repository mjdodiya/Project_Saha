export interface SeenStore {
  has(key: string): boolean;
  add(key: string): void;
}

export class InMemorySeenStore implements SeenStore {
  private readonly keys = new Set<string>();

  constructor(private readonly maxEntries = 4096) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError("maxEntries must be a positive integer");
    }
  }

  has(key: string): boolean {
    return this.keys.has(key);
  }

  add(key: string): void {
    if (this.keys.has(key)) {
      return;
    }
    if (this.keys.size >= this.maxEntries) {
      const oldest = this.keys.values().next().value as string | undefined;
      if (oldest !== undefined) {
        this.keys.delete(oldest);
      }
    }
    this.keys.add(key);
  }

  clear(): void {
    this.keys.clear();
  }
}
