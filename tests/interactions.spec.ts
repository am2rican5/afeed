import { expect, test } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { sandbox } from "./lab";

test("multi-question form, permission, comment, heart and explicit retry", async ({
  page,
}) => {
  const lab = await sandbox({ confirmMs: 500 });
  const shot = async (name: string) => {
    if (process.env.AFEED_SCREENSHOTS) {
      mkdirSync(process.env.AFEED_SCREENSHOTS, { recursive: true });
      await page.screenshot({
        path: `${process.env.AFEED_SCREENSHOTS}/${name}.png`,
      });
    }
  };
  try {
    await lab.start();
    lab.hook("claude", "Stop", { cwd: "/projects/orchard", session_id: "a" });
    await page.goto(lab.url);
    const first = page.locator("#post-1");
    await expect(
      first.getByRole("heading", { name: "Arithmetic" }),
    ).toBeVisible();
    await shot("feed-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await shot("feed-dark");
    await first.getByRole("button", { name: "확인, 계속 진행" }).click();
    await expect(first.getByText("확인 안 됨", { exact: true })).toBeVisible();
    await first.getByRole("button", { name: "다시 보내기" }).click();
    await expect(first.locator(".comments li")).toHaveCount(2);
    await page.emulateMedia({ colorScheme: "light" });
    lab.hook("claude", "Stop", { cwd: "/projects/studio", session_id: "b" });
    const second = page.locator("#post-2");
    await second.getByRole("button", { name: "댓글로 이동" }).click();
    await expect(second.getByRole("textbox", { name: "댓글" })).toBeFocused();
    await page.keyboard.type("Ship the next draft.");
    await second.getByRole("button", { name: "게시" }).click();
    await expect(second.locator(".comments")).toContainText(
      "Ship the next draft.",
    );
    await shot("comments");
    const fixture = JSON.parse(
      readFileSync("fixtures/claude/PreToolUse.json", "utf8"),
    );
    fixture.tool_input.questions.push({
      question: "Which shape?",
      options: [{ label: "Circle" }, { label: "Square" }],
      multiSelect: true,
    });
    const wait = lab.waitHook("claude", "PreToolUse", fixture);
    const ask = page.locator("#post-3");
    await ask.getByLabel("Teal", { exact: true }).check();
    await ask.getByLabel("Which shape? 직접 입력").fill("Triangle");
    await shot("question");
    await ask.getByRole("button", { name: "답변 보내기" }).click();
    expect(JSON.parse(await wait).hookSpecificOutput).toEqual({
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      updatedInput: {
        questions: fixture.tool_input.questions,
        answers: { "Which color?": "Teal", "Which shape?": "Triangle" },
      },
    });
    await expect(ask.locator(".comments")).toContainText("Which color?: Teal");
    await expect(ask.locator(".comments")).toContainText(
      "Which shape?: Triangle",
    );
    const perm = lab.waitHook("codex", "PermissionRequest", {
        tool_name: "Bash",
        tool_input: { command: "printf PROBE" },
      }),
      card = page.locator("#post-4");
    await card.getByRole("button", { name: "허용" }).scrollIntoViewIfNeeded();
    await shot("permission");
    await card.getByRole("button", { name: "허용" }).click();
    expect(JSON.parse(await perm).hookSpecificOutput).toEqual({
      hookEventName: "PermissionRequest",
      decision: { behavior: "allow" },
    });
  } finally {
    await page.close();
    await lab.dispose();
  }
});

test("session markup is displayed literally and acknowledged retries require user confirmation", async ({
  page,
}) => {
  const lab = await sandbox({ confirmMs: 1200 });
  try {
    await lab.start();
    const text = '<strong data-fixture="session">draft</strong>';
    lab.hook("claude", "Stop", {
      session_id: "markup",
      last_assistant_message: text,
    });
    await page.goto(lab.url);
    const post = page.locator("#post-1");
    await post.locator("summary").click();
    await expect(post.locator("pre")).toHaveText(text);
    await expect(post.locator("[data-fixture=session]")).toHaveCount(0);
    await post.getByRole("button", { name: "확인, 계속 진행" }).click();
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${readFileSync(join(lab.dir, "token"), "utf8").trim()}`,
    };
    const claimed = await fetch(lab.url + "/api/claim", {
      method: "POST",
      headers,
      body: JSON.stringify({ session: "markup" }),
    });
    expect(claimed.status).toBe(200);
    const { id } = await claimed.json();
    expect(
      (
        await fetch(lab.url + "/api/ack", {
          method: "POST",
          headers,
          body: JSON.stringify({ session: "markup", id, ok: true }),
        })
      ).status,
    ).toBe(204);
    await expect(
      post.getByText("제출됨 · 확인 안 됨", { exact: true }),
    ).toBeVisible();
    const retry = post.getByRole("button", { name: "다시 보내기" });
    for (const accept of [false, true]) {
      const handled = page.waitForEvent("dialog").then(async (d) => {
        const message = d.message();
        if (accept) await d.accept();
        else await d.dismiss();
        return message;
      });
      await retry.click();
      expect(await handled).toContain(
        "이미 세션에 들어갔을 수 있어 중복될 수 있습니다",
      );
      await expect(post.locator(".comments li")).toHaveCount(accept ? 2 : 1);
    }
  } finally {
    await page.close();
    await lab.dispose();
  }
});

test("comment on an older post delivers its mention and confirms the exact prompt", async ({ page }) => {
  const lab = await sandbox({ language: "en" });
  try {
    await lab.start();
    lab.hook("claude", "Stop");
    for (const turn of ["Newer turn", "Latest turn"]) {
      lab.hook("claude", "UserPromptSubmit", { prompt: turn });
      lab.hook("claude", "Stop", { last_assistant_message: turn });
    }
    await page.goto(lab.url + "/post/1");
    const post = page.locator("#post-1");
    await expect(post.getByText("Replying to post #1", { exact: true })).toBeVisible();
    const body = "Check that sum again.";
    await post.getByRole("textbox", { name: "Comment", exact: true }).fill(body);
    await post.locator(".compose button").click();
    const headers = { Authorization: `Bearer ${readFileSync(join(lab.dir, "token"), "utf8").trim()}` };
    const session = "<session>";
    const claim = await page.request.post(lab.url + "/api/claim", { headers, data: { session } });
    expect(claim.status()).toBe(200);
    const { id, text } = await claim.json();
    expect(text).toMatch(/^\[afeed\] Re: post #1 "Arithmetic" \(\d\d:\d\d\)\n> 2\+3 = 5\n\nCheck that sum again\.$/);
    await page.request.post(lab.url + "/api/ack", { headers, data: { session, id, ok: true } });
    lab.hook("claude", "UserPromptSubmit", { prompt: text });
    const comment = post.locator(".comments li");
    await expect(comment.getByText("Delivery confirmed")).toBeVisible();
    expect(await comment.innerText()).toContain(body);
    expect(await comment.innerText()).not.toContain("[afeed]");
    await comment.getByText("Full message").click();
    await expect(comment.locator("pre")).toHaveText(text, { useInnerText: true });
  } finally { await page.close(); await lab.dispose(); }
});
