use std::sync::Mutex;
use tauri::{path::BaseDirectory, AppHandle, Manager};

// Analysis is user-triggered. Limit concurrent engine processes on a desktop.
static SEARCH: Mutex<()> = Mutex::new(());

fn valid_move(mv: &str) -> bool {
    let b = mv.as_bytes();
    matches!(b.len(), 4 | 5) && (b'a'..=b'h').contains(&b[0]) && (b'1'..=b'8').contains(&b[1])
        && (b'a'..=b'h').contains(&b[2]) && (b'1'..=b'8').contains(&b[3])
        && (b.len() == 4 || b"qrbn".contains(&b[4]))
}

fn position_command(initial: &str, moves: &[String]) -> Result<String, String> {
    if initial.len() > 128 { return Err("国际象棋 FEN 过长".into()); }
    let fields: Vec<_> = initial.split(' ').collect();
    if fields.len() != 6 ||
        !matches!(fields[1], "b" | "w") ||
        !fields[2].bytes().all(|b| b"KQkq-".contains(&b)) ||
        !(fields[3] == "-" || (fields[3].len() == 2 && (b'a'..=b'h').contains(&fields[3].as_bytes()[0])
            && b"36".contains(&fields[3].as_bytes()[1]))) ||
        fields[4].parse::<u32>().is_err() || fields[5].parse::<u32>().is_err() {
        return Err("国际象棋 FEN 格式无效".into());
    }
    let ranks: Vec<_> = fields[0].split('/').collect();
    if ranks.len() != 8 || !ranks.iter().all(|r| {
        r.bytes().map(|b| if (b'1'..=b'8').contains(&b) { u32::from(b-b'0') }
            else if b"prnbqkPRNBQK".contains(&b) { 1 } else { 99 }).sum::<u32>() == 8
    }) || fields[0].matches('K').count() != 1 || fields[0].matches('k').count() != 1 {
        return Err("国际象棋棋盘无效".into());
    }
    if moves.len() > 4096 || !moves.iter().all(|mv| valid_move(mv)) {
        return Err("国际象棋着法无效".into());
    }
    let mut command = format!("position fen {initial}");
    if !moves.is_empty() { command.push_str(" moves "); command.push_str(&moves.join(" ")); }
    Ok(command)
}

#[tauri::command]
pub async fn chess_review_search(
    app: AppHandle, initial_fen: String, moves: Vec<String>, search_move: Option<String>,
) -> Result<Vec<String>, String> {
    if !cfg!(any(windows, target_os = "macos")) { return Err("Stockfish 分析当前支持 Windows 和 macOS".into()); }
    let command = position_command(&initial_fen, &moves)?;
    if search_move.as_deref().is_some_and(|mv| !valid_move(mv)) {
        return Err("实走坐标格式无效".into());
    }
    let name = if cfg!(windows) { "stockfish.exe" } else { "stockfish" };
    let external = crate::games::path(&app)?.with_file_name("engines").join(name);
    let bundled = app.path().resolve(format!("engine/{name}"), BaseDirectory::Resource).map_err(|err| err.to_string())?;
    let path = if external.is_file() { external } else if bundled.is_file() { bundled } else {
        return Err(format!("未找到 Stockfish。请将本机版本的引擎放在 {} 再重试。", external.display()));
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _one = SEARCH.try_lock().map_err(|_| "上一次分析仍在运行，请稍后重试。")?;
        crate::usi::stockfish_search(&path, &command, search_move.as_deref())
    }).await.map_err(|err| err.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{position_command, valid_move};
    #[test]
    fn commands_accept_fen_and_legal_coordinate_syntax_only() {
        let fen = "4k3/8/8/8/8/8/8/4K3 w - - 0 1";
        assert!(position_command(fen, &["e1d1".into()]).unwrap().ends_with(" moves e1d1"));
        assert!(position_command(&format!("{fen}\nquit"), &[]).is_err());
        assert!(position_command(fen, &["a7a8k".into()]).is_err());
        assert!(position_command("K/k w - - 0 1", &[]).is_err());
    }

    #[test]
    fn restricted_root_requires_one_coordinate_with_optional_promotion() {
        assert!(valid_move("c7c8r"));
        assert!(valid_move("e2e4"));
        for invalid in ["", "a7a8k", "e2e4 d2d4", "e2e4\nquit", "ｅ2e4"] {
            assert!(!valid_move(invalid));
        }
    }
}
