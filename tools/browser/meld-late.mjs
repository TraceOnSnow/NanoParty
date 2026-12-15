/**
 * 数牌拆拼 late in a game, on a phone: the table has grown to a dozen sets or more. On your turn
 * your rack and the play button must still be on screen without scrolling, and stay there when
 * you scroll the table.
 *   BASE=http://localhost:3199 node tools/browser/meld-late.mjs      (server: pnpm dev:test)
 * Screenshots (what the player sees without scrolling) go to OUT, default "now".
 */
process.env.WIDTH ??= "390";
const { openRoom, sleep } = await import("./lib.mjs");

const OUT = `reports/artifacts/browser/meld-late/${process.env.OUT ?? "now"}`;
const names = ["阿明", "小白", "老陈", "琪琪"];
const room = await openRoom({ players: 4, names, outDir: OUT, theme: process.env.THEME ?? "mono", shots: "failed" });
const { pages, api, seats, state, check, indexOf } = room;
const act = (who, command) => api("/act", { playerId: seats[who].playerId, command });
const game = async () => (await state()).segment?.state;

/** Whether the elements are fully inside the visible part of the scrolling game panel. */
const onScreen = (page, ...selectors) =>
  page.evaluate((list) => {
    const panel = document.querySelector(".main-panel").getBoundingClientRect();
    return list.every((s) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return r && r.height > 0 && r.top >= panel.top - 1 && r.bottom <= panel.bottom + 1;
    });
  }, selectors);

/**
 * Whether the rack strip sits cleanly in the card: edge to edge inside the frame, and either at
 * the card's bottom edge or, while the table runs past the screen, at the bottom of the screen.
 */
const fitsFrame = (page) =>
  page.evaluate(() => {
    const game = document.querySelector(".game.meld");
    const card = game.getBoundingClientRect();
    const frame = getComputedStyle(game);
    const left = card.left + Number.parseFloat(frame.borderLeftWidth);
    const right = card.right - Number.parseFloat(frame.borderRightWidth);
    const bottom = card.bottom - Number.parseFloat(frame.borderBottomWidth);
    const dock = document.querySelector(".meld-dock").getBoundingClientRect();
    const screen = document.querySelector(".main-panel").getBoundingClientRect();
    const flush = (a, b) => Math.abs(a - b) < 1;
    const stuck = dock.bottom < bottom - 1;
    return flush(dock.left, left) && flush(dock.right, right) && flush(dock.bottom, stuck ? screen.bottom : bottom);
  }, null);

await act(0, { type: "startGame", gameId: "meld", config: { turnSeconds: 0 } });
await pages[0].waitForSelector(".meld-dock .meld-tile");
await sleep(300);
await pages[0].screenshot({ path: `${OUT}/00-开局-桌面短.png` });
await check(
  "ML-00",
  "开局桌面短：手牌区左右贴着外框内沿，底边就是卡片底边，下面不露空框",
  await fitsFrame(pages[0]),
  0,
);
// Bots lay whole sets from their racks and draw otherwise, so the table only grows.
let s = await game();
for (let i = 0; i < 400 && s.phase === "play" && s.table.length < 13; i++) {
  await api("/autoplay", {});
  s = await game();
}
// Stop on a player who still holds a good handful of tiles.
for (let i = 0; i < 8 && s.phase === "play" && s.hands[s.current].length < 8; i++) {
  await act(indexOf(s.current), {
    type: "gameAction",
    segmentId: (await state()).segment.id,
    action: { type: "draw", step: s.step },
  });
  s = await game();
}
const who = indexOf(s.current);
const page = pages[who];
await page.waitForSelector(".meld-hand .meld-tile");
await sleep(500);
await page.screenshot({ path: `${OUT}/01-轮到我-不滚动.png` });
await check(
  "ML-01",
  `桌上 ${s.table.length} 组、手里 ${s.hands[s.current].length} 张：轮到我时，手牌和出牌按钮不用往下翻就在屏内`,
  s.phase === "play" && s.table.length >= 12 && (await onScreen(page, ".meld-hand", ".meld button.primary")),
  who,
);
await page.locator(".main-panel").evaluate((el) => el.scrollTo({ top: el.scrollHeight / 2 }));
await sleep(300);
await page.screenshot({ path: `${OUT}/02-轮到我-滚到桌面中间.png` });
await check("ML-02", "把桌面往下翻，手牌仍在屏内", await onScreen(page, ".meld-hand"), who);
await check("ML-03", "桌面中间：手牌区停在屏幕底边，左右仍在外框里", await fitsFrame(page), who);
await page.locator(".main-panel").evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
await sleep(300);
await page.screenshot({ path: `${OUT}/04-轮到我-滚到底.png` });
await check("ML-04", "滚到底：手牌区就是卡片底边，下面不露空框", await fitsFrame(page), who);
const other = (who + 1) % 4;
await pages[other].screenshot({ path: `${OUT}/03-别人的回合.png` });
await room.finish("meld-late");
