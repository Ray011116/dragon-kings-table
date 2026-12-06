use crate::daily::{self, Challenge};
use crate::games::{db_error, open, path, set_favorite, valid_game_id, valid_practice};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

const FORMAT: &str = "dragon-kings-table.archive";
const BASE_VERSION: u32 = 1;
const DAILY_VERSION: u32 = 2;
const PUBLISHED_DAILY_VERSION: u32 = 3;
const FULL_DAILY_SET_VERSION: u32 = 4;
const FAVORITES_VERSION: u32 = 5;
const VARIABLE_DAILY_LENGTH_VERSION: u32 = 6;
const MAX_BYTES: usize = 32 * 1024 * 1024;

fn needs_full_daily_set_format(challenge: &Challenge) -> bool {
    challenge.puzzle.plies > 9 || (challenge.puzzle.plies == 1 && challenge.published())
}

#[derive(Serialize, Deserialize)]
struct Archive {
    format: String,
    version: u32,
    games: Vec<Value>,
    progress: Vec<Completion>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    favorites: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    daily: Vec<Challenge>,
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
    #[serde(default)]
    favorites: usize,
    daily: usize,
    daily_conflicts: Vec<String>,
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
    favorites: Vec<&'a str>,
    progress: Vec<&'a Completion>,
    daily: Vec<&'a Challenge>,
}

