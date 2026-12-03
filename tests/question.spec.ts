import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { sandbox } from "./lab";

const message = "```feed\n" + JSON.stringify({ kind: "question", title: "Plan a walk", summary: "Choose a route and time.", questions: [
  { id: "Q1", text: "Which trail?", options: ["Ridge", "River walk"] },
  { id: "Q2", text: "Which day?", options: ["Monday"] },
  { id: "time", text: "When?", options: [] },
] }) + "\n```";

test("choices and written answers arrive as one new turn; only unanswered requests badge the tab", async ({ page }) => {
  const lab = await sandbox({ language: "en" });
  try {
    await lab.start();
    await page.goto(lab.url);
    const icon = page.locator('#tab-icon');
    await expect(icon).toHaveAttribute("href", "/icon.svg");
    lab.hook("claude", "Stop", { last_assistant_message: message });
    const post = page.locator("#post-1");
    await expect(icon).toHaveAttribute("href", "/icon-waiting.svg");
    await post.getByRole("radio", { name: "Ridge" }).check();
    await post.getByRole("radio", { name: "River walk" }).check();
    await expect(post.getByRole("radio", { name: "Ridge" })).not.toBeChecked();
    await post.getByRole("group", { name: "Which day?" }).getByRole("radio", { name: "Write your own answer" }).check();
    await post.getByLabel("Your answer to Which day?").fill("Sunday");
    const send = post.getByRole("button", { name: "Send answer" });
    await expect(send).toBeDisabled();
    await post.getByLabel("Your answer to When?").fill("After lunch");
    await send.click();
    await expect(icon).toHaveAttribute("href", "/icon.svg");
    const session = "<session>", headers = {
      Authorization: `Bearer ${readFileSync(join(lab.dir, "token"), "utf8").trim()}`,
    };
    const claim = await page.request.post(lab.url + "/api/claim", { headers, data: { session } });
    const { id, text } = await claim.json();
    const body = 'My answers:\nQ1 "Which trail?" → River walk\nQ2 "Which day?" → Sunday\ntime "When?" → After lunch';
    expect(text.split("\n", 1)[0]).toMatch(/^\[afeed\] Re: post #1 "Plan a walk" \(\d\d:\d\d\)$/);
    expect(text.slice(text.indexOf("\n"))).toBe("\n> Choose a route and time.\n\n" + body);
    await page.request.post(lab.url + "/api/ack", { headers, data: { session, id, ok: true } });
    await expect(post.getByText("Queued", { exact: true })).toBeVisible();
    lab.hook("claude", "UserPromptSubmit", { prompt: text });
    await expect(post.getByText("Delivery confirmed")).toBeVisible();
    await page.reload();
    await expect(post.locator(".comments li")).toHaveCount(1);
    await expect(post.locator(".comments")).toContainText(body);
    const wait = lab.waitHook("codex", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "pwd" } });
    await expect(icon).toHaveAttribute("href", "/icon-waiting.svg");
    await page.getByRole("button", { name: "Deny" }).click();
    await wait;
    await expect(icon).toHaveAttribute("href", "/icon.svg");
  } finally { await page.close(); await lab.dispose(); }
});

test("headless and non-loopback viewers can read question options but cannot submit them", async ({ page }) => {
  const lab = await sandbox({ language: "en", host: "0.0.0.0" });
  try {
    await lab.start();
    const headers = { Authorization: `Bearer ${readFileSync(join(lab.dir, "token"), "utf8").trim()}` };
    const result = await page.request.post(lab.url + "/api/events", { headers, data: {
      id: crypto.randomUUID(), provider: "claude", session: "headless", project: lab.home, branch: "main",
      event: "Stop", text: message, tool: "", at: Date.now(), headless: true,
    } });
    expect(result.status()).toBe(204);
    lab.hook("claude", "Stop", { last_assistant_message: message });
    const ip = Object.values(networkInterfaces()).flat().find(i => i && !i.internal && i.family === "IPv4")?.address;
    if (!ip) throw Error("A non-loopback IPv4 interface is required");
    for (const [url, seq, status] of [[lab.url, 1, 409], [lab.url.replace("127.0.0.1", ip), 2, 403]] as const) {
      await page.goto(url);
      const post = page.locator(`#post-${seq}`);
      await expect(post.getByRole("radio", { name: "River walk" })).toBeDisabled();
      await expect(post.getByRole("button", { name: "Send answer" })).toBeDisabled();
      expect((await page.request.post(url + "/api/reply", { headers: { ...await lab.uiHeaders(), Origin: url },
        data: { seq, action: "answer", answers: ["Ridge", "Monday", "Noon"] } })).status()).toBe(status);
    }
    expect((await lab.feed()).posts.every(post => !post.replies.length)).toBe(true);
  } finally { await page.close(); await lab.dispose(); }
});
