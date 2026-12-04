use crate::usi::{uci_review, uci_review_single, Engine};
use crate::xiangqi_compare::{paired_search, valid_iccs};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::ffi::OsStr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::{Relaxed, SeqCst}};
use std::sync::{Arc, Condvar, LazyLock, Mutex, MutexGuard, TryLockError};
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
        self.acquire_when(worker, || true)
    }

    fn acquire_when<'a>(&self, worker: &'a Mutex<()>, can_run: impl Fn() -> bool) -> Result<MutexGuard<'a, ()>, String> {
        let until = Instant::now() + Duration::from_secs(2);
        loop {
            if self.cancelled() { return Err("引擎计算已取消".into()); }
            match worker.try_lock() {
                Ok(guard) if can_run() => return Ok(guard),
                Ok(_) | Err(TryLockError::WouldBlock) if Instant::now() < until => {}
                _ => return Err("引擎仍在处理上一项分析，请重试。".into())
            }
            std::thread::sleep(Duration::from_millis(25));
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
            requests.early.push_back(request_id.clone());
        }
    }
    release_go_scan(Some(&request_id));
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
    if moves.len() > 4096 || !moves.iter().all(|mv| valid_iccs(mv)) { return Err("象棋坐标着法无效".into()); }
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

#[tauri::command]
pub async fn xiangqi_compare_move(app: AppHandle, moves: Vec<String>, actual: String,
                                  request_id: String) -> Result<(Vec<String>, Option<Vec<String>>), String> {
    let position = xiangqi_position(&moves)?;
    let request = Request::start(request_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _worker = request.acquire(&XIANGQI)?;
        let (program, network) = pikafish_files(&app)?;
        let cancelled = || request.cancelled();
        paired_search(&actual, &cancelled, |only| {
            uci_review_single(&program, &position, "Pikafish", Some(&network), only, &cancelled)
        })
    }).await.map_err(|e| e.to_string())?
}

const GO_STANDARD_VISITS: u32 = 128;

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GoCpuDifficulty {
    Beginner,
    Standard,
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
        "moves":history, "analyzeTurns":[moves.len()], "maxVisits":GO_STANDARD_VISITS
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

fn go_search_query(size: u8, moves: &[String], only_move: Option<&str>, scan_turns: Option<&[usize]>,
                   cpu_difficulty: Option<GoCpuDifficulty>) -> Result<Value, String> {
    if cpu_difficulty.is_some() && (only_move.is_some() || scan_turns.is_some()) {
        return Err("围棋电脑应手不可限定实走或扫描整局".into());
    }
    if let Some(turns) = scan_turns {
        if only_move.is_some() { return Err("整局扫描不可限定实走".into()); }
        return go_scan_query(size, moves, turns);
    }
    let mut query = go_query(size, moves, only_move)?;
    if matches!(cpu_difficulty, Some(GoCpuDifficulty::Beginner)) {
        query["maxVisits"] = json!(64);
    }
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

const KATAGO_CONFIG: &str = include_str!("../../scripts/analysis/go/analysis.cfg");
const GO_SCAN_ENGINE_CHANGED: &str = "go-scan-engine-changed";

fn go_scan_engine_key(app: &AppHandle) -> Option<String> {
    #[cfg(not(target_os = "android"))]
    {
        use std::collections::hash_map::DefaultHasher;
        use std::hash::{Hash, Hasher};

        let (program, network) = katago_files(app).ok()?;
        let mut identity = DefaultHasher::new();
        KATAGO_CONFIG.hash(&mut identity);
        for path in [program, network] {
            let path = path.canonicalize().ok()?;
            let metadata = path.metadata().ok()?;
            path.hash(&mut identity);
            metadata.len().hash(&mut identity);
            metadata.modified().ok()?.hash(&mut identity);
            metadata.created().ok().hash(&mut identity);
        }
        Some(format!("{:016x}", identity.finish()))
    }
    #[cfg(all(target_os = "android", feature = "android-katago"))]
    {
        // The APK's native program and asset manifest stay fixed for this app process.
        crate::android_engine::katago_installed(app).then(|| "android-package".into())
    }
    #[cfg(all(target_os = "android", not(feature = "android-katago")))]
    {
        let _ = app;
        None
    }
}

#[tauri::command]
pub async fn go_scan_engine_identity(app: AppHandle) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || go_scan_engine_key(&app)).await.ok().flatten()
}

