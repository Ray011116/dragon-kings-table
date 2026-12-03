export class StorageFixture implements Storage {
  readonly items = new Map<string, string>();
  rejectKey?: string;
  get length() { return this.items.size; }
  key(i: number) { return [...this.items.keys()][i] ?? null; }
  getItem(key: string) { return this.items.get(key) ?? null; }
  setItem(key: string, value: string) {
    if (key === this.rejectKey) throw new Error("quota");
    this.items.set(key, value);
  }
  removeItem(key: string) { this.items.delete(key); }
  clear() { this.items.clear(); }
}
