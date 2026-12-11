// Writes dist/google-oauth.json from the GOOGLE_OAUTH_CLIENT_ID,
// GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_PICKER_API_KEY and
// GOOGLE_CLOUD_PROJECT_NUMBER environment variables (GitHub secrets in CI), so
// the installers come with the Google Drive OAuth client. Without them it does
// nothing: the user types the client in Settings → Google Drive.
// (Google treats a desktop app's client secret as not confidential.)
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "google-oauth.json");
const env = (k) => (process.env[k] ?? "").trim();
const config = {
  clientId: env("GOOGLE_OAUTH_CLIENT_ID"),
  clientSecret: env("GOOGLE_OAUTH_CLIENT_SECRET"),
  pickerApiKey: env("GOOGLE_PICKER_API_KEY"),
  appId: env("GOOGLE_CLOUD_PROJECT_NUMBER"),
};
// Report each secret (never its value): set or not, and whether it looks like what Google gives.
const checks = [
  ["GOOGLE_OAUTH_CLIENT_ID", config.clientId, /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/, "<number>-<code>.apps.googleusercontent.com"],
  ["GOOGLE_OAUTH_CLIENT_SECRET", config.clientSecret, /^GOCSPX-[\w-]{20,}$/, "GOCSPX-…"],
  ["GOOGLE_PICKER_API_KEY", config.pickerApiKey, /^AIza[\w-]{35}$/, "AIza… (39 characters)"],
  ["GOOGLE_CLOUD_PROJECT_NUMBER", config.appId, /^\d{6,}$/, "digits only"],
];
for (const [name, value, re, shape] of checks) {
  const state = !value ? "empty" : re.test(value) ? "ok" : `unexpected format (expected: ${shape})`;
  console.log(`google-oauth: ${name}: ${state}`);
}
const prefix = config.clientId.split("-")[0];
if (config.clientId && config.appId && /^\d+$/.test(prefix)) {
  console.log(`google-oauth: the project number ${prefix === config.appId ? "matches" : "does NOT match"} the OAuth client ID`);
}

if (!config.clientId) {
  rmSync(out, { force: true });
  console.log("google-oauth: no GOOGLE_OAUTH_CLIENT_ID; the Google Drive client is left to Settings.");
} else {
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(Object.fromEntries(Object.entries(config).filter(([, v]) => v)), null, 2) + "\n");
  console.log(`google-oauth: ${path.relative(process.cwd(), out)} gravado.`);
}
