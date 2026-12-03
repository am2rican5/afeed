import en from "./locales/en.json";
import ko from "./locales/ko.json";
import ja from "./locales/ja.json";
import zh from "./locales/zh.json";
import es from "./locales/es.json";
import { localeTag, type Language } from "./language";

export type Message = keyof typeof en;
type Entry = string | { one: string; other: string };
export const dictionaries = { en, ko, ja, zh, es } satisfies Record<Language, Record<Message, Entry>>;
export function translator(language: Language) {
  let rules: Intl.PluralRules | undefined;
  return (key: Message, params?: Record<string, number | string>): string => {
    const entry = dictionaries[language][key];
    const template = typeof entry === "string" ? entry
      : (rules ??= new Intl.PluralRules(localeTag(language))).select(Number(params?.count)) === "one" ? entry.one : entry.other;
    return params ? template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name])) : template;
  };
}
