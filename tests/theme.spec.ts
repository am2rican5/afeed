import { expect, test } from "@playwright/test";
import { sandbox } from "./lab";

test("explicit themes sync across contexts, paint before JavaScript, and return to each system scheme", async ({ browser }) => {
  const lab = await sandbox({ language: "en" });
  const a = await browser.newContext({ colorScheme: "dark" });
  const b = await browser.newContext({ colorScheme: "light" });
  const first = await a.newPage(), other = await b.newPage();
  const dark = "rgb(22, 23, 22)", light = "rgb(255, 255, 255)";
  const select = first.getByRole("combobox", { name: "Theme" });
  try {
    await lab.start();
    await Promise.all([first.goto(lab.url), other.goto(lab.url + "/?swipe")]);
    await expect(other.locator(".connection")).toHaveText("Connected");
    await first.getByRole("button", { name: "View settings" }).click();
    await expect(select).toHaveValue("system");
    await expect(first.locator("html")).toHaveCSS("background-color", dark);
    await expect(other.locator("html")).toHaveCSS("background-color", light);
    for (const [theme, background] of [["light", light], ["dark", dark]]) {
      await select.selectOption(theme);
      for (const page of [first, other]) {
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expect(page.locator("html")).toHaveCSS("background-color", background);
      }
      const cold = await browser.newContext({ javaScriptEnabled: false, colorScheme: theme === "dark" ? "light" : "dark" });
      try {
        const page = await cold.newPage();
        await page.goto(lab.url + "/post/1");
        await expect(page.locator("html")).toHaveCSS("background-color", background);
      } finally { await cold.close(); }
      await first.reload();
      await first.getByRole("button", { name: "View settings" }).click();
      await expect(select).toHaveValue(theme);
    }
    await select.selectOption("system");
    await expect(other.locator("html")).toHaveCSS("background-color", light);
    await expect(first.locator("html")).toHaveCSS("background-color", dark);
    await first.emulateMedia({ colorScheme: "light" });
    await expect(first.locator("html")).toHaveCSS("background-color", light);
  } finally { await a.close(); await b.close(); await lab.dispose(); }
});
