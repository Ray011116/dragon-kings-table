import assert from "node:assert/strict";
import { commitMove, createGame, endGame, findLegalMove, positionOf } from "../src/game";
import { BLACK, WHITE } from "../src/shogi";
import { applyAction, createGame as createGo, saveGame } from "../src/variants/go/rules";
import { describeRecord } from "../src/variants/go/record";
import { openAndroidTest } from "./android-ui-test";
import { wait } from "./windows-app-test";

const [adb, serial, pkg] = process.argv.slice(2);
assert(adb && serial && pkg, "Pass adb, device serial and the disposable QA package.");
const recordsOnly = process.argv.includes("--records");
const app = await openAndroidTest(adb, serial, pkg, "com.ray011116.dragon_kings_table.MainActivity");
const { desk, tap, page, expectText, key, visible, invoke } = app;
const action = (id: string) => tap(`[data-action="${id}"]`);
const xmlPath = "/data/local/tmp/dkt-archive-qa.xml";
const folder = "dkt-qa-" + Date.now().toString(36);
const folderPath = "/sdcard/Download/" + folder;
type Node = { text: string; id: string; className: string; description: string; bounds: string };
function attr(node: string, key: string) {
  return node.match(new RegExp(`\\b${key}="([^"]*)"`))?.[1] ?? "";
}
function pickerNodes() {
  try {
    app.adb("shell", "uiautomator", "dump", "--compressed", xmlPath);
    const xml = app.adb("shell", "cat", xmlPath);
    return Array.from(xml.matchAll(/<node\b[^>]+>/g), ([node]) => ({
      text:attr(node, "text"), id:attr(node, "resource-id"), className:attr(node, "class"),
      description:attr(node, "content-desc"),
      bounds:attr(node, "bounds"),
    }));
  } catch {
    return [];
  }
}
async function choose(label: string, match: (node: Node) => boolean) {
  const node = await wait(async () => pickerNodes().find(match), label, 24_000);
  const [left, top, right, bottom] = node.bounds.match(/\d+/g)!.map(Number);
  app.adb("shell", "input", "tap", String(Math.round((left! + right!) / 2)), String(Math.round((top! + bottom!) / 2)));
  return node;
}
const saveButton = (node: Node) => /:id\/action_menu_save$/.test(node.id) || /^(保存|儲存|Save)$/i.test(node.text);

async function openFolder() {
  const nodes = await wait(async () => {
    const current = pickerNodes();
    return current.some(node => node.id.includes("documentsui")) ? current : null;
  }, "Android document picker");
  if (nodes.some(node => node.text === folder && /:id\/(toolbar|breadcrumb)/.test(node.id))) return;
  if (!nodes.some(node => node.text === folder)) {
    await choose("native storage drawer", node => /根目录|导航栏|Show roots|Open navigation/i.test(node.description));
    await choose("Downloads location", node => /^(下载|下载内容|下载项|Downloads?)$/i.test(node.text));
  }
  await choose("isolated QA folder", node => node.text === folder && /:id\/(title|item_title)$/.test(node.id));
}

async function saveFile(button: string) {
  await action(button);
  await openFolder();
  const field = (node: Node) => node.className === "android.widget.EditText" && /\.(?:json|kif|kifu|csa)$/.test(node.text);
  const name = (await wait(async () => pickerNodes().find(field), "native filename")).text;
  await choose("native Save", saveButton);
  return name;
}

async function archive() {
  await desk("shogi");
  await tap('.desk-overview-settings [data-route="settings"]');
  await page("settings");
  await tap('main [data-route="archive"]');
  await page("archive");
}

async function checkBackups() {
  const shogi = endGame(createGame({ mode:"local", human:BLACK, level:"normal", timed:false }),
    { winner:WHITE, reason:"resign" }, 0);
  await invoke("save_game", { snapshot:JSON.stringify(shogi), expectedRevision:-1 });
  await invoke("set_finished_game_favorite", { id:shogi.id, favorite:true });
  const go = createGo(19);
  assert.equal(applyAction(go, { type:"play", point:46 }), null);
  const snapshot = saveGame(go);
  const goId = await invoke<number>("store_table_record", {variant:"go", snapshot, info:describeRecord(snapshot)});
  await archive();
  for (const [prefix, caption] of [["archive","本机档案"], ["tables","四桌备份"]] as const) {
    const filename = await saveFile(prefix + "-export");
    await expectText("main .notice", new RegExp(caption + "已导出"));
    if (prefix === "archive") await invoke("delete_finished_game", { id:shogi.id });
    else await invoke("delete_table_record", { variant:"go", id:goId });
    await action(prefix + "-select");
    try {
      await openFolder();
      await choose(filename, node => node.text === filename);
    } catch (error) {
      console.error("Document picker test entry",
        pickerNodes().filter(node => node.text.includes("dkt-qa-") || /最近|下载|Recent|Download/i.test(node.text)));
      throw error;
    }
    await wait(async () => {
      const notice = await app.text("main .notice");
      if (notice?.includes("失败")) throw Error(notice);
      return visible(`[data-action="${prefix}-import"]`);
    }, caption + " preview");
    await action(prefix + "-import");
    await expectText("main .notice", /已导入|已恢复|已跳过/);
    if (prefix === "archive") {
      const result = JSON.parse(await invoke<string>("export_archive"));
      assert(result.games.some((game: { id: string }) => game.id === shogi.id));
      assert(result.favorites.includes(shogi.id));
    } else {
      const rows = await invoke<{ id: number }[]>("list_table_records", { variant:"go" });
      const records = await Promise.all(rows.map(row => invoke<string>("read_table_record", { variant:"go", id:row.id })));
      assert(records.includes(snapshot));
    }
    console.log("PASS " + caption + " physical Android save, open, preview and restore");
  }
}

async function checkRecordFiles() {
  for (const format of ["kifu", "kif", "csa", "csa22"]) {
    let game = createGame({ mode:"local", human:BLACK, level:"normal", timed:false });
    for (const usi of ["7g7f", "3c3d", "2g2f", "8c8d"]) {
      const position = positionOf(game);
      game = commitMove(game, position, findLegalMove(position, usi)!, 0)!;
    }
    const record = endGame(game, { winner:WHITE, reason:"resign" }, 0);
    await invoke("save_game", { snapshot:JSON.stringify(record), expectedRevision:-1 });
    await desk("shogi");
    await tap('.desk-bottom [data-route="history"]');
    await tap(`[data-action="open-record"][data-id="${record.id}"]`);
    await app.input("#record-export-format", format);
    const filename = await saveFile("review-export");
    await expectText("main", /正谱已导出/);
    await action("review-back");
    await action("kifu-open");
    await openFolder();
    await choose(filename, node => node.text === filename);
    await expectText(".review-meta", /4 手/);
    await action("review-last");
    await expectText(".review-position", /第 4 手/);
    await action("review-back");
    console.log("PASS Shogi " + format + " native file export and import");
  }
}

try {
  app.adb("shell", "mkdir", folderPath);
  await app.offline();
  await (recordsOnly ? checkRecordFiles() : checkBackups());
  console.log("Android test files saved under Download/" + folder);
} finally {
  // Escape an unfinished native picker without changing a stored file.
  if (pickerNodes().some(saveButton)) key("BACK");
  try { app.adb("shell", "rm", "-f", xmlPath); } finally { app.close(); }
}
