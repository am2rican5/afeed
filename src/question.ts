import type { Question } from "./event";
import { dictionaries } from "./i18n";
import type { Language } from "./language";

export function questionMessage(questions: Question[], answers: unknown, language: Language) {
  if (!questions.length || !Array.isArray(answers) || answers.length !== questions.length ||
      !answers.every(answer => typeof answer === "string" && answer.trim())) return;
  return [dictionaries[language].answerHeading, ...questions.map((q, i) =>
    `${q.id} ${JSON.stringify(q.text)} → ${answers[i].trim()}`)].join("\n");
}
