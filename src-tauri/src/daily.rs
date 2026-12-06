use crate::games::{db_error, open, path, valid_practice};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, sync::OnceLock, time::Duration};
use tauri::AppHandle;

pub(crate) const SOURCE: &str = "https://shogi.numberplace20.com";
const MAX_PAGE_BYTES: usize = 512 * 1024;
static SHOGIGAME_HTTP: OnceLock<Result<reqwest::Client, reqwest::Error>> = OnceLock::new();

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Puzzle {
    id: String,
    version: u32,
    title: String,
    initial: String,
    pub(crate) plies: u8,
    theme: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Challenge {
    pub(crate) date: String,
    pub(crate) puzzle: Puzzle,
    pub(crate) moves: Vec<String>,
    pub(crate) solved: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) solution: Option<Vec<String>>,
}

impl Challenge {
    pub(crate) fn published(&self) -> bool { self.puzzle.id.starts_with("shogigame-") }
}

pub(crate) fn valid_date(date: &str) -> bool {
    let bytes = date.as_bytes();
    if bytes.len() != 10 || !bytes.iter().enumerate().all(|(index, byte)| {
        if matches!(index, 4 | 7) { *byte == b'-' } else { byte.is_ascii_digit() }
    }) {
        return false;
    }
    let year: u16 = date[..4].parse().unwrap_or_default();
    let month: u8 = date[5..7].parse().unwrap_or_default();
    let day: u8 = date[8..].parse().unwrap_or_default();
    let last = match month {
        2 if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        _ => 0,
    };
    (1..=last).contains(&day)
}

fn valid_move(usi: &str) -> bool {
    match usi.as_bytes() {
        [b'1'..=b'9', b'a'..=b'i', b'1'..=b'9', b'a'..=b'i']
        | [b'1'..=b'9', b'a'..=b'i', b'1'..=b'9', b'a'..=b'i', b'+']
        | [b'P' | b'L' | b'N' | b'S' | b'G' | b'B' | b'R', b'*', b'1'..=b'9', b'a'..=b'i'] => true,
        _ => false,
    }
}

pub(crate) fn validate(challenge: &Challenge) -> Result<(), String> {
    let puzzle = &challenge.puzzle;
    if !valid_date(&challenge.date) || !valid_practice(&puzzle.id, puzzle.version)
        || puzzle.title.trim().is_empty() || puzzle.title.len() > 256 || puzzle.theme.len() > 1024
        || puzzle.initial.is_empty() || puzzle.initial.len() > 512 || puzzle.plies % 2 == 0
        || (!challenge.published() && puzzle.plies > 13)
        || challenge.moves.len() > usize::from(puzzle.plies) || !challenge.moves.iter().all(|usi| valid_move(usi))
        || (!challenge.solved && challenge.moves.len() % 2 != 0)
        || challenge.published() != challenge.solution.is_some()
        || challenge.solution.as_ref().is_some_and(|moves|
            moves.len() != usize::from(puzzle.plies) || !moves.iter().all(|usi| valid_move(usi)))
    {
        return Err("每日题或解题进度无效".into());
    }
    Ok(())
}

fn decode(value: &str) -> Result<Challenge, String> {
    let challenge = serde_json::from_str(value).map_err(|_| "无法读取每日题存档")?;
    validate(&challenge)?;
    Ok(challenge)
}

pub(crate) fn read(conn: &Connection, challenge: &Challenge) -> Result<Option<Challenge>, String> {
    conn.query_row("SELECT snapshot FROM daily_challenge WHERE date = ?1 AND plies = ?2 AND published = ?3",
        params![challenge.date, challenge.puzzle.plies, challenge.published()],
        |row| row.get::<_, String>(0)).optional().map_err(db_error)?
        .map(|value| decode(&value)).transpose()
}

pub(crate) fn list(conn: &Connection) -> Result<Vec<Challenge>, String> {
    let mut query = conn.prepare("SELECT snapshot FROM daily_challenge ORDER BY date DESC, published DESC, plies").map_err(db_error)?;
    let rows = query.query_map([], |row| row.get::<_, String>(0)).map_err(db_error)?;
    rows.map(|result| decode(&result.map_err(db_error)?)).collect()
}

pub(crate) fn store(conn: &Connection, challenge: &Challenge) -> Result<(), String> {
    let data = serde_json::to_string(challenge).map_err(|error| error.to_string())?;
    conn.execute("INSERT INTO daily_challenge (date, plies, published, snapshot) VALUES (?1, ?2, ?3, ?4)
        ON CONFLICT(date, plies, published) DO UPDATE SET snapshot = excluded.snapshot",
        params![challenge.date, challenge.puzzle.plies, challenge.published(), data]).map_err(db_error)?;
    Ok(())
}

fn fill(conn: &mut Connection, date: &str, candidates: &[Challenge]) -> Result<Vec<Challenge>, String> {
    let mut lengths = HashSet::new();
    for challenge in candidates {
        validate(challenge)?;
        if challenge.date != date || !challenge.published() || !lengths.insert(challenge.puzzle.plies)
            || challenge.solved || !challenge.moves.is_empty() {
            return Err("每日题应按日期和手数从初始局面开始".into());
        }
    }
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
    for challenge in candidates {
        if read(&tx, challenge)?.is_none() { store(&tx, challenge)?; }
    }
    let saved = list(&tx)?;
    tx.commit().map_err(db_error)?;
    Ok(saved)
}

