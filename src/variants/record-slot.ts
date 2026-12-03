import type { TableId } from "./catalog";

export interface RecordInfo {
  title: string;
  moves: number;
  result: string;
  finished: boolean;
}

export interface GameSlot {
  read(): string | null;
  write(value: string, finished?: boolean): void;
}

export interface GameModule {
  mount(root: HTMLElement, slot: GameSlot): () => void;
  mountCpu?(root: HTMLElement): () => void;
  hasUnfinishedCpu?(): boolean;
  mountReplay(root: HTMLElement, raw: string): () => void;
  describeRecord(raw: string): RecordInfo;
  canonicalRecord?(raw: string): string;
  importRecord?(text: string): string;
  importLabel?: string;
}

export type StoreRecord = (raw: string, info: RecordInfo) => Promise<number>;

export const tableSlotKey = (id: TableId) => "dragon-kings-table.variant." + id;

// The current game keeps its original key and wire format. A finished game gets a
// durable pending copy before the next game can replace that key.
export class RecordSlot implements GameSlot {
  private readonly key: string;
  private readonly prefix: string;
  private writing: Promise<void> = Promise.resolve();

  constructor(id: TableId, private storage: Storage, private game: Pick<GameModule, "describeRecord" | "canonicalRecord">,
              private storeRecord: StoreRecord, private onError: (error: unknown) => void) {
    this.key = tableSlotKey(id);
    this.prefix = this.key + ".pending.";
  }

  read(): string | null {
    return this.storage.getItem(this.key);
  }

  write(raw: string, finished = false): void {
    const pending = finished ? this.enqueue(raw) : null;
    try {
      this.storage.setItem(this.key, raw);
    } catch (error) {
      if (pending) this.storage.removeItem(pending);
      throw error;
    }
    if (pending) void this.flush().catch(this.onError);
  }

  migrate(): void {
    const marker = this.key + ".library-v1";
    if (this.storage.getItem(marker)) return;
    const legacy = this.read();
    if (legacy !== null) {
      const info = this.game.describeRecord(legacy);
      if (info.finished || info.moves > 0) this.enqueue(legacy);
    }
    this.storage.setItem(marker, "1");
  }

  private enqueue(raw: string): string {
    const key = this.prefix + Date.now().toString(36) + "." + crypto.randomUUID();
    this.storage.setItem(key, raw);
    return key;
  }

  save(raw: string): Promise<number> {
    const canonical = this.game.canonicalRecord?.(raw) ?? raw;
    return this.storeRecord(canonical, this.game.describeRecord(canonical));
  }

  flush(): Promise<void> {
    const drain = async () => {
      const keys: string[] = [];
      for (let i = 0; i < this.storage.length; i++) {
        const key = this.storage.key(i);
        if (key?.startsWith(this.prefix)) keys.push(key);
      }
      let failure: { cause: unknown } | undefined;
      for (const key of keys.sort()) {
        const raw = this.storage.getItem(key);
        if (raw === null) continue;
        try {
          await this.save(raw);
          this.storage.removeItem(key);
        } catch (cause) {
          failure ??= { cause };
        }
      }
      if (failure) throw failure.cause;
    };
    this.writing = this.writing.then(drain, drain);
    return this.writing;
  }
}
