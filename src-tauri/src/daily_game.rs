use crate::{
    daily::{fetch_source_page, valid_date},
    games::{db_error, open, path},
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

const MAX_DIRECTORY_BODY: usize = 768 * 1024;

#[derive(Debug, Deserialize, Serialize)]
pub(crate) struct PublicGame {
    day: String,
    id: String,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 16 && !id.starts_with('0') && id.bytes().all(|byte| byte.is_ascii_digit())
}

fn directory_path(page: u16, collection: Option<&str>) -> Result<String, String> {
    let base = match collection {
        Some(id) if (1..=512).contains(&page) && !id.is_empty() && id.len() <= 96
            && id.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-') =>
        {
            format!("/collections/{id}")
        }
        None if (1..=4).contains(&page) => "/collections".into(),
        _ => return Err("公开棋谱目录页无效。".into()),
    };
    Ok(if page == 1 { base } else { format!("{base}?page={page}") })
}

fn prepare(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS shogi_daily_public_game (
            slot INTEGER PRIMARY KEY CHECK(slot = 1),
            day TEXT NOT NULL,
            game_id TEXT NOT NULL
        );"
    ).map_err(db_error)
}

fn read(conn: &Connection) -> Result<Option<PublicGame>, String> {
    conn.query_row(
        "SELECT day, game_id FROM shogi_daily_public_game WHERE slot = 1",
        [],
        |row| Ok(PublicGame { day: row.get(0)?, id: row.get(1)? })
    ).optional().map_err(db_error)
}

fn commit(conn: &mut Connection, game: &PublicGame) -> Result<PublicGame, String> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
    tx.execute(
        "INSERT INTO shogi_daily_public_game (slot, day, game_id) VALUES (1, ?1, ?2)
         ON CONFLICT(slot) DO UPDATE SET day = excluded.day, game_id = excluded.game_id
         WHERE excluded.day > shogi_daily_public_game.day",
        params![game.day, game.id],
    ).map_err(db_error)?;
    let saved = read(&tx)?.ok_or_else(|| "今日一局保存失败。".to_string())?;
    tx.commit().map_err(db_error)?;
    Ok(saved)
}

#[tauri::command]
pub(crate) async fn fetch_public_game_directory(page: u16, collection: Option<String>) -> Result<String, String> {
    let path = directory_path(page, collection.as_deref())?;
    fetch_source_page(&path, MAX_DIRECTORY_BODY, "公开棋谱").await
}

#[tauri::command]
pub(crate) async fn read_daily_public_game(app: AppHandle) -> Result<Option<PublicGame>, String> {
    let file = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let conn = open(&file)?;
        prepare(&conn)?;
        read(&conn)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn save_daily_public_game(app: AppHandle, game: PublicGame) -> Result<PublicGame, String> {
    if !valid_date(&game.day) || !valid_id(&game.id) {
        return Err("今日一局的日期或编号无效。".into());
    }
    let file = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = open(&file)?;
        prepare(&conn)?;
        commit(&mut conn, &game)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) fn open_daily_public_game(app: AppHandle, id: String) -> Result<(), String> {
    if !valid_id(&id) { return Err("公开棋谱编号无效。".into()); }
    app.opener()
        .open_url(format!("https://shogigame.org/kifu/{id}"), None::<&str>)
        .map_err(|_| "无法打开系统浏览器，请稍后重试。".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_directory_paths_are_allowed() {
        assert_eq!(directory_path(1, None).unwrap(), "/collections");
        assert_eq!(directory_path(9, Some("example-cup")).unwrap(), "/collections/example-cup?page=9");
        for path in ["../kifu/10", "example?tab=stats", "a%2Fb", "https://elsewhere.invalid"] {
            assert!(directory_path(1, Some(path)).is_err());
        }
        assert!(directory_path(0, None).is_err());
        assert!(directory_path(5, None).is_err());
        assert!(directory_path(513, Some("example")).is_err());
        assert!(!valid_id("1?x"));
        assert!(!valid_id("001"));
    }

    #[test]
    fn newer_success_replaces_last_draw_and_same_day_keeps_first_success() {
        let mut conn = Connection::open_in_memory().unwrap();
        prepare(&conn).unwrap();
        assert!(read(&conn).unwrap().is_none());
        let save = |conn: &mut Connection, day: &str, id: &str| {
            commit(conn, &PublicGame { day: day.into(), id: id.into() }).unwrap().id
        };
        assert_eq!(save(&mut conn, "2026-12-05", "101"), "101");
        assert_eq!(save(&mut conn, "2026-12-05", "102"), "101");
        assert_eq!(save(&mut conn, "2026-12-04", "103"), "101");
        assert_eq!(save(&mut conn, "2026-12-06", "104"), "104");
    }
}