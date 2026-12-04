use serde::Deserialize;
use std::path::PathBuf;
use tauri::{plugin::{Builder, PluginHandle, TauriPlugin}, AppHandle, Manager, Runtime};

struct AndroidEngine<R: Runtime>(PluginHandle<R>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg(feature = "android-usi")]
pub(crate) struct Location {
    pub(crate) program: PathBuf,
    pub(crate) eval_directory: PathBuf,
}

pub(crate) fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("dkt-android-engine")
        .setup(|app, api| {
            let handle = api.register_android_plugin("com.ray011116.dragon_kings_table", "AndroidEnginePlugin")?;
            app.manage(AndroidEngine(handle));
            Ok(())
        })
        .build()
}

#[cfg(feature = "android-usi")]
pub(crate) fn prepare(app: &AppHandle) -> Result<Location, String> {
    app.state::<AndroidEngine<tauri::Wry>>().0
        .run_mobile_plugin("prepare", ())
        .map_err(|error| format!("无法准备 Android 离线引擎: {error}"))
}

#[cfg(feature = "android-stockfish")]
pub(crate) fn stockfish_program(app: &AppHandle) -> Result<PathBuf, String> {
    #[derive(Deserialize)]
    struct Program {
        program: PathBuf,
    }
    app.state::<AndroidEngine<tauri::Wry>>().0
        .run_mobile_plugin::<Program>("stockfishProgram", ())
        .map(|location| location.program)
        .map_err(|error| format!("无法定位 Android Stockfish: {error}"))
}

#[cfg(feature = "android-pikafish")]
pub(crate) fn pikafish_installed(app: &AppHandle) -> bool {
    app.state::<AndroidEngine<tauri::Wry>>().0
        .run_mobile_plugin::<serde_json::Value>("pikafishInstalled", ())
        .is_ok()
}

#[cfg(feature = "android-pikafish")]
pub(crate) fn prepare_pikafish(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    #[derive(Deserialize)]
    struct Files {
        program: PathBuf,
        network: PathBuf,
    }
    app.state::<AndroidEngine<tauri::Wry>>().0
        .run_mobile_plugin::<Files>("preparePikafish", ())
        .map(|files| (files.program, files.network))
        .map_err(|error| format!("无法准备 Android 皮卡鱼: {error}"))
}
