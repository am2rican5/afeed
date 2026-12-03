import type { Provider } from "./event";

export type Route =
  | { page: "feed" }
  | { page: "project"; project: string }
  | { page: "session"; provider: Provider; session: string }
  | { page: "post"; seq: number };

export function route(path: string): Route | undefined {
  if (path === "/") return { page: "feed" };
  const session = /^\/s\/(claude|codex)\/([^/]+)$/.exec(path);
  if (session) {
    try {
      return { page: "session", provider: session[1] === "claude" ? "claude" : "codex", session: decodeURIComponent(session[2]) };
    } catch {
      return;
    }
  }
  const match = /^\/(p|post)\/([^/]+)$/.exec(path);
  if (!match) return;
  if (match[1] === "post") {
    const seq = Number(match[2]);
    if (/^[1-9]\d*$/.test(match[2]) && Number.isSafeInteger(seq))
      return { page: "post", seq };
    return;
  }
  try {
    return { page: "project", project: decodeURIComponent(match[2]) };
  } catch {
    return;
  }
}

export const projectPath = (project: string) =>
  `/p/${encodeURIComponent(project)}`;

export const sessionPath = (s: { provider: Provider; session: string }) =>
  `/s/${s.provider}/${encodeURIComponent(s.session)}`;

export function matchesScope(view: Route, item: { project: string; provider: Provider; session: string }) {
  if (view.page === "project") return item.project === view.project;
  if (view.page === "session") return item.provider === view.provider && item.session === view.session;
  return true;
}
