pub mod p0;

pub fn run(ui_check: Option<std::path::PathBuf>) {
    let hidden = ui_check.is_some();
    tauri::Builder::default()
        .manage(p0::UiCheck(ui_check))
        .setup(move |app| {
            if hidden {
                use tauri::Manager;
                if let Some(window) = app.get_webview_window("main") {
                    window.hide()?;
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            p0::p0_search,
            p0::p0_save,
            p0::p0_read,
            p0::p0_is_ui_check,
            p0::p0_finish_ui_check
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Dragon King's Table");
}

#[cfg(mobile)]
#[tauri::mobile_entry_point]
fn mobile_entry() {
    run(None);
}
