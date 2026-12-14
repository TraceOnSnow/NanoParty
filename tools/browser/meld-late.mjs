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

await act(0, { type: "startGame", gameId: "meld", config: { turnSeconds: 0 } });
await pages[0].waitForSelector(".meld");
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
const other = (who + 1) % 4;
await pages[other].screenshot({ path: `${OUT}/03-别人的回合.png` });
await room.finish("meld-late");
