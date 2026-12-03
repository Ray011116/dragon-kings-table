import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { productName } = JSON.parse(readFileSync("src-tauri/tauri.android.conf.json", "utf8"));
const resources = "src-tauri/gen/android/app/src/main/res";
const stringsPath = join(resources, "values", "strings.xml");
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
