import { test, expect } from "@playwright/test";
import { sandbox } from "./lab";

test("project and session dismissal respect the visible scope, preserve waiting cards, and undo the group", async ({ page, browser }) => {
  const lab = await sandbox({ language: "en" });
  const project = "/work/orchard", projectUrl = lab.url + "/p/" + encodeURIComponent(project);
  try {
    await lab.start();
    for (const [session, cwd, kind, title] of [
      ["grove", project, "done", "Graft chart"], ["grove", project, "progress", "Map the path"],
      ["blossom", project, "question", "Which variety?"], ["elsewhere", "/work/tide", "done", "Tidal charts"],
    ]) lab.hook("claude", "Stop", { session_id: session, cwd,
      last_assistant_message: "```feed\n" + JSON.stringify({ kind, title, summary: title, questions: [] }) + "\n```" });
    await page.goto(lab.url);
    const face = /orchard · Claude · grove/;
    await expect(page.locator(".stories").getByRole("img", { name: face })).toBeVisible();
    await expect(page.locator("#post-1 header").getByRole("img", { name: face })).toBeVisible();
    await page.goto(projectUrl);
    await expect(page.locator(".profile").getByRole("img", { name: /orchard/ })).toHaveCSS("width", "96px");
    const grid = page.locator(".project-grid"), tiles = grid.getByRole("link");
    await expect(tiles).toHaveCount(3);
    const first = grid.getByRole("link", { name: /Graft chart/ });
    const button = grid.getByRole("button", { name: /Graft chart/ });
    await expect(button).toHaveCSS("opacity", "0");
    await first.hover();
    await expect(button).toHaveCSS("opacity", "1");
    await page.mouse.move(0, 0);
    await first.focus();
    await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS("opacity", "1");
    await button.press("Enter");
    await expect(tiles).toHaveCount(2);
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await undo.click();
    await expect(tiles).toHaveCount(3);
    await page.getByRole("button", { name: "Dismiss all" }).click();
    await expect(tiles).toHaveCount(1);
    await expect(tiles).toHaveAccessibleName(/Which variety/);
    await expect(grid.getByRole("button")).toHaveCount(0);
    await expect(page.getByRole("status")).toContainText("2 posts hidden");
    await undo.click();
    await expect(tiles).toHaveCount(3);
    await page.goto(lab.url + "/s/claude/grove");
    await expect(page.locator(".profile").getByRole("img", { name: face })).toBeVisible();
    await page.getByRole("button", { name: "Dismiss all" }).click();
    await expect(page.locator("article")).toHaveCount(0);
    expect((await lab.feed()).posts.filter(p => p.dismissed_at !== null).map(p => p.seq)).toEqual([1, 2]);
    await undo.click();
    await expect(page.locator("article")).toHaveCount(2);
    const touch = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    try {
      const mobile = await touch.newPage();
      await mobile.goto(projectUrl);
      await mobile.getByRole("button", { name: /Dismiss · Graft chart/ }).tap();
      await expect(mobile.locator(".tile")).toHaveCount(2);
      await mobile.getByRole("button", { name: "Undo", exact: true }).tap();
      await expect(mobile.locator(".tile")).toHaveCount(3);
    } finally { await touch.close(); }
  } finally { await page.close(); await lab.dispose(); }
});
