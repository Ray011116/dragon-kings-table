import assert from "node:assert/strict";
import { Round, seats } from "../src/variants/mahjong/round";
import { wall } from "./analysis/mahjong/fixture";
import { openAndroidTest } from "./android-ui-test";
import { wait } from "./windows-app-test";

const [adb, serial, pkg] = process.argv.slice(2);
assert(adb && serial && pkg, "Pass adb, device serial and the disposable QA package.");
const activity = "com.ray011116.dragon_kings_table.MainActivity";
const savedKey = "dragon-kings-table.variant.mahjong";
const app = await openAndroidTest(adb, serial, pkg, activity);
const { desk, tap, visible, expectText, evaluate, invoke, key } = app;
const cmd = (name: string) => tap(`[data-mj="${name}"]`);
const save = () => evaluate<string | null>(`localStorage.getItem("${savedKey}")`);
const match = <T>(read: (state: Record<string, unknown>) => T) => wait(async () => {
  const raw = await save();
  return raw ? read(JSON.parse(raw)) : null;
}, "updated Mahjong match");
const play = async () => {
  await desk("mahjong");
  await tap('main [data-route="variant-play"][data-action="navigate"]');
};

function drawnMatch(mode: "east" | "south", hands: number) {
  const tiles = wall();
  const round = new Round(tiles, mode);
  for (let index = 0; index < hands; index++) {
    if (index) round.advanceHand(tiles);
    while (!round.ended) {
      round.step(seats.map(seat => round.phase !== "dapai" && seat === round.board.lunban
        ? `discard:${round.board.shoupai[seat]!._zimo}_` : "pass"));
    }
  }
  return round.serialize();
}
async function load(mode: "east" | "south", hands: number) {
  await desk("shogi");
  await evaluate(`localStorage.setItem("${savedKey}", ${JSON.stringify(drawnMatch(mode, hands))})`);
  await play();
  await cmd("resume");
  await wait(() => visible(".mj-result h2"), "return to saved settlement");
}

try {
  await app.offline();
  await play();
  await wait(() => visible('[data-mj="new"], [data-mj="start:east-one"]'), "Mahjong save has loaded");
  if (await visible('[data-mj="new"]')) {
    await cmd("new");
    await cmd("start:east-one");
    await cmd("confirm-start");
  } else {
    await cmd("start:east-one");
  }
  await match(state => state.version === 1);
  await cmd("new");
  const original = await save();
  await cmd("cancel");
  assert.equal(await save(), original);
  await cmd("new");
  await cmd("start:south");
  await cmd("confirm-start");
  await match(state => state.mode === "south");
  await cmd("new");
  await cmd("start:east");
  await cmd("confirm-start");
  await match(state => state.mode === "east");

  await load("east", 1);
  await cmd("advance-hand");
  await expectText(".mj-center > strong", /东二局/);
  await expectText(".mj-seat-0 .mj-seat-head", /北家你/);
  // The CPU after the dealer rotation can ask the human to pass a call.
  const until = Date.now() + 15_000;
  while (Date.now() < until && !await visible('[data-mj^="discard:"]:enabled')) {
    if (await visible('[data-mj="pass"]')) await cmd("pass");
    await new Promise(resolve => setTimeout(resolve, 80));
  }
  await tap('[data-mj^="discard:"]:enabled');
  await desk("shogi");
  const continued = await save();
  await desk("mahjong");
  await tap('main [data-action="desk-resume"]');
  await cmd("resume");
  assert(continued);
  const resumedTurns = JSON.parse((await save())!).hands[1].turns;
  const previousTurns = JSON.parse(continued).hands[1].turns;
  assert.deepEqual(resumedTurns.slice(0, previousTurns.length), previousTurns);

  for (const [mode, hands, label] of [["east",4,/东风局复盘/], ["south",8,/半庄.*复盘/]] as const) {
    await load(mode, hands);
    await cmd("advance-hand");
    await match(state => state.finished === true);
    await expectText('[aria-label="终场排名"] h2', /终场排名/);
    const title = mode === "east" ? "东风局" : "南风局（半庄）";
    const archived = await wait(async () => {
      const rows = await invoke<{ id: number; title: string }[]>("list_table_records", { variant:"mahjong" });
      return rows.find(row => row.title === title);
    }, title + " archived");
    await tap('[data-record-tool="library"]');
    await tap(`[data-table-open="${archived.id}"]`);
    await expectText(".mj-header h1", label);
    await expectText(".mj-replay-state", /决策前/);
    await tap('[data-mj-replay="reveal"]');
    await expectText(".mj-replay-state", /实走后/);
    await tap('[data-mj-replay="next"]');
    await expectText(".mj-replay-state", /第 2 /);
    key("BACK");
    await wait(() => visible(".record-library"), "return to archive");
  }

  await play();
  await cmd("new");
  await app.input("[data-mj-initial-seat]", "2");
  const beforeWest = await save();
  await cmd("start:south");
  await expectText(".mj-confirm", /起始座位为西家/);
  await cmd("cancel");
  assert.equal(await save(), beforeWest);
  await cmd("new");
  await app.input("[data-mj-initial-seat]", "2");
  await cmd("start:south");
  await cmd("confirm-start");
  await expectText(".mj-seat-0 .mj-seat-head", /西家你/);
  await match(state => {
    const hands = state.hands as { turns: unknown[] }[];
    return state.version === 3 && state.initialSeat === 2 && hands[0]!.turns.length > 0;
  });
  await desk("shogi");
  const westSave = await save();
  await desk("mahjong");
  await tap('main [data-action="desk-resume"]');
  await cmd("resume");
  await expectText(".mj-seat-0 .mj-seat-head", /西家你/);
  assert.equal(JSON.parse((await save())!).initialSeat, JSON.parse(westSave!).initialSeat);
  console.log("PASS Mahjong formats, West-seat opening, save retention, dealer rotation, CPU turn, ranking and both archived replays");
} finally {
  app.close();
}
