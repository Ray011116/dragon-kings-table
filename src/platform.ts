const platform = import.meta.env?.TAURI_ENV_PLATFORM;

export const android = platform === "android";
export const desktopReviewAnalysis = platform === "windows" || platform === "darwin" || platform === "macos";
export const positionReviewAnalysis = desktopReviewAnalysis || android;
export const mobile = android || platform === "ios";
