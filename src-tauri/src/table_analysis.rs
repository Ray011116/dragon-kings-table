use crate::usi::{uci_review, Engine};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::ffi::OsStr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, TryLockError};
use std::time::{Duration, Instant};
use tauri::AppHandle;
#[cfg(not(target_os = "android"))]
use tauri::{path::BaseDirectory, Manager};

#[derive(Default)]
struct Requests {
    active: HashMap<String, Arc<AtomicBool>>,
    early: VecDeque<String>,
}

static REQUESTS: LazyLock<Mutex<Requests>> = LazyLock::new(|| Mutex::new(Requests::default()));
static GO: Mutex<()> = Mutex::new(());
static XIANGQI: Mutex<()> = Mutex::new(());

struct Request {
    id: String,
    cancelled: Arc<AtomicBool>,
}

fn valid_request(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

impl Request {
    fn start(id: String) -> Result<Self, String> {
        if !valid_request(&id) { return Err("分析请求编号无效".into()); }
        let mut requests = REQUESTS.lock().map_err(|e| e.to_string())?;
        if requests.active.contains_key(&id) || requests.active.len() >= 16 {
            return Err("已有分析请求在处理".into());
        }
        if let Some(index) = requests.early.iter().position(|value| value == &id) {
            requests.early.remove(index);
            return Err("引擎计算已取消".into());
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        requests.active.insert(id.clone(), cancelled.clone());
        Ok(Self { id, cancelled })
    }

    fn cancelled(&self) -> bool { self.cancelled.load(Relaxed) }

    fn acquire<'a>(&self, worker: &'a Mutex<()>) -> Result<MutexGuard<'a, ()>, String> {
        let until = Instant::now() + Duration::from_secs(2);
        loop {
            if self.cancelled() { return Err("引擎计算已取消".into()); }
            match worker.try_lock() {
                Ok(guard) => return Ok(guard),
                Err(TryLockError::WouldBlock) if Instant::now() < until => {
                    std::thread::sleep(Duration::from_millis(25));
                }
                _ => return Err("引擎仍在处理上一项分析，请重试。".into()),
            }
        }
    }
}

impl Drop for Request {
    fn drop(&mut self) {
        if let Ok(mut requests) = REQUESTS.lock() { requests.active.remove(&self.id); }
    }
}

#[tauri::command]
pub fn cancel_table_analysis(request_id: String) {
    if !valid_request(&request_id) { return; }
    if let Ok(mut requests) = REQUESTS.lock() {
        if let Some(flag) = requests.active.get(&request_id) {
            flag.store(true, Relaxed);
        } else if !requests.early.contains(&request_id) {
            // A cancellation can arrive before the search IPC is dispatched.
            if requests.early.len() >= 64 { requests.early.pop_front(); }
            requests.early.push_back(request_id);
        }
    }
}

#[cfg(not(target_os = "android"))]
fn engine_files(app: &AppHandle, folder: &str, base: &str, model: &str) -> Result<(PathBuf, PathBuf), String> {
    if !cfg!(any(windows, target_os = "macos")) {
        return Err("原生复盘引擎当前支持 Windows 和 macOS".into());
    }
    let executable = if cfg!(windows) { format!("{base}.exe") } else { base.to_owned() };
    let external = crate::games::path(app)?.with_file_name("engines").join(folder);
    let bundled = app.path().resolve(format!("engine/{folder}"), BaseDirectory::Resource)
        .map_err(|e| e.to_string())?;
    for directory in [&external, &bundled] {
        let program = directory.join(&executable);
        let network = directory.join(model);
        if program.is_file() && network.is_file() { return Ok((program, network)); }
    }
    Err(format!("请将 {executable} 和 {model} 放入 {}，然后重试。", external.display()))
}

fn xiangqi_position(moves: &[String]) -> Result<String, String> {
    if moves.len() > 4096 || !moves.iter().all(|mv| {
        let b = mv.as_bytes();
        b.len() == 4 && (b'a'..=b'i').contains(&b[0]) && b[1].is_ascii_digit() &&
            (b'a'..=b'i').contains(&b[2]) && b[3].is_ascii_digit() && b[..2] != b[2..]
    }) { return Err("象棋坐标着法无效".into()); }
    Ok(if moves.is_empty() { "position startpos".into() } else { format!("position startpos moves {}", moves.join(" ")) })
}

#[tauri::command]
pub async fn xiangqi_pikafish_available(app: AppHandle) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(all(target_os = "android", feature = "android-pikafish"))]
        { crate::android_engine::pikafish_installed(&app) }
        #[cfg(not(all(target_os = "android", feature = "android-pikafish")))]
        { pikafish_files(&app).is_ok() }
    }).await.unwrap_or(false)
}

