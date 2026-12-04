import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { BackupRow, BackupSlot, TableBackup } from "../src/variants/backup-format";
import { switchTable, closeWindow, connectToApp, openPort, spawnPreview, wait } from "./windows-app-test";

type Client = Awaited<ReturnType<typeof connectToApp>>;
type Table = BackupSlot["variant"];
type Profile = { appPid: number; view: Client };

const tables = ["chess", "go", "xiangqi", "mahjong"] as const;
const preview = ".table-backup-preview";
const importButton = '[data-action="tables-import"]';
const archiveRows = '[data-table-open]';
const executeFile = promisify(execFile);
const choice = '.mj-hand button[data-mj^="discard:"]:enabled, .mj-hand button[data-mj="pass"]:enabled';
const nextReplay = {
  chess: '[data-chess-cmd="next"]',
  go: '[data-go-cmd="next"]',
  xiangqi: '[data-xq-seek="next"]',
  mahjong: '[data-mj-replay="next"]',
};

assert.equal(process.platform, "win32", "This smoke uses Windows native common item dialogs.");
const executable = resolve(process.argv[2] ?? "src-tauri/target/debug/dragon-kings-table.exe");
await access(executable);
const testDir = await mkdtemp(join(tmpdir(), "dkt-table-backup-"));
const sourceDir = join(testDir, "source");
const destinationDir = join(testDir, "destination");
const backupFile = join(testDir, "four-tables.json");
const tamperedFile = join(testDir, "tampered.json");
await Promise.all([mkdir(sourceDir), mkdir(destinationDir)]);