fn save(conn: &mut Connection, previous: Challenge, challenge: Challenge) -> Result<(), String> {
    validate(&challenge)?;
    let extending = challenge.moves.starts_with(&previous.moves) &&
        challenge.moves.len().saturating_sub(previous.moves.len()) <= 2;
    if previous.date != challenge.date || previous.puzzle != challenge.puzzle || previous.solution != challenge.solution ||
        (previous.solved && !challenge.solved) || (!extending && !challenge.moves.is_empty())
    {
        return Err("每日题的选题或进度无效".into());
    }
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
    let current = read(&tx, &challenge)?;
    if current.as_ref() != Some(&challenge) {
        if current.as_ref() != Some(&previous) {
            return Err("每日题存档已更新，请返回每日题后继续。".into());
        }
        store(&tx, &challenge)?;
    }
    tx.commit().map_err(db_error)
}

#[tauri::command]
pub(crate) async fn list_daily_challenges(app: AppHandle) -> Result<Vec<Challenge>, String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || list(&open(&path)?))
        .await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn fill_daily_challenges(app: AppHandle, date: String, candidates: Vec<Challenge>) -> Result<Vec<Challenge>, String> {
    if !valid_date(&date) { return Err("每日题日期无效".into()); }
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || fill(&mut open(&path)?, &date, &candidates))
        .await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn fetch_daily_page(date: String, id: Option<String>) -> Result<String, String> {
    if !valid_date(&date) { return Err("每日题日期无效".into()); }
    let path = match id {
        Some(id) if id.len() <= 64 && valid_practice(&id, 1) => format!("/puzzles/{id}?d={date}"),
        Some(_) => return Err("每日题编号无效".into()),
        None => format!("/puzzles/daily/{date}"),
    };
    fetch_source_page(&path, MAX_PAGE_BYTES, "每日题").await
}

pub(crate) async fn fetch_source_page(path: &str, limit: usize, label: &str) -> Result<String, String> {
    let client = SHOGIGAME_HTTP.get_or_init(|| reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .timeout(Duration::from_secs(20))
        .user_agent(concat!("Dragon-Kings-Table/", env!("CARGO_PKG_VERSION")))
        .build()).as_ref().map_err(|error| error.to_string())?;
    let mut response = client.get(format!("{SOURCE}{path}")).send().await.map_err(|_| "无法连接 shogi.numberplace20.com，请检查网络后重试。".to_string())?;
    if response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS { return Err("rate-limited".into()); }
    if response.status().is_redirection() {
        return Err(format!("{label}来源地址已变更（HTTP {}）。", response.status().as_u16()));
    }
    if !response.status().is_success() {
        return Err(format!("{label}来源返回 HTTP {}。", response.status().as_u16()));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "读取 shogi.numberplace20.com 失败，请检查网络后重试。".to_string())? {
        if body.len() + chunk.len() > limit { return Err(format!("{label}页面超出大小限制。")); }
        body.extend_from_slice(&chunk);
    }
    String::from_utf8(body).map_err(|_| format!("{label}页面编码无效。"))
}

#[tauri::command]
pub(crate) async fn save_daily_challenge(
    app: AppHandle, previous: Challenge, challenge: Challenge,
) -> Result<(), String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || save(&mut open(&path)?, previous, challenge))
        .await.map_err(|error| error.to_string())?
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::path::Path;

    pub(crate) fn fixture() -> Challenge {
        Challenge {
            date: "2026-12-02".into(),
            puzzle: Puzzle { id: "tsume-3-01".into(), version: 1, title: "测试题".into(),
                initial: "5G3/7k1/9/8G/9/9/9/9/9 b 2G2r2b4s4n4l18p 1".into(),
                plies: 3, theme: String::new() },
            moves: Vec::new(),
            solved: false,
            solution: None,
        }
    }

    #[test]
    fn start_pins_the_first_puzzle_and_saves_exact_retries() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        let mut first = fixture();
        first.puzzle.id = "shogigame-test".into();
        first.solution = Some(vec!["G*3b".into(), "2b1c".into(), "G*2b".into()]);
        let mut alternative = first.clone();
        alternative.puzzle.id = "shogigame-alternative".into();
        assert_eq!(fill(&mut conn, &first.date, &[first.clone()]).unwrap(), [first.clone()]);
        assert_eq!(fill(&mut conn, &first.date, &[alternative]).unwrap(), [first.clone()]);
        let mut partial = first.clone();
        partial.moves = vec!["G*3b".into(), "2b1c".into()];
        save(&mut conn, first.clone(), partial.clone()).unwrap();
        save(&mut conn, first.clone(), partial.clone()).unwrap();
        let mut other = partial.clone();
        other.moves[0] = "G*2c".into();
        assert!(save(&mut conn, first, other).is_err());
        assert_eq!(read(&conn, &partial).unwrap(), Some(partial));
    }

    #[test]
    fn validates_days_and_shogi_notation() {
        assert!(valid_date("2028-02-29"));
        assert!(!valid_date("2100-02-29"));
        assert!(!valid_date("2026-04-31"));
        assert!(valid_move("5a5b+"));
        assert!(valid_move("S*1b"));
        assert!(!valid_move("S*1b+"));
    }
}
