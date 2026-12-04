use std::io::{BufRead, BufReader, Write};
use std::ffi::OsStr;
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{path::BaseDirectory, AppHandle, Manager, State};

#[derive(Clone, Default)]
pub struct Cpu(Arc<CpuState>);

#[derive(Default)]
struct CpuState {
    engine: Mutex<Option<Engine>>,
    cancelled_through: AtomicU64,
}

impl Cpu {
    pub fn shutdown(&self) {
        self.0.cancelled_through.store(u64::MAX, Ordering::Relaxed);
        if let Ok(mut engine) = self.0.engine.lock() {
            engine.take();
        }
    }
}

pub(crate) struct Engine {
    child: Child,
    input: Option<ChildStdin>,
    output: Receiver<String>,
    hello: Vec<String>,
    game: String,
}

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn read_until(
    output: &Receiver<String>,
    deadline: Instant,
    cancelled: &impl Fn() -> bool,
    done: impl Fn(&str) -> bool,
) -> Result<Vec<String>, String> {
    let mut lines = Vec::new();
    while let Some(left) = deadline.checked_duration_since(Instant::now()) {
        if cancelled() {
            return Err("引擎计算已取消".into());
        }
        match output.recv_timeout(left.min(Duration::from_millis(25))) {
            Ok(line) => {
                let complete = done(&line);
                lines.push(line);
                if complete {
                    return Ok(lines);
                }
            }
            Err(RecvTimeoutError::Timeout) => {},
            Err(RecvTimeoutError::Disconnected) => return Err("引擎已停止响应".into()),
        }
    }
    Err("引擎响应超时".into())
}

fn read_engine_line(reader: &mut impl BufRead, buffer: &mut Vec<u8>) -> std::io::Result<Option<String>> {
    buffer.clear();
    if reader.read_until(b'\n', buffer)? == 0 {
        return Ok(None);
    }
    // A localized Windows diagnostic can use a different encoding from USI.
    let line = String::from_utf8_lossy(buffer);
    Ok(Some(line.trim_end_matches(['\r', '\n']).to_owned()))
}

impl Engine {
    fn spawn(path: &Path) -> Result<Self, String> {
        Self::spawn_with_args(path, &[])
    }

    pub(crate) fn spawn_with_args(path: &Path, args: &[&OsStr]) -> Result<Self, String> {
        let directory = path.parent().ok_or("找不到引擎资源目录")?;
        let mut command = Command::new(path);
        command.args(args).current_dir(directory).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
            command.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
        }
        let child = command.spawn().map_err(|err| format!("无法启动离线引擎: {err}"))?;
        let (send, output) = mpsc::channel();
        let mut engine = Self { child, input: None, output, hello: Vec::new(), game: String::new() };
        engine.input = engine.child.stdin.take();
        let stdout = engine.child.stdout.take().ok_or("无法读取引擎")?;
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut buffer = Vec::new();
            while let Ok(Some(line)) = read_engine_line(&mut reader, &mut buffer) {
                if send.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(engine)
    }

    fn open(path: &Path, eval_directory: Option<&Path>, cancelled: &impl Fn() -> bool) -> Result<Self, String> {
        let mut engine = Self::spawn(path)?;
        let deadline = Instant::now() + Duration::from_secs(10);
        engine.write("usi")?;
        engine.hello = read_until(&engine.output, deadline, cancelled, |line| line == "usiok")?;
        for (key, value) in [
            ("Threads", "1"), ("USI_Hash", "32"), ("Hash", "32"),
            ("BookFile", "no_book"), ("FV_SCALE", "24"), ("EnteringKingRule", "NoEnteringKing"),
        ] {
            engine.option(key, value)?;
        }
        if let Some(directory) = eval_directory {
            engine.option("EvalDir", directory.to_str().ok_or("权重目录路径无效")?)?;
        }
        engine.write("isready")?;
        let ready = read_until(&engine.output, deadline, cancelled, |line| line == "readyok")?;
        if let Some(error) = ready.iter().find(|line| line.contains("Error!") || line.contains("failed to load")) {
            return Err(error.clone());
        }
        Ok(engine)
    }

    pub(crate) fn write(&mut self, command: &str) -> Result<(), String> {
        let input = self.input.as_mut().ok_or("无法写入引擎")?;
        writeln!(input, "{command}").map_err(|err| err.to_string())
    }

