const platform = import.meta.env?.TAURI_ENV_PLATFORM;

export const mobile = platform === "android" || platform === "ios";