const GO_SCAN_IDLE: Duration = Duration::from_secs(2);
static GO_CLOSING: AtomicBool = AtomicBool::new(false);
static GO_FOREGROUND: AtomicUsize = AtomicUsize::new(0);
// GO serializes searches. GO_PARKED owns only a completed batch's idle child.
static GO_PARKED: Mutex<Option<ParkedGo>> = Mutex::new(None);
static GO_PARK_CHANGED: Condvar = Condvar::new();
static GO_SCAN_WATCH: LazyLock<bool> = LazyLock::new(|| {
    std::thread::Builder::new().name("katago-scan-idle".into()).spawn(|| {
        let Ok(mut parked) = GO_PARKED.lock() else { return };
        while !GO_CLOSING.load(SeqCst) {
            parked = match parked.as_ref() {
                Some(scan) if scan.expires <= Instant::now() => {
                    parked.take();
                    continue;
                }
                Some(scan) => {
                    let remaining = scan.expires.saturating_duration_since(Instant::now());
                    let Ok((next, _)) = GO_PARK_CHANGED.wait_timeout(parked, remaining) else { return };
                    next
                }
                None => {
                    let Ok(next) = GO_PARK_CHANGED.wait(parked) else { return };
                    next
                }
            };
        }
    }).is_ok()
});

struct ParkedGo {
    request_id: String,
    engine_key: Option<String>,
    size: u8,
    moves: Vec<String>,
    last_turn: usize,
    expires: Instant,
    engine: Engine,
}

impl ParkedGo {
    fn continues(&self, request_id: &str, size: u8, moves: &[String], first_turn: usize) -> bool {
        self.request_id == request_id && self.size == size && first_turn > self.last_turn &&
            self.expires > Instant::now() && moves.starts_with(&self.moves)
    }
}

fn release_go_scan(id: Option<&str>) {
    if let Ok(mut parked) = GO_PARKED.lock() {
        if parked.as_ref().is_some_and(|scan| id.map_or(true, |id| id == scan.request_id)) {
            parked.take();
        }
        GO_PARK_CHANGED.notify_one();
    }
}

pub(crate) fn shutdown_go_analysis() {
    GO_CLOSING.store(true, SeqCst);
    release_go_scan(None);
}

struct GoForeground;

impl GoForeground {
    fn enter() -> Self {
        GO_FOREGROUND.fetch_add(1, SeqCst);
        Self
    }
}

impl Drop for GoForeground {
    fn drop(&mut self) {
        GO_FOREGROUND.fetch_sub(1, SeqCst);
    }
}

fn start_katago(app: &AppHandle, cancelled: &impl Fn() -> bool) -> Result<Engine, String> {
    let (program, network) = katago_files(app)?;
    if cancelled() { return Err("引擎计算已取消".into()); }
    let config = crate::games::path(app)?.with_file_name("katago-review.cfg");
    std::fs::write(&config, KATAGO_CONFIG).map_err(|e| e.to_string())?;
    Engine::spawn_with_args(&program, &[
        OsStr::new("analysis"), OsStr::new("-config"), config.as_os_str(), OsStr::new("-model"), network.as_os_str(),
    ])
}

fn go_scan_reply(line: &str, query_id: &str, turns: &[usize], replies: &[Value]) -> Result<Option<Value>, String> {
    let value: Value = serde_json::from_str(line).map_err(|e| e.to_string())?;
    if value["id"] != query_id { return Err("KataGo 返回了不同批次的结果".into()); }
    if let Some(message) = value["error"].as_str().or_else(|| value["warning"].as_str()) {
        return Err(format!("KataGo：{message}"));
    }
    if value["isDuringSearch"] == true { return Ok(None); }
    let turn = value["turnNumber"].as_u64().ok_or("KataGo 没有返回局面手数")?;
    if !turns.iter().any(|expected| *expected as u64 == turn) ||
        replies.iter().any(|reply| reply["turnNumber"] == value["turnNumber"]) {
        return Err("KataGo 返回的局面手数无效或重复".into());
    }
    if value["isDuringSearch"] != false || !value["rootInfo"].is_object() {
        return Err("KataGo 返回的分析结果无效".into());
    }
    Ok(Some(value))
}

fn go_scan_batch(engine: &Engine, query_id: &str, turns: &[usize], cancelled: &impl Fn() -> bool) -> Result<Value, String> {
    let replies = std::cell::RefCell::new(Vec::with_capacity(turns.len()));
    let error = std::cell::RefCell::new(None);
    engine.read_until(Instant::now() + Duration::from_secs(25), cancelled, |line| {
        if !line.starts_with('{') { return false; }
        let mut replies = replies.borrow_mut();
        match go_scan_reply(line, query_id, turns, &replies) {
            Ok(None) => false,
            Ok(Some(value)) => {
                replies.push(value);
                replies.len() == turns.len()
            }
            Err(message) => {
                *error.borrow_mut() = Some(message);
                true
            }
        }
    })?;
    if let Some(message) = error.into_inner() { return Err(message); }
    Ok(Value::Array(replies.into_inner()))
}