fn pikafish_files(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    #[cfg(not(target_os = "android"))]
    { engine_files(app, "pikafish", "pikafish", "pikafish.nnue") }
    #[cfg(all(target_os = "android", feature = "android-pikafish"))]
    { crate::android_engine::prepare_pikafish(app) }
    #[cfg(all(target_os = "android", not(feature = "android-pikafish")))]
    {
        let _ = app;
        Err("此 Android 构建没有打包皮卡鱼".into())
    }
}

#[tauri::command]
pub async fn xiangqi_review_search(app: AppHandle, moves: Vec<String>, request_id: String) -> Result<Vec<String>, String> {
    let position = xiangqi_position(&moves)?;
    let request = Request::start(request_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _worker = request.acquire(&XIANGQI)?;
        let (program, network) = pikafish_files(&app)?;
        if request.cancelled() { return Err("引擎计算已取消".into()); }
        uci_review(&program, &position, "Pikafish", Some(&network), "3", &|| request.cancelled())
    }).await.map_err(|e| e.to_string())?
}

fn go_query(size: u8, moves: &[String], only_move: Option<&str>) -> Result<Value, String> {
    const COLUMNS: &str = "ABCDEFGHJKLMNOPQRST";
    if !matches!(size, 9 | 13 | 19) || moves.len() > 2048 {
        return Err("围棋尺寸或手数超出分析范围".into());
    }
    for mv in moves.iter().map(String::as_str).chain(only_move) {
        if mv == "pass" { continue; }
        let mut chars = mv.bytes();
        let col = chars.next().ok_or("围棋坐标无效")?;
        let row = mv.get(1..).and_then(|text| text.parse::<u8>().ok()).unwrap_or(0);
        if !COLUMNS.as_bytes()[..size.into()].contains(&col) || !(1..=size).contains(&row) ||
            mv != format!("{}{row}", char::from(col)) {
            return Err("围棋坐标无效".into());
        }
    }
    let history: Vec<_> = moves.iter().enumerate().map(|(i, mv)| [if i % 2 == 0 { "B" } else { "W" }, mv]).collect();
    let mut query = json!({
        "id":"review", "boardXSize":size, "boardYSize":size, "initialPlayer":"B", "komi":7.5,
        "rules":{"ko":"SITUATIONAL","scoring":"AREA","tax":"NONE","suicide":false,
            "hasButton":false,"whiteHandicapBonus":"0","friendlyPassOk":true},
        "moves":history, "analyzeTurns":[moves.len()], "maxVisits":128
    });
    if let Some(mv) = only_move {
        let player = if moves.len() % 2 == 0 { "B" } else { "W" };
        query["allowMoves"] = json!([{ "player": player, "moves": [mv], "untilDepth": 1 }]);
    }
    Ok(query)
}

fn go_scan_query(size: u8, moves: &[String], turns: &[usize]) -> Result<Value, String> {
    if turns.is_empty() || turns.len() > 8 || turns.windows(2).any(|pair| pair[0] >= pair[1]) ||
        turns.last().is_some_and(|turn| *turn > moves.len()) {
        return Err("围棋整局分析的批次手数无效".into());
    }
    let mut query = go_query(size, moves, None)?;
    query["analyzeTurns"] = json!(turns);
    query["maxVisits"] = json!(32);
    Ok(query)
}

#[tauri::command]
pub async fn go_katago_available(app: AppHandle) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(all(target_os = "android", feature = "android-katago"))]
        { crate::android_engine::katago_installed(&app) }
        #[cfg(not(all(target_os = "android", feature = "android-katago")))]
        { katago_files(&app).is_ok() }
    }).await.unwrap_or(false)
}

fn katago_files(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    #[cfg(not(target_os = "android"))]
    { engine_files(app, "katago", "katago", "model.txt.gz") }
    #[cfg(all(target_os = "android", feature = "android-katago"))]
    { crate::android_engine::prepare_katago(app) }
    #[cfg(all(target_os = "android", not(feature = "android-katago")))]
    {
        let _ = app;
        Err("此 Android 构建没有打包 KataGo".into())
    }
}

