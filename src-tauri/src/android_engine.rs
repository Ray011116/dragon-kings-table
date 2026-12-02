use serde::Deserialize;
use std::path::PathBuf;
use tauri::{plugin::{Builder, PluginHandle, TauriPlugin}, AppHandle, Manager, Runtime};

struct AndroidEngine<R: Runtime>(PluginHandle<R>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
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

pub(crate) fn prepare(app: &AppHandle) -> Result<Location, String> {
    app.state::<AndroidEngine<tauri::Wry>>().0
        .run_mobile_plugin("prepare", ())
        .map_err(|error| format!("无法准备 Android 离线引擎: {error}"))
}
