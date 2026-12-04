pub(crate) fn valid_iccs(mv: &str) -> bool {
    let b = mv.as_bytes();
    b.len() == 4 && (b'a'..=b'i').contains(&b[0]) && b[1].is_ascii_digit()
        && (b'a'..=b'i').contains(&b[2]) && b[3].is_ascii_digit() && b[..2] != b[2..]
}

fn final_bestmove(lines: &[String]) -> Option<&str> {
    let mut fields = lines.last()?.split_whitespace();
    if fields.next()? != "bestmove" {
        return None;
    }
    fields.next()
}

pub(crate) fn paired_search(
    actual: &str,
    cancelled: impl Fn() -> bool,
    mut search: impl FnMut(Option<&str>) -> Result<Vec<String>, String>,
) -> Result<(Vec<String>, Option<Vec<String>>), String> {
    if !valid_iccs(actual) {
        return Err("象棋正谱实走坐标无效".into());
    }
    if cancelled() {
        return Err("引擎计算已取消".into());
    }
    let best = search(None)?;
    if cancelled() {
        return Err("引擎计算已取消".into());
    }
    if final_bestmove(&best) == Some(actual) {
        return Ok((best, None));
    }
    let forced = search(Some(actual))?;
    if cancelled() {
        return Err("引擎计算已取消".into());
    }
    if final_bestmove(&forced) != Some(actual) {
        return Err("Pikafish 的受限搜索未返回正谱实走，无法对比。".into());
    }
    Ok((best, Some(forced)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn runs_one_unrestricted_then_one_restricted_search() {
        let mut requests = Vec::new();
        let results = paired_search("b2b9", || false, |only| {
            requests.push(only.map(str::to_owned));
            Ok(vec![format!("bestmove {} ponder a9b9", only.unwrap_or("h2e2"))])
        }).unwrap();
        assert_eq!(requests, [None, Some("b2b9".into())]);
        assert_eq!(results.0, ["bestmove h2e2 ponder a9b9"]);
        assert_eq!(results.1.unwrap(), ["bestmove b2b9 ponder a9b9"]);
    }

    #[test]
    fn matching_final_bestmove_reuses_one_search_even_without_a_score() {
        let calls = Cell::new(0);
        let (best, forced) = paired_search("b2b9", || false, |only| {
            calls.set(calls.get() + 1);
            assert_eq!(only, None);
            Ok(vec!["bestmove b2b9 ponder a9b9".into()])
        }).unwrap();
        assert_eq!(calls.get(), 1);
        assert_eq!(best, ["bestmove b2b9 ponder a9b9"]);
        assert!(forced.is_none());
    }

    #[test]
    fn a_pv_earlier_reply_or_nonmatching_token_does_not_trigger_reuse() {
        for reply in [None, Some("bestmove h2e2 ponder b2b9"), Some("bestmove b2b90"), Some("bestmove (none)")] {
            let (_, forced) = paired_search("b2b9", || false, |only| {
                if only == Some("b2b9") {
                    return Ok(vec!["bestmove b2b9".into()]);
                }
                let mut lines = vec!["bestmove b2b9".into(), "info depth 8 score cp 40 pv b2b9".into()];
                lines.extend(reply.map(str::to_owned));
                Ok(lines)
            }).unwrap();
            assert!(forced.is_some());
        }
    }

    #[test]
    fn cancellation_takes_precedence_over_reuse() {
        let cancelled = Cell::new(false);
        let error = paired_search("b2b9", || cancelled.get(), |only| {
            assert_eq!(only, None);
            cancelled.set(true);
            Ok(vec!["bestmove b2b9".into()])
        }).unwrap_err();
        assert_eq!(error, "引擎计算已取消");
    }

    #[test]
    fn rejects_missing_or_mismatched_forced_bestmove() {
        for reply in ["bestmove h2e2", "bestmove (none)", "info depth 9 score cp 8 pv b2b9"] {
            assert!(paired_search("b2b9", || false, |_| Ok(vec![reply.into()])).is_err());
        }
    }

    #[test]
    fn rejects_unsafe_coordinates_and_honors_cancellation_between_or_after_searches() {
        for invalid in ["", "a0a0", "j0i9", "é0i9", "b2b9\ngo infinite"] {
            assert!(paired_search(invalid, || false, |_| panic!("must not search")).is_err());
        }
        for stop_after in 0..=2 {
            let calls = Cell::new(0);
            assert!(paired_search("b2b9", || calls.get() == stop_after, |only| {
                calls.set(calls.get() + 1);
                Ok(vec![format!("bestmove {}", only.unwrap_or("h2e2"))])
            }).is_err());
            assert_eq!(calls.get(), stop_after);
        }
    }
}
