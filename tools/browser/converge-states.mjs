/**
 * 不约而同 on a phone: one screenshot per state a player actually passes through, for looking at
 * the screen as a whole (before/after a design change). Not an acceptance run: nothing is asserted.
 *   BASE=http://localhost:3199 OUT=before node tools/browser/converge-states.mjs
 * "kb" shots shrink the viewport to what is left above an on-screen keyboard.
 */
process.env.WIDTH ??= "390";
const { openRoom, sleep } = await import("./lib.mjs");

const OUT = `reports/artifacts/browser/converge-states/${process.env.OUT ?? "now"}`;
const names = ["阿明", "小白", "老陈", "琪琪"];
const room = await openRoom({ players: 4, names, outDir: OUT, theme: process.env.THEME ?? "mono", shots: "failed" });
const { pages, api, seats, state } = room;
const act = (who, command) => api("/act", { playerId: seats[who].playerId, command });
const segment = async () => (await state()).segment;
const write = async (who, text) => {
  const seg = await segment();
  return act(who, { type: "gameAction", segmentId: seg.id, action: { type: "write", text, step: seg.state.step } });
};
const everyone = async (words) => {
  for (let i = 0; i < 4; i++) await write(i, words[i]);
};

const FULL = { width: 390, height: 800 };
const KEYBOARD = { width: 390, height: 460 };
let n = 0;
/** What the player sees without scrolling (not a full-page capture). */
async function shot(name, who = 1, { keyboard = false, focus = false } = {}) {
  const page = pages[who];
  await page.setViewportSize(keyboard ? KEYBOARD : FULL);
  if (focus) await page.locator(".converge input").focus();
  await sleep(350);
  n += 1;
  await page.screenshot({ path: `${OUT}/${String(n).padStart(2, "0")}-${name}.png` });
  await page.setViewportSize(FULL);
}

await act(0, { type: "startGame", gameId: "converge", config: { rounds: 3, maxTries: 10, writeSeconds: 60 } });
await pages[1].waitForSelector(".converge input");
await shot("第1次-还没写");
await shot("第1次-键盘弹出", 1, { keyboard: true, focus: true });
await write(1, "月亮");
await write(2, "火锅");
await shot("第1次-自己写好了等别人");
await shot("第1次-房主视角-还没写", 0);
await write(0, "夏天");
await write(3, "猫");

await pages[1].waitForSelector(".converge-tries");
await shot("第2次-刚亮出来");
await shot("第2次-键盘弹出", 1, { keyboard: true, focus: true });

const rounds = [
  ["晚上", "夜宵", "空调", "睡觉"],
  ["夜市", "烧烤", "夜市", "床"],
  ["撸串", "啤酒", "小龙虾", "啤酒"],
  ["宵夜摊", "宵夜摊", "夏夜", "大排档"],
];
for (const words of rounds) await everyone(words);
await shot("第6次-历史有五行");
await shot("第6次-键盘弹出", 1, { keyboard: true, focus: true });
await pages[1].locator(".converge input").fill("大排档");
await sleep(400);
await shot("第6次-写了亮过的词被拒", 1, { keyboard: true });

await everyone(["路边摊", "路边摊", "路边摊", "路边摊"]);
await pages[1].waitForSelector(".converge-verdict");
await shot("对上了-玩家");
await shot("对上了-房主", 0);

// Second game: run to the limit without a match.
await act(0, {
  type: "gameAction",
  segmentId: (await segment()).id,
  action: { type: "next", step: (await segment()).state.step },
});
await pages[1].waitForSelector(".converge input");
for (let t = 0; t < 10; t++) await everyone([0, 1, 2, 3].map((i) => `词${t}${"甲乙丙丁"[i]}`));
await sleep(400);
await shot("没对上-玩家");
await shot("没对上-房主", 0);

// Third: the long one the complaint came from (no limits, 42 tries behind us).
await act(0, { type: "endSegment", segmentId: (await segment()).id, mode: "abandon" });
await sleep(300);
await act(0, { type: "startGame", gameId: "converge", config: { rounds: 0, maxTries: 0, writeSeconds: 90 } });
for (let t = 0; t < 42; t++) await everyone([0, 1, 2, 3].map((i) => `第${t + 1}回${"甲乙丙丁"[i]}`));
await pages[1].waitForSelector(".converge input");
await shot("第43次-整屏");
await shot("第43次-键盘弹出", 1, { keyboard: true, focus: true });
await shot("第43次-房主", 0);

await room.finish("converge-states", { exit: false });
process.exit(0);
