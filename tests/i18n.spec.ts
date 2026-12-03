import { expect, test } from "@playwright/test";
import { sandbox } from "./lab";

// Separate browser contexts exercise SSE rather than shared browser storage.
test("auto follows each browser; an explicit preference updates open tabs and survives reload", async ({ browser }) => {
  const lab = await sandbox();
  const ja = await browser.newContext({ locale: "ja-JP" });
  const fr = await browser.newContext({ locale: "fr-FR" });
  try {
    await lab.start();
    const first = await ja.newPage(), other = await fr.newPage();
    await Promise.all([first.goto(lab.url), other.goto(lab.url)]);
    await expect(first.getByRole("heading", { level: 2, name: "セッションフィード" })).toBeVisible();
    await expect(other.getByRole("heading", { level: 2, name: "Session feed" })).toBeVisible();
    await first.getByRole("button", { name: "表示設定" }).click();
    await first.getByRole("combobox", { name: "言語" }).selectOption("es");
    for (const page of [first, other]) {
      await expect(page.getByRole("heading", { level: 2, name: "Actividad de sesiones" })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("lang", "es");
    }
    await first.reload();
    await first.getByRole("button", { name: "Ajustes de vista" }).click();
    const select = first.getByRole("combobox", { name: "Idioma" });
    await expect(select).toHaveValue("es");
    await select.selectOption("auto");
    await expect(first.getByRole("heading", { level: 2, name: "セッションフィード" })).toBeVisible();
    await expect(other.getByRole("heading", { level: 2, name: "Session feed" })).toBeVisible();
    expect((await lab.feed()).language).toBe("auto");
  } finally { await ja.close(); await fr.close(); await lab.dispose(); }
});

for (const [language, heading, title] of [
  ["en", "Session feed", "Task completed"],
  ["ko", "세션 피드", "작업 완료"],
  ["ja", "セッションフィード", "タスク完了"],
  ["zh", "会话动态", "任务已完成"],
  ["es", "Actividad de sesiones", "Tarea completada"],
] as const) {
  test(`feed in ${language}`, async ({ page }, info) => {
    const lab = await sandbox({ language });
    try {
      await lab.start();
      lab.hook("claude", "TaskCompleted", { cwd: "/projects/orchard", task_subject: "" });
      await page.goto(lab.url);
      await expect(page.getByRole("heading", { level: 2, name: heading })).toBeVisible();
      await expect(page.getByRole("heading", { name: title })).toBeVisible();
      await expect(page.locator(".connection")).toHaveClass(/online/);
      const path = info.outputPath(`feed-${language}.png`);
      await page.screenshot({ path });
      await info.attach(`feed-${language}`, { path, contentType: "image/png" });
    } finally { await page.close(); await lab.dispose(); }
  });
}
