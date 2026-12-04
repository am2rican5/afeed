import { expect, test } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandbox } from "./lab";
import { createServer } from "node:http";
import { once } from "node:events";

test("drag, touch, revise, undo, replace and edit a persistent deck before sending", async ({
  page,
  context,
}) => {
  const lab = await sandbox();
  const shot = async (name: string) => {
    const dir = process.env.AFEED_SCREENSHOTS;
    if (dir) {
      mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: join(dir, name + ".png") });
    }
  };
  try {
    await lab.start();
    const titles = ["나선", "교차", "궤도"];
    const paths = [
      '<path d="M34 86 Q10 14 78 29 T65 113 Q17 117 38 58 T89 61"/>',
      '<path d="M19 94 66 24 110 94 M19 58H112"/>',
      '<ellipse cx="64" cy="65" rx="47" ry="22" transform="rotate(-35 64 65)"/><circle cx="64" cy="65" r="16"/>',
    ];
    const candidates = titles.map((title, i) => {
      const preview = `mark-${i}.svg`;
      writeFileSync(
        join(lab.home, preview),
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#eee8d7"/><g fill="none" stroke="#283b35" stroke-width="7" stroke-linecap="round">${paths[i]}</g></svg>`,
      );
      return {
        id: i + 1,
        title,
        description: "흐름과 움직임을 그린 심벌 시안",
        preview,
      };
    });
    lab.hook("claude", "Stop", {
      last_assistant_message:
        "```feed\n" +
        JSON.stringify({
          kind: "candidates",
          title: "로고 방향 고르기",
          summary: "세 심벌 중 다음 작업에 쓸 방향을 골라 주세요.",
          pick: 1,
          candidates,
        }) +
        "\n```",
    });
    await page.goto(lab.url);
    await expect(page.getByText("후보 3개")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "확인 · 피드에서만 숨기기" }),
    ).toHaveCount(0);
    await shot("feed");
    await page.getByText("스와이프로 보기").click();
    await expect(page.getByText("후보 1 / 3")).toBeVisible();
    await expect(page.locator(".swipe-view header").getByRole("img", { name: /Claude · <session>/ })).toBeVisible();
    await expect(page.locator(".swipe-view header strong")).toContainText(" · plum-bee");
    await shot("deck");
    const box = (await page.locator(".swipe-card").boundingBox())!,
      x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 110, y, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByText("후보 2 / 3")).toBeVisible();
    const other = await context.newPage();
    await other.goto(page.url());
    await expect(other.getByText("후보 2 / 3")).toBeVisible();
    await page.reload();
    await expect(page.getByText("후보 2 / 3")).toBeVisible();
    const accept = page.getByRole("button", { name: "채택 →" });
    function answerReplacement(answer: "accept" | "dismiss") {
      return page.waitForEvent("dialog").then(async (dialog) => {
        await dialog[answer]();
        expect(dialog.message()).toContain("나선 대신 교차");
      });
    }
    // The card can paint before the window's keydown effect runs after reload.
    await Promise.all([
      answerReplacement("dismiss"),
      accept.click(),
    ]);
    await expect(page.getByText("후보 2 / 3")).toBeVisible();
    // This drag still belongs to card 2 when the other tab advances to card 3.
    await other.mouse.move(x, y);
    await other.mouse.down();
    await Promise.all([answerReplacement("accept"), page.keyboard.press("ArrowRight")]);
    await expect(other.getByText("후보 3 / 3")).toBeVisible();
    await other.mouse.move(x - 110, y);
    await other.mouse.up();
    // The other tab can receive the draft update before this tab finishes saving.
    const undo = page.getByRole("button", { name: "직전 되돌리기" });
    await expect(page.getByText("후보 3 / 3")).toBeVisible();
    await expect(undo).toBeEnabled();
    await page.keyboard.press("Backspace");
    await expect(page.getByText("후보 2 / 3")).toBeVisible();
    await expect(accept).toBeEnabled();
    await other.close();
    const cdp = await context.newCDPSession(page);
    async function touch(dx: number, dy: number) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x + dx, y: y + dy }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
    }
    await touch(0, -100);
    await page.getByLabel("수정 요청").fill("선을 조금 더 굵게");
    await shot("revise");
    await page.getByRole("button", { name: "수정 저장" }).click();
    await expect(page.getByText("후보 3 / 3")).toBeVisible();
    await expect(accept).toBeEnabled();
    await touch(-100, 0);
    await cdp.detach();
    await expect(
      page.getByRole("heading", { name: "결정 요약" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "교차 결정 고치기" }).click();
    await Promise.all([answerReplacement("accept"), page.keyboard.press("ArrowRight")]);
    await expect(page.locator(".decision-list li").nth(1)).toContainText(
      "채택 · 선을 조금 더 굵게",
    );
    await shot("summary");
    expect((await lab.feed()).posts[0].replies).toEqual([]);
    await page.getByRole("button", { name: "결정 보내기" }).click();
    await expect(page.getByText("결정함", { exact: true })).toBeVisible();
    await shot("decided");
    await page
      .getByRole("button", { name: "확인 · 피드에서만 숨기기" })
      .click();
    await expect(
      page.getByText("글을 숨겼습니다", { exact: false }),
    ).toBeVisible();
  } finally {
    await page.close();
    await lab.dispose();
  }
});
test("standalone HTML executes inline with an opaque origin; no parent document or cookies", async ({
  page,
}) => {
  const lab = await sandbox();
  try {
    await lab.start();
    writeFileSync(
      join(lab.home, "view.html"),
      '<p id="result">loading</p><script>result.textContent="ready"</script>',
    );
    const candidates = ["One", "Two"].map((id) => ({
      id,
      title: id,
      description: "Mockup",
      preview: "view.html",
    }));
    lab.hook("codex", "Stop", {
      last_assistant_message:
        "```feed\n" +
        JSON.stringify({
          kind: "candidates",
          title: "Mockups",
          summary: "Choose",
          candidates,
        }) +
        "\n```",
    });
    await page.goto(lab.url);
    await expect(page.frameLocator("iframe").locator("#result")).toHaveText(
      "ready",
    );
    const frame = page.frames().find((f) => f.parentFrame())!;
    expect(
      await frame.evaluate(() => {
        function allowed(read: () => unknown) {
          try {
            read();
            return true;
          } catch {
            return false;
          }
        }
        return {
          parent: allowed(() => parent.document),
          cookies: allowed(() => document.cookie),
        };
      }),
    ).toEqual({ parent: false, cookies: false });
    const response = await page.request.get(frame.url());
    expect(response.headers()["content-security-policy"]).toContain(
      "sandbox allow-scripts;",
    );
    writeFileSync(
      join(lab.home, "mark.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg"><title>initial</title><script>document.querySelector("title").textContent="ran"</script></svg>',
    );
    lab.hook("codex", "Stop", {
      last_assistant_message:
        "```feed\n" +
        JSON.stringify({
          kind: "candidates",
          title: "Marks",
          summary: "Choose",
          candidates: candidates.map((c) => ({ ...c, preview: "mark.svg" })),
        }) +
        "\n```",
    });
    const img = page.locator('img[src^="/media/"]').first();
    await expect(img).toBeAttached();
    const direct = await page.goto(lab.url + (await img.getAttribute("src")));
    expect(direct?.status()).toBe(200);
    await expect(page.locator("svg title")).toHaveText("initial");
    const mediaUrl = page.url();
    const origin = createServer((_, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(
        `<link rel="icon" href="data:,"><button onclick="document.querySelector('img').src='${mediaUrl}'">Preview</button><img>`,
      );
    }).listen(0, "127.0.0.1");
    try {
      await once(origin, "listening");
      const addr = origin.address();
      if (!addr || typeof addr === "string") throw Error("missing test port");
      for (const [host, site] of [
        ["127.0.0.1", "same-site"],
        ["localhost", "cross-site"],
      ]) {
        await page.goto(`http://${host}:${addr.port}`);
        // Chromium can replace an empty 403 with a network error document.
        // Observe the network status, not success loading the body.
        const network = await page.context().newCDPSession(page);
        await network.send("Network.enable");
        const observed = Promise.withResolvers<number>();
        network.once("Network.responseReceivedExtraInfo", (e) =>
          observed.resolve(e.statusCode),
        );
        const [request, status] = await Promise.all([
          page.waitForRequest(mediaUrl),
          observed.promise,
          page.getByRole("button", { name: "Preview" }).click(),
        ]);
        expect((await request.allHeaders())["sec-fetch-site"]).toBe(site);
        expect(status).toBe(403);
        await network.detach();
      }
    } finally {
      origin.closeAllConnections();
      origin.close();
    }
  } finally {
    await page.close();
    await lab.dispose();
  }
});

for (const ack of [false, true])
  test(`deck retry requires duplicate consent and a late receipt cancels it (ACK ${ack ? "received" : "lost"})`, async ({
    page,
  }) => {
    const lab = await sandbox({ confirmMs: 1600 });
    try {
      await lab.start();
      const text =
        "```feed\n" +
        JSON.stringify({
          kind: "candidates",
          title: "Two marks",
          summary: "Choose",
          candidates: ["A", "B"].map((id) => ({
            id,
            title: id,
            description: id,
            preview: id + ".svg",
          })),
        }) +
        "\n```";
      lab.hook("claude", "Stop", { last_assistant_message: text });
      const headers = await lab.uiHeaders();
      const provider = {
        Authorization:
          "Bearer " + readFileSync(join(lab.dir, "token"), "utf8").trim(),
      };
      const session = (await lab.feed()).posts[0].session;
      expect(
        (
          await page.request.post(lab.url + "/api/deck/draft", {
            headers,
            data: {
              seq: 1,
              revision: 0,
              decisions: [
                { vote: "accept", note: "" },
                { vote: "reject", note: "" },
              ],
            },
          })
        ).ok(),
      ).toBe(true);
      expect(
        (
          await page.request.post(lab.url + "/api/deck/send", {
            headers,
            data: { seq: 1, revision: 1 },
          })
        ).ok(),
      ).toBe(true);
      const claim = await (
        await page.request.post(lab.url + "/api/claim", {
          headers: provider,
          data: { session },
        })
      ).json();
      if (ack)
        await page.request.post(lab.url + "/api/ack", {
          headers: provider,
          data: { session, id: claim.id, ok: true },
        });
      await page.goto(lab.url + "/post/1");
      await page.getByRole("button", { name: /댓글 .*모두 보기/ }).click();
      await expect(
        page.getByText(ack ? "제출됨 · 확인 안 됨" : "확인 안 됨", {
          exact: true,
        }),
      ).toBeVisible();
      const retry = page.getByRole("button", { name: "다시 보내기" });
      const data = { seq: 1, text: (await lab.feed()).posts[0].replies[0].text, retry: claim.id };
      expect(
        (
          await page.request.post(lab.url + "/api/reply", { headers, data })
        ).status(),
      ).toBe(409);
      page.once("dialog", (d) => d.dismiss());
      await retry.click();
      expect((await lab.feed()).posts[0].replies).toHaveLength(1);
      const dialog = page.waitForEvent("dialog");
      const click = retry.click();
      const warning = await dialog;
      expect(warning.message()).toContain("중복");
      await warning.accept();
      await click;
      await expect(
        page.getByRole("button", { name: /댓글 2개/ }),
      ).toBeVisible();
      lab.hook("claude", "UserPromptSubmit", {
        session_id: session,
        prompt: claim.text,
      });
      await expect(page.getByText("전달 확인", { exact: true })).toBeVisible();
      expect((await lab.feed()).posts[0].replies.map((r) => r.status)).toEqual([
        "confirmed",
        "cancelled",
      ]);
      expect(
        (
          await page.request.post(lab.url + "/api/claim", {
            headers: provider,
            data: { session },
          })
        ).status(),
      ).toBe(204);
    } finally {
      await page.close();
      await lab.dispose();
    }
  });
