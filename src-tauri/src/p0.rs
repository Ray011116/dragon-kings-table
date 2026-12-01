use rusqlite::{params, Connection};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};
use tauri::{path::BaseDirectory, AppHandle, Manager, State};

pub struct UiCheck(pub Option<PathBuf>);

struct Engine(Child);

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn read_until(
    output: &Receiver<String>,
    deadline: Instant,
    done: impl Fn(&str) -> bool,
) -> Result<Vec<String>, String> {
    let mut lines = Vec::new();
    while let Some(left) = deadline.checked_duration_since(Instant::now()) {
        let line = output.recv_timeout(left).map_err(|err| format!("引擎响应失败: {err}"))?;
        let complete = done(&line);
        lines.push(line);
        if complete {
            return Ok(lines);
        }
    }
    Err("引擎响应超时".to_owned())
}

fn read_engine_line(reader: &mut impl BufRead, buffer: &mut Vec<u8>) -> std::io::Result<Option<String>> {
    buffer.clear();
    if reader.read_until(b'\n', buffer)? == 0 {
        return Ok(None);
    }
    // Some Windows engines write localized diagnostic paths in the active code page.
    let line = String::from_utf8_lossy(buffer);
    Ok(Some(line.trim_end_matches(['\r', '\n']).to_owned()))
}

fn bundled_search(path: &Path) -> Result<String, String> {
    let directory = path.parent().ok_or("找不到引擎资源目录")?;
    let mut command = Command::new(path);
    command.current_dir(directory).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = Engine(command.spawn().map_err(|err| format!("无法启动引擎: {err}"))?);
    let mut input = child.0.stdin.take().ok_or("无法写入引擎")?;
    let stdout = child.0.stdout.take().ok_or("无法读取引擎")?;
    let (send, output) = mpsc::channel();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut buffer = Vec::new();
        while let Ok(Some(line)) = read_engine_line(&mut reader, &mut buffer) {
            if send.send(line).is_err() {
                break;
            }
        }
    });
    let deadline = Instant::now() + Duration::from_secs(10);
    writeln!(input, "usi").map_err(|err| err.to_string())?;
    let hello = read_until(&output, deadline, |line| line == "usiok")?;
    let name = hello.iter().find_map(|line| line.strip_prefix("id name ")).unwrap_or("USI");
    for (key, value) in [("Threads", "1"), ("MultiPV", "3"), ("USI_Hash", "32"), ("Hash", "32"), ("BookFile", "no_book"), ("FV_SCALE", "24")] {
        if hello.iter().any(|line| line.starts_with(&format!("option name {key} type "))) {
            writeln!(input, "setoption name {key} value {value}").map_err(|err| err.to_string())?;
        }
    }
    writeln!(input, "isready")
        .map_err(|err| err.to_string())?;
    let ready = read_until(&output, deadline, |line| line == "readyok")?;
    if let Some(error) = ready.iter().find(|line| line.contains("Error!") || line.contains("failed to load")) {
        return Err(error.clone());
    }
    writeln!(input, "usinewgame\nposition startpos\ngo movetime 350").map_err(|err| err.to_string())?;
    let lines = read_until(&output, deadline, |line| line.starts_with("bestmove "))?;
    let last = lines.last().ok_or("无候选着法")?;
    let best = last.split_whitespace().nth(1).ok_or("无候选着法")?;
    let info = lines.iter().rev().find(|line| {
        line.contains(" score ")
            && !line.contains("upperbound")
            && !line.contains("lowerbound")
            && line.split_once(" pv ").and_then(|(_, pv)| pv.split_whitespace().next()) == Some(best)
    });
    writeln!(input, "quit").map_err(|err| err.to_string())?;
    Ok(format!("{name}\n{last}\n{}", info.map(String::as_str).unwrap_or("无评分")))
}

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
