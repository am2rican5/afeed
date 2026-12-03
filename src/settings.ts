import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  statSync,
  renameSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { matchLanguage, resolveLanguage, type Preference } from "./language";
import { isTheme, type Theme } from "./theme";

export const dataDir = () =>
  resolve(process.env.AFEED_DATA_DIR || join(homedir(), ".afeed"));

export function preferredLanguage(appleLanguages: string, lang?: string) {
  const apple = appleLanguages.match(/[\w-]+/g) ?? [];
  return resolveLanguage("auto", [...apple, lang?.split(/[.@]/)[0].replaceAll("_", "-") ?? ""]);
}

export function serverLanguage(preference: Preference) {
  if (preference !== "auto") return preference;
  const apple = process.platform === "darwin"
    ? spawnSync("/usr/bin/defaults", ["read", "-g", "AppleLanguages"], { encoding: "utf8", timeout: 300 }).stdout ?? ""
    : "";
  return preferredLanguage(apple, process.env.LANG);
}

function readConfig(path: string) {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

export function savePreferences(dir: string, preferences: { language?: Preference; theme?: Theme }) {
  const path = join(dir, "config.json");
  const config = readConfig(path);
  const temp = `${path}.${crypto.randomUUID()}.tmp`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(temp, JSON.stringify({ ...config, ...preferences }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  renameSync(temp, path);
}

export function settings(dir: string, initializePreferences = false) {
  const config = readConfig(join(dir, "config.json"));
  // Older installations persisted arbitrary BCP 47 tags as explicit choices.
  const language: Preference = config.language === undefined || config.language === "auto"
    ? "auto" : matchLanguage(config.language) ?? "en";
  const theme: unknown = config.theme === undefined ? "system" : config.theme;
  if (!isTheme(theme)) throw Error("config.json: invalid theme");
  const host = config.host ?? "127.0.0.1",
    port = config.port ?? 43127;
  const waitMs = config.waitMs ?? 600_000,
    confirmMs = config.confirmMs ?? 60_000,
    milestoneMs = config.milestoneMs ?? 600_000;
  if (
    ![waitMs, confirmMs, milestoneMs].every(
      (n) => Number.isSafeInteger(n) && n > 0 && n <= 600_000,
    )
  )
    throw Error("config.json: invalid waitMs, confirmMs or milestoneMs");
  if (
    typeof host !== "string" ||
    !/^[a-zA-Z0-9.:-]+$/.test(host) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw Error("config.json: invalid host or port");
  const address =
    host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "::1" : host;
  if (initializePreferences && (config.language !== language || config.theme !== theme))
    savePreferences(dir, { language, theme });
  return {
    language,
    theme,
    host,
    waitMs: Number(waitMs),
    gateTimeoutSeconds: Math.floor(waitMs / 1000) + 1,
    confirmMs: Number(confirmMs),
    milestoneMs: Number(milestoneMs),
    port: Number(port),
    hookUrl: `http://${host === "::" || host === "::1" ? "[::1]" : "127.0.0.1"}:${port}`,
    url: `http://${address.includes(":") ? `[${address}]` : address}:${port}`,
  };
}
export function initToken(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "token");
  if (!existsSync(path))
    writeFileSync(path, randomBytes(32).toString("hex"), {
      flag: "wx",
      mode: 0o600,
    });
  if ((statSync(path).mode & 0o777) !== 0o600)
    throw Error("token must have mode 0600");
  const token = readFileSync(path, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(token)) throw Error("invalid token file");
  return token;
}
