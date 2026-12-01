use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct TestData(pub Option<PathBuf>);

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    let test_data = app.state::<TestData>();
    let directory = match &test_data.0 {
        Some(directory) => directory.clone(),
        None => app.path().app_data_dir().map_err(|error| error.to_string())?,
    };
    std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory.join("games.sqlite"))
}

fn open(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(db_error)?;
    conn.busy_timeout(Duration::from_secs(3)).map_err(db_error)?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(db_error)?;
    match version {
        0 => conn.execute_batch("
            PRAGMA journal_mode = WAL;
            BEGIN IMMEDIATE;
            CREATE TABLE IF NOT EXISTS shogi_game (
                id TEXT PRIMARY KEY,
                mode TEXT NOT NULL CHECK (mode IN ('local', 'cpu')),
                revision INTEGER NOT NULL,
                finished INTEGER NOT NULL,
                snapshot TEXT NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS shogi_active_mode ON shogi_game (mode) WHERE finished = 0;
            PRAGMA user_version = 1;
            COMMIT;
        ").map_err(db_error)?,
        1 => {},
        _ => return Err("存档需要更新版本的应用".into()),
    }
    conn.execute_batch("PRAGMA synchronous = FULL;").map_err(db_error)?;
    Ok(conn)
}

fn db_error(error: rusqlite::Error) -> String {
    error.to_string()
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
            tx.execute("INSERT INTO shogi_game VALUES (?1, ?2, ?3, ?4, ?5)",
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

#[tauri::command]
pub async fn active_games(app: AppHandle) -> Result<Vec<String>, String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || active(&path)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_game(app: AppHandle, snapshot: String, expected_revision: i64) -> Result<(), String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || save(&path, &snapshot, expected_revision))
        .await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{active, save};
    use serde_json::json;

    #[test]
    fn slot_and_revision_are_atomic_and_exact_retry_is_idempotent() {
        let directory = std::env::temp_dir().join(format!("dkt-game-test-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("games.sqlite");
        let id = "b8363fd2-6352-4e09-b25a-837f80c60361";
        let other = "1085ef7f-1fe7-44e8-b0c7-b4bd0454a6ff";
        let game = |id: &str, revision, result| json!({
            "id": id, "mode": "cpu", "rulesVersion": 1, "revision": revision, "result": result,
        }).to_string();
        let initial = game(id, 0, None);
        save(&path, &initial, -1).unwrap();
        save(&path, &initial, -1).unwrap();
        assert!(save(&path, &game(other, 0, None), -1).is_err());
        assert!(save(&path, &game(id, 2, None), 1).is_err());
        assert_eq!(active(&path).unwrap(), vec![initial]);
        let finished = game(id, 1, Some(json!({"reason": "resign"})));
        save(&path, &finished, 0).unwrap();
        assert!(save(&path, &game(id, 2, None), 1).is_err());
        assert!(active(&path).unwrap().is_empty());
        save(&path, &game(other, 0, None), -1).unwrap();
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(directory).unwrap();
    }
}