#[tauri::command]
pub async fn go_review_search(app: AppHandle, size: u8, moves: Vec<String>, request_id: String,
                              only_move: Option<String>, scan_turns: Option<Vec<usize>>,
                              scan_more: Option<bool>, scan_engine_key: Option<String>,
                              cpu_difficulty: Option<GoCpuDifficulty>) -> Result<Value, String> {
    let more = scan_more.unwrap_or(false);
    let is_scan = scan_turns.is_some();
    if !is_scan && (more || scan_engine_key.is_some()) {
        return Err("续用引擎需要整局分析批次".into());
    }
    let mut query = go_search_query(size, &moves, only_move.as_deref(), scan_turns.as_deref(), cpu_difficulty)?;
    let request = Request::start(request_id)?;
    let foreground = (!is_scan).then(GoForeground::enter);
    tauri::async_runtime::spawn_blocking(move || {
        let _foreground = foreground;
        let _worker = request.acquire_when(&GO, || !is_scan || GO_FOREGROUND.load(SeqCst) == 0)?;
        let cancelled = || request.cancelled() || GO_CLOSING.load(SeqCst);
        if let Some(turns) = scan_turns {
            let same_engine = || {
                #[cfg(not(target_os = "android"))]
                { scan_engine_key.as_deref().map_or(true, |expected| go_scan_engine_key(&app).as_deref() == Some(expected)) }
                #[cfg(target_os = "android")]
                { scan_engine_key.as_deref().map_or(true, |expected| expected == "android-package") }
            };
            if !same_engine() {
                release_go_scan(Some(&request.id));
                return Err(GO_SCAN_ENGINE_CHANGED.into());
            }
            let query_id = format!("{}-{}", request.id, turns[0]);
            query["id"] = json!(query_id);
            let cached = {
                let mut parked = GO_PARKED.lock().map_err(|e| e.to_string())?;
                if cancelled() { return Err("引擎计算已取消".into()); }
                parked.take().filter(|scan| scan.engine_key == scan_engine_key &&
                    scan.continues(&request.id, size, &moves, turns[0]))
            };
            let mut engine = match cached {
                Some(scan) => scan.engine,
                None => start_katago(&app, &cancelled)?,
            };
            engine.write(&query.to_string())?;
            let result = go_scan_batch(&engine, &query_id, &turns, &cancelled)?;
            if !same_engine() { return Err(GO_SCAN_ENGINE_CHANGED.into()); }
            if more && *GO_SCAN_WATCH {
                let mut parked = GO_PARKED.lock().map_err(|e| e.to_string())?;
                if !cancelled() && GO_FOREGROUND.load(SeqCst) == 0 {
                    *parked = Some(ParkedGo {
                        request_id: request.id.clone(), engine_key: scan_engine_key.clone(),
                        size, moves, last_turn: *turns.last().unwrap(),
                        expires: Instant::now() + GO_SCAN_IDLE, engine,
                    });
                    GO_PARK_CHANGED.notify_one();
                }
            }
            return Ok(result);
        }
        release_go_scan(None);
        let mut engine = start_katago(&app, &cancelled)?;
        engine.write(&query.to_string())?;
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
    fn go_cpu_difficulty_changes_only_the_beginner_visit_budget() {
        let moves = ["D4".into(), "pass".into()];
        for size in [9, 13, 19] {
            let usual = go_search_query(size, &moves, None, None, None).unwrap();
            let standard = go_search_query(size, &moves, None, None, Some(GoCpuDifficulty::Standard)).unwrap();
            let mut beginner = go_search_query(size, &moves, None, None, Some(GoCpuDifficulty::Beginner)).unwrap();
            assert_eq!(usual["maxVisits"], 128);
            assert_eq!(standard, usual);
            assert_eq!(beginner["maxVisits"], 64);
            beginner["maxVisits"] = json!(128);
            assert_eq!(beginner, usual);
        }
        assert!(go_search_query(9, &moves, Some("pass"), None, Some(GoCpuDifficulty::Beginner)).is_err());
        assert!(go_search_query(9, &moves, None, Some(&[1]), Some(GoCpuDifficulty::Standard)).is_err());
        for value in [json!(2048), json!("2048"), json!("advanced")] {
            assert!(serde_json::from_value::<GoCpuDifficulty>(value).is_err());
        }
    }

    #[test]
    fn go_scan_rejects_other_batches_duplicate_turns_and_engine_errors() {
        let root = json!({"id":"scan-6", "turnNumber":7, "isDuringSearch":false, "rootInfo":{}});
        let result = go_scan_reply(&root.to_string(), "scan-6", &[6, 7], &[]).unwrap();
        assert_eq!(result.as_ref(), Some(&root));
        assert!(go_scan_reply(&root.to_string(), "scan-0", &[6, 7], &[]).is_err());
        assert!(go_scan_reply(&root.to_string(), "scan-6", &[6, 8], &[]).is_err());
        assert!(go_scan_reply(&root.to_string(), "scan-6", &[6, 7], &[root.clone()]).is_err());
        assert!(go_scan_reply(r#"{"id":"scan-6","error":"bad history"}"#, "scan-6", &[6, 7], &[]).is_err());
        assert!(go_scan_reply(r#"{"id":"scan-6","isDuringSearch":true}"#, "scan-6", &[6, 7], &[]).unwrap().is_none());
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
