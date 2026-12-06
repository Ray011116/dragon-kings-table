import assert from "node:assert/strict";
import { test } from "node:test";
import { DailyPublicDraw, localDrawDay, pickPublicGame, readPublicDirectory, readPublicGamePage, type PublicGame } from "../src/daily-public-game";

type Group = { id: string; games: number };
function directory(rows: Group[], total = rows.length, games = rows.reduce((sum, row) => sum + row.games, 0)): string {
  return `<p class="cl-count">${total}件の棋譜集・${games}局</p>` +
    rows.map(group => `<a class="cl-card" href="/collections/${group.id}"><span class="cl-card__n">${group.games}局</span></a>`).join("");
}
function collection(total: number, start: number, ids: string[]): string {
  return `<p class="cl-count">全${total}局中 ${start}〜${start + ids.length - 1}局目</p>` +
    ids.map(id => `<a class="cl-game__players cl-game__stretch" href="/kifu/${id}">Example</a>`).join("");
}

test("directory weighting allocates one outcome to each listed game and skips empty groups", () => {
  const card = directory([{ id: "quick-cup", games: 1 }, { id: "empty", games: 0 }, { id: "long-cup", games: 3 }]);
  const rows = readPublicDirectory(card).collections;
  assert.deepEqual([0, 0.25, 0.5, 0.75].map(value => {
    const pick = pickPublicGame(rows, value);
    return [pick.collection.id, pick.index];
  }), [["quick-cup", 0], ["long-cup", 0], ["long-cup", 1], ["long-cup", 2]]);
});

test("only the selected page is read, clicks share a draw, and midnight leaves the prior result in place", async () => {
  const calls: Array<[number, string | undefined]> = [];
  let saved: PublicGame | null = null;
  let now = new Date(2026, 11, 5, 23, 59, 58);
  let next = 701;
  const entries = Array.from({ length: 24 }, (_, idx) => ({ id: "example-" + idx, games: 1 }));
  const services = {
    delay: async () => {},
    now: () => now,
    random: () => 48 / 54 + 0.0001,
    read: async () => saved,
    commit: async (draw: PublicGame) => { saved = draw; return draw; },
    fetch: async (page: number, group?: string) => {
      calls.push([page, group]);
      if (!group) return directory(page === 1 ? entries : [{ id: "many-games", games: 30 }], 25, 54);
      return collection(30, 25, Array.from({ length: 6 }, (_, index) => String(next + index)));
    },
  };
  const draw = new DailyPublicDraw(services);
  await draw.refresh();
  assert.deepEqual(calls, []);
  const first = draw.draw();
  assert.strictEqual(draw.draw(), first);
  await first;
  assert.deepEqual(calls, [[1, undefined], [2, undefined], [2, "many-games"]]);
  assert.deepEqual(draw.previous, { day: "2026-12-05", id: "701" });

  const restarted = new DailyPublicDraw(services);
  await restarted.refresh();
  assert(restarted.drawn);
  await restarted.draw();
  assert.equal(calls.length, 3);

  now = new Date(2026, 11, 6, 0, 0, 1);
  await draw.refresh();
  assert.equal(localDrawDay(now), "2026-12-06");
  assert(!draw.drawn);
  assert.equal(draw.previous?.id, "701");
  assert.equal(calls.length, 3);
  next = 801;
  await draw.draw();
  assert.deepEqual(calls.at(-1), [2, "many-games"]);
  assert.equal(calls.length, 4);
  assert.deepEqual(draw.previous, { day: "2026-12-06", id: "801" });
});

test("offline draws and failed writes keep the earlier record and do not use up the day", async () => {
  const saved = { day: "2026-12-04", id: "10" };
  let offline = true;
  let diskHealthy = false;
  let calls = 0;
  const draw = new DailyPublicDraw({
    now: () => new Date(2026, 11, 5, 12),
    delay: async () => {},
    random: () => 0,
    read: async () => saved,
    commit: async game => {
      if (!diskHealthy) throw new Error("写入失败");
      return game;
    },
    fetch: async (_, group) => {
      calls++;
      if (offline) throw new Error("请检查网络");
      return group ? collection(1, 1, ["11"]) : directory([{ id: "example", games: 1 }]);
    },
  });

  await draw.draw();
  assert.deepEqual(draw.previous, saved);
  assert.match(draw.notice, /检查网络/);
  assert.equal(calls, 1);
  assert(!draw.drawn);

  offline = false;
  await draw.draw();
  assert.deepEqual(draw.previous, saved);
  assert.match(draw.notice, /写入失败/);
  assert(!draw.drawn);

  diskHealthy = true;
  await draw.draw();
  assert.equal(draw.previous?.id, "11");
  assert(draw.drawn);
});