#[tauri::command]
pub async fn go_review_search(app: AppHandle, size: u8, moves: Vec<String>, request_id: String,
                              only_move: Option<String>, scan_turns: Option<Vec<usize>>) -> Result<Value, String> {
    let query = match &scan_turns {
        Some(turns) if only_move.is_none() => go_scan_query(size, &moves, turns)?,
        Some(_) => return Err("整局扫描不可限定实走".into()),
        None => go_query(size, &moves, only_move.as_deref())?,
    };
    let request = Request::start(request_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _worker = request.acquire(&GO)?;
        let cancelled = || request.cancelled();
        let (program, network) = katago_files(&app)?;
        if cancelled() { return Err("引擎计算已取消".into()); }
        let config = crate::games::path(&app)?.with_file_name("katago-review.cfg");
        std::fs::write(&config, include_str!("../../scripts/analysis/go/analysis.cfg")).map_err(|e| e.to_string())?;
        let mut engine = Engine::spawn_with_args(&program, &[
            OsStr::new("analysis"), OsStr::new("-config"), config.as_os_str(), OsStr::new("-model"), network.as_os_str(),
        ])?;
        engine.write(&query.to_string())?;
        if let Some(turns) = scan_turns {
            let replies = std::cell::RefCell::new(Vec::with_capacity(turns.len()));
            let reply_error = std::cell::RefCell::new(None);
            engine.read_until(Instant::now() + Duration::from_secs(25), &cancelled, |line| {
                if !line.starts_with('{') { return false; }
                match serde_json::from_str::<Value>(line) {
                    Ok(value) if value["isDuringSearch"] == true => false,
                    Ok(value) if value["error"].is_string() && !value["turnNumber"].is_number() => {
                        *reply_error.borrow_mut() = Some(format!("KataGo：{}", value["error"]));
                        true
                    }
                    Ok(value) => {
                        let mut replies = replies.borrow_mut();
                        replies.push(value);
                        replies.len() == turns.len()
                    }
                    Err(error) => {
                        *reply_error.borrow_mut() = Some(error.to_string());
                        true
                    }
                }
            })?;
            if let Some(error) = reply_error.into_inner() { return Err(error); }
            return Ok(Value::Array(replies.into_inner()));
        }
        let mut lines = engine.read_until(Instant::now() + Duration::from_secs(25), &cancelled, |line| line.starts_with('{'))?;
        let result: Value = serde_json::from_str(&lines.pop().ok_or("KataGo 没有返回结果")?).map_err(|e| e.to_string())?;
        if let Some(error) = result["error"].as_str() { return Err(format!("KataGo：{error}")); }
        if result["id"] != "review" || !result["rootInfo"].is_object() {
            return Err("KataGo 返回的分析结果无效".into());
        }
        Ok(result)
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn board_inputs_allow_only_canonical_coordinates() {
        let input = vec!["A1".into(), "pass".into(), "J9".into()];
        let query = go_query(9, &input, None).unwrap();
        assert_eq!(query["moves"], json!([["B","A1"],["W","pass"],["B","J9"]]));
        assert!(go_query(9, &["I9".into()], None).is_err());
        assert!(go_query(9, &["A01".into()], None).is_err());
        assert!(go_query(19, &["é".into()], None).is_err());
        assert!(xiangqi_position(&["a0i9".into()]).unwrap().ends_with("moves a0i9"));
        assert!(xiangqi_position(&["a0a0".into()]).is_err());
        assert!(xiangqi_position(&["a0i9\ngo infinite".into()]).is_err());
    }

    #[test]
    fn go_restriction_preserves_history_rules_and_budget_for_either_player() {
        let moves = ["D4".to_owned(), "pass".to_owned()];
        for (length, player, actual) in [(0, "B", "A9"), (1, "W", "pass"), (2, "B", "pass")] {
            let mut restricted = go_query(9, &moves[..length], Some(actual)).unwrap();
            let usual = go_query(9, &moves[..length], None).unwrap();
            assert_eq!(restricted["maxVisits"], 128);
            assert_eq!(restricted.as_object_mut().unwrap().remove("allowMoves").unwrap(),
                json!([{ "player": player, "moves": [actual], "untilDepth": 1 }]));
            assert_eq!(restricted, usual);
        }
        assert!(go_query(9, &moves, Some("T19")).is_err());
    }

    #[test]
    fn go_scan_queries_keep_rules_and_history_with_a_smaller_bounded_budget() {
        let moves = ["D4".to_owned(), "pass".to_owned()];
        let mut scan = go_scan_query(19, &moves, &[0, 1, 2]).unwrap();
        assert_eq!(scan["maxVisits"], 32);
        assert_eq!(scan["analyzeTurns"], json!([0, 1, 2]));
        scan["maxVisits"] = json!(128);
        scan["analyzeTurns"] = json!([2]);
        assert_eq!(scan, go_query(19, &moves, None).unwrap());
        for turns in [&[][..], &[0, 0], &[1, 0], &[3], &[0, 1, 2, 3, 4, 5, 6, 7, 8]] {
            assert!(go_scan_query(19, &moves, turns).is_err());
        }
    }

    #[test]
    fn cancellation_before_and_during_search_is_observed() {
        cancel_table_analysis("test-early".into());
        assert!(Request::start("test-early".into()).is_err());
        let request = Request::start("test-running".into()).unwrap();
        assert!(!request.cancelled.load(Relaxed));
        cancel_table_analysis("test-running".into());
        assert!(request.cancelled.load(Relaxed));
        assert!(Request::start("test-running".into()).is_err());
        drop(request);
        assert!(Request::start("test-running".into()).is_ok());
    }
}
