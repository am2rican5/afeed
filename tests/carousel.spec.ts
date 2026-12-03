import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { sandbox } from "./lab";

test("project links, slide controls, native history, comments and hidden tiles", async ({
  page,
}) => {
  const lab = await sandbox(),
    project = "/work/orchard";
  const shot = async (name: string) => {
    if (!process.env.AFEED_SCREENSHOTS) return;
    mkdirSync(process.env.AFEED_SCREENSHOTS, { recursive: true });
    await page.screenshot({
      path: `${process.env.AFEED_SCREENSHOTS}/${name}.png`,
    });
  };
  try {
    await lab.start();
    const hook = (event: string, x: object) =>
      lab.hook("claude", event, { cwd: project, ...x });
    hook("SessionStart", {});
    hook("UserPromptSubmit", {});
    hook("TaskCompleted", { task_subject: "색상 목록 정리" });
    hook("SubagentStop", { last_assistant_message: "새 팔레트 검토" });
    hook("TaskCompleted", { task_subject: "대비 기준 확인" });
    hook("Stop", {
      last_assistant_message:
        '```feed\n{"kind":"done","title":"봄 팔레트 완성","summary":"새 팔레트의 본문 대비를 확인했습니다.","questions":[]}\n```',
    });
    for (const [i, title] of [
      "서체 후보 비교",
      "모바일 여백 조정",
      "아이콘 검토",
      "미리 보기 준비",
    ].entries())
      hook("Stop", {
        session_id: "design-" + i,
        last_assistant_message: `\`\`\`feed\n${JSON.stringify({ kind: "done", title, summary: "디자인 검토", questions: [] })}\n\`\`\``,
      });
    hook("UserPromptSubmit", { session_id: "design-1" });
    await page.goto(lab.url);
    await page.locator("#post-1 header a").last().hover();
    await shot("feed-session-entry");
    await page.locator("#post-1 header a").last().click();
    const sessionUrl = lab.url + "/s/claude/" + encodeURIComponent("<session>");
    await expect(page).toHaveURL(sessionUrl);
    const projectLink = page.locator(".profile").getByRole("link", { name: "orchard" });
    await projectLink.scrollIntoViewIfNeeded();
    await shot("session-profile");
    await projectLink.click();
    await page.goBack();
    await expect(page).toHaveURL(sessionUrl);
    await projectLink.click();
    await expect(page).toHaveURL(lab.url + "/p/" + encodeURIComponent(project));
    const grid = page.getByRole("region", { name: "프로젝트 게시물" });
    await expect(grid.getByRole("link")).toHaveCount(6);
    await expect(grid.getByRole("img", { name: "여러 장" })).toHaveCount(1);
    await shot("project");
    const tile = grid.getByRole("link", { name: "№ 2 · 봄 팔레트 완성" });
    await tile.click();
    await expect(page).toHaveURL(lab.url + "/post/2");
    const carousel = page.getByRole("region", { name: "캐러셀" });
    await page.locator("article header a").last().click();
    await expect(page).toHaveURL(sessionUrl);
    await page.goBack();
    await expect(carousel.getByRole("heading")).toHaveText("새 팔레트 검토");
    await carousel.getByRole("button", { name: "다음 슬라이드" }).click();
    await expect(carousel.getByText("2/3")).toBeVisible();
    await shot("carousel");
    await carousel.press("ArrowRight");
    await expect(carousel.getByRole("heading")).toHaveText("봄 팔레트 완성");
    await carousel.press("ArrowLeft");
    const cdp = await page.context().newCDPSession(page);
    const box = (await carousel.boundingBox())!,
      x = box.x + 70,
      y = box.y + 150;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + 120, y }],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await cdp.detach();
    await expect(carousel.getByText("1/3")).toBeVisible();
    await page.getByRole("button", { name: "댓글로 이동" }).click();
    await page
      .getByRole("textbox", { name: "댓글" })
      .fill("다음 색상도 확인해 주세요.");
    await page.getByRole("button", { name: "게시", exact: true }).click();
    await expect(page.locator(".comments")).toContainText(
      "다음 색상도 확인해 주세요.",
    );
    await page.goBack();
    await expect(tile).toBeVisible();
    hook("UserPromptSubmit", { prompt: "터미널에서 계속" });
    await tile.click();
    await page
      .getByRole("button", { name: "확인 · 피드에서만 숨기기" })
      .click();
    await expect(page.getByText("숨긴 글입니다.")).toBeVisible();
    await page.getByRole("button", { name: "실행 취소" }).click();
    await expect(page.locator("#post-2")).toBeVisible();
    await page
      .getByRole("button", { name: "확인 · 피드에서만 숨기기" })
      .click();
    await expect(page.getByText("숨긴 글입니다.")).toBeVisible();
    await page.goBack();
    await expect(grid.getByRole("link")).toHaveCount(5);
    await expect(tile).toHaveCount(0);
    await page.setViewportSize({ width: 375, height: 760 });
    await page.reload();
    await expect(grid.getByRole("link").first()).toBeVisible();
    await shot("mobile-grid");
  } finally {
    await page.close();
    await lab.dispose();
  }
});
