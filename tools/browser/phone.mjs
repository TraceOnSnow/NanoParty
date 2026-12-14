/**
 * Phone review: problems that only show up on a small screen after playing for a while.
 * Runs at 390px wide unless WIDTH is set, once per interface theme (THEMES=party,arcade,...).
 *   node tools/browser/phone.mjs      (server: pnpm dev:test)
 * The default look keeps a screenshot for every check; the other themes only for failed ones.
 */
process.env.WIDTH ??= "390";
const { click, has, openRoom, sleep } = await import("./lib.mjs");

const names = ["阿明", "小白", "老陈", "琪琪"];
const THEMES = (process.env.THEMES ?? "party,arcade,kraft,mono,pocket").split(",");
const OUT = "reports/artifacts/browser/phone";
/** Smallest tap target allowed for buttons in the game panel and the room bar. */
const MIN_TAP = 32;

/** Whether the elements are fully inside the visible part of the scrolling game panel. */
const onScreen = (page, ...selectors) =>
  page.evaluate((list) => {
    const panel = document.querySelector(".main-panel").getBoundingClientRect();
    return list.every((s) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return r && r.height > 0 && r.top >= panel.top - 1 && r.bottom <= panel.bottom + 1;
    });
  }, selectors);

/** Visible, enabled buttons in the game panel and the room bar that are smaller than `min`. */
const smallTargets = (page, min = MIN_TAP) =>
  page.evaluate(
    (m) =>
      [...document.querySelectorAll(".main-panel button, .room-bar button")]
        .filter((b) => !b.disabled && b.checkVisibility({ visibilityProperty: true }))
        .map((b) => [b, b.getBoundingClientRect()])
        .filter(([, r]) => r.width > 0 && Math.min(r.width, r.height) < m)
        .map(
          ([b, r]) =>
            `${(b.textContent || b.getAttribute("aria-label") || "?").trim().slice(0, 8)} ${Math.round(r.width)}×${Math.round(r.height)}`,
        ),
    min,
  );

/** Whether the open sheet and its buttons are fully inside the screen. */
const sheetOnScreen = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".sheet[open], .sheet[open] button")].every((el) => {
      const r = el.getBoundingClientRect();
      return r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight + 1;
    }),
  );

async function run(theme) {
  const plain = theme === "party";
  const tag = plain ? "" : `［${theme}］`;
  const room = await openRoom({
    players: 4,
    names,
    outDir: plain ? OUT : `${OUT}/${theme}`,
    theme: plain ? undefined : theme,
    shots: plain ? "all" : "failed",
  });
  const { pages, check, api, seats, state } = room;
  const act = (who, command) => api("/act", { playerId: seats[who].playerId, command });
  const segment = async () => (await state()).segment;
  const tapCheck = async (where, who) => {
    const small = await smallTargets(pages[who]);
    await check(
      "PH-06",
      `${tag}${where}：按钮都不小于 ${MIN_TAP}px${small.length ? `（太小：${small.join("，")}）` : ""}`,
      small.length === 0,
      who,
    );
  };

  // ---- 不约而同, a long one: 42 tries without a match, with a time limit.
  await act(0, { type: "startGame", gameId: "converge", config: { rounds: 0, maxTries: 0, writeSeconds: 90 } });
  for (let t = 0; t < 42; t++) {
    const seg = await segment();
    for (let i = 0; i < 4; i++) {
      await act(i, {
        type: "gameAction",
        segmentId: seg.id,
        action: { type: "write", text: `词${t}-${i}`, step: seg.state.step },
      });
    }
  }
  await pages[1].waitForSelector(".converge input");
  await sleep(500);
  await pages[1].locator(".converge input").focus();
  await check(
    "PH-01",
    `${tag}第 43 次：倒计时、最新一次的词、输入框和提交按钮在同一屏里`,
    await onScreen(
      pages[1],
      ".game-head .tag.timer",
      ".converge-tries li.latest",
      ".converge input",
      ".converge button.primary",
    ),
    1,
  );
  await tapCheck("不约而同写词", 1);
  await pages[1].locator(".converge .converge-tries").evaluate((el) => el.scrollTo({ top: 0 }));
  await pages[1].locator(".main-panel").evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await sleep(200);
  await check("PH-02", `${tag}把页面滚到底，倒计时仍然钉在顶上`, await onScreen(pages[1], ".game-head .tag.timer"), 1);
  await act(0, { type: "endSegment", segmentId: (await segment()).id, mode: "abandon" });
  await sleep(300);

  // ---- 吹牛骰子: the bid faces are big enough to tap.
  await act(0, { type: "startGame", gameId: "liar" });
  const current = room.indexOf((await segment()).state.current);
  await pages[current].waitForSelector(".liar-face");
  const sizes = await pages[current]
    .locator(".liar-face")
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => Math.min(r.width, r.height)));
  await check(
    "PH-03",
    `${tag}叫点数的六个骰子按钮都不小于 40px（${sizes.map(Math.round).join("/")}）`,
    sizes.every((s) => s >= 40),
    current,
  );
  await tapCheck("吹牛骰子叫点数", current);
  await act(0, { type: "endSegment", segmentId: (await segment()).id, mode: "abandon" });
  await sleep(300);

  // ---- 谁是卧底 to the first result: the host reaches "next" without scrolling.
  await act(0, { type: "startGame", gameId: "undercover" });
  for (let i = 0; i < 6 && !["result", "gameOver"].includes((await segment()).state.phase); i++)
    await api("/autoplay", {});
  await pages[0].waitForSelector(".game > .host-row button.primary");
  await sleep(300);
  await check(
    "PH-04",
    `${tag}一轮结果出来后，房主不用往下翻就能按「下一轮」`,
    await onScreen(pages[0], ".game > .host-row button.primary"),
    0,
  );
  await tapCheck("谁是卧底一轮结果（房主）", 0);
  await click(pages[0], '.room-bar button:has-text("房主")');
  await sleep(250);
  await check("PH-07", `${tag}房主菜单从底部升起，两个结束按钮都在屏内`, await sheetOnScreen(pages[0]), 0);
  await click(pages[0], '.sheet button:has-text("结束并结算")');
  await pages[1].waitForSelector(".settlement, .results");
  await sleep(300);

  // ---- Settlement: "ask the AI for a proposal" opens the chat tab with the draft on a phone.
  await tapCheck("结算页", 1);
  await click(pages[1], 'button:has-text("去聊天区找 AI 提方案")');
  await sleep(300);
  const draft = await pages[1].locator(".chat-input textarea").inputValue();
  await check(
    "PH-05",
    `${tag}结算页点「去聊天区找 AI 提方案」：切到聊天页，输入框里是草稿`,
    (await has(pages[1], ".chat-input textarea")) && draft.includes("这把我应该加分"),
    1,
  );
  return room.finish(plain ? "phone" : `phone-${theme}`, { exit: false });
}

let bad = 0;
for (const theme of THEMES) bad += await run(theme);
process.exit(bad > 0 ? 1 : 0);
