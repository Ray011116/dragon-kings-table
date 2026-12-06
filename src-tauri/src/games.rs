use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct TestData(pub Option<PathBuf>);

const SCHEMA_VERSION: i64 = 7;

pub(crate) fn path(app: &AppHandle) -> Result<PathBuf, String> {
    let test_data = app.state::<TestData>();
    let directory = match &test_data.0 {
        Some(directory) => directory.clone(),
        None => app.path().app_data_dir().map_err(|error| error.to_string())?,
    };
    std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory.join("games.sqlite"))
}

pub(crate) fn open(path: &Path) -> Result<Connection, String> {
    let mut conn = Connection::open(path).map_err(db_error)?;
    conn.busy_timeout(Duration::from_secs(3)).map_err(db_error)?;
    conn.execute_batch("PRAGMA synchronous = FULL;").map_err(db_error)?;
    let schema_version = |conn: &Connection| -> Result<i64, String> {
        let version = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(db_error)?;
        if !(0..=SCHEMA_VERSION).contains(&version) { return Err("存档需要更新版本的应用".into()); }
        Ok(version)
    };
    let version = schema_version(&conn)?;
    if version == SCHEMA_VERSION { return Ok(conn); }
    if version == 0 {
        conn.execute_batch("PRAGMA journal_mode = WAL;").map_err(db_error)?;
    }
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
    let version = schema_version(&tx)?;
    if version == SCHEMA_VERSION {
        tx.commit().map_err(db_error)?;
        return Ok(conn);
    }
    if version == 0 {
        tx.execute_batch("
            CREATE TABLE shogi_game (
                id TEXT PRIMARY KEY,
                mode TEXT NOT NULL CHECK (mode IN ('local', 'cpu')),
                revision INTEGER NOT NULL,
                finished INTEGER NOT NULL,
                snapshot TEXT NOT NULL
            );
            CREATE UNIQUE INDEX shogi_active_mode ON shogi_game (mode) WHERE finished = 0;
        ").map_err(db_error)?;
    }
    if version < 2 {
        tx.execute_batch("
            CREATE TABLE practice_completion (
                content_id TEXT NOT NULL,
                content_version INTEGER NOT NULL,
                completed_at INTEGER NOT NULL,
                PRIMARY KEY (content_id, content_version)
            );
        ").map_err(db_error)?;
    }
    if version < 5 {
        if version >= 3 {
            tx.execute_batch("ALTER TABLE daily_challenge RENAME TO daily_challenge_previous;").map_err(db_error)?;
        }
        tx.execute_batch("
            CREATE TABLE daily_challenge (
                date TEXT NOT NULL,
                plies INTEGER NOT NULL CHECK (plies IN (1, 3, 5, 7, 9, 11, 13)),
                published INTEGER NOT NULL CHECK (published IN (0, 1)),
                snapshot TEXT NOT NULL,
                PRIMARY KEY (date, plies, published)
            );
        ").map_err(db_error)?;
        if version == 3 {
            tx.execute_batch("
                INSERT INTO daily_challenge
                    SELECT date, json_extract(snapshot, '$.puzzle.plies'), 0, snapshot FROM daily_challenge_previous;
                DROP TABLE daily_challenge_previous;
            ").map_err(db_error)?;
        } else if version == 4 {
            tx.execute_batch("
                INSERT INTO daily_challenge (date, plies, published, snapshot)
                    SELECT date, plies, published, snapshot FROM daily_challenge_previous;
                DROP TABLE daily_challenge_previous;
            ").map_err(db_error)?;
        }
    }
    if version < 6 {
        tx.execute_batch("ALTER TABLE shogi_game ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0
            CHECK (favorite IN (0, 1) AND (favorite = 0 OR finished = 1));").map_err(db_error)?;
    }
    tx.execute_batch("
        ALTER TABLE daily_challenge RENAME TO daily_challenge_previous;
        CREATE TABLE daily_challenge (
            date TEXT NOT NULL,
            plies INTEGER NOT NULL CHECK (plies BETWEEN 1 AND 255 AND plies % 2 = 1),
            published INTEGER NOT NULL CHECK (published IN (0, 1)),
            snapshot TEXT NOT NULL,
            PRIMARY KEY (date, plies, published)
        );
        INSERT INTO daily_challenge (date, plies, published, snapshot)
            SELECT date, plies, published, snapshot FROM daily_challenge_previous;
        DROP TABLE daily_challenge_previous;
    ").map_err(db_error)?;
    tx.pragma_update(None, "user_version", SCHEMA_VERSION).map_err(db_error)?;
    tx.commit().map_err(db_error)?;
    Ok(conn)
}

pub(crate) fn db_error(error: rusqlite::Error) -> String {
    error.to_string()
}

pub(crate) fn valid_game_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().enumerate().all(|(index, byte)| {
        if matches!(index, 8 | 13 | 18 | 23) { byte == b'-' } else { byte.is_ascii_hexdigit() }
    })
}

fn save(path: &Path, snapshot: &str, expected_revision: i64) -> Result<(), String> {
    let game: Value = serde_json::from_str(snapshot).map_err(|error| error.to_string())?;
    let id = game["id"].as_str().filter(|id| id.len() == 36).ok_or("存档编号无效")?;
    let mode = game["mode"].as_str().filter(|mode| matches!(*mode, "cpu" | "local"))
        .ok_or("对弈模式无效")?;
    let revision = game["revision"].as_i64().filter(|revision| {
        expected_revision >= -1 && expected_revision.checked_add(1) == Some(*revision)
    }).ok_or("存档版本无效")?;
    if game["rulesVersion"].as_i64() != Some(1) {
        return Err("规则版本无效".into());
    }
    let finished = game["result"].is_object();
    let mut conn = open(path)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
    let current = tx.query_row(
        "SELECT mode, revision, finished, snapshot FROM shogi_game WHERE id = ?1",
        [id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, bool>(2)?, r.get::<_, String>(3)?)),
    ).optional().map_err(db_error)?;
    match current {
        None if expected_revision == -1 => {
            tx.execute("INSERT INTO shogi_game (id, mode, revision, finished, snapshot) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, mode, revision, finished, snapshot]).map_err(db_error)?;
        }
        Some((_, saved_revision, _, saved)) if saved_revision == revision && saved == snapshot => {},
        Some((saved_mode, saved_revision, false, _)) if saved_mode == mode && saved_revision == expected_revision => {
            tx.execute("UPDATE shogi_game SET revision = ?2, finished = ?3, snapshot = ?4 WHERE id = ?1",
                params![id, revision, finished, snapshot]).map_err(db_error)?;
        }
        _ => return Err("存档已更新。请重新打开应用再继续。".into()),
    }
    tx.commit().map_err(db_error)
}

fn active(path: &Path) -> Result<Vec<String>, String> {
    let conn = open(path)?;
    let mut query = conn.prepare("SELECT snapshot FROM shogi_game WHERE finished = 0").map_err(db_error)?;
    let rows = query.query_map([], |row| row.get(0)).map_err(db_error)?;
    rows.collect::<rusqlite::Result<_>>().map_err(db_error)
}

fn finished(path: &Path, mode: Option<&str>, offset: u32, favorites_only: bool) -> Result<Vec<String>, String> {
    if !matches!(mode, None | Some("local" | "cpu")) {
        return Err("对弈模式无效".into());
    }
    let conn = open(path)?;
    let mut query = conn.prepare("
        SELECT json_set(
            json_remove(snapshot, '$.initial', '$.moves', '$.time', '$.turnLeft', '$.revision', '$.bottom'),
            '$.moveCount', json_array_length(snapshot, '$.moves'),
            '$.favorite', json(CASE favorite WHEN 1 THEN 'true' ELSE 'false' END)
        )
        FROM shogi_game
        WHERE finished = 1 AND (?1 IS NULL OR mode = ?1) AND (NOT ?3 OR favorite = 1)
        ORDER BY coalesce(json_extract(snapshot, '$.finishedAt'), json_extract(snapshot, '$.startedAt')) DESC, id DESC
        LIMIT 31 OFFSET ?2
    ").map_err(db_error)?;
    let rows = query.query_map(params![mode, offset, favorites_only], |row| row.get(0)).map_err(db_error)?;
    rows.collect::<rusqlite::Result<_>>().map_err(db_error)
}

fn finished_game(path: &Path, id: &str, include_favorite: bool) -> Result<String, String> {
    open(path)?.query_row("SELECT CASE WHEN ?2 THEN json_set(snapshot, '$.favorite',
        json(CASE favorite WHEN 1 THEN 'true' ELSE 'false' END)) ELSE snapshot END
        FROM shogi_game WHERE id = ?1 AND finished = 1",
        params![id, include_favorite], |row| row.get(0)).optional().map_err(db_error)?
        .ok_or_else(|| "找不到已结束的对局".into())
}

pub(crate) fn set_favorite(conn: &Connection, id: &str, favorite: bool) -> Result<(), String> {
    if !valid_game_id(id) { return Err("对局编号无效".into()); }
    let changed = conn.execute("UPDATE shogi_game SET favorite = ?2 WHERE id = ?1 AND finished = 1",
        params![id, favorite]).map_err(db_error)?;
    if changed == 0 { return Err("找不到已结束的对局".into()); }
    Ok(())
}

fn delete_finished(conn: &mut Connection, id: &str) -> Result<(), String> {
    if !valid_game_id(id) { return Err("对局编号无效".into()); }
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
    let finished = tx.query_row("SELECT finished FROM shogi_game WHERE id = ?1",
        [id], |row| row.get(0)).optional().map_err(db_error)?;
    match finished {
        Some(false) => return Err("只能删除已结束的对局".into()),
        Some(true) => { tx.execute("DELETE FROM shogi_game WHERE id = ?1 AND finished = 1", [id]).map_err(db_error)?; }
        None => {},
    }
    tx.commit().map_err(db_error)
}

fn practice_keys(path: &Path) -> Result<Vec<String>, String> {
    let conn = open(path)?;
    let mut query = conn.prepare("SELECT content_id || '@' || content_version FROM practice_completion").map_err(db_error)?;
    let rows = query.query_map([], |row| row.get(0)).map_err(db_error)?;
    rows.collect::<rusqlite::Result<_>>().map_err(db_error)
}

pub(crate) fn valid_practice(id: &str, version: u32) -> bool {
    !id.is_empty() && id.len() <= 80 && version > 0 &&
        id.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

fn complete_practice(path: &Path, id: &str, version: u32) -> Result<(), String> {
    if !valid_practice(id, version) {
        return Err("练习编号无效".into());
    }
    open(path)?.execute("
        INSERT INTO practice_completion VALUES (?1, ?2, unixepoch())
        ON CONFLICT(content_id, content_version) DO NOTHING
    ", params![id, version]).map_err(db_error)?;
    Ok(())
}

#[tauri::command]
pub async fn active_games(app: AppHandle) -> Result<Vec<String>, String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || active(&path)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn practice_progress(app: AppHandle) -> Result<Vec<String>, String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || practice_keys(&path)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_practice_completion(app: AppHandle, id: String, version: u32) -> Result<(), String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || complete_practice(&path, &id, version))
        .await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn finished_games(app: AppHandle, mode: Option<String>, offset: u32, favorites_only: Option<bool>) -> Result<Vec<String>, String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || finished(&path, mode.as_deref(), offset, favorites_only.unwrap_or(false)))
        .await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn read_finished_game(app: AppHandle, id: String, include_favorite: Option<bool>) -> Result<String, String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || finished_game(&path, &id, include_favorite.unwrap_or(false)))
        .await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn set_finished_game_favorite(app: AppHandle, id: String, favorite: bool) -> Result<(), String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || set_favorite(&open(&path)?, &id, favorite))
        .await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn delete_finished_game(app: AppHandle, id: String) -> Result<(), String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || delete_finished(&mut open(&path)?, &id))
        .await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_game(app: AppHandle, snapshot: String, expected_revision: i64) -> Result<(), String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || save(&path, &snapshot, expected_revision))
        .await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{active, complete_practice, delete_finished, finished, finished_game, open, practice_keys, save, set_favorite};
    use serde_json::{json, Value};

    #[test]
    fn slot_and_revision_are_atomic_and_exact_retry_is_idempotent() {
        let directory = std::env::temp_dir().join(format!("dkt-game-test-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("games.sqlite");
        let id = "b8363fd2-6352-4e09-b25a-837f80c60361";
        let other = "1085ef7f-1fe7-44e8-b0c7-b4bd0454a6ff";
        let game = |id: &str, revision, result| json!({
            "id": id, "mode": "cpu", "rulesVersion": 1, "revision": revision, "result": result, "moves": [],
        }).to_string();
        let initial = game(id, 0, None);
        save(&path, &initial, -1).unwrap();
        save(&path, &initial, -1).unwrap();
        assert!(save(&path, &game(other, 0, None), -1).is_err());
        assert!(save(&path, &game(id, 2, None), 1).is_err());
        assert_eq!(active(&path).unwrap(), vec![initial]);
        let completed = game(id, 1, Some(json!({"reason": "resign"})));
        save(&path, &completed, 0).unwrap();
        assert!(save(&path, &game(id, 2, None), 1).is_err());
        assert!(active(&path).unwrap().is_empty());
        save(&path, &game(other, 0, None), -1).unwrap();
        assert!(finished_game(&path, other, false).is_err());
        assert_eq!(finished_game(&path, id, false).unwrap(), completed);
        let rows = finished(&path, Some("cpu"), 0, false).unwrap();
        assert_eq!(rows.len(), 1);
        let row: Value = serde_json::from_str(&rows[0]).unwrap();
        assert_eq!(row["id"], id);
        assert_eq!(row["result"]["reason"], "resign");
        assert_eq!(row["moveCount"], 0);
        assert!(finished(&path, Some("local"), 0, false).unwrap().is_empty());
        assert!(finished(&path, None, 1, false).unwrap().is_empty());
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }

    #[test]
    fn marking_and_deleting_records_cannot_modify_an_active_game() {
        let directory = std::env::temp_dir().join(format!("dkt-record-test-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("games.sqlite");
        let completed = "b8363fd2-6352-4e09-b25a-837f80c60361";
        let ongoing = "1085ef7f-1fe7-44e8-b0c7-b4bd0454a6ff";
        let game = |id, result| json!({"id": id, "mode": "local", "rulesVersion": 1,
            "revision": 0, "moves": [], "result": result}).to_string();
        let saved_record = game(completed, Some(json!({"reason": "resign"})));
        let saved_game = game(ongoing, None);
        save(&path, &saved_record, -1).unwrap();
        save(&path, &saved_game, -1).unwrap();
        let mut conn = open(&path).unwrap();
        assert!(finished(&path, Some("local"), 0, true).unwrap().is_empty());
        assert!(set_favorite(&conn, ongoing, true).is_err());
        assert!(delete_finished(&mut conn, ongoing).is_err());
        set_favorite(&conn, completed, true).unwrap();
        set_favorite(&conn, completed, true).unwrap();
        assert!(finished(&path, Some("cpu"), 0, true).unwrap().is_empty());
        assert_eq!(finished(&path, Some("local"), 0, true).unwrap().len(), 1);
        let row: Value = serde_json::from_str(&finished_game(&path, completed, true).unwrap()).unwrap();
        assert_eq!(row["favorite"], true);
        assert_eq!(finished_game(&path, completed, false).unwrap(), saved_record);
        delete_finished(&mut conn, completed).unwrap();
        delete_finished(&mut conn, completed).unwrap();
        assert!(finished(&path, None, 0, false).unwrap().is_empty());
        assert_eq!(active(&path).unwrap(), [saved_game]);
        drop(conn);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }

    #[test]
    fn practice_completions_are_idempotent_and_versioned() {
        let directory = std::env::temp_dir().join(format!("dkt-practice-test-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("games.sqlite");
        assert!(practice_keys(&path).unwrap().is_empty());
        complete_practice(&path, "tsume-1-01", 1).unwrap();
        complete_practice(&path, "tsume-1-01", 1).unwrap();
        complete_practice(&path, "tsume-1-01", 2).unwrap();
        assert!(complete_practice(&path, "invalid@key", 1).is_err());
        assert_eq!(practice_keys(&path).unwrap(), vec!["tsume-1-01@1", "tsume-1-01@2"]);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }
}
