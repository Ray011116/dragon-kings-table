use encoding_rs::SHIFT_JIS;
use tauri::ipc::Response;

#[tauri::command]
pub fn encode_shift_jis(text: String) -> Result<Response, String> {
    shift_jis_bytes(&text).map(Response::new)
}

fn shift_jis_bytes(text: &str) -> Result<Vec<u8>, String> {
    let (bytes, _, unmappable) = SHIFT_JIS.encode(text);
    if unmappable {
        return Err("棋谱含有 Shift-JIS 无法保存的字符，请改用 UTF-8 格式".into());
    }
    Ok(bytes.into_owned())
}

#[cfg(test)]
mod tests {
    use super::shift_jis_bytes;

    #[test]
    fn legacy_kif_uses_shift_jis_bytes_and_preserves_line_endings() {
        assert_eq!(shift_jis_bytes("先手：山田\r\n").unwrap(), b"\x90\xE6\x8E\xE8\x81\x46\x8E\x52\x93\x63\r\n");
        assert!(shift_jis_bytes("山田 🐉").unwrap_err().contains("UTF-8"));
    }
}
