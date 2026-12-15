/**
 * 数牌拆拼 on a phone: the test players play a whole game through the test API and one
 * screenshot of each kind of moment is kept, from the player it concerns.
 *   BASE=http://127.0.0.1:3199 OUT=before node tools/browser/meld-states.mjs
 */
process.env.WIDTH ??= "390";
const { openRoom, sleep } = await import("./lib.mjs");

const OUT = `reports/artifacts/browser/meld-states/${process.env.OUT ?? "now"}`;
const names = ["阿明", "小白", "老陈", "琪琪"];
const room = await openRoom({ players: 4, names, outDir: OUT, theme: process.env.THEME, shots: "all" });
const { pages, api, seats, state, check, indexOf } = room;
const act = (who, command) => api("/act", { playerId: seats[who].playerId, command });
const game = async () => (await state()).segment?.state;

await act(0, { type: "startGame", gameId: "meld", config: { turnSeconds: 0 } });
await pages[0].waitForSelector(".meld");

const taken = new Set();
async function shot(id, text, who) {
  if (taken.has(id)) return;
  taken.add(id);
  await sleep(700);
  await check(id, text, true, who);
}
/** Polls the game state until `pick` returns something, for up to three seconds. */
async function waitFor(pick) {
  for (let t = 0; t < 30; t++) {
    const found = pick(await game());
    if (found) return found;
    await sleep(100);
  }
  return null;
}
const primaryLabel = async (page) => (await page.locator(".meld-actions button.primary").textContent()).trim();

for (let i = 0; i < 800; i++) {
  const s = await game();
  if (!s) break;
  if (s.phase !== "play") {
    await shot("M07-结束-房主", "整局结束，房主视角", 0);
    await shot("M08-结束-玩家", "整局结束，玩家视角", 1);
    break;
  }
  const who = indexOf(s.current);
  const sets = s.table.length;
  if (i === 0) {
    await shot("M01-第一手-轮到我", "第一手，轮到我（还没破冰）", who);
    await shot("M02-第一手-等别人", "第一手，轮到别人", (who + 1) % 4);
    // The first turn is played on the screen: tapping 摸一张 takes one tile and passes the turn.
    await pages[who].click('.meld-actions button.primary:text-is("摸一张")');
    const after = await waitFor((t) => (t && t.step > s.step ? t : null));
    await check(
      "MI-01",
      "点「摸一张」：牌堆少一张、手里多一张，轮到下一位",
      after !== null &&
        after.pool.length === s.pool.length - 1 &&
        after.hands[s.current].length === s.hands[s.current].length + 1 &&
        after.current !== s.current,
      who,
    );
    continue;
  }
  if (sets >= 4 && s.opened[s.current]) {
    await shot("M03-中盘-轮到我", "桌上四组以上，轮到已破冰的我", who);
    if (!taken.has("M04-中盘-选了牌")) {
      // Pick one tile from the rack and one from the table: the drop targets appear.
      await pages[who].locator(".meld-hand button.meld-tile").first().click();
      await pages[who].locator(".meld-table button.meld-tile").first().click();
      await shot("M04-中盘-选了牌", "选了手里一张和桌上一张", who);
      const page = pages[who];
      await check(
        "MI-04",
        "选了牌：主按钮是「另起一组」，「摸一张」退成次要按钮",
        (await primaryLabel(page)) === "另起一组" &&
          (await page.locator('.meld-actions button:not(.primary):text-is("摸一张")').count()) === 1,
        who,
      );
      // Moving them into a new set changes the turn's buttons; 重来 puts everything back.
      await page.click(".meld-actions button.meld-new");
      await sleep(300);
      const moved = await primaryLabel(page);
      await check(
        "MI-02",
        `点「另起一组」：主按钮变成「${moved}」，出现「重来」`,
        moved !== "摸一张" && (await page.locator('.meld-actions button:text-is("重来")').count()) === 1,
        who,
      );
      await page.click('.meld-actions button:text-is("重来")');
      await sleep(300);
      await check(
        "MI-03",
        "点「重来」：桌面和手牌回到原样，主按钮回到「摸一张」",
        (await primaryLabel(page)) === "摸一张" &&
          (await page.locator(".meld-table .meld-tile").count()) === s.table.flat().length &&
          (await page.locator(".meld-hand .meld-tile").count()) === s.hands[s.current].length,
        who,
      );
    }
    await shot("M05-中盘-等别人", "桌上四组以上，轮到别人", (who + 1) % 4);
  }
  if (sets >= 10) await shot("M06-后半局-轮到我", "桌上十组以上，轮到我", who);
  await api("/autoplay", { players: [s.current] });
  await sleep(40);
}
await room.finish("meld-states");
