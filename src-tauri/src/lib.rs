#[cfg(all(target_os = "android", any(feature = "android-usi", feature = "android-stockfish", feature = "android-pikafish", feature = "android-katago")))]
mod android_engine;
mod archive;
mod chess_review;
mod daily;
mod daily_game;
mod games;
mod lan;
mod lan_access;
pub mod p0;
mod record_file;
mod table_analysis;
mod table_records;
mod usi;
mod xiangqi_compare;

pub fn run(ui_check: Option<std::path::PathBuf>) {
    run_with_data(ui_check, None);
}

pub fn run_with_data(ui_check: Option<std::path::PathBuf>, test_data: Option<std::path::PathBuf>) {
    let hidden = ui_check.is_some();
    let cpu = usi::Cpu::default();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder.plugin(lan_access::plugin());
    #[cfg(all(target_os = "android", any(feature = "android-usi", feature = "android-stockfish", feature = "android-pikafish", feature = "android-katago")))]
    let builder = builder.plugin(android_engine::plugin());
    builder
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .manage(p0::UiCheck(ui_check))
        .manage(games::TestData(test_data))
        .manage(cpu.clone())
        .manage(lan::Lan::default())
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
            lan_access::lan_request_access,
            lan_access::lan_release_access,
            p0::p0_search,
            p0::p0_save,
            p0::p0_read,
            p0::p0_is_ui_check,
            p0::p0_finish_ui_check,
            games::active_games,
            games::finished_games,
            games::read_finished_game,
            games::set_finished_game_favorite,
            games::delete_finished_game,
            games::save_game,
            games::practice_progress,
            games::save_practice_completion,
            daily::list_daily_challenges,
            daily::fill_daily_challenges,
            daily::fetch_daily_page,
            daily::save_daily_challenge,
            daily_game::fetch_public_game_directory,
            daily_game::read_daily_public_game,
            daily_game::save_daily_public_game,
            daily_game::open_daily_public_game,
            archive::export_archive,
            archive::preview_archive,
            archive::import_archive,
            lan::lan_start,
            lan::lan_send,
            lan::lan_stop,
            chess_review::chess_stockfish_available,
            chess_review::chess_review_search,
            table_analysis::go_katago_available,
            table_analysis::go_scan_engine_identity,
            table_analysis::go_review_search,
            table_analysis::xiangqi_pikafish_available,
            table_analysis::xiangqi_review_search,
            table_analysis::xiangqi_compare_move,
            table_analysis::cancel_table_analysis,
            record_file::encode_shift_jis,
            table_records::store_table_record,
            table_records::export_table_backup_records,
            table_records::merge_table_backup_records,
            table_records::list_table_records,
            table_records::read_table_record,
            table_records::delete_table_record,
            usi::cpu_native_enabled,
            usi::cpu_search,
            usi::cpu_cancel
        ])
        .build(tauri::generate_context!())
        .expect("failed to start Dragon King's Table")
        .run(move |_, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                cpu.shutdown();
                table_analysis::shutdown_go_analysis();
            }
        });
}

#[cfg(mobile)]
#[tauri::mobile_entry_point]
fn mobile_entry() {
    run(None);
}
