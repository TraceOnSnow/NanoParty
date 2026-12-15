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
const done = new Set();
/** Presses a button on a player's screen and checks that the server took the move. */
async function press(id, text, who, selector) {
  done.add(id);
  const before = (await segment()).state.step;
  await pages[who].locator(selector).first().click();
  let after = before;
  for (let t = 0; t < 30 && after === before; t++) {
    await sleep(100);
    after = (await segment())?.state.step ?? before + 1;
  }
  await check(id, text, after > before, who);
}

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
    if (s.pending.card.kind === "act") await shot("F07-行动牌-指定一人", "翻到再来一张或连翻四张，指定一个人", who);
    else {
      await shot("F05-减分牌-给谁", "翻到减分牌，选给谁", who);
      await shot("F06-减分牌-别人在选", "别人翻到减分牌，等他选", (who + 1) % 4);
    }
    const live = s.players.filter((p) => s.status[p] !== "bust");
    const target = live.find((p) => p !== s.pending.by) ?? s.pending.by;
    if (!done.has("FI-02")) {
      const label = target === s.pending.by ? "自己" : names[indexOf(target)];
      await press(
        "FI-02",
        `在界面上把翻到的牌给「${label}」，服务端收到`,
        who,
        `.flip-dock button:text-is("${label}")`,
      );
      continue;
    }
    await act(who, { type: "gameAction", segmentId: seg.id, action: { type: "give", target, step: s.step } });
    continue;
  }
  if (s.phase === "use") {
    const who = indexOf(s.pending.by);
    await shot("F08-行动牌-选牌", `翻到「${s.pending.card.act}」，选牌`, who);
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
      if (!done.has("FI-03")) {
        done.add("FI-03");
        const red = await pages[indexOf(last.by)].locator(".flip-row.bust .flip-card.repeat").count();
        await check("FI-03", `爆掉的那一行标红了重复的牌（${red} 张）`, red >= 2, indexOf(last.by));
      }
    }
    if (numbers(mine) >= 5) await shot("F04-面前很多张", "面前已经五张以上", who);
    const zero = mine.some((c) => c.kind === "num" && c.special === "zero");
    const hit = zero || numbers(mine) < (s.round === 1 ? 3 : 4 + (i % 3));
    if (hit && !done.has("FI-01")) {
      const quiet = (await pages[who].locator(".flipout .flip-log, .flipout p.muted").count()) === 0;
      await check("FI-04", "游戏画面没有流水账和规则段落", quiet, who);
      await press("FI-01", "在界面上按「再翻一张」，服务端收到", who, ".flip-dock .hit");
      continue;
    }
    await act(who, { type: "gameAction", segmentId: seg.id, action: { type: hit ? "hit" : "stay", step: s.step } });
  }
  seenBust = busts;
  await sleep(60);
}
console.log(`actions seen: ${seenAction}`);
await room.finish("flipout");
