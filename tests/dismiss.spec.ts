import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { sandbox } from "./lab";

test("dismiss syncs tabs; undo restores only its own post; settings restore after toast expires", async ({
  page,
  context,
}) => {
  const lab = await sandbox(),
    other = await context.newPage();
  try {
    await lab.start();
    for (const name of ["One", "Two", "Three"])
      lab.hook("claude", "Stop", {
        session_id: name,
        last_assistant_message: name,
      });
    await Promise.all([page.goto(lab.url), other.goto(lab.url)]);
    const hide = (n: number) =>
      page
        .locator("#post-" + n)
        .getByRole("button", { name: "확인 · 피드에서만 숨기기" })
        .click();
    await hide(1);
    await expect(other.locator("#post-1")).toHaveCount(0);
    await hide(2);
    const toast = page
      .getByRole("status")
      .filter({ hasText: "글을 숨겼습니다" });
    await expect(toast).toHaveCount(1);
    await expect(other.locator("#post-2")).toHaveCount(0);
    if (process.env.AFEED_SCREENSHOTS) {
      mkdirSync(process.env.AFEED_SCREENSHOTS, { recursive: true });
      await page.screenshot({
        path: process.env.AFEED_SCREENSHOTS + "/toast.png",
      });
    }
    await toast.getByRole("button", { name: "실행 취소" }).click();
    await expect(page.locator("article")).toHaveCount(2);
    await expect(page.locator("article").first()).toHaveAttribute(
      "id",
      "post-2",
    );
    await expect(other.locator("#post-1")).toHaveCount(0);
    await hide(2);
    await expect(toast).toBeVisible();
    await expect(toast).toHaveCount(0, { timeout: 7500 });
    await page.reload();
    await expect(page.locator("article")).toHaveCount(1);
    await page.getByRole("button", { name: "보기 설정" }).click();
    const list = page.locator(".hidden-posts li");
    await expect(list).toHaveCount(2);
    await list
      .filter({ hasText: "№ 1" })
      .getByRole("button", { name: "되돌리기" })
      .click();
    await expect(page.locator("article").first()).toHaveAttribute(
      "id",
      "post-1",
    );
    await expect(other.locator("#post-1")).toHaveCount(1);
    await expect(page.locator("#post-2")).toHaveCount(0);
    expect((await lab.feed()).posts.every((p) => !p.replies.length)).toBe(true);
  } finally {
    await other.close();
    await page.close();
    await lab.dispose();
  }
});
