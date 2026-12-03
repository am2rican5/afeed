import { test, expect } from "bun:test";
import { sandbox } from "./lab";
import { preferredLanguage } from "../src/settings";

test("server auto language tries all Apple preferences, then LANG, then English", () => {
  expect(preferredLanguage('(\n "fr-CA",\n "ko-KR"\n)', "en_US.UTF-8")).toBe("ko");
  expect(preferredLanguage('("fr-CA")', "ja_JP.UTF-8")).toBe("ja");
  expect(preferredLanguage("()", "C.UTF-8")).toBe("en");
});

test("real hooks identify sessions by provider, project stories and ordered turn cards", async () => {
  const lab = await sandbox();
  try {
    await lab.start();
    for (const provider of ["claude", "codex"] as const) {
      expect(
        JSON.parse(lab.hook(provider, "SessionStart").stdout).hookSpecificOutput
          .additionalContext,
      ).toContain("```feed");
      expect(lab.hook(provider, "UserPromptSubmit").stdout).toBe("");
      expect(
        (await lab.feed()).sessions.find((s) => s.provider === provider)?.state,
      ).toBe("working");
      if (provider === "claude") {
        lab.hook(provider, "PostToolUse");
        expect((await lab.feed()).sessions[0].tool).toBe("AskUserQuestion");
      }
      expect(lab.hook(provider, "Stop").stdout).toBe("");
      expect(
        (await lab.feed()).sessions.find((s) => s.provider === provider)?.state,
      ).toBe("done");
      lab.hook(provider, "SessionEnd");
      expect(
        (await lab.feed()).sessions.find((s) => s.provider === provider)?.state,
      ).toBe("ended");
    }
    const f = await lab.feed();
    expect(f.sessions).toHaveLength(2);
    expect(f.posts.map((p) => [p.seq, p.title, p.summary])).toEqual([
      [1, "Arithmetic", "2+3 = 5"],
      [2, "PROBE: Addition", "3 + 4 = 7."],
    ]);
    lab.hook("claude", "Stop", {
      last_assistant_message:
        'Choose.\n```feed\n{"kind":"question","title":"Color","summary":"Pick one","questions":[{"id":"a","text":"Which?","options":["Blue"]}]}\n```',
    });
    expect((await lab.feed()).posts.at(-1)?.questions[0].options).toEqual([
      "Blue",
    ]);
    expect((await lab.feed()).sessions[0].state).toBe("question");
    for (const text of ["plain ".repeat(85), "invalid\n```feed\n{\n```"]) {
      lab.hook("claude", "Stop", { last_assistant_message: text });
      expect((await lab.feed()).posts.at(-1)).toMatchObject({
        kind: "done",
        summary: text.slice(0, 180),
        text,
      });
    }
    lab.run(
      ["hook", "claude", "StopFailure"],
      JSON.stringify({
        hook_event_name: "StopFailure",
        session_id: "<session>",
        error_details: "timeout",
      }),
    );
    expect((await lab.feed()).posts.at(-1)).toMatchObject({
      kind: "error",
      summary: "timeout",
    });
  } finally {
    await lab.dispose();
  }
});
