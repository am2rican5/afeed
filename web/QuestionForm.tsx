import { useState } from "react";
import type { Question } from "../src/event";
import { useLocale } from "./locale";

type Draft = { options: number[]; custom: string; writing: boolean };

export function QuestionForm({ questions, waiting, disabled, onSend }: {
  questions: Question[];
  waiting: boolean;
  disabled: boolean;
  onSend: (answers: string[]) => void;
}) {
  const { t } = useLocale();
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const answers = questions.map((q, i) => {
    const draft = drafts[i];
    return draft ? [...draft.options.map(index => q.options[index]), draft.custom.trim()].filter(Boolean).join(", ") : "";
  });
  return <form onSubmit={event => {
    event.preventDefault();
    if (!disabled && answers.every(Boolean)) onSend(answers);
  }}>
    {questions.map((q, i) => {
      const draft = drafts[i] ?? { options: [], custom: "", writing: false };
      const update = (changes: Partial<Draft>) => setDrafts({ ...drafts, [i]: { ...draft, ...changes } });
      const multiple = waiting && q.multiple;
      return <fieldset key={i} disabled={disabled}>
        <legend>{q.text}</legend>
        {q.options.length > 0 && <div className="options">
          {q.options.map((option, index) => <label key={index}>
            <input type={multiple ? "checkbox" : "radio"} name={`choice-${i}`}
              checked={draft.options.includes(index)} onChange={event => multiple
                ? update({ options: event.target.checked ? [...draft.options, index] : draft.options.filter(n => n !== index) })
                : update({ options: [index], custom: "", writing: false })} />
            {option}
          </label>)}
          {!waiting && <label>
            <input type="radio" name={`choice-${i}`} checked={draft.writing}
              onChange={() => update({ options: [], writing: true })} />{t("custom")}
          </label>}
        </div>}
        {(waiting || !q.options.length || draft.writing) && <input
          aria-label={t("customFor", { question: q.text })} placeholder={t("custom")} maxLength={32000}
          value={draft.custom} onChange={event => update({ custom: event.target.value, options: multiple ? draft.options : [] })} />}
      </fieldset>;
    })}
    <button disabled={disabled || !answers.every(Boolean)}>{t("sendAnswer")}</button>
  </form>;
}
