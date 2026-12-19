/**
 * One phone screenshot per game, to compare how finished each screen looks.
 * One room of four; each game is started, the test players make a few moves, the second
 * player's screen is kept, and the game is abandoned before the next one.
 *   BASE=http://127.0.0.1:3199 WIDTH=390 node tools/browser/survey.mjs [game ids…]
 */
import { readdirSync } from "node:fs";

process.env.WIDTH ??= "390";
const { openRoom, sleep } = await import("./lib.mjs");

const OUT = `reports/artifacts/browser/survey/${process.env.OUT ?? "now"}`;
const names = ["阿明", "小白", "老陈", "琪琪"];
const room = await openRoom({ players: 4, names, outDir: OUT, theme: process.env.THEME ?? "mono", shots: "all" });
const { pages, api, seats, state } = room;
const host = seats[0].playerId;
const act = (command) => api("/act", { playerId: host, command });

const ids = process.argv.slice(2);
const games =
  ids.length > 0
    ? ids
    : readdirSync("packages/games/src", { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name);
const moves = Number(process.env.MOVES ?? 3);
for (const id of games) {
  const started = await act({ type: "startGame", gameId: id });
  if (!started?.ok) {
    console.log(`- ${id}: not started (${started?.error ?? JSON.stringify(started)})`);
    continue;
  }
  for (let i = 0; i < moves; i++) {
    await api("/autoplay", {});
    await sleep(120);
  }
  await sleep(600);
  await pages[1].screenshot({ path: `${OUT}/${id}.png`, fullPage: true });
  const seg = (await state()).segment;
  console.log(`✓ ${id} ${seg?.state?.phase ?? ""}`);
  if (seg) await act({ type: "endSegment", segmentId: seg.id, mode: "abandon" });
  await sleep(400);
}
await room.finish("survey");