test("rate limiting never retries automatically or reads another directory page", async () => {
  let calls = 0;
  let now = new Date(2026, 11, 5, 12);
  const draw = new DailyPublicDraw({
    now: () => now,
    delay: async () => {},
    read: async () => null,
    commit: async () => assert.fail("must not commit"),
    fetch: async () => { calls++; throw "rate-limited"; },
  });
  await draw.draw();
  assert.match(draw.notice, /限制访问/);
  assert.equal(calls, 1);
  await draw.draw();
  assert.equal(calls, 1);
  now = new Date(now.getTime() + 61_000);
  await draw.draw();
  assert.equal(calls, 2);
});

test("out-of-range catalogs and changed detail signatures fail before replacing a record", async () => {
  assert.throws(() => readPublicGamePage(collection(30, 1, ["100"]), 30, 2), /无法识别/);
  assert.throws(() => readPublicGamePage(collection(2, 1, ["100", "100"]), 2, 1), /无法识别/);
  assert.throws(() => readPublicGamePage(collection(1, 1, ["101?private=1"]), 1, 1), /无法识别/);
  const calls: Array<[number, string | undefined]> = [];
  let tooMany = true;
  const saved = { day: "2026-12-04", id: "10" };
  const draw = new DailyPublicDraw({
    now: () => new Date(2026, 11, 5),
    delay: async () => {},
    random: () => 0,
    read: async () => saved,
    commit: async () => assert.fail("must not commit"),
    fetch: async (page, group) => {
      calls.push([page, group]);
      if (group) return collection(2, 1, ["101", "102"]);
      return directory([{ id: "example", games: 1 }], tooMany ? 97 : 1, tooMany ? 97 : 1);
    },
  });
  await draw.draw();
  assert.deepEqual(calls, [[1, undefined]]);
  assert.deepEqual(draw.previous, saved);
  tooMany = false;
  await draw.draw();
  assert.deepEqual(calls, [[1, undefined], [1, undefined], [1, "example"]]);
  assert.deepEqual(draw.previous, saved);
  assert.match(draw.notice, /无法识别/);
});

test("a draw that crosses midnight is saved under the local day of successful completion", async () => {
  let now = new Date(2026, 11, 5, 23, 59, 58);
  const draw = new DailyPublicDraw({
    now: () => now,
    delay: async () => {},
    random: () => 0,
    read: async () => null,
    commit: async game => game,
    fetch: async (_, group) => {
      if (!group) return directory([{ id: "example", games: 1 }]);
      now = new Date(2026, 11, 6, 0, 0, 2);
      return collection(1, 1, ["202"]);
    },
  });
  assert(!draw.drawn);
  await draw.draw();
  assert.deepEqual(draw.previous, { day: "2026-12-06", id: "202" });
  assert(draw.drawn);
});

test("the panel displays the last source and disables another successful draw", async () => {
  const { dailyPublicGameHTML } = await import("../src/daily-public-game-ui");
  const draw = new DailyPublicDraw({
    now: () => new Date(2026, 11, 5),
    read: async () => ({ day: "2026-12-05", id: "501" }),
    fetch: async () => assert.fail("opening history cannot fetch the source"),
    commit: async () => assert.fail("opening history cannot commit a draw"),
  });
  await draw.refresh();
  const html = dailyPublicGameHTML(draw);
  assert.match(html, /data-action="daily-public-draw"[^>]* disabled>今日已抽取/);
  assert.match(html, /data-action="daily-public-open"/);
  assert.match(html, /shogi\.numberplace20\.com · 棋谱 #501/);
  assert.match(html, /KIF 或 CSA/);
});
