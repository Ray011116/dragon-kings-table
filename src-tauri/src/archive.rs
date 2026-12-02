use crate::games::{db_error, open, path, valid_practice};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

const FORMAT: &str = "dragon-kings-table.archive";
const VERSION: u32 = 1;
const MAX_BYTES: usize = 32 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
struct Archive {
    format: String,
    version: u32,
    games: Vec<Value>,
    progress: Vec<Completion>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Completion {
    id: String,
    version: u32,
    completed_at: i64,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    finished: usize,
    active: usize,
    progress: usize,
    duplicates: usize,
    conflicts: Vec<Conflict>,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Conflict {
    id: String,
    mode: String,
    reason: ConflictReason,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum ConflictReason { Record, Slot }

struct Plan<'a> {
    preview: Preview,
    games: Vec<&'a Value>,
    progress: Vec<&'a Completion>,
}

fn game_fields(game: &Value) -> Result<(&str, &str, i64, bool), String> {
    let id = game["id"].as_str().filter(|id| {
        id.len() == 36 && id.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) { byte == b'-' } else { byte.is_ascii_hexdigit() }
        })
    }).ok_or("对局编号无效")?;
    let mode = game["mode"].as_str().filter(|mode| matches!(*mode, "local" | "cpu"))
        .ok_or("对弈模式无效")?;
    let revision = game["revision"].as_i64().filter(|revision| *revision >= 0 && *revision < i64::MAX)
        .ok_or("对局存档版本无效")?;
    let result = &game["result"];
    if game["rulesVersion"].as_u64() != Some(1) || !game["moves"].is_array() ||
        !game["initial"].is_string() || !(result.is_null() || result.is_object())
    {
        return Err("对局格式或将棋规则版本无效".into());
    }
    Ok((id, mode, revision, result.is_object()))
}

fn parse_archive(text: &str) -> Result<Archive, String> {
    if text.len() > MAX_BYTES { return Err("档案超过 32 MiB".into()); }
    let archive: Archive = serde_json::from_str(text).map_err(|_| "文件不是有效的竜王の卓档案")?;
    if archive.format != FORMAT || archive.version != VERSION { return Err("不支持此档案格式或版本".into()); }
    let mut ids = HashSet::new();
    let mut slots = HashSet::new();
    for game in &archive.games {
        let (id, mode, _, finished) = game_fields(game)?;
        if !ids.insert(id) || (!finished && !slots.insert(mode)) {
            return Err("档案内有重复对局或未完对局槽".into());
        }
    }
    let mut keys = HashSet::new();
    for item in &archive.progress {
        if !valid_practice(&item.id, item.version) || item.completed_at < 0 || !keys.insert((&item.id, item.version)) {
            return Err("档案内有无效或重复的练习进度".into());
        }
    }
    Ok(archive)
}

fn export(conn: &mut Connection) -> Result<String, String> {
    let tx = conn.transaction().map_err(db_error)?;
    let games = {
        let mut query = tx.prepare("SELECT snapshot FROM shogi_game ORDER BY id").map_err(db_error)?;
        let rows = query.query_map([], |row| row.get::<_, String>(0)).map_err(db_error)?;
        rows.map(|row| serde_json::from_str(&row.map_err(db_error)?).map_err(|error| error.to_string()))
            .collect::<Result<Vec<Value>, String>>()?
    };
    let progress = {
        let mut query = tx.prepare("SELECT content_id, content_version, completed_at FROM practice_completion ORDER BY content_id, content_version")
            .map_err(db_error)?;
        let rows = query.query_map([], |row| Ok(Completion { id: row.get(0)?, version: row.get(1)?, completed_at: row.get(2)? }))
            .map_err(db_error)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_error)?
    };
    let data = serde_json::to_string(&Archive { format: FORMAT.into(), version: VERSION, games, progress })
        .map_err(|error| error.to_string())?;
    if data.len() > MAX_BYTES { return Err("本机档案超过 32 MiB".into()); }
    tx.commit().map_err(db_error)?;
    Ok(data)
}

fn plan<'a>(conn: &Connection, archive: &'a Archive) -> Result<Plan<'a>, String> {
    let mut plan = Plan { preview: Preview::default(), games: Vec::new(), progress: Vec::new() };
    let mut game_by_id = conn.prepare("SELECT snapshot FROM shogi_game WHERE id = ?1").map_err(db_error)?;
    let mut active_by_mode = conn.prepare("SELECT 1 FROM shogi_game WHERE mode = ?1 AND finished = 0").map_err(db_error)?;
    let mut practice = conn.prepare("SELECT 1 FROM practice_completion WHERE content_id = ?1 AND content_version = ?2")
        .map_err(db_error)?;
    for game in &archive.games {
        let (id, mode, _, finished) = game_fields(game)?;
        let current = game_by_id.query_row([id], |row| row.get::<_, String>(0)).optional().map_err(db_error)?;
        if let Some(current) = current {
            if serde_json::from_str::<Value>(&current).map_err(|error| error.to_string())? == *game {
                plan.preview.duplicates += 1;
            } else {
                plan.preview.conflicts.push(Conflict { id: id.into(), mode: mode.into(), reason: ConflictReason::Record });
            }
        } else if !finished && active_by_mode.exists([mode]).map_err(db_error)? {
            plan.preview.conflicts.push(Conflict { id: id.into(), mode: mode.into(), reason: ConflictReason::Slot });
        } else {
            plan.games.push(game);
            if finished { plan.preview.finished += 1; } else { plan.preview.active += 1; }
        }
    }
    for item in &archive.progress {
        if practice.exists(params![item.id, item.version]).map_err(db_error)? {
            plan.preview.duplicates += 1;
        } else {
            plan.preview.progress += 1;
            plan.progress.push(item);
        }
    }
    Ok(plan)
}