fn game_fields(game: &Value) -> Result<(&str, &str, i64, bool), String> {
    let id = game["id"].as_str().filter(|id| valid_game_id(id)).ok_or("对局编号无效")?;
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
    if archive.format != FORMAT || !(BASE_VERSION..=VARIABLE_DAILY_LENGTH_VERSION).contains(&archive.version)
        || (archive.version == BASE_VERSION && !archive.daily.is_empty())
        || (archive.version < FAVORITES_VERSION && !archive.favorites.is_empty()) {
        return Err("不支持此档案格式或版本".into());
    }
    let mut ids = HashSet::new();
    let mut slots = HashSet::new();
    let mut finished_ids = HashSet::new();
    for game in &archive.games {
        let (id, mode, _, finished) = game_fields(game)?;
        if !ids.insert(id) || (!finished && !slots.insert(mode)) {
            return Err("档案内有重复对局或未完对局槽".into());
        }
        if finished { finished_ids.insert(id); }
    }
    for id in &archive.favorites {
        if !finished_ids.remove(id.as_str()) { return Err("档案内有无效或重复的棋谱收藏".into()); }
    }
    let mut keys = HashSet::new();
    for item in &archive.progress {
        if !valid_practice(&item.id, item.version) || item.completed_at < 0 || !keys.insert((&item.id, item.version)) {
            return Err("档案内有无效或重复的练习进度".into());
        }
    }
    let mut daily_keys = HashSet::new();
    for challenge in &archive.daily {
        daily::validate(challenge)?;
        let legacy = archive.version < PUBLISHED_DAILY_VERSION;
        let plies = challenge.puzzle.plies;
        if (legacy && (plies > 5 || challenge.published())) ||
            (archive.version < FULL_DAILY_SET_VERSION && needs_full_daily_set_format(challenge)) ||
            (archive.version < VARIABLE_DAILY_LENGTH_VERSION && plies > 13) ||
            !daily_keys.insert((&challenge.date, if legacy { 0 } else { plies }, challenge.published())) {
            return Err("档案内每日题手数无效或重复".into());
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
    let favorites = {
        let mut query = tx.prepare("SELECT id FROM shogi_game WHERE finished = 1 AND favorite = 1 ORDER BY id")
            .map_err(db_error)?;
        let rows = query.query_map([], |row| row.get(0)).map_err(db_error)?;
        rows.collect::<rusqlite::Result<Vec<String>>>().map_err(db_error)?
    };
    let daily = daily::list(&tx)?;
    let mut dates = HashSet::new();
    let version = if daily.iter().any(|item| item.puzzle.plies > 13) {
        VARIABLE_DAILY_LENGTH_VERSION
    } else if !favorites.is_empty() {
        FAVORITES_VERSION
    } else if daily.iter().any(needs_full_daily_set_format) {
        FULL_DAILY_SET_VERSION
    } else if daily.iter().any(|item| item.published() || item.puzzle.plies > 5 || !dates.insert(&item.date)) {
        PUBLISHED_DAILY_VERSION
    } else if daily.is_empty() { BASE_VERSION } else { DAILY_VERSION };
    let data = serde_json::to_string(&Archive { format: FORMAT.into(), version, games, progress, favorites, daily })
        .map_err(|error| error.to_string())?;
    if data.len() > MAX_BYTES { return Err("本机档案超过 32 MiB".into()); }
    tx.commit().map_err(db_error)?;
    Ok(data)
}

fn plan<'a>(conn: &Connection, archive: &'a Archive) -> Result<Plan<'a>, String> {
    let mut plan = Plan { preview: Preview::default(), games: Vec::new(), favorites: Vec::new(), progress: Vec::new(), daily: Vec::new() };
    let favorites: HashSet<&str> = archive.favorites.iter().map(String::as_str).collect();
    let mut game_by_id = conn.prepare("SELECT snapshot, favorite FROM shogi_game WHERE id = ?1").map_err(db_error)?;
    let mut active_by_mode = conn.prepare("SELECT 1 FROM shogi_game WHERE mode = ?1 AND finished = 0").map_err(db_error)?;
    let mut practice = conn.prepare("SELECT 1 FROM practice_completion WHERE content_id = ?1 AND content_version = ?2")
        .map_err(db_error)?;
    for game in &archive.games {
        let (id, mode, _, finished) = game_fields(game)?;
        let current = game_by_id.query_row([id], |row| Ok((row.get::<_, String>(0)?, row.get::<_, bool>(1)?)))
            .optional().map_err(db_error)?;
        let incoming_favorite = favorites.contains(id);
        if let Some((current, local_favorite)) = current {
            if serde_json::from_str::<Value>(&current).map_err(|error| error.to_string())? == *game {
                if incoming_favorite && !local_favorite { plan.favorites.push(id); }
                else { plan.preview.duplicates += 1; }
            } else {
                plan.preview.conflicts.push(Conflict { id: id.into(), mode: mode.into(), reason: ConflictReason::Record });
            }
        } else if !finished && active_by_mode.exists([mode]).map_err(db_error)? {
            plan.preview.conflicts.push(Conflict { id: id.into(), mode: mode.into(), reason: ConflictReason::Slot });
        } else {
            plan.games.push(game);
            if finished { plan.preview.finished += 1; } else { plan.preview.active += 1; }
            if incoming_favorite { plan.favorites.push(id); }
        }
    }
    plan.preview.favorites = plan.favorites.len();
    for item in &archive.progress {
        if practice.exists(params![item.id, item.version]).map_err(db_error)? {
            plan.preview.duplicates += 1;
        } else {
            plan.preview.progress += 1;
            plan.progress.push(item);
        }
    }
    for item in &archive.daily {
        if let Some(current) = daily::read(conn, item)? {
            let same_puzzle = current.puzzle == item.puzzle && current.solution == item.solution;
            let branched = !current.solved && !item.solved && !current.moves.starts_with(&item.moves)
                && !item.moves.starts_with(&current.moves);
            if !same_puzzle || branched {
                if !plan.preview.daily_conflicts.contains(&item.date) {
                    plan.preview.daily_conflicts.push(item.date.clone());
                }
                continue;
            }
            if current.solved || (!item.solved && current.moves.starts_with(&item.moves)) {
                plan.preview.duplicates += 1;
                continue;
            }
        }
        plan.preview.daily += 1;
        plan.daily.push(item);
    }
    Ok(plan)
}

