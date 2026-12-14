/**
 * 别翻重 on a phone: plays a short game (target 50) move by move through the test API and keeps
 * one screenshot of each kind of moment, taken from the player it concerns.
 *   BASE=http://127.0.0.1:3198 OUT=before node tools/browser/flipout-states.mjs
 */
process.env.WIDTH ??= "390";
const { openRoom, sleep } = await import("./lib.mjs");

const OUT = `reports/artifacts/browser/flipout/${process.env.OUT ?? "now"}`;
const names = ["阿明", "小白", "老陈", "琪琪"];
const room = await openRoom({ players: 4, names, outDir: OUT, theme: process.env.THEME, shots: "all" });
const { pages, api, seats, state, check, indexOf } = room;
const act = (who, command) => api("/act", { playerId: seats[who].playerId, command });
const segment = async () => (await state()).segment;

await act(0, { type: "startGame", gameId: "flipout", config: { target: 50 } });
await pages[0].waitForSelector(".flipout");

const taken = new Set();
/** One screenshot per kind of moment, from the given player's page. */
async function shot(id, text, who) {
  if (taken.has(id)) return;
  taken.add(id);
  await sleep(700);
  await check(id, text, true, who);
}
const numbers = (cards) => cards.filter((c) => c.kind === "num").length;

let seenBust = 0;
let seenAction = 0;
for (let i = 0; i < 400 && taken.size < 12; i++) {
  const seg = await segment();
  if (!seg) break;
  const s = seg.state;
  const busts = s.log.filter((e) => e.kind === "bust").length;
  if (s.phase === "gameOver") {
    await shot("F12-整局结束-房主", "整局结束，房主视角", 0);
    await shot("F13-整局结束-玩家", "整局结束，玩家视角", 1);
    break;
  }
  if (s.phase === "roundOver") {
    await shot("F09-一轮结束-房主", "一轮结束，房主视角", 0);
    await shot("F10-一轮结束-玩家", "一轮结束，玩家视角", 1);
    if (s.flip7) await shot("F11-集齐七张", "有人集齐七张", indexOf(s.flip7));
    await act(0, { type: "gameAction", segmentId: seg.id, action: { type: "next", step: s.step } });
    continue;
  }
  if (s.phase === "assign") {
    const who = indexOf(s.pending.by);
    await shot("F05-减分牌-给谁", "翻到减分牌，选给谁", who);
    await shot("F06-减分牌-别人在选", "别人翻到减分牌，等他选", (who + 1) % 4);
    const live = s.players.filter((p) => s.status[p] !== "bust");
    const target = live.find((p) => p !== s.pending.by) ?? s.pending.by;
    await act(who, { type: "gameAction", segmentId: seg.id, action: { type: "give", target, step: s.step } });
    continue;
  }
  if (s.phase === "use") {
    const who = indexOf(s.pending.by);
    const kind = s.pending.card.act;
    if (kind === "onemore" || kind === "flipfour")
      await shot("F07-行动牌-指定一人", `翻到「${kind}」，指定一个人`, who);
    else await shot("F08-行动牌-选牌", `翻到「${kind}」，选牌`, who);
    seenAction += 1;
    await api("/autoplay", { players: [s.pending.by] });
    continue;
  }
  if (s.phase === "turn") {
    const who = indexOf(s.current);
    const mine = s.cards[s.current] ?? [];
    if (s.round === 1 && numbers(mine) >= 1) {
      await shot("F01-轮到我", "轮到我：再翻一张或停", who);
      await shot("F02-等别人", "轮到别人", (who + 1) % 4);
    }
    if (busts > seenBust) {
      const last = [...s.log].reverse().find((e) => e.kind === "bust");
      await shot("F03-有人爆了", "有人翻重爆掉", indexOf(last.by));
    }
    if (numbers(mine) >= 5) await shot("F04-面前很多张", "面前已经五张以上", who);
    const zero = mine.some((c) => c.kind === "num" && c.special === "zero");
    const hit = zero || numbers(mine) < (s.round === 1 ? 3 : 4 + (i % 3));
    await act(who, { type: "gameAction", segmentId: seg.id, action: { type: hit ? "hit" : "stay", step: s.step } });
  }
  seenBust = busts;
  await sleep(60);
}
console.log(`actions seen: ${seenAction}`);
await room.finish("flipout");
