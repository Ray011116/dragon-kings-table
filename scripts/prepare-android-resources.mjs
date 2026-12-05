import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { productName } = JSON.parse(readFileSync("src-tauri/tauri.android.conf.json", "utf8"));
const resources = "src-tauri/gen/android/app/src/main/res";
const stringsPath = join(resources, "values", "strings.xml");
const androidMain = "src-tauri/gen/android/app/src/main";
const label = productName.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "\\" + '"');
let strings = readFileSync(stringsPath, "utf8");

// Tauri sets the Android strings at init. An existing generated project keeps them.
for (const key of ["app_name", "main_activity_title"]) {
  const entry = new RegExp(`(<string name="${key}">)[^<]*(</string>)`);
  if (!entry.test(strings)) throw new Error("Missing Android string " + key);
  strings = strings.replace(entry, (_, open, close) => open + '"' + label + '"' + close);
}

cpSync("src-tauri/target/android-icons/android", resources, { recursive: true });
writeFileSync(stringsPath, strings);

cpSync("src-tauri/android/LanAccessPlugin.kt", join(androidMain,
  "java/com/ray011116/dragon_kings_table/LanAccessPlugin.kt"));
const manifestPath = join(androidMain, "AndroidManifest.xml");
let manifest = readFileSync(manifestPath, "utf8");
const internet = '<uses-permission android:name="android.permission.INTERNET" />';
if (!manifest.includes(internet)) throw new Error("Missing Android INTERNET permission");
for (const name of ["ACCESS_LOCAL_NETWORK", "CHANGE_WIFI_MULTICAST_STATE"]) {
  const permission = `<uses-permission android:name="android.permission.${name}" />`;
  if (!manifest.includes(permission)) manifest = manifest.replace(internet, internet + "\n    " + permission);
}
writeFileSync(manifestPath, manifest);