fn apply(conn: &mut Connection, archive: &Archive, expected: &Preview) -> Result<Preview, String> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
    let plan = plan(&tx, archive)?;
    if &plan.preview != expected { return Err("本机存档已变化，请重新预览导入".into()); }
    for game in plan.games {
        let (id, mode, revision, finished) = game_fields(game)?;
        tx.execute("INSERT INTO shogi_game (id, mode, revision, finished, snapshot) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, mode, revision, finished, game.to_string()]).map_err(db_error)?;
    }
    for id in plan.favorites { set_favorite(&tx, id, true)?; }
    for item in plan.progress {
        tx.execute("INSERT INTO practice_completion VALUES (?1, ?2, ?3)",
            params![item.id, item.version, item.completed_at]).map_err(db_error)?;
    }
    for item in plan.daily {
        daily::store(&tx, item)?;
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
        parse_archive(&json!({"format": FORMAT, "version": BASE_VERSION, "games": games,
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
    fn favorites_restore_with_new_or_identical_finished_records_only() {
        let mut source = open(Path::new(":memory:")).unwrap();
        let local = parse(vec![game(ACTIVE, 2, false), game(HISTORY, 1, true)]);
        let preview = plan(&source, &local).unwrap().preview;
        apply(&mut source, &local, &preview).unwrap();
        set_favorite(&source, HISTORY, true).unwrap();
        let backup = parse_archive(&export(&mut source).unwrap()).unwrap();
        assert_eq!(backup.version, FAVORITES_VERSION);
        assert_eq!(backup.favorites, [HISTORY]);
        assert_eq!(backup.games, local.games);

        let mut target = open(Path::new(":memory:")).unwrap();
        let fresh = plan(&target, &backup).unwrap().preview;
        assert_eq!((fresh.finished, fresh.favorites), (1, 1));
        apply(&mut target, &backup, &fresh).unwrap();
        let latest = plan(&target, &local).unwrap().preview;
        apply(&mut target, &local, &latest).unwrap();
        assert_eq!(parse_archive(&export(&mut target).unwrap()).unwrap().favorites, [HISTORY]);

        set_favorite(&target, HISTORY, false).unwrap();
        let merged = plan(&target, &backup).unwrap().preview;
        assert_eq!((merged.finished, merged.favorites), (0, 1));
        apply(&mut target, &backup, &merged).unwrap();
        assert_eq!(plan(&target, &backup).unwrap().preview.favorites, 0);

        let mut conflict = backup;
        conflict.games.iter_mut().find(|game| game["id"] == HISTORY).unwrap()["revision"] = json!(3);
        let preview = plan(&target, &conflict).unwrap().preview;
        assert_eq!(preview.conflicts[0].reason, ConflictReason::Record);
        assert_eq!(preview.favorites, 0);
        conflict.favorites = vec![ACTIVE.into()];
        assert!(parse_archive(&serde_json::to_string(&conflict).unwrap()).is_err());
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

    #[test]
    fn daily_archives_keep_local_selection_and_can_advance_the_same_puzzle() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        let first = daily::tests::fixture();
        let version = |conn: &mut Connection| parse_archive(&export(conn).unwrap()).unwrap().version;
        assert_eq!(version(&mut conn), BASE_VERSION);
        daily::store(&conn, &first).unwrap();
        assert_eq!(version(&mut conn), DAILY_VERSION);
        let mut advanced = first.clone();
        advanced.moves = vec!["G*3b".into(), "2b1c".into()];
        let incoming = |challenge: &Challenge| parse_archive(&json!({"format": FORMAT, "version": DAILY_VERSION,
            "games": [], "progress": [], "daily": [challenge]}).to_string()).unwrap();
        let archive = incoming(&advanced);
        let expected = plan(&conn, &archive).unwrap().preview;
        assert_eq!(expected.daily, 1);
        apply(&mut conn, &archive, &expected).unwrap();
        assert_eq!(daily::read(&conn, &first).unwrap(), Some(advanced.clone()));
        let mut different = advanced;
        different.moves[0] = "G*2c".into();
        let archive = incoming(&different);
        let expected = plan(&conn, &archive).unwrap().preview;
        assert_eq!(expected.daily, 0);
        assert_eq!(expected.daily_conflicts, [first.date]);
    }

    #[test]
    fn published_daily_backup_restores_each_length_and_the_legacy_puzzle() {
        let mut source = open(Path::new(":memory:")).unwrap();
        let legacy = daily::tests::fixture();
        let published = |plies, solution| {
            let mut value = serde_json::to_value(&legacy).unwrap();
            value["puzzle"]["id"] = json!(format!("shogigame-test-{plies}"));
            value["puzzle"]["plies"] = json!(plies);
            value["solution"] = json!(solution);
            serde_json::from_value::<Challenge>(value).unwrap()
        };
        let three = published(3, vec!["G*3b", "2b1c", "G*2b"]);
        let five = published(5, vec!["G*3b", "2b1c", "G*2b", "1c1d", "2b2c"]);
        for record in [&legacy, &three, &five] { daily::store(&source, record).unwrap(); }
        let backup = parse_archive(&export(&mut source).unwrap()).unwrap();
        assert_eq!(backup.version, PUBLISHED_DAILY_VERSION);
        let mut target = open(Path::new(":memory:")).unwrap();
        let expected = plan(&target, &backup).unwrap().preview;
        assert_eq!(expected.daily, 3);
        apply(&mut target, &backup, &expected).unwrap();
        assert_eq!(daily::list(&target).unwrap(), [three, five, legacy]);
    }
}
