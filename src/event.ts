import { dictionaries } from "./i18n";
import type { Language, Preference } from "./language";
import { declarations, type CandidateSource, type Deck, type Preview } from "./deck";
import type { DiffStat } from "./diff-stat";

export const events = {
  claude: [
    "SessionStart",
    "UserPromptSubmit",
    "PostToolUse",
    "PreToolUse",
    "PermissionRequest",
    "TaskCompleted",
    "SubagentStop",
    "Stop",
    "StopFailure",
    "SessionEnd",
  ],
  codex: [
    "SessionStart",
    "UserPromptSubmit",
    "Stop",
    "SessionEnd",
    "PermissionRequest",
    "SubagentStop",
  ],
} as const;
export type Provider = keyof typeof events;
export type EventName = (typeof events.claude)[number];
export type State =
  | "idle"
  | "working"
  | "question"
  | "done"
  | "error"
  | "ended";
export interface Envelope {
  id: string;
  at: number;
  provider: Provider;
  event: EventName;
  session: string;
  sessionTitle?: string;
  project: string;
  branch: string;
  headless: boolean;
  text: string;
  tool: string;
  questions?: Question[];
  cwd?: string;
}
export type Question = {
  id: string;
  text: string;
  options: string[];
  multiple?: boolean;
};
export type ReplyState =
  | "pending"
  | "queued"
  | "confirmed"
  | "unknown"
  | "submitted_unknown"
  | "cancelled"
  | "decision"
  | "terminal";
export type Reply = { id: number; text: string; message?: string | null; status: ReplyState; duplicateRisk?: number };
export type Interaction = {
  mode: "free" | "ask" | "permission";
  state: "open" | "answered" | "terminal" | "expired" | "closed";
  deadline: number;
};
export type Card = {
  kind: "question" | "permission" | "progress" | "done" | "error" | "candidates";
  title: string;
  summary: string;
  questions: Question[];
};
export type ParsedCard = Card & { sources?: CandidateSource[]; pick?: 1; artifact?: string };
export type Slide = Pick<Card, "kind" | "title" | "summary">;
export type Session = Pick<
  Envelope,
  "provider" | "session" | "project" | "branch" | "at" | "tool"
> & { state: State; headless: number; started_at: number | null; sessionTitle?: string | null };
export type Post = Card &
  Pick<
    Session,
    "provider" | "session" | "project" | "branch" | "headless" | "at"
  > & {
    seq: number;
    text: string;
    deck?: Deck;
    attachment?: Preview;
    stats?: DiffStat;
    slides: Slide[];
    dismissed_at: number | null;
    interaction: Interaction;
    replies: Reply[];
  };
export function canDismiss(p: Post) {
  if (p.deck) return p.replies.length > 0;
  if (p.replies.some((r) => r.status === "pending" || r.status === "queued"))
    return false;
  return !(
    (p.kind === "question" || p.kind === "permission") &&
    p.interaction.state === "open" &&
    !p.headless &&
    !p.replies.length
  );
}
export type Feed = {
  posts: Post[];
  sessions: Session[];
  cursor: number;
  language: Preference;
  csrf: string;
};
export function supported(p: unknown, e: unknown): p is Provider {
  return (
    (p === "claude" || p === "codex") &&
    (events[p] as readonly unknown[]).includes(e)
  );
}
function record(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null;
}
export function isEnvelope(x: unknown): x is Envelope {
  return (
    record(x) &&
    supported(x.provider, x.event) &&
    typeof x.id === "string" &&
    /^[\da-f-]{36}$/i.test(x.id) &&
    typeof x.at === "number" &&
    Number.isSafeInteger(x.at) &&
    x.at > 0 &&
    typeof x.session === "string" &&
    x.session.length > 0 &&
    (x.sessionTitle === undefined || (typeof x.sessionTitle === "string" && x.sessionTitle.length <= 120)) &&
    ["project", "branch", "text", "tool"].every(
      (k) => typeof x[k] === "string",
    ) &&
    (x.cwd === undefined || typeof x.cwd === "string") &&
    (x.questions === undefined ||
      (Array.isArray(x.questions) &&
        x.questions.every(
          (q) =>
            record(q) &&
            typeof q.text === "string" &&
            typeof q.id === "string" &&
            Array.isArray(q.options) &&
            q.options.every((o: unknown) => typeof o === "string"),
        ))) &&
    typeof x.headless === "boolean"
  );
}
export const rule = (language: string) =>
  'Finish each turn with a final fenced ```feed block of JSON: {"kind":"done|question|progress","title":"short title","summary":"brief summary","questions":[{"id":"q1","text":"question","options":["choice"]}]}. Choose one kind; use question only if waiting for an answer. Use [] if there are no questions or no options. ' +
  'If the turn produced an image, SVG or standalone HTML file, you may include its existing workspace path as "artifact". Do not create artwork for the feed. ' +
  `Write the title, summary, question text and options in the language of the user's latest message in this session. If the user has not spoken yet, use ${language}. Keep JSON keys and kind values unchanged.\n` +
  'When offering two or more alternatives for the user to choose, use kind "candidates" and candidates:[{id,title,description,preview}] in that same language. Create preview files inside the session workspace (git toplevel, otherwise cwd); use a cwd-relative or absolute path to a single image or standalone HTML file. Set pick:1 only for a single choice. End the turn; for requested revisions, present the revised work as a new deck.';
export function card(text: string, failed: boolean, language: Language): ParsedCard {
  if (!failed) {
    const block = /(?:^|\n)```feed[^\S\r\n]*\r?\n([^]*?)\r?\n```\s*$/.exec(
      text.slice(
        text.lastIndexOf("\n```feed") >= 0 ? text.lastIndexOf("\n```feed") : 0,
      ),
    );
    if (block)
      try {
        const x = JSON.parse(block[1]);
        const artifact = typeof x?.artifact === "string" && x.artifact.trim() ? x.artifact : undefined;
        if (x?.kind === "candidates" && typeof x.title === "string" && x.title.trim() && typeof x.summary === "string") {
          const sources = declarations(x.candidates);
          if (sources && (x.pick === undefined || x.pick === 1))
            return { kind: "candidates", title: x.title, summary: x.summary, questions: [], sources, pick: x.pick, ...(artifact && { artifact }) };
        }
        if (
          x &&
          ["done", "progress", "question"].includes(x.kind) &&
          typeof x.title === "string" &&
          x.title.trim() &&
          typeof x.summary === "string" &&
          Array.isArray(x.questions) &&
          x.questions.every(
            (q: unknown) =>
              record(q) &&
              typeof q.id === "string" &&
              typeof q.text === "string" &&
              Array.isArray(q.options) &&
              q.options.every((v: unknown) => typeof v === "string"),
          )
        ) {
          return {
            kind: x.kind,
            title: x.title,
            summary: x.summary,
            questions: x.questions,
            ...(artifact && { artifact }),
          };
        }
      } catch {
        /* Preserve malformed blocks in the original message. */
      }
  }
  return {
    kind: failed ? "error" : "done",
    title: dictionaries[language][failed ? "turnError" : "turn"],
    summary: text.slice(0, 180),
    questions: [],
  };
}
