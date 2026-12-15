/**
 * Auto next round on a phone: the host turns it on in the host sheet, a round of 吹牛骰子 ends,
 * everyone sees the countdown; one player presses 等一下 and the screen stays.
 *   BASE=http://localhost:3199 node tools/browser/auto-next.mjs      (server: pnpm dev:test)
 */
process.env.WIDTH ??= "390";
const { click, has, openRoom, sleep } = await import("./lib.mjs");

const OUT = `reports/artifacts/browser/auto-next/${process.env.OUT ?? "now"}`;
const names = ["阿明", "小白", "老陈"];
const room = await openRoom({ players: 3, names, outDir: OUT, theme: process.env.THEME ?? "mono", shots: "all" });
const { pages, api, seats, state, check, indexOf } = room;
const act = (who, command) => api("/act", { playerId: seats[who].playerId, command });
const game = async () => (await state()).segment;

await act(0, { type: "startGame", gameId: "liar", config: { rounds: 3, turnSeconds: 0 } });
await pages[0].waitForSelector(".room-bar button");
await click(pages[0], '.room-bar button:has-text("房主")');
await click(pages[0], '.sheet button:has-text("15 秒后自动")');
await sleep(300);
await check(
  "AN-01",
  "房主菜单：选中「15 秒后自动」",
  await has(pages[0], '.sheet button.primary:has-text("15 秒后自动")'),
);
await pages[0].keyboard.press("Escape");
await sleep(300);

/** Plays the round on screen up to its reveal. */
async function toReveal() {
  let seg = await game();
  await act(indexOf(seg.state.current), {
    type: "gameAction",
    segmentId: seg.id,
    action: { type: "bid", quantity: 3, face: 2, step: seg.state.step },
  });
  seg = await game();
  await act(indexOf(seg.state.current), {
    type: "gameAction",
    segmentId: seg.id,
    action: { type: "open", step: seg.state.step },
  });
}
await toReveal();
await pages[1].waitForSelector(".auto-next");
await sleep(1200);
await check("AN-02", "一轮开盅后，所有人都看到「N 秒后继续」和「等一下」", await has(pages[1], ".auto-next button"), 1);
await check("AN-04", "倒计时时玩家不再看到「等待房主继续」", !(await has(pages[1], 'p:has-text("等待房主继续")')), 1);
await click(pages[1], '.auto-next button:has-text("等一下")');
await sleep(500);
await check("AN-03", "有人按「等一下」后倒计时消失，停在这一轮的结果", !(await has(pages[0], ".auto-next")), 0);
await check("AN-05", "停下以后，玩家看到「等待房主继续」", await has(pages[1], 'p:has-text("等待房主继续")'), 1);
await room.finish("auto-next");
