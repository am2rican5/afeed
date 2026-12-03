export const languages = { en: "English", ko: "한국어", ja: "日本語", zh: "简体中文", es: "Español" } as const;
export type Language = keyof typeof languages;
export type Preference = Language | "auto";
export const localeTag = (language: Language) => language === "zh" ? "zh-CN" : language;

export function matchLanguage(value: unknown): Language | undefined {
  if (typeof value !== "string") return;
  try {
    const base = new Intl.Locale(value).language;
    if (Object.hasOwn(languages, base)) return base as Language;
  } catch { /* Ignore malformed locale tags in system preferences. */ }
}

export function resolveLanguage(preference: Preference, candidates: readonly string[]): Language {
  if (preference !== "auto") return preference;
  for (const candidate of candidates) {
    const language = matchLanguage(candidate);
    if (language) return language;
  }
  return "en";
}
