import { translator } from "./i18n";
import type { Language } from "./language";

export type CandidateSource = {
  id: string;
  title: string;
  description: string;
  preview: string;
};
export const previewCount = 12;
export const deckBytes = 50 * 1024 * 1024;
export type Preview =
  | { file: string }
  | { pending: true }
  | { error: "path" | "outside" | "count" | "total" | "timeout" | "type" | "size" | "missing" | "unverified" };
export type Candidate = Omit<CandidateSource, "preview"> & { preview: Preview };
export type Decision = { vote: "accept" | "reject" | "revise"; note: string };
export type Deck = {
  candidates: Candidate[];
  pick?: 1;
  decisions: Decision[];
  revision: number;
  canUndo: boolean;
};
export const mediaName =
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(?:png|jpe?g|gif|webp|svg|html)$/;
export function declarations(value: unknown): CandidateSource[] | undefined {
  if (!Array.isArray(value) || value.length < 2) return;
  const ids = new Set<string>();
  const result: CandidateSource[] = [];
  for (const c of value) {
    if (
      !c ||
      !(typeof c.id === "string" || Number.isSafeInteger(c.id)) ||
      ![String(c.id), c.title, c.description, c.preview].every(
        (v) => typeof v === "string" && v.trim(),
      )
    )
      return;
    const id = String(c.id).trim();
    if (ids.has(id)) return;
    ids.add(id);
    result.push({
      id,
      title: c.title,
      description: c.description,
      preview: c.preview,
    });
  }
  return result;
}
export function validDecisions(d: Deck, values: unknown): values is Decision[] {
  return (
    Array.isArray(values) &&
    values.length <= d.candidates.length &&
    values.every(
      (v) =>
        v &&
        ["accept", "reject", "revise"].includes(v.vote) &&
        typeof v.note === "string" &&
        (v.vote !== "revise" || v.note.trim()),
    ) &&
    (d.pick !== 1 || values.filter((v) => v.vote === "accept").length <= 1)
  );
}
export function deckMessage(d: Deck, language: Language) {
  const t = translator(language);
  const groupsKeys = ["adoptedGroup", "rejectedGroup", "reviseGroup"] as const;
  const groups: string[][] = [[], [], []];
  d.decisions.forEach(({ vote, note }, i) => {
    const c = d.candidates[i],
      name = `${c.id} ${c.title}`;
    if (vote !== "revise") groups[vote === "accept" ? 0 : 1].push(name);
    if (note.trim()) groups[2].push(`${name} → ${JSON.stringify(note.trim())}`);
  });
  return groups
    .flatMap((g, i) => g.length ? [t(groupsKeys[i], { items: g.join(", ") })] : [])
    .join(" / ");
}