    pub(crate) fn read_until(&self, deadline: Instant, cancelled: &impl Fn() -> bool,
                             done: impl Fn(&str) -> bool) -> Result<Vec<String>, String> {
        read_until(&self.output, deadline, cancelled, done)
    }

    fn option(&mut self, key: &str, value: &str) -> Result<(), String> {
        if self.hello.iter().any(|line| line.starts_with(&format!("option name {key} type "))) {
            self.write(&format!("setoption name {key} value {value}"))?;
        }
        Ok(())
    }

    fn search(
        &mut self,
        game: &str,
        position: &str,
        time_ms: u64,
        depth: u8,
        candidates: u8,
        cancelled: &impl Fn() -> bool,
    ) -> Result<Vec<String>, String> {
        if self.game != game {
            self.write("usinewgame")?;
            self.game = game.to_owned();
        }
        self.option("MultiPV", &candidates.to_string())?;
        self.option("DepthLimit", &depth.to_string())?;
        self.write(position)?;
        self.write(&format!("go movetime {time_ms}"))?;
        let deadline = Instant::now() + Duration::from_millis(time_ms + 3000);
        read_until(&self.output, deadline, cancelled, |line| line.starts_with("bestmove "))
    }

    fn stop_search(&mut self) -> Result<(), String> {
        self.write("stop")?;
        read_until(&self.output, Instant::now() + Duration::from_millis(250), &|| false,
            |line| line.starts_with("bestmove ")).map(|_| ())
    }
}

pub(crate) fn stockfish_search(path: &Path, position: &str, search_move: Option<&str>) -> Result<Vec<String>, String> {
    uci_review_single(path, position, "Stockfish", None, search_move, &|| false)
}

const UCI_REVIEW_GO: &str = "go nodes 30000";

pub(crate) fn uci_review_single(path: &Path, position: &str, name: &str, network: Option<&Path>,
                                search_move: Option<&str>, cancelled: &impl Fn() -> bool) -> Result<Vec<String>, String> {
    let go = search_move.map_or_else(|| UCI_REVIEW_GO.to_owned(), |mv| format!("{UCI_REVIEW_GO} searchmoves {mv}"));
    uci_review_with_go(path, position, name, network, "1", &go, cancelled)
}

pub(crate) fn uci_review(path: &Path, position: &str, name: &str, network: Option<&Path>,
                         multipv: &str, cancelled: &impl Fn() -> bool) -> Result<Vec<String>, String> {
    uci_review_with_go(path, position, name, network, multipv, UCI_REVIEW_GO, cancelled)
}

fn uci_review_with_go(path: &Path, position: &str, name: &str, network: Option<&Path>,
                      multipv: &str, go: &str, cancelled: &impl Fn() -> bool) -> Result<Vec<String>, String> {
    let mut engine = Engine::spawn(path)?;
    let deadline = Instant::now() + Duration::from_secs(12);
    engine.write("uci")?;
    engine.hello = engine.read_until(deadline, cancelled, |line| line == "uciok")?;
    if !engine.hello.iter().any(|line| line.strip_prefix("id name ").is_some_and(|id| id.starts_with(name))) {
        return Err(format!("此程序未报告 {name} 引擎标识"));
    }
    if let Some(file) = network {
        let value = file.to_str().filter(|text| !text.contains(['\r', '\n'])).ok_or("引擎权重路径无效")?;
        engine.option("EvalFile", value)?;
    }
    for (name, value) in [("Threads", "1"), ("Hash", "16"), ("MultiPV", multipv)] {
        engine.option(name, value)?;
    }
    engine.write("ucinewgame")?;
    engine.write("isready")?;
    engine.read_until(deadline, cancelled, |line| line == "readyok")?;
    engine.write(position)?;
    engine.write(go)?;
    let mut lines = engine.read_until(Instant::now() + Duration::from_secs(12),
        cancelled, |line| line.starts_with("bestmove "))?;
    lines.retain(|line| line.starts_with("bestmove ") || (line.starts_with("info ") && line.contains(" score ")));
    Ok(lines)
}

pub fn bundled_search(path: &Path) -> Result<String, String> {
    let mut engine = Engine::open(path, None, &|| false)?;
    let lines = engine.search("p0", "position startpos", 350, 0, 3, &|| false)?;
    let name = engine.hello.iter().find_map(|line| line.strip_prefix("id name ")).unwrap_or("USI");
    let last = lines.last().ok_or("无候选着法")?;
    let best = last.split_whitespace().nth(1).ok_or("无候选着法")?;
    let info = lines.iter().rev().find(|line| {
        line.contains(" score ")
            && !line.contains("upperbound")
            && !line.contains("lowerbound")
            && line.split_once(" pv ").and_then(|(_, pv)| pv.split_whitespace().next()) == Some(best)
    });
    Ok(format!("{name}\n{last}\n{}", info.map(String::as_str).unwrap_or("无评分")))
}

