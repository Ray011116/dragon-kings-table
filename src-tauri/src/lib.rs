mod archive;
mod games;
pub mod p0;
mod usi;

pub fn run(ui_check: Option<std::path::PathBuf>) {
    run_with_data(ui_check, None);
}

pub fn run_with_data(ui_check: Option<std::path::PathBuf>, test_data: Option<std::path::PathBuf>) {
    let hidden = ui_check.is_some();
    let cpu = usi::Cpu::default();
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(p0::UiCheck(ui_check))
        .manage(games::TestData(test_data))
        .manage(cpu.clone())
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
            p0::p0_finish_ui_check,
            games::active_games,
            games::finished_games,
            games::read_finished_game,
            games::save_game,
            games::practice_progress,
            games::save_practice_completion,
            archive::export_archive,
            archive::preview_archive,
            archive::import_archive,
            usi::cpu_search,
            usi::cpu_cancel
        ])
        .build(tauri::generate_context!())
        .expect("failed to start Dragon King's Table")
        .run(move |_, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                cpu.shutdown();
            }
        });
}

#[cfg(mobile)]
#[tauri::mobile_entry_point]
fn mobile_entry() {
    run(None);
}
