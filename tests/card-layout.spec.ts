import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandbox } from "./lab";

for (const colorScheme of ["light", "dark"] as const) test(`printed subjects and snapshot priority in ${colorScheme}`, async ({ page }) => {
  const lab = await sandbox({ language: "en" }), cwd = join(lab.home, "orchard");
  try {
    mkdirSync(cwd);
    execFileSync("git", ["init", "-q"], { cwd });
    writeFileSync(join(cwd, "trail"), "North\n");
    execFileSync("git", ["add", "trail"], { cwd });
    writeFileSync(join(cwd, "trail"), "Ridge\nRiver\n");
    writeFileSync(join(cwd, "map.html"), "<h1>Trail map</h1>");
    await lab.start();
    const headers = { Authorization: `Bearer ${readFileSync(join(lab.dir, "token"), "utf8").trim()}` }, at = Date.now();
    const emit = async (event: string, session: string, text: string, time = at) => {
      const res = await page.request.post(lab.url + "/api/events", { headers, data: { provider: "claude", session, sessionTitle: "Trail survey", event, at: time, id: crypto.randomUUID(), project: "/work/orchard", branch: "main", cwd, headless: false, tool: "", text } });
      expect(res.status()).toBe(204);
    };
    const block = (kind: string, title: string, extra: object = {}) => "```feed\n" + JSON.stringify({ kind, title, summary: "Survey of the north ridge.", questions: [], ...extra }) + "\n```";
    await emit("Stop", "trail", block("question", "Choose a route", { questions: [{ id: "route", text: "Which trail should we mark?", options: ["North ridge", "River walk"] }] }));
    await emit("StopFailure", "index", "Trail index unavailable\nMissing coordinate on line 12");
    await emit("UserPromptSubmit", "canopy", "Update the trail map", at - 83000);
    await emit("Stop", "canopy", block("done", "Trail map updated"));
    await emit("TaskCompleted", "path", "North ridge surveyed");
    await emit("Stop", "map", block("done", "Map proof", { artifact: "map.html" }));
    await page.emulateMedia({ colorScheme });
    await page.goto(lab.url);
    const card = (id: number) => page.locator(`#post-${id} .card`);
    await expect(card(1).getByRole("heading")).toHaveText("Which trail should we mark?");
    await expect(card(1).getByRole("listitem")).toHaveText(["North ridge", "River walk"]);
    await expect(card(2).locator(".error-line")).toHaveText("Trail index unavailable");
    expect(await card(2).evaluate(el => getComputedStyle(el, "::before").backgroundImage)).toContain("repeating-linear-gradient");
    await expect(card(3).locator("dd")).toHaveText(["1", "+2", "−1", "1:23"]);
    await expect(card(4).getByRole("heading")).toHaveText("North ridge surveyed");
    await expect(card(4).locator("svg.plate")).toBeVisible();
    await expect(card(5).frameLocator("iframe").getByRole("heading")).toHaveText("Trail map");
    await expect(card(5).locator(".plate")).toHaveCount(0);
    await expect(card(5).locator(".completion-check")).toBeVisible();
    for (const id of [1, 2, 3, 4]) {
      await expect(card(id).locator(".plate")).toBeVisible();
      if (process.env.AFEED_CARD_SHOTS) {
        mkdirSync(process.env.AFEED_CARD_SHOTS, { recursive: true });
        await card(id).screenshot({ path: join(process.env.AFEED_CARD_SHOTS, `${colorScheme}-${id}.png`) });
      }
    }
  } finally { await page.close(); await lab.dispose(); }
});
