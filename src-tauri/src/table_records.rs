use crate::games::{db_error, path};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};
use tauri::AppHandle;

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
        CREATE INDEX IF NOT EXISTS table_record_page ON table_record(variant, id DESC);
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

fn store(conn: &Connection, variant: &str, snapshot: &str, info: RecordInfo) -> Result<i64, String> {
    if snapshot.len() > 4 * 1024 * 1024 || info.title.trim().is_empty() ||
        info.title.len() > 1024 || info.result.len() > 1024 {
        return Err("棋谱过大或摘要格式无效".into());
    }
    let _: serde_json::Value = serde_json::from_str(snapshot).map_err(|_| "棋谱格式无效")?;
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

fn list(conn: &Connection, variant: &str, before: Option<i64>, finished: Option<bool>,
        since: Option<i64>, until: Option<i64>) -> Result<Vec<Entry>, String> {
    let mut query = conn.prepare("SELECT id,title,moves,result,finished,saved_at FROM table_record
        WHERE variant=?1 AND (?2 IS NULL OR id<?2) AND (?3 IS NULL OR finished=?3)
        AND (?4 IS NULL OR saved_at>=?4) AND (?5 IS NULL OR saved_at<?5)
        ORDER BY id DESC LIMIT 21").map_err(db_error)?;
    let rows = query.query_map(params![variant,before,finished,since,until], |r| Ok(Entry {
        id:r.get(0)?, title:r.get(1)?, moves:r.get(2)?, result:r.get(3)?, finished:r.get(4)?, saved_at:r.get(5)?,
    })).map_err(db_error)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_error)
}

#[tauri::command]
pub async fn list_table_records(app: AppHandle, variant: String, before: Option<i64>, finished: Option<bool>,
                                since: Option<i64>, until: Option<i64>) -> Result<Vec<Entry>, String> {
    with_db(app, move |conn| list(&conn, &variant, before, finished, since, until)).await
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
        let page = list(&conn,"go",None,None,None,None).unwrap();
        assert_eq!(page.len(),21);
        assert_eq!(list(&conn,"go",Some(page[19].id),None,None,None).unwrap().len(),4);
        assert_eq!(list(&conn,"go",None,Some(false),None,None).unwrap()[0].id,first);
        let at = page[0].saved_at;
        assert!(list(&conn,"go",None,None,None,Some(at - 1)).unwrap().is_empty());
        assert!(store(&conn,"other","{}",info(false)).is_err());
        assert!(store(&conn,"go","broken",info(false)).is_err());
    }
}
