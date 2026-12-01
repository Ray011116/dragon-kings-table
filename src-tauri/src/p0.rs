use crate::usi::bundled_search;
use rusqlite::{params, Connection};
use std::path::{Path, PathBuf};
use tauri::{path::BaseDirectory, AppHandle, Manager, State};

pub struct UiCheck(pub Option<PathBuf>);
fn db(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch("
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        CREATE TABLE IF NOT EXISTS checkpoint (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            movement TEXT NOT NULL,
            remaining_ms INTEGER NOT NULL
        );
    ")?;
    Ok(conn)
}

fn committed_save(path: &Path) -> rusqlite::Result<()> {
    let mut conn = db(path)?;
    let tx = conn.transaction()?;
    tx.execute("INSERT INTO checkpoint VALUES (1, ?1, ?2)
        ON CONFLICT(id) DO UPDATE SET movement=excluded.movement, remaining_ms=excluded.remaining_ms",
        params!["7g7f", 596833])?;
    tx.commit()
}

fn checkpoint(path: &Path) -> rusqlite::Result<(String, i64)> {
    db(path)?.query_row("SELECT movement, remaining_ms FROM checkpoint WHERE id=1",
        [], |row| Ok((row.get(0)?, row.get(1)?)))
}

fn app_database(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(output) = &app.state::<UiCheck>().0 {
        return Ok(output.with_extension("sqlite"));
    }
    let path = app.path().app_data_dir().map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&path).map_err(|err| err.to_string())?;
    Ok(path.join("p0-checkpoint.sqlite"))
}

#[tauri::command]
pub async fn p0_search(app: AppHandle) -> Result<String, String> {
    let path = app.path().resolve("engine/shogi-engine.exe", BaseDirectory::Resource)
        .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || bundled_search(&path)).await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub fn p0_save(app: AppHandle) -> Result<(), String> {
    committed_save(&app_database(&app)?).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn p0_read(app: AppHandle) -> Result<String, String> {
    let (movement, remaining_ms) = checkpoint(&app_database(&app)?).map_err(|err| err.to_string())?;
    Ok(format!("{movement} / {remaining_ms} ms"))
}

#[tauri::command]
pub fn p0_is_ui_check(check: State<UiCheck>) -> bool {
    check.0.is_some()
}

#[tauri::command]
pub fn p0_finish_ui_check(app: AppHandle, report: String) -> Result<(), String> {
    let check = app.state::<UiCheck>();
    let file = check.0.as_ref().ok_or("verification mode is inactive")?;
    std::fs::write(file, report).map_err(|error| error.to_string())?;
    app.exit(0);
    Ok(())
}

pub fn cli(arguments: &mut impl Iterator<Item = String>) -> Result<Option<String>, String> {
    let Some(action) = arguments.next() else { return Ok(None) };
    if action == "--p0-search" {
        let path = PathBuf::from(arguments.next().ok_or("missing engine path")?);
        return bundled_search(&path).map(Some);
    }
    if action == "--p0-save" || action == "--p0-crash" || action == "--p0-read" {
        let path = PathBuf::from(arguments.next().ok_or("missing database path")?);
        if action == "--p0-save" {
            committed_save(&path).map_err(|err| err.to_string())?;
        }
        if action == "--p0-crash" {
            let mut conn = db(&path).map_err(|err| err.to_string())?;
            let tx = conn.transaction().map_err(|err| err.to_string())?;
            tx.execute("UPDATE checkpoint SET movement = 'partial', remaining_ms = 0 WHERE id=1", [])
                .map_err(|err| err.to_string())?;
            std::process::exit(79);
        }
        let (movement, remaining_ms) = checkpoint(&path).map_err(|err| err.to_string())?;
        return Ok(Some(format!("{movement} / {remaining_ms} ms")));
    }
    Ok(None)
}
