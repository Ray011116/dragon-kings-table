import assert from "node:assert/strict";
import { test } from "node:test";
import { RecordSlot } from "../src/variants/record-slot";

class StorageFixture implements Storage {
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

const key = "dragon-kings-table.variant.go";
const game = { describeRecord: (raw: string) => ({ title:"围棋", result:"", moves:JSON.parse(raw).n, finished:false }) };
const ignore = () => {};

test("previous-version slot is archived once without replacing the ongoing game", async () => {
  const storage = new StorageFixture();
  const existing = '{"n":3}';
  storage.setItem(key, existing);
  const records: string[] = [];
  const slot = new RecordSlot("go", storage, game, async raw => records.push(raw), ignore);
  slot.migrate();
  slot.migrate();
  await slot.flush();
  assert.deepEqual(records, [existing]);
  assert.equal(slot.read(), existing);
  slot.write('{"n":4}');
  slot.migrate();
  await slot.flush();
  assert.deepEqual(records, [existing]);
});

test("a pending terminal record survives a failed SQLite write, new game and remount", async () => {
  const storage = new StorageFixture();
  const broken = new RecordSlot("go", storage, game, async () => { throw new Error("disk busy"); }, ignore);
  broken.migrate();
  broken.write('{"n":8}',true);
  await assert.rejects(broken.flush(), /disk busy/);
  broken.write('{"n":0}');
  const records: string[] = [];
  const restored = new RecordSlot("go", storage, game, async raw => records.push(raw), ignore);
  await Promise.all([restored.flush(), restored.flush()]);
  assert.deepEqual(records,['{"n":8}']);
  assert.equal(restored.read(),'{"n":0}');
  assert.equal([...storage.items.keys()].filter(k => k.includes(".pending.")).length, 0);
});

test("when the live slot cannot be updated the rejected move does not enter the library", async () => {
  const storage = new StorageFixture();
  storage.setItem(key,'{"n":2}');
  storage.rejectKey = key;
  const records: string[] = [];
  const slot = new RecordSlot("go", storage, game, async raw => records.push(raw), ignore);
  assert.throws(() => slot.write('{"n":3}', true), /quota/);
  await slot.flush();
  assert.equal(slot.read(),'{"n":2}');
  assert.deepEqual(records, []);
});

test("one corrupt queued snapshot does not prevent independent records from reaching SQLite", async () => {
  const storage = new StorageFixture();
  storage.setItem(key + ".pending.a","broken");
  storage.setItem(key + ".pending.b",'{"n":5}');
  const records: string[] = [];
  const slot = new RecordSlot("go", storage, game, async raw => records.push(raw), ignore);
  await assert.rejects(slot.flush());
  assert.deepEqual(records,['{"n":5}']);
  assert.equal(storage.getItem(key + ".pending.a"), "broken");
  assert.equal(storage.getItem(key + ".pending.b"), null);
});