#[tauri::command]
pub fn cpu_native_enabled() -> bool {
    cfg!(any(windows, target_os = "macos", all(target_os = "android", feature = "android-usi")))
}

pub(crate) fn bundled_engine_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let executable = if cfg!(target_os = "macos") { "engine/shogi-engine" } else { "engine/shogi-engine.exe" };
    app.path().resolve(executable, BaseDirectory::Resource).map_err(|error| error.to_string())
}

fn open_bundled(app: &AppHandle, cancelled: &impl Fn() -> bool) -> Result<Engine, String> {
    #[cfg(not(target_os = "android"))]
    {
        let path = bundled_engine_path(app)?;
        Engine::open(&path, None, cancelled)
    }
    #[cfg(all(target_os = "android", feature = "android-usi"))]
    {
        let location = crate::android_engine::prepare(app)?;
        if cancelled() { return Err("引擎计算已取消".into()); }
        Engine::open(&location.program, Some(&location.eval_directory), cancelled)
    }
    #[cfg(all(target_os = "android", not(feature = "android-usi")))]
    {
        let _ = (app, cancelled);
        Err("此 Android 构建没有打包原生引擎".into())
    }
}

#[tauri::command]
pub async fn cpu_search(
    app: AppHandle,
    cpu: State<'_, Cpu>,
    request: u64,
    game: String,
    initial: String,
    moves: Vec<String>,
    level: String,
    budget_ms: u64,
) -> Result<Vec<String>, String> {
    let advisory = matches!(level.as_str(), "analysis" | "review");
    let (time_ms, depth, candidates) = match level.as_str() {
        "easy" => (110, 3, 6),
        "normal" => (350, 7, 1),
        "hard" => (1500, 0, 1),
        "analysis" => (280, 0, 1),
        "review" => (850, 0, 3),
        _ => return Err("引擎难度无效".into()),
    };
    if initial.len() > 256 || !initial.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"/+- ".contains(&byte))
        || moves.iter().any(|mv| !(4..=5).contains(&mv.len())
            || !mv.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"*+".contains(&byte)))
    {
        return Err("引擎局面无效".into());
    }
    let mut position = format!("position sfen {initial}");
    if !moves.is_empty() {
        position.push_str(" moves ");
        position.push_str(&moves.join(" "));
    }
    let state = Arc::clone(&cpu.0);
    tauri::async_runtime::spawn_blocking(move || {
        let cancelled = || state.cancelled_through.load(Ordering::Relaxed) >= request;
        let mut engine = state.engine.lock().map_err(|err| err.to_string())?;
        if cancelled() {
            return Err("引擎计算已取消".into());
        }
        if engine.is_none() {
            *engine = Some(open_bundled(&app, &cancelled)?);
        }
        if cancelled() { return Err("引擎计算已取消".into()); }
        let time_ms = time_ms.min(budget_ms.max(1));
        let current = engine.as_mut().ok_or("无法启动离线引擎")?;
        let result = current.option("PvInterval", if advisory { "0" } else { "300" })
            .and_then(|_| current.search(&game, &position, time_ms, depth, candidates, &cancelled));
        if cancelled() {
            if !advisory || (result.is_err() && current.stop_search().is_err()) { engine.take(); }
            return Err("引擎计算已取消".into());
        }
        if result.is_err() {
            engine.take();
        }
        result
    }).await.map_err(|err| err.to_string())?
}

#[tauri::command]
pub fn cpu_cancel(cpu: State<Cpu>, request: u64) {
    cpu.0.cancelled_through.fetch_max(request, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::read_engine_line;

    #[test]
    fn usi_replies_after_localized_diagnostics_are_preserved() {
        let mut reader = &b"info string path King\xa1\xafs Table\r\nreadyok\r\n"[..];
        let mut buffer = Vec::new();
        let first = read_engine_line(&mut reader, &mut buffer).unwrap().unwrap();
        assert!(first.starts_with("info string path"));
        assert_eq!(read_engine_line(&mut reader, &mut buffer).unwrap().as_deref(), Some("readyok"));
        assert_eq!(read_engine_line(&mut reader, &mut buffer).unwrap(), None);
    }
}
