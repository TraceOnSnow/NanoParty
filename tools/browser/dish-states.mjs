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
/** Polls the game state until `pick` returns something, for up to three seconds. */
async function waitFor(pick) {
  for (let t = 0; t < 30; t++) {
    const found = pick((await segment())?.state);
    if (found) return found;
    await sleep(100);
  }
  return null;
}
const nameOf = (id) => names[indexOf(id)];
let offeredByHand = false;
let judgedByHand = false;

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
    if (!offeredByHand) {
      // Once, the whole offer goes through the screen: a card, a claim, a person, send.
      offeredByHand = true;
      const page = pages[who];
      await page.click(".dish-hand button.dish-card");
      const claim = page.locator(".dish-kinds button").nth(1);
      const claimText = (await claim.textContent()).trim();
      await claim.click();
      const target = page.locator(".dish-targets button").last();
      const targetName = (await target.textContent()).trim();
      await target.click();
      await page.click(".dish-send");
      const after = await waitFor((t) => (t?.phase === "respond" ? t : null));
      await check(
        "DI-01",
        `在屏幕上选牌、说是「${claimText}」、给${targetName}、递出：牌到了${targetName}手上`,
        after !== null &&
          after.pass.sender === s.current &&
          after.pass.claim === claimText &&
          nameOf(after.pass.holder) === targetName,
        who,
      );
      continue;
    }
    await api("/autoplay", { players: [s.current] });
  } else if (s.phase === "respond") {
    const who = indexOf(s.pass.holder);
    await shot("D03-收到牌", "收到牌：判断或偷看", who);
    await shot("D04-别人在判断", "别人在判断", (who + 1) % 4);
    const unseen = s.players.filter((p) => p !== s.pass.holder && !s.pass.seen.includes(p));
    if (i % 3 === 0 && unseen.length > 0)
      await act(who, { type: "gameAction", segmentId: seg.id, action: { type: "peek", step: s.step } });
    else if (!judgedByHand) {
      // Once, the judgement is a tap on the screen, and the reveal names who judged and how it went.
      judgedByHand = true;
      await pages[who].click('.dish-answer button:text-is("是真的")');
      const after = await waitFor((t) => (t?.last && t.step > s.step ? t : null));
      await check(
        "DI-02",
        "点「是真的」：牌翻开，判断的人是收到牌的人",
        after !== null && after.last.caller === s.pass.holder && after.last.sender === s.pass.sender,
        who,
      );
      if (after) {
        const { caller, sender, taker } = after.last;
        const verdict = `${nameOf(caller)} ${taker === sender ? "猜对" : "猜错"}`;
        await sleep(500);
        const shown = (await pages[who].locator(".dish-pass.shown .dish-taker").textContent()).replace(/\s+/g, "");
        await check(
          "DI-03",
          `翻开后写明谁判断、对错和牌去了谁面前：「${verdict} → ${nameOf(taker)}」`,
          shown === `${verdict}→${nameOf(taker)}`.replace(/\s+/g, ""),
          who,
        );
      }
      continue;
    } else await api("/autoplay", { players: [s.pass.holder] });
  } else if (s.phase === "relay") {
    await shot("D06-偷看后转手", "偷看之后选给谁", indexOf(s.pass.holder));
    await api("/autoplay", { players: [s.pass.holder] });
  }
  await sleep(40);
}
await room.finish("dish-states");
