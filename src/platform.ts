const platform = import.meta.env?.TAURI_ENV_PLATFORM;

export const android = platform === "android";
export const mobile = android || platform === "ios";
