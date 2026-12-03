import { createContext, useContext } from "react";
import { localeTag, type Language } from "../src/language";
import { translator, type Message } from "../src/i18n";

export function uiLocale(language: Language) {
  const tag = localeTag(language);
  return {
    tag, t: translator(language),
    date: new Intl.DateTimeFormat(tag, { dateStyle: "medium", timeStyle: "short" }),
    relative: new Intl.RelativeTimeFormat(tag, { numeric: "auto" }),
  };
}
export const Locale = createContext(uiLocale("en"));
export const useLocale = () => useContext(Locale);

export class RequestError extends Error {
  constructor(readonly key: Message) { super(key); }
}
export const errorKey = (error: unknown, fallback: Message = "sendError") =>
  error instanceof RequestError ? error.key : fallback;
