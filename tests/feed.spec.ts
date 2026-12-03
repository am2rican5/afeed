import { test, expect } from "@playwright/test";
import { sandbox } from "./lab";

test("seq order, initial unread position, unread counter and bottom following", async ({
  page,
}) => {
  const lab = await sandbox();
  try {
    await lab.start();
    lab.hook("claude", "TaskCompleted");
    for (let seq = 2; seq <= 8; seq++) {
      if (seq === 4) lab.hook("claude", "SubagentStop");
      lab.hook("claude", "Stop");
    }
    await fetch(lab.url + "/api/cursor", {
      method: "POST",
      headers: await lab.uiHeaders(),
      body: '{"seq":3}',
    });
    await page.goto(lab.url);
    await expect(page.getByText("연결됨")).toBeVisible();
    const posts = page.locator("article");
    expect(
      await posts.evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-seq")),
      ),
    ).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    const unread = await page.locator("#post-4").boundingBox();
    await expect(page.locator("#post-4 .count")).toHaveText("1/2");
    expect(unread!.y).toBeGreaterThanOrEqual(55);
    expect(unread!.y).toBeLessThan(85);
    lab.hook("codex", "SubagentStop");
    await expect(
      page.getByRole("button", { name: "새 글 1개 ↓" }),
    ).toBeVisible();
    lab.hook("codex", "SubagentStop");
    lab.hook("codex", "Stop");
    await page.getByRole("button", { name: "새 글 2개 ↓" }).click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          Math.round(
            document.documentElement.scrollHeight - innerHeight - scrollY,
          ),
        ),
      )
      .toBe(0);
    lab.hook("claude", "Stop");
    await expect(posts).toHaveCount(11);
    await expect
      .poll(() =>
        page.evaluate(() =>
          Math.round(
            document.documentElement.scrollHeight - innerHeight - scrollY,
          ),
        ),
      )
      .toBe(0);
    await expect(page.getByRole("button", { name: /새 글/ })).toHaveCount(0);
  } finally {
    await page.close();
    await lab.dispose();
  }
});

test("language changes affect future generated titles and agent rule fallbacks", async ({ page }) => {
  const lab = await sandbox();
  try {
    await lab.start();
    await page.goto(lab.url);
    await page.getByRole("button", { name: "보기 설정" }).click();
    const languageSelect = page.getByRole("combobox", { name: /언어|Language/ });
    for (const [language, title] of [["ko", "턴 기록"], ["en", "Turn record"]]) {
      await languageSelect.selectOption(language);
      await expect(languageSelect).toHaveValue(language);
      lab.hook("claude", "Stop", { last_assistant_message: "Original" });
      await expect(page.locator("article").last().getByRole("heading", { name: title })).toBeVisible();
      for (const provider of ["claude", "codex"] as const) {
        const start = JSON.parse(lab.hook(provider, "SessionStart").stdout);
        expect(start.hookSpecificOutput.additionalContext).toContain(`use ${language}.`);
      }
    }
    await page.reload();
    await page.getByRole("button", { name: "View settings" }).click();
    await expect(page.getByRole("combobox", { name: "Language" })).toHaveValue("en");
  } finally {
    await page.close();
    await lab.dispose();
  }
});
