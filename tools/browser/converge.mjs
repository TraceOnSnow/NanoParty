/**
 * Browser run for 「不约而同」: three isolated players write through the real panel. A word is
 * not sent to the others before everyone has written, a shown word cannot be written again,
 * and the round ends when all three write the same word.
 *   node tools/browser/converge.mjs      (server: pnpm dev:test)
 */
import { click, has, openRoom, sleep, startGame, text } from "./lib.mjs";

const names = ["阿明", "小白", "老陈"];
const room = await openRoom({ players: 3, names, outDir: "reports/artifacts/browser/converge" });
const { pages, check, state } = room;
const write = async (who, word) => {
  await pages[who].locator(".converge input").fill(word);
  await pages[who].locator(".converge form button").click();
  await sleep(300);
};

await startGame(pages[0], "不约而同");
await pages[0].waitForSelector(".converge");
await sleep(400);
const seen = await Promise.all(pages.map((p) => has(p, ".converge input")));
await check("CV-01", "三个玩家都看到面板和输入框", seen.every(Boolean));

await write(0, "向日葵");
const early = room.network.filter((f) => f.player !== 0 && f.data.includes("向日葵")).length;
const waiting =
  (await text(pages[0], ".converge")).includes("向日葵") && !(await text(pages[1], ".converge")).includes("向日葵");
await check("CV-02", `阿明写了词：自己看得到，别人的页面和网络消息里都没有（${early} 条）`, waiting && early === 0, 1);
await write(1, "火锅");
await write(2, "地铁");
const shown = await text(pages[2], ".converge-tries");
await check(
  "CV-03",
  "三人写完后一起亮出：向日葵、火锅、地铁",
  ["向日葵", "火锅", "地铁"].every((w) => shown.includes(w)),
  2,
);

await write(1, "向日葵");
await check("CV-04", "亮出过的词不能再写", (await text(pages[1], ".converge .error")).includes("已经出现过"), 1);
await write(0, "夏天");
await write(1, "夏天");
await write(2, "夏天！");
const s = (await state()).segment.state;
const done =
  s.phase === "result" && s.results[0]?.tries === 2 && (await text(pages[1], ".converge .answer")).includes("对上了");
await check("CV-05", "第 2 次三人都写「夏天」（标点不同也算）：这一局成功", done, 1);
await click(pages[0], 'button:has-text("再来一局")');
await sleep(300);
await check(
  "CV-06",
  "房主点「再来一局」：新的一局从空白开始",
  !(await has(pages[2], ".converge-tries")) && (await has(pages[2], ".converge input")),
  2,
);
await room.finish("converge");