fn apply(conn: &mut Connection, archive: &Archive, expected: &Preview) -> Result<Preview, String> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
    let plan = plan(&tx, archive)?;
    if &plan.preview != expected { return Err("本机存档已变化，请重新预览导入".into()); }
    for game in plan.games {
        let (id, mode, revision, finished) = game_fields(game)?;
        tx.execute("INSERT INTO shogi_game VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, mode, revision, finished, game.to_string()]).map_err(db_error)?;
    }
    for item in plan.progress {
        tx.execute("INSERT INTO practice_completion VALUES (?1, ?2, ?3)",
            params![item.id, item.version, item.completed_at]).map_err(db_error)?;
    }
    tx.commit().map_err(db_error)?;
    Ok(plan.preview)
}

#[tauri::command]
pub async fn export_archive(app: tauri::AppHandle) -> Result<String, String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || export(&mut open(&path)?)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn preview_archive(app: tauri::AppHandle, data: String) -> Result<Preview, String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let archive = parse_archive(&data)?;
        let mut conn = open(&path)?;
        let tx = conn.transaction().map_err(db_error)?;
        Ok(plan(&tx, &archive)?.preview)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn import_archive(app: tauri::AppHandle, data: String, preview: Preview) -> Result<Preview, String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || apply(&mut open(&path)?, &parse_archive(&data)?, &preview))
        .await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::Path;

    const ACTIVE: &str = "b8363fd2-6352-4e09-b25a-837f80c60361";
    const OTHER_SLOT: &str = "1085ef7f-1fe7-44e8-b0c7-b4bd0454a6ff";
    const HISTORY: &str = "eca61a27-e3ba-44cd-92ed-b07dfdf8cb55";

    fn game(id: &str, revision: i64, finished: bool) -> Value {
        json!({"id": id, "mode": "local", "revision": revision, "rulesVersion": 1,
           "initial": "initial", "moves": [], "result": if finished { json!({"reason": "resign"}) } else { Value::Null }})
    }

    fn parse(games: Vec<Value>) -> Archive {
        parse_archive(&json!({"format": FORMAT, "version": VERSION, "games": games,
            "progress": [{"id": "tsume-1-01", "version": 1, "completedAt": 1500}]}).to_string()).unwrap()
    }

    #[test]
    fn archive_merges_only_new_rows_and_preserves_conflicting_local_snapshots() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        let local = parse(vec![game(ACTIVE, 2, false)]);
        let preview = plan(&conn, &local).unwrap().preview;
        apply(&mut conn, &local, &preview).unwrap();

        let incoming = parse(vec![game(ACTIVE, 1, true), game(OTHER_SLOT, 4, false), game(HISTORY, 1, true)]);
        let preview = plan(&conn, &incoming).unwrap().preview;
        assert_eq!((preview.finished, preview.active, preview.progress, preview.duplicates), (1, 0, 0, 1));
        assert_eq!(preview.conflicts[0].reason, ConflictReason::Record);
        assert_eq!(preview.conflicts[1].reason, ConflictReason::Slot);
        apply(&mut conn, &incoming, &preview).unwrap();

        let restored = parse_archive(&export(&mut conn).unwrap()).unwrap();
        assert_eq!(restored.games, [game(ACTIVE, 2, false), game(HISTORY, 1, true)]);
        assert_eq!(restored.progress[0].completed_at, 1500);
        let retry = plan(&conn, &incoming).unwrap().preview;
        assert_eq!((retry.finished, retry.active, retry.progress, retry.duplicates), (0, 0, 0, 2));
    }

    #[test]
    fn apply_rechecks_preview_in_transaction_and_drops_stale_writes() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        let incoming = parse(vec![game(ACTIVE, 1, false), game(HISTORY, 1, true)]);
        let expected = plan(&conn, &incoming).unwrap().preview;
        let occupant = parse(vec![game(OTHER_SLOT, 0, false)]);
        let other = plan(&conn, &occupant).unwrap().preview;
        apply(&mut conn, &occupant, &other).unwrap();
        assert!(apply(&mut conn, &incoming, &expected).unwrap_err().contains("重新预览"));
        let snapshot = parse_archive(&export(&mut conn).unwrap()).unwrap();
        assert_eq!(snapshot.games, [game(OTHER_SLOT, 0, false)]);
    }
}
