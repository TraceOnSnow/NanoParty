/**
 * Phone review: problems that only show up on a small screen after playing for a while.
 * Runs at 390px wide unless WIDTH is set.
 *   node tools/browser/phone.mjs      (server: pnpm dev:test)
 */
process.env.WIDTH ??= "390";
const { click, has, openRoom, sleep } = await import("./lib.mjs");

const names = ["阿明", "小白", "老陈", "琪琪"];
const room = await openRoom({ players: 4, names, outDir: "reports/artifacts/browser/phone" });
const { pages, check, api, seats, state } = room;
const act = (who, command) => api("/act", { playerId: seats[who].playerId, command });
const segment = async () => (await state()).segment;

/** Whether the elements are fully inside the visible part of the scrolling game panel. */
const onScreen = (page, ...selectors) =>
  page.evaluate((list) => {
    const panel = document.querySelector(".main-panel").getBoundingClientRect();
    return list.every((s) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return r && r.height > 0 && r.top >= panel.top - 1 && r.bottom <= panel.bottom + 1;
    });
  }, selectors);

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
  "第 43 次：倒计时、最新一次的词和输入框在同一屏里",
  await onScreen(pages[1], ".game-head .tag.timer", ".converge-tries li.latest", ".converge input"),
  1,
);
await pages[1].locator(".converge .converge-tries").evaluate((el) => el.scrollTo({ top: 0 }));
await pages[1].locator(".main-panel").evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
await sleep(200);
await check("PH-02", "把页面滚到底，倒计时仍然钉在顶上", await onScreen(pages[1], ".game-head .tag.timer"), 1);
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
  `叫点数的六个骰子按钮都不小于 40px（${sizes.map(Math.round).join("/")}）`,
  sizes.every((s) => s >= 40),
  current,
);
await act(0, { type: "endSegment", segmentId: (await segment()).id, mode: "abandon" });
await sleep(300);

// ---- 谁是卧底 to the first result: the host reaches "next" without scrolling.
await act(0, { type: "startGame", gameId: "undercover" });
for (let i = 0; i < 6 && (await segment()).state.phase !== "result"; i++) await api("/autoplay", {});
await pages[0].waitForSelector('.undercover button.primary, .game button.primary:has-text("下一轮")');
await sleep(300);
await check(
  "PH-04",
  "一轮结果出来后，房主不用往下翻就能按「下一轮」",
  await onScreen(pages[0], ".game > .host-row button.primary"),
  0,
);
await click(pages[0], 'button:has-text("结束并结算")');
await pages[1].waitForSelector(".settlement, .results");
await sleep(300);

// ---- Settlement: "ask the AI for a proposal" opens the chat tab with the draft on a phone.
await click(pages[1], 'button:has-text("去聊天区找 AI 提方案")');
await sleep(300);
const draft = await pages[1].locator(".chat-input textarea").inputValue();
await check(
  "PH-05",
  "结算页点「去聊天区找 AI 提方案」：切到聊天页，输入框里是草稿",
  (await has(pages[1], ".chat-input textarea")) && draft.includes("这把我应该加分"),
  1,
);
await room.finish("phone");
