use crate::games::{db_error, path};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension, ToSql, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, io, path::Path, time::Duration};
use tauri::AppHandle;

const MAX_SNAPSHOT_BYTES: usize = 4 * 1024 * 1024;
const MAX_SUMMARY_BYTES: usize = 1024;
const MAX_BACKUP_BYTES: usize = 32 * 1024 * 1024;
const MAX_EPOCH_SECONDS: i64 = 8_640_000_000_000; // JavaScript Date's limit, in seconds.

#[derive(Deserialize)]
pub struct RecordInfo {
    title: String,
    moves: u32,
    result: String,
    finished: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    id: i64,
    title: String,
    moves: u32,
    result: String,
    finished: bool,
    saved_at: i64,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRecord<S = String> {
    variant: S,
    saved_at: i64,
    snapshot: S,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupImportRecord {
    variant: String,
    saved_at: i64,
    snapshot: String,
    info: RecordInfo,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct BackupMerge {
    added: usize,
    existing: usize,
}

fn open(file: &Path) -> Result<Connection, String> {
    let conn = Connection::open(file).map_err(db_error)?;
    conn.busy_timeout(Duration::from_secs(4)).map_err(db_error)?;
    conn.execute_batch("
        CREATE TABLE IF NOT EXISTS table_record (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            variant TEXT NOT NULL CHECK(variant IN ('chess','go','xiangqi','mahjong')),
            title TEXT NOT NULL, moves INTEGER NOT NULL, result TEXT NOT NULL,
            finished INTEGER NOT NULL, saved_at INTEGER NOT NULL, snapshot TEXT NOT NULL,
            UNIQUE(variant, snapshot)
        );
        CREATE INDEX IF NOT EXISTS table_record_saved_page ON table_record(variant, saved_at DESC, id DESC);
    ").map_err(db_error)?;
    Ok(conn)
}

async fn with_db<T: Send + 'static>(
    app: AppHandle,
    action: impl FnOnce(Connection) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let file = path(&app)?.with_file_name("table-records.sqlite");
    tauri::async_runtime::spawn_blocking(move || action(open(&file)?))
        .await.map_err(|err| err.to_string())?
}

fn validate_record(snapshot: &str, info: &RecordInfo) -> Result<(), String> {
    if snapshot.len() > MAX_SNAPSHOT_BYTES || info.title.trim().is_empty() ||
        info.title.len() > MAX_SUMMARY_BYTES || info.result.len() > MAX_SUMMARY_BYTES {
        return Err("棋谱过大或摘要格式无效".into());
    }
    let _: serde_json::Value = serde_json::from_str(snapshot).map_err(|_| "棋谱格式无效")?;
    Ok(())
}

fn store(conn: &Connection, variant: &str, snapshot: &str, info: RecordInfo) -> Result<i64, String> {
    validate_record(snapshot, &info)?;
    // RETURNING also returns the existing id for retries without changing the save date.
    conn.query_row("INSERT INTO table_record (variant,title,moves,result,finished,saved_at,snapshot)
        VALUES (?1,?2,?3,?4,?5,unixepoch(),?6)
        ON CONFLICT(variant,snapshot) DO UPDATE SET title=excluded.title
        RETURNING id", params![variant, info.title, info.moves, info.result, info.finished, snapshot],
        |row| row.get(0)).map_err(db_error)
}

#[tauri::command]
pub async fn store_table_record(app: AppHandle, variant: String, snapshot: String, info: RecordInfo) -> Result<i64, String> {
    with_db(app, move |conn| store(&conn, &variant, &snapshot, info)).await
}

fn list(conn: &Connection, variant: &str, before: Option<i64>, before_saved_at: Option<i64>,
        finished: Option<bool>, since: Option<i64>, until: Option<i64>) -> Result<Vec<Entry>, String> {
    let cutoff = match (before, before_saved_at) {
        (Some(id), None) => conn.query_row("SELECT saved_at FROM table_record WHERE variant=?1 AND id=?2",
            params![variant, id], |row| row.get(0)).optional().map_err(db_error)?,
        _ => before_saved_at,
    };
    let mut values: Vec<&dyn ToSql> = vec![&variant, &finished, &since, &until];
    let boundary = match (before.as_ref(), cutoff.as_ref()) {
        (Some(id), Some(saved_at)) => {
            values.push(saved_at);
            values.push(id);
            " AND (saved_at,id) < (?5,?6)"
        }
        // A legacy ID-only cursor cannot recover a deleted row's save time.
        (Some(id), None) => {
            values.push(id);
            " AND id<?5"
        }
        _ => "",
    };
    let mut query = conn.prepare(&format!("SELECT id,title,moves,result,finished,saved_at FROM table_record
        WHERE variant=?1 AND (?2 IS NULL OR finished=?2)
        AND (?3 IS NULL OR saved_at>=?3) AND (?4 IS NULL OR saved_at<?4)
        {boundary} ORDER BY saved_at DESC, id DESC LIMIT 21")).map_err(db_error)?;
    let rows = query.query_map(params_from_iter(values), |r| Ok(Entry {
        id:r.get(0)?, title:r.get(1)?, moves:r.get(2)?, result:r.get(3)?, finished:r.get(4)?, saved_at:r.get(5)?,
    })).map_err(db_error)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_error)
}

#[tauri::command]
pub async fn list_table_records(app: AppHandle, variant: String, before: Option<i64>, finished: Option<bool>,
                                since: Option<i64>, until: Option<i64>,
                                before_saved_at: Option<i64>) -> Result<Vec<Entry>, String> {
    with_db(app, move |conn| list(&conn, &variant, before, before_saved_at, finished, since, until)).await
}

#[tauri::command]
pub async fn read_table_record(app: AppHandle, variant: String, id: i64) -> Result<String, String> {
    with_db(app, move |conn| conn.query_row("SELECT snapshot FROM table_record WHERE variant=?1 AND id=?2",
        params![variant,id], |r| r.get(0)).map_err(db_error)).await
}

#[tauri::command]
pub async fn delete_table_record(app: AppHandle, variant: String, id: i64) -> Result<(), String> {
    with_db(app, move |conn| conn.execute("DELETE FROM table_record WHERE variant=?1 AND id=?2",
        params![variant,id]).map(|_| ()).map_err(db_error)).await
}

// Measure the compact JSON records array, including escapes, without keeping a
// second serialized copy in memory. The caller checks the file envelope.
struct BackupSize(usize);

impl BackupSize {
    fn new() -> Self {
        Self(2) // []
    }

    fn add(&mut self, record: &BackupRecord<impl Serialize>) -> Result<(), String> {
        if self.0 > 2 {
            io::Write::write_all(self, b",").map_err(|_| "备份超过 32 MiB")?;
        }
        serde_json::to_writer(self, record).map_err(|_| "备份超过 32 MiB".into())
    }
}

impl io::Write for BackupSize {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let next = self.0.saturating_add(bytes.len());
        if next > MAX_BACKUP_BYTES {
            return Err(io::Error::other("backup byte limit"));
        }
        self.0 = next;
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> { Ok(()) }
}

fn export_backup(conn: &Connection) -> Result<Vec<BackupRecord>, String> {
    // The rowid order is stable and does not sort large snapshots.
    let mut query = conn.prepare("SELECT variant,saved_at,snapshot FROM table_record ORDER BY id")
        .map_err(db_error)?;
    let rows = query.query_map([], |row| Ok(BackupRecord::<String> {
        variant: row.get(0)?,
        saved_at: row.get(1)?,
        snapshot: row.get(2)?,
    })).map_err(db_error)?;
    let mut size = BackupSize::new();
    let mut records = Vec::new();
    for row in rows {
        let record = row.map_err(db_error)?;
        if record.snapshot.len() > MAX_SNAPSHOT_BYTES {
            return Err("棋谱超过 4 MiB".into());
        }
        size.add(&record)?;
        records.push(record);
    }
    Ok(records)
}

#[tauri::command]
pub async fn export_table_backup_records(app: AppHandle) -> Result<Vec<BackupRecord>, String> {
    with_db(app, |conn| export_backup(&conn)).await
}

fn validate_backup(records: &[BackupImportRecord]) -> Result<(), String> {
    let mut size = BackupSize::new();
    let mut seen = HashSet::new();
    for record in records {
        let variant = record.variant.as_str();
        let snapshot = record.snapshot.as_str();
        if !matches!(variant, "chess" | "go" | "xiangqi" | "mahjong") {
            return Err("备份中有不支持的棋桌".into());
        }
        if !(0..=MAX_EPOCH_SECONDS).contains(&record.saved_at) {
            return Err("备份中有无效的保存时间".into());
        }
        validate_record(snapshot, &record.info)?;
        size.add(&BackupRecord { variant, saved_at: record.saved_at, snapshot })?;
        if !seen.insert((variant, snapshot)) {
            return Err("备份中有重复棋谱".into());
        }
    }
    Ok(())
}

fn merge_backup(conn: &mut Connection, records: &[BackupImportRecord], apply: bool,
                expected_added: Option<usize>) -> Result<BackupMerge, String> {
    if apply && expected_added.is_none() {
        return Err("确认合并前请先预览备份".into());
    }
    validate_backup(records)?;
    let behavior = if apply { TransactionBehavior::Immediate } else { TransactionBehavior::Deferred };
    let tx = conn.transaction_with_behavior(behavior).map_err(db_error)?;
    let pending = {
        let mut exists = tx.prepare("SELECT EXISTS(SELECT 1 FROM table_record WHERE variant=?1 AND snapshot=?2)")
            .map_err(db_error)?;
        let mut pending = Vec::new();
        for record in records {
            let present: bool = exists.query_row(params![record.variant, record.snapshot], |row| row.get(0))
                .map_err(db_error)?;
            if !present {
                pending.push(record);
            }
        }
        pending
    };
    let stats = BackupMerge { added: pending.len(), existing: records.len() - pending.len() };
    if apply {
        if Some(stats.added) != expected_added {
            return Err("预览后棋谱库已变化，请重新预览".into());
        }
        let mut insert = tx.prepare("INSERT INTO table_record (variant,title,moves,result,finished,saved_at,snapshot)
            VALUES (?1,?2,?3,?4,?5,?6,?7)").map_err(db_error)?;
        for record in pending {
            let info = &record.info;
            let changed = insert.execute(params![record.variant, info.title, info.moves, info.result,
                info.finished, record.saved_at, record.snapshot]).map_err(db_error)?;
            if changed != 1 {
                return Err("未能完整合并棋谱备份".into());
            }
        }
    }
    tx.commit().map_err(db_error)?;
    Ok(stats)
}

#[tauri::command]
pub async fn merge_table_backup_records(app: AppHandle, records: Vec<BackupImportRecord>, apply: bool,
                                       expected_added: Option<usize>) -> Result<BackupMerge, String> {
    with_db(app, move |mut conn| merge_backup(&mut conn, &records, apply, expected_added)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(finished: bool) -> RecordInfo {
        RecordInfo { title:"样例".into(), moves:1, result:"".into(), finished }
    }

    #[test]
    fn snapshots_are_idempotent_isolated_and_pageable() {
        let conn = open(Path::new(":memory:")).unwrap();
        let first = store(&conn,"go","{}",info(false)).unwrap();
        assert_eq!(first,store(&conn,"go","{}",info(false)).unwrap());
        assert_ne!(first,store(&conn,"chess","{}",info(false)).unwrap());
        for n in 1..=23 { store(&conn,"go",&format!("[{}]",n),info(true)).unwrap(); }
        let page = list(&conn,"go",None,None,None,None,None).unwrap();
        assert_eq!(page.len(),21);
        assert_eq!(list(&conn,"go",Some(page[19].id),None,None,None,None).unwrap().len(),4);
        assert_eq!(list(&conn,"go",None,None,Some(false),None,None).unwrap()[0].id,first);
        let at = page[0].saved_at;
        assert!(list(&conn,"go",None,None,None,None,Some(at - 1)).unwrap().is_empty());
        assert!(store(&conn,"other","{}",info(false)).is_err());
        assert!(store(&conn,"go","broken",info(false)).is_err());
    }

    fn backup(variant: &str, saved_at: i64, snapshot: &str) -> BackupImportRecord {
        BackupImportRecord {
            variant: variant.into(),
            saved_at,
            snapshot: snapshot.into(),
            info: info(true),
        }
    }

    #[test]
    fn pages_follow_save_times_and_keep_same_second_boundaries_after_deletion() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        for n in 1..=30 {
            store(&conn, "go", &format!("[{n}]"), info(true)).unwrap();
        }
        conn.execute("UPDATE table_record SET saved_at=200 WHERE variant='go'", []).unwrap();
        let mut imported: Vec<_> = (31..=43).map(|n| backup("go", 100, &format!("[{n}]"))).collect();
        imported.push(backup("go", 300, "[44]"));
        imported.push(backup("chess", 200, "[45]"));
        merge_backup(&mut conn, &imported, true, Some(imported.len())).unwrap();

        let expected: Vec<i64> = std::iter::once(44).chain((1..=30).rev()).chain((31..=43).rev()).collect();
        let ids = |rows: &[Entry]| rows.iter().map(|row| row.id).collect::<Vec<_>>();
        let first = list(&conn, "go", None, None, None, None, None).unwrap();
        assert_eq!(ids(&first), expected[..21]);
        let first_end = &first[19];
        assert_eq!(first_end.saved_at, first[20].saved_at);
        let legacy = list(&conn, "go", Some(first_end.id), None, None, None, None).unwrap();
        assert_eq!(ids(&legacy), expected[20..41]);

        conn.execute("DELETE FROM table_record WHERE id=?1", [first_end.id]).unwrap();
        let second = list(&conn, "go", Some(first_end.id), Some(first_end.saved_at), None, None, None).unwrap();
        assert_eq!(ids(&second), expected[20..41]);
        let second_end = &second[19];
        assert_eq!(second_end.saved_at, second[20].saved_at);
        conn.execute("DELETE FROM table_record WHERE id=?1", [second_end.id]).unwrap();
        let third = list(&conn, "go", Some(second_end.id), Some(second_end.saved_at), None, None, None).unwrap();
        assert_eq!(ids(&third), expected[40..]);

        let seen = ids(&first[..20]).into_iter().chain(ids(&second[..20])).chain(ids(&third));
        assert_eq!(seen.collect::<Vec<_>>(), expected);
        let filtered = list(&conn, "go", Some(first_end.id), Some(first_end.saved_at), Some(true),
            Some(200), Some(201)).unwrap();
        assert_eq!(ids(&filtered), (1..=11).rev().collect::<Vec<_>>());
    }

    #[test]
    fn backup_preserves_raw_snapshots_and_times_in_rowid_order() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        let raw = " \r\n{ \"样例\": [1, 2] }\t";
        let inputs = [
            backup("xiangqi", 192, raw),
            backup("chess", 20, raw),
            backup("mahjong", 192, raw),
            backup("go", 0, raw),
        ];
        let pending = BackupMerge { added: 4, existing: 0 };
        assert_eq!(merge_backup(&mut conn, &inputs, false, None).unwrap(), pending);
        assert!(export_backup(&conn).unwrap().is_empty());
        assert_eq!(merge_backup(&mut conn, &inputs, true, Some(4)).unwrap(), pending);
        let exported = export_backup(&conn).unwrap();
        let order: Vec<_> = exported.iter().map(|row| (row.variant.as_str(), row.saved_at)).collect();
        assert_eq!(order, [("xiangqi", 192), ("chess", 20), ("mahjong", 192), ("go", 0)]);
        assert!(exported.iter().all(|row| row.snapshot == raw));
        assert_eq!(export_backup(&conn).unwrap(), exported);
        let wire = serde_json::to_value(&exported).unwrap();
        assert_eq!(wire[0], serde_json::json!({"variant":"xiangqi", "savedAt":192, "snapshot":raw}));

        let repeat = BackupMerge { added: 0, existing: 4 };
        assert_eq!(merge_backup(&mut conn, &inputs, false, None).unwrap(), repeat);
        assert_eq!(merge_backup(&mut conn, &inputs, true, Some(0)).unwrap(), repeat);
        assert_eq!(export_backup(&conn).unwrap(), exported);
    }

    #[test]
    fn merge_keeps_the_existing_date_and_summary() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        let saved = store(&conn, "xiangqi", "{}", info(false)).unwrap();
        conn.execute("UPDATE table_record SET saved_at=55,result='原始',moves=8 WHERE id=?1", [saved]).unwrap();
        let mut incoming = backup("xiangqi", 111, "{}");
        incoming.info.title = "新标题".into();
        incoming.info.result = "新结果".into();
        let inputs = [incoming, backup("chess", 111, "{}")];
        assert_eq!(merge_backup(&mut conn, &inputs, true, Some(1)).unwrap(),
            BackupMerge { added: 1, existing: 1 });
        let row = &list(&conn, "xiangqi", None, None, None, None, None).unwrap()[0];
        assert_eq!((row.id, row.saved_at, row.title.as_str(), row.moves, row.result.as_str(), row.finished),
            (saved, 55, "样例", 8, "原始", false));
        assert_eq!(list(&conn, "chess", None, None, None, None, None).unwrap()[0].saved_at, 111);
    }

    #[test]
    fn apply_recounts_after_another_connection_writes() {
        let file = std::env::temp_dir().join(format!("dkt-table-backup-{}.sqlite", std::process::id()));
        {
            let mut conn = open(&file).unwrap();
            let other = open(&file).unwrap();
            let inputs = [backup("chess", 1, "[]"), backup("go", 2, "{}")];
            let initial = merge_backup(&mut conn, &inputs, false, None).unwrap();
            assert_eq!(initial, BackupMerge { added: 2, existing: 0 });
            assert!(merge_backup(&mut conn, &inputs, true, None).is_err());
            store(&other, "go", "{}", info(false)).unwrap();
            assert!(merge_backup(&mut conn, &inputs, true, Some(initial.added)).unwrap_err().contains("重新预览"));
            assert!(list(&other, "chess", None, None, None, None, None).unwrap().is_empty());
            let current = merge_backup(&mut conn, &inputs, false, None).unwrap();
            assert_eq!(current, BackupMerge { added: 1, existing: 1 });
            assert_eq!(merge_backup(&mut conn, &inputs, true, Some(current.added)).unwrap(), current);
            assert_eq!(list(&other, "chess", None, None, None, None, None).unwrap()[0].saved_at, 1);
        }
        std::fs::remove_file(file).unwrap();
    }

    #[test]
    fn merge_rejects_invalid_inputs_before_changing_records() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        let mut bad_title = backup("chess", 12, "[]");
        bad_title.info.title = " ".into();
        let mut bad_result = backup("chess", 12, "[]");
        bad_result.info.result = "象".repeat(MAX_SUMMARY_BYTES / 3 + 1);
        let oversized = format!("\"{}\"", "a".repeat(MAX_SNAPSHOT_BYTES - 1));
        for bad in [
            backup("shogi", 12, "[]"),
            backup("chess", -1, "[]"),
            backup("chess", MAX_EPOCH_SECONDS + 1, "[]"),
            backup("chess", 12, "broken"),
            backup("chess", 12, &oversized),
            bad_title,
            bad_result,
            backup("go", 12, "{}"), // duplicate of the first input, despite a different timestamp
        ] {
            let inputs = [backup("go", 11, "{}"), bad];
            assert!(merge_backup(&mut conn, &inputs, false, None).is_err());
            assert!(merge_backup(&mut conn, &inputs, true, Some(2)).is_err());
            assert!(export_backup(&conn).unwrap().is_empty());
        }
    }

    #[test]
    fn backup_budget_counts_the_encoded_array_without_building_it() {
        let row = BackupRecord { variant: "mahjong", saved_at: 12345, snapshot: " \"字\\\"\\n\"\t\n" };
        let wire_size = serde_json::to_vec(&row).unwrap().len();
        let mut size = BackupSize::new();
        size.add(&row).unwrap();
        size.add(&row).unwrap();
        assert_eq!(size.0, 2 + 2 * wire_size + 1);
        let mut size = BackupSize(MAX_BACKUP_BYTES - wire_size - 1);
        size.add(&row).unwrap();
        assert_eq!(size.0, MAX_BACKUP_BYTES);
        assert!(size.add(&row).is_err());
    }

    #[test]
    fn both_directions_enforce_the_total_backup_budget() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        let padding = "a".repeat(MAX_SNAPSHOT_BYTES - 3);
        let records: Vec<_> = (0..8).map(|n| backup("go", 12, &format!("\"{n}{padding}\""))).collect();
        assert!(merge_backup(&mut conn, &records, false, None).unwrap_err().contains("32 MiB"));
        assert!(merge_backup(&mut conn, &records, true, Some(8)).unwrap_err().contains("32 MiB"));
        assert!(export_backup(&conn).unwrap().is_empty());
        for record in records {
            store(&conn, &record.variant, &record.snapshot, record.info).unwrap();
        }
        assert!(export_backup(&conn).unwrap_err().contains("32 MiB"));
    }

    #[test]
    fn merge_rolls_back_earlier_inserts_on_a_database_failure() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        store(&conn, "go", "null", info(false)).unwrap();
        conn.execute_batch("CREATE TRIGGER reject_mahjong BEFORE INSERT ON table_record
            WHEN NEW.variant='mahjong' BEGIN SELECT RAISE(ABORT, 'injected failure'); END").unwrap();
        let inputs = [backup("go", 12, "{}"), backup("mahjong", 34, "[]")];
        let before = export_backup(&conn).unwrap();
        assert_eq!(merge_backup(&mut conn, &inputs, false, None).unwrap(), BackupMerge { added: 2, existing: 0 });
        assert!(merge_backup(&mut conn, &inputs, true, Some(2)).is_err());
        assert_eq!(export_backup(&conn).unwrap(), before);
        conn.execute("DROP TRIGGER reject_mahjong", []).unwrap();
        assert_eq!(merge_backup(&mut conn, &inputs, true, Some(2)).unwrap(), BackupMerge { added: 2, existing: 0 });
    }
}
