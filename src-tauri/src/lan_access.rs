use tauri::AppHandle;

#[cfg(target_os = "android")]
mod mobile {
    use tauri::{plugin::{Builder, PluginHandle, TauriPlugin}, AppHandle, Manager, Runtime};

    struct LanAccess<R: Runtime>(PluginHandle<R>);

    pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
        Builder::new("dkt-lan-access")
            .setup(|app, api| {
                let handle = api.register_android_plugin("com.ray011116.dragon_kings_table", "LanAccessPlugin")?;
                app.manage(LanAccess(handle));
                Ok(())
            })
            .build()
    }

    pub async fn call(app: AppHandle, command: &str) -> Result<(), String> {
        app.state::<LanAccess<tauri::Wry>>().0
            .run_mobile_plugin_async::<()>(command, ()).await
            .map_err(|error| error.to_string())
    }
}

#[cfg(target_os = "android")]
pub use mobile::plugin;

#[tauri::command]
pub async fn lan_request_access(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    return mobile::call(app, "prepare").await;
    #[cfg(not(target_os = "android"))]
    { let _ = app; Ok(()) }
}

#[tauri::command]
pub async fn lan_release_access(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    return mobile::call(app, "release").await;
    #[cfg(not(target_os = "android"))]
    { let _ = app; Ok(()) }
}
