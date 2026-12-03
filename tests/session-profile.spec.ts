import { expect, test } from "@playwright/test";
import { sandbox } from "./lab";

test("direct session timeline uses the global unread position without marking other sessions read", async ({ page }) => {
  const lab = await sandbox();
  try {
    await lab.start();
    lab.hook("claude", "SessionStart", { session_id: "orchard", session_title: "Harvest notebook" });
    const add = () => lab.hook("claude", "Stop", { session_id: "orchard" });
    add();
    lab.hook("codex", "Stop", { session_id: "orchard" });
    for (let i = 0; i < 4; i++) add();
    await fetch(lab.url + "/api/cursor", {
      method: "POST", headers: await lab.uiHeaders(), body: '{"seq":1}',
    });
    const url = lab.url + "/s/claude/orchard";
    await page.goto(url);
    await expect(page.getByText("연결됨")).toBeVisible();
    const cards = page.locator("article");
    await expect(cards).toHaveCount(5);
    await expect(page.locator(".profile h2")).toHaveText("Harvest notebook");
    await expect(cards.first().locator("header strong")).toContainText(" · Harvest notebook");
    await expect(page.locator("#post-3")).toBeInViewport();
    expect((await page.locator("#post-3").boundingBox())!.y).toBeLessThan(85);
    lab.hook("codex", "Stop", { session_id: "orchard" });
    add(); add();
    await page.getByRole("button", { name: "새 글 2개 ↓" }).click();
    add();
    await expect(cards).toHaveCount(8);
    await expect.poll(() => page.evaluate(() => Math.round(document.documentElement.scrollHeight - innerHeight - scrollY))).toBe(0);
    await expect(page.getByRole("button", { name: /새 글/ })).toHaveCount(0);
    const latest = page.locator("#post-10");
    await latest.getByRole("button", { name: "댓글로 이동" }).click();
    await latest.getByRole("textbox", { name: "댓글" }).fill("다음 시안을 보여 주세요.");
    await latest.getByRole("button", { name: "게시", exact: true }).click();
    await expect(latest.locator(".comments")).toContainText("다음 시안을 보여 주세요.");
    const older = page.locator("#post-3");
    await older.getByRole("button", { name: "확인 · 피드에서만 숨기기" }).click();
    await expect(older).toHaveCount(0);
    await page.getByRole("button", { name: "실행 취소" }).click();
    await expect(older).toHaveCount(1);
    expect((await lab.feed()).cursor).toBe(1);
    await fetch(lab.url + "/api/cursor", {
      method: "POST", headers: await lab.uiHeaders(), body: '{"seq":10}',
    });
    await page.reload();
    await expect(cards).toHaveCount(8);
    await expect.poll(() => page.evaluate(() => Math.round(document.documentElement.scrollHeight - innerHeight - scrollY))).toBe(0);
  } finally {
    await page.close();
    await lab.dispose();
  }
});

test("an empty session story opens its profile and unknown sessions link back to the feed", async ({ page }) => {
  const lab = await sandbox();
  try {
    await lab.start();
    lab.hook("codex", "SessionStart", { session_id: "empty", cwd: "/work/orchard" });
    await page.goto(lab.url);
    const story = page.getByRole("region", { name: "스토리" }).getByRole("link", { name: /orchard/ });
    await expect(story.locator("strong")).toHaveText("kind-fir");
    await story.click();
    await expect(page).toHaveURL(lab.url + "/s/codex/empty");
    await expect(page.getByRole("heading", { name: "kind-fir" })).toBeVisible();
    await expect(page.getByText("아직 글이 없습니다.")).toBeVisible();
    await page.getByRole("link", { name: "피드로 돌아가기" }).click();
    await expect(page).toHaveURL(lab.url + "/");
    await page.goto(lab.url + "/s/claude/empty");
    await expect(page.getByRole("heading", { name: "찾을 수 없습니다." })).toBeVisible();
    await expect(page.getByRole("link", { name: "피드로 돌아가기" })).toHaveAttribute("href", "/");
  } finally {
    await page.close();
    await lab.dispose();
  }
});
