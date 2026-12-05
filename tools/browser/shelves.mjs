/**
 * Browser run for the lobby's game shelves: every game sits under a heading, a shelf button
 * narrows the list, and a game can still be started from a narrowed list.
 *   node tools/browser/shelves.mjs      (server: pnpm dev:test)
 */
import { has, openRoom, sleep } from "./lib.mjs";

// Lobby screenshots can show a server's private game notes, so this run keeps them out of the repo.
const room = await openRoom({ players: 3, outDir: "reports/artifacts/media-frames/shelves" });
const { pages, check, state } = room;
const [host] = pages;
const total = (await state()).games?.length ?? (await host.locator(".game-tile").count());
const tiles = await host.locator(".game-tile").count();
const heads = await host.locator(".shelf-name").allInnerTexts();
await check(
  "SH-01",
  `大厅分成 ${heads.length} 类（${heads.join("、")}），共 ${tiles} 款`,
  heads.length === 5 && tiles === total,
);
await host.locator('.shelf-tab:has-text("卡牌")').click();
await sleep(200);
const cards = await host.locator(".game-tile .cover-name").allInnerTexts();
await check(
  "SH-02",
  `点「卡牌」只剩 ${cards.length} 款，含数牌拆拼、不含谁是卧底`,
  cards.includes("数牌拆拼") && !cards.includes("谁是卧底"),
);
await host.locator(".game-tile", { has: host.locator('.cover-name:text-is("数牌拆拼")') }).click();
await host.locator(".game-detail button.primary").click();
await host.waitForSelector(".meld");
await check("SH-03", "从筛选后的列表里开始了游戏", await has(pages[1], ".meld"), 1);
await room.finish("shelves");