// Drive only the isolated app's real file dialog. The native dialog grants the
// selected path to Tauri's filesystem scope, so no IPC or file plugin is mocked.
const picker = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class DktBackupPicker {
  private const uint SetText = 0x000C, GetText = 0x000D, Character = 0x0102, Command = 0x0111;
  private const int Accept = 1, OpenFilename = 1148, SaveFilename = 1001;
  private delegate bool Visit(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint thread, Visit visit, IntPtr data);
  [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr window, Visit visit, IntPtr data);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr window);
  [DllImport("user32.dll")] private static extern IntPtr GetDlgItem(IntPtr window, int id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam, string text, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")] private static extern IntPtr Key(IntPtr window, uint message, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW", CharSet = CharSet.Unicode)] private static extern IntPtr ReadText(IntPtr window, uint message, IntPtr wParam, StringBuilder text, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);

  private static bool HasClass(IntPtr window, string name) {
    var buffer = new StringBuilder(128);
    GetClassName(window, buffer, buffer.Capacity);
    return buffer.ToString() == name;
  }

  public static bool Select(int pid, string title, string path) {
    IntPtr dialog = IntPtr.Zero;
    using (var process = Process.GetProcessById(pid)) {
      foreach (ProcessThread thread in process.Threads) {
        EnumThreadWindows((uint)thread.Id, (window, _) => {
          if (!IsWindowVisible(window) || !HasClass(window, "#32770")) return true;
          var caption = new StringBuilder(256);
          GetWindowText(window, caption, caption.Capacity);
          if (caption.ToString() != title) return true;
          dialog = window;
          return false;
        }, IntPtr.Zero);
        if (dialog != IntPtr.Zero) break;
      }
    }
    if (dialog == IntPtr.Zero) return false;
    IntPtr filename = IntPtr.Zero;
    EnumChildWindows(dialog, (window, _) => {
      if ((GetDlgCtrlID(window) != SaveFilename && GetDlgCtrlID(window) != OpenFilename) || !IsWindowVisible(window) || !HasClass(window, "Edit")) return true;
      filename = window;
      return false;
    }, IntPtr.Zero);
    IntPtr accept = GetDlgItem(dialog, Accept);
    if (filename == IntPtr.Zero || accept == IntPtr.Zero) return false;
    IntPtr result;
    if (SendMessageTimeout(filename, SetText, IntPtr.Zero, "", 2, 1000, out result) == IntPtr.Zero || result == IntPtr.Zero)
      throw new InvalidOperationException("Could not enter the fixture path in the file picker.");
    foreach (char character in path) {
      if (Key(filename, Character, (IntPtr)character, (IntPtr)1, 2, 1000, out result) == IntPtr.Zero)
        throw new InvalidOperationException("Could not type into file picker.");
    }
    var typed = new StringBuilder(32768);
    ReadText(filename, GetText, (IntPtr)typed.Capacity, typed, 2, 1000, out result);
    if (typed.ToString() != path) throw new InvalidOperationException("The native edit did not accept the path: " + typed.ToString());
    if (!PostMessage(dialog, Command, (IntPtr)Accept, accept))
      throw new InvalidOperationException("Could not confirm the native file picker.");
    return true;
  }
}
"@
$deadline = [DateTime]::UtcNow.AddSeconds(10)
do {
  if ([DktBackupPicker]::Select([int]$env:DKT_PICKER_PID, $env:DKT_PICKER_TITLE, $env:DKT_PICKER_PATH)) { exit 0 }
  Start-Sleep -Milliseconds 80
} while ([DateTime]::UtcNow -lt $deadline)
throw 'Native file picker was not ready for the test process.'
`;

async function launch(profile: string, check: (session: Profile) => Promise<void>) {
  const port = await openPort();
  const app = spawnPreview(executable, profile, port);
  let view: Client | undefined;
  try {
    assert(app.pid, "Windows app did not start");
    view = await connectToApp(port);
    await check({ appPid: app.pid, view });
    await closeWindow(app);
  } finally {
    view?.ws.close();
    if (app.exitCode === null) app.kill();
  }
}

async function pickFile(session: Profile, action: "tables-export" | "tables-select", path: string) {
  assert.equal(dirname(path), testDir);
  await session.view.click('[data-action="' + action + '"]');
  const bytes = Buffer.from(picker, "utf16le").toString("base64");
  const title = action === "tables-export" ? "导出四桌备份" : "选择四桌备份";
  try {
    await executeFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", bytes], {
      windowsHide: true, timeout: 16_000,
      env: { ...process.env, DKT_PICKER_PID: String(session.appPid), DKT_PICKER_TITLE: title, DKT_PICKER_PATH: path },
    });
  } catch (error) {
    const diagnostic = session.view.text(".notice");
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new Error(title + " failed. " + (await diagnostic ?? "") + (stderr ? "\n" + stderr : ""), { cause: error });
  }
}

function call<T>(view: Client, command: string, args: object = {}) {
  return view.evaluate<T>("window.__TAURI_INTERNALS__.invoke(" + JSON.stringify(command) + "," + JSON.stringify(args) + ")");
}

const rawSlot = (view: Client, variant: Table) =>
  view.evaluate<string | null>("localStorage.getItem(" + JSON.stringify("dragon-kings-table.variant." + variant) + ")");

async function localSlots(view: Client): Promise<BackupSlot[]> {
  const values = await Promise.all(tables.map(variant => rawSlot(view, variant)));
  return tables.flatMap((variant, index) => values[index] === null ? [] : [{ variant, snapshot: values[index]! }]);
}

function byVariant<T extends BackupSlot>(entries: T[]): T[] {
  return [...entries].sort((a, b) => a.variant.localeCompare(b.variant) || a.snapshot.localeCompare(b.snapshot));
}

const databaseRows = (view: Client) => call<BackupRow[]>(view, "export_table_backup_records");

const openArchive = async (view: Client) => {
  await view.click('.sidebar [data-route="settings"]');
  await view.click('main [data-route="archive"]');
  await wait(() => view.count('[data-action="tables-export"]'),
    "four-table archive actions (build the current Windows executable)");
};

async function openTable(view: Client, variant: Table) {
  await switchTable(view, variant);
  await view.click('main [data-route="variant-play"]');
  await wait(() => view.count("[data-table-root][data-ready]"), variant + " mounted");
}

async function home(view: Client) {
  await view.click('nav [data-route="home"]');
  await wait(() => view.count('.shell[data-page="home"]'), "home");
}

async function chessMove(view: Client, from: string, to: string) {
  await view.click('[data-chess-square="' + from + '"]');
  await view.click('[data-chess-square="' + to + '"]');
}

async function xqMove(view: Client, from: number, to: number) {
  await view.click('[data-xq-point="' + from + '"]');
  await view.click('[data-xq-point="' + to + '"]');
}

async function goStart(view: Client, size: 9 | 13) {
  await view.evaluate("(() => {const picker=document.querySelector('[data-go-size]');" +
    "picker.value=" + JSON.stringify(String(size)) + ";picker.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await view.click('[data-go-cmd="start"]');
}

async function mahjongDecision(view: Client) {
  if (await view.count('[data-mj="resume"]')) await view.click('[data-mj="resume"]');
  if (await view.count('[data-mj="start:east-one"]')) await view.click('[data-mj="start:east-one"]');
  await wait(() => view.count(choice), "human Mahjong decision");
}

async function sourceCheckpoint(view: Client, variant: Table) {
  switch (variant) {
    case "chess": await chessMove(view, "e2", "e4"); break;
    case "go": await goStart(view, 9); await view.click('[data-go-point="40"]'); break;
    case "xiangqi": await xqMove(view, 54, 45); break;
    case "mahjong": await mahjongDecision(view); break;
  }
  await view.click('[data-record-tool="save"]');
  await wait(async () => (await view.text(".table-record-feedback"))?.includes("已保存"), variant + " archived in SQLite");
  const checkpoint = await wait(() => rawSlot(view, variant), variant + " checkpoint");
  switch (variant) {
    case "chess": await chessMove(view, "e7", "e5"); break;
    case "go": await view.click('[data-go-point="30"]'); break;
    case "xiangqi": await xqMove(view, 27, 36); break;
    case "mahjong": await view.click(choice); await mahjongDecision(view); break;
  }
  assert.notEqual(await rawSlot(view, variant), checkpoint, variant + " has a distinct continuation");
}

async function selectBackup(session: Profile) {
  await pickFile(session, "tables-select", backupFile);
  await wait(() => session.view.count(preview), "four-table preview");
}

const status = (view: Client) => view.text("main .notice");

async function checkUntouched(view: Client, slots: BackupSlot[]) {
  assert.deepEqual(await databaseRows(view), [], "preview/cancel/rejection must leave SQLite unchanged");
  assert.deepEqual(await localSlots(view), slots, "preview/cancel/rejection must leave every live slot unchanged");
}

async function replayIncoming(view: Client, variant: Table, snapshot: string) {
  const entries = await call<{ id: number }[]>(view, "list_table_records", {
    variant, before: null, finished: null, since: null, until: null,
  });
  const rows = await Promise.all(entries.map(async entry => ({
    id: entry.id, raw: await call<string>(view, "read_table_record", { variant, id: entry.id }),
  })));
  const incoming = rows.find(row => row.raw === snapshot);
  assert(incoming, variant + " incoming slot archived");
  await view.click('[data-record-tool="library"]');
  await wait(async () => await view.count(archiveRows) === rows.length, variant + " library opened");
  await view.click('[data-table-open="' + incoming.id + '"]');
  if (variant === "mahjong") await view.click('[data-mj-replay="reveal"]');
  await view.click(nextReplay[variant]);
  await view.click('[data-record-tool="live"]');
}

async function continuePlaying(view: Client, variant: Table) {
  switch (variant) {
    case "chess": await chessMove(view, "g1", "f3"); break;
    case "go": await view.click('[data-go-point="46"]'); break;
    case "xiangqi": await xqMove(view, 56, 47); break;
    case "mahjong": await mahjongDecision(view); await view.click(choice); break;
  }
}


let archive: TableBackup | undefined;
let expectedRows: BackupRow[] = [];
let expectedSlots: BackupSlot[] = [];

try {
  await launch(sourceDir, async session => {
    const { view } = session;
    await openArchive(view); // Fail early if the executable predates the backup feature.
    assert.deepEqual(await databaseRows(view), [], "source SQLite starts empty");
    assert.deepEqual(await localSlots(view), [], "source WebView starts empty");
    await home(view);
    for (const variant of tables) {
      await openTable(view, variant);
      await sourceCheckpoint(view, variant);
      await home(view);
    }
    const sourceRows = await databaseRows(view);
    const sourceSlots = await localSlots(view);
    assert.equal(sourceRows.length, tables.length);
    assert.equal(sourceSlots.length, tables.length);
    assert(tables.every(variant => sourceRows.some(row => row.variant === variant)));
    for (const row of sourceRows) {
      assert(!sourceSlots.some(slot => slot.variant === row.variant && slot.snapshot === row.snapshot),
        row.variant + " checkpoint differs from its current game");
    }

    await openArchive(view);
    await pickFile(session, "tables-export", backupFile);
    await wait(async () => (await status(view))?.includes("四桌备份已导出"), "native export completed");
    archive = JSON.parse(await readFile(backupFile, "utf8")) as TableBackup;
    assert.equal(archive.kind, "dragon-kings-table/variant-backup");
    assert.equal(archive.version, 1);
    assert(Number.isSafeInteger(archive.createdAt));
    assert(Math.abs(Math.floor(Date.now() / 1000) - archive.createdAt) < 60, "creation time in Unix seconds");
    assert.deepEqual(byVariant(archive.records), byVariant(sourceRows), "archive rows retain native snapshots and dates");
    assert.deepEqual(byVariant(archive.slots), byVariant(sourceSlots), "archive contains the real live slots");
    assert(sourceRows.every(row => row.savedAt > 0 && row.savedAt <= archive!.createdAt));
  });
  assert(archive);
  const incoming = archive;
  console.log("Source: 4 SQLite records and 4 live slots exported by the native dialog and file plugin.");

  const invalidGo = JSON.stringify({ version: 1, size: 9, actions: [{ type: "play", point: 81 }] });
  const bad = { ...incoming, slots: incoming.slots.map(slot => slot.variant === "go" ? { ...slot, snapshot: invalidGo } : slot) };
  await writeFile(tamperedFile, JSON.stringify(bad), { flag: "wx" });
  expectedRows = byVariant([
    ...incoming.records,
    ...incoming.slots.map(slot => ({ ...slot, savedAt: incoming.createdAt })),
  ]);

  await launch(destinationDir, async session => {
    const { view } = session;
    assert.deepEqual(await localSlots(view), [], "destination WebView starts empty");
    assert.deepEqual(await databaseRows(view), [], "destination SQLite starts empty");
    await openTable(view, "go");
    await goStart(view, 13);
    await view.click('[data-go-point="45"]');
    const before = await localSlots(view);
    assert.equal(before.length, 1);
    assert.equal(before[0]?.variant, "go");
    assert.notEqual(before[0]?.snapshot, incoming.slots.find(slot => slot.variant === "go")?.snapshot);
    expectedSlots = byVariant([...before, ...incoming.slots.filter(slot => slot.variant !== "go")]);

    await home(view);
    await openArchive(view);
    await selectBackup(session);
    assert.match(await view.text(preview) ?? "", /将新增 8 份棋谱/);
    assert.match(await view.text(preview) ?? "", /围棋[^。]*保留本机/);
    await checkUntouched(view, before);
    await view.click('[data-action="tables-cancel"]');
    assert.equal(await view.count(preview), 0);
    await checkUntouched(view, before);

    await pickFile(session, "tables-select", tamperedFile);
    await wait(async () => (await view.text('main [role="alert"].notice'))?.includes("无法还原"), "tampering rejected");
    assert.equal(await view.count(preview), 0);
    await checkUntouched(view, before);

    await selectBackup(session);
    await checkUntouched(view, before);
    await view.click(importButton);
    await wait(async () => (await status(view))?.includes("保留了 1 个不同的本机续局"), "merge protects local Go");
    assert.deepEqual(byVariant(await databaseRows(view)), expectedRows, "every incoming slot archived, source dates preserved");
    assert.deepEqual(byVariant(await localSlots(view)), expectedSlots, "only empty slots filled");

    await selectBackup(session);
    assert.match(await view.text(preview) ?? "", /将新增 0 份棋谱，跳过 8 份已有棋谱/);
    assert.equal(await view.count(importButton + ":disabled"), 1, "identical repeat is a no-op");
    assert.deepEqual(byVariant(await databaseRows(view)), expectedRows, "repeat preserves row set and dates");
    assert.deepEqual(byVariant(await localSlots(view)), expectedSlots);
    await view.click('[data-action="tables-cancel"]');
  });
  console.log("Destination: preview, cancel and an invalid snapshot made no writes; 8 distinct dated rows, 3 restored slots and 1 protected local slot.");

  await launch(destinationDir, async ({ view }) => {
    assert.deepEqual(byVariant(await databaseRows(view)), expectedRows, "SQLite rows and imported dates persist after restart");
    assert.deepEqual(byVariant(await localSlots(view)), expectedSlots, "WebView slots persist after restart");
    for (const variant of tables) {
      const native = expectedSlots.find(slot => slot.variant === variant)!.snapshot;
      const incomingSlot = incoming.slots.find(slot => slot.variant === variant)!.snapshot;
      await openTable(view, variant);
      assert.equal(await rawSlot(view, variant), native, variant + " reloads expected live game");
      await replayIncoming(view, variant, incomingSlot);
      assert.equal(await rawSlot(view, variant), native, variant + " replay leaves live game intact");
      await continuePlaying(view, variant);
      await wait(async () => await rawSlot(view, variant) !== native, variant + " accepts and saves another real move");
      await home(view);
    }
  });
  console.log("Restart: all four archived slot copies replay and all four live games accept another move.");
  console.log("Native Windows dialog, Tauri filesystem, SQLite and WebView storage exercised. Isolated evidence: " + testDir);
} catch (error) {
  console.error("Isolated test evidence: " + testDir);
  throw error;
}
