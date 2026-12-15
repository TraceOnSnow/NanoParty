/**
 * 黑暗料理 on a phone: the test players play a game through the test API (now and then someone
 * peeks and passes the card on) and one screenshot of each kind of moment is kept, from the
 * player it concerns.
 *   BASE=http://127.0.0.1:3198 OUT=before node tools/browser/dish-states.mjs
 */
process.env.WIDTH ??= "390";
const { openRoom, sleep } = await import("./lib.mjs");

const OUT = `reports/artifacts/browser/dish-states/${process.env.OUT ?? "now"}`;
const names = ["阿明", "小白", "老陈", "琪琪"];
const room = await openRoom({ players: 4, names, outDir: OUT, theme: process.env.THEME, shots: "all" });
const { pages, api, seats, state, check, indexOf } = room;
const act = (who, command) => api("/act", { playerId: seats[who].playerId, command });
const segment = async () => (await state()).segment;

await act(0, { type: "startGame", gameId: "dish", config: { turnSeconds: 0 } });
await pages[0].waitForSelector(".dish");

const taken = new Set();
async function shot(id, text, who) {
  if (taken.has(id)) return;
  taken.add(id);
  await sleep(700);
  await check(id, text, true, who);
}
const most = (pile) => Math.max(0, ...Object.values(pile ?? {}));

for (let i = 0; i < 300; i++) {
  const seg = await segment();
  if (!seg) break;
  const s = seg.state;
  if (s.phase === "gameOver") {
    await shot("D08-结束-房主", "一局结束，房主视角", 0);
    await shot("D09-结束-玩家", "一局结束，玩家视角", 1);
    break;
  }
  if (s.phase === "offer") {
    const who = indexOf(s.current);
    await shot("D01-轮到我递牌", "轮到我选牌、声称、递给谁", who);
    await shot("D02-等别人递牌", "等别人递牌", (who + 1) % 4);
    if (s.last) await shot("D05-翻开之后", "上一张翻开之后", who);
    if (s.players.some((p) => most(s.table[p]) >= 3)) await shot("D07-有人三张", "有人面前同一种三张", who);
    await api("/autoplay", { players: [s.current] });
  } else if (s.phase === "respond") {
    const who = indexOf(s.pass.holder);
    await shot("D03-收到牌", "收到牌：判断或偷看", who);
    await shot("D04-别人在判断", "别人在判断", (who + 1) % 4);
    const unseen = s.players.filter((p) => p !== s.pass.holder && !s.pass.seen.includes(p));
    if (i % 3 === 0 && unseen.length > 0)
      await act(who, { type: "gameAction", segmentId: seg.id, action: { type: "peek", step: s.step } });
    else await api("/autoplay", { players: [s.pass.holder] });
  } else if (s.phase === "relay") {
    await shot("D06-偷看后转手", "偷看之后选给谁", indexOf(s.pass.holder));
    await api("/autoplay", { players: [s.pass.holder] });
  }
  await sleep(40);
}
await room.finish("dish-states");
