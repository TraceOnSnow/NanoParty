/**
 * The room bar on a narrow phone (360px) with a long room name: in the lobby the name is shown
 * whole; in a game the game's name, its rules and the host's button all fit on the one line.
 *   BASE=http://localhost:3199 node tools/browser/roombar.mjs      (server: pnpm dev:test)
 */
process.env.WIDTH ??= "360";
const { openRoom, sleep } = await import("./lib.mjs");

const OUT = `reports/artifacts/browser/roombar/${process.env.OUT ?? "now"}`;
const THEMES = (process.env.THEMES ?? "mono,party,arcade,kraft,pocket").split(",");
const ROOM = "周五晚上大学室友毕业十周年线上聚会";

/** Elements of the bar that are cut off: clipped text, or sticking out of the screen. */
const clipped = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".room-bar > *")]
      .filter((el) => el.checkVisibility())
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return el.scrollWidth > el.clientWidth + 1 || r.left < -1 || r.right > window.innerWidth + 1;
      })
      .map((el) => (el.textContent ?? "").trim().slice(0, 12)),
  );

let bad = 0;
for (const theme of THEMES) {
  const room = await openRoom({ players: 3, outDir: `${OUT}/${theme}`, theme, shots: "all", roomName: ROOM });
  const { pages, api, seats, check } = room;
  const act = (who, command) => api("/act", { playerId: seats[who].playerId, command });
  await sleep(400);
  const lobby = await clipped(pages[0]);
  await check(
    "RB-01",
    `［${theme}］大厅：房间名完整显示${lobby.length ? `（被截：${lobby.join("，")}）` : ""}`,
    lobby.length === 0,
  );
  await act(0, { type: "startGame", gameId: "meld", config: { turnSeconds: 0 } });
  await pages[0].waitForSelector(".meld");
  await sleep(400);
  for (const who of [0, 1]) {
    const cut = await clipped(pages[who]);
    await check(
      "RB-02",
      `［${theme}］游戏中（${who === 0 ? "房主" : "玩家"}）：顶栏没有被截断的东西${cut.length ? `（被截：${cut.join("，")}）` : ""}`,
      cut.length === 0,
      who,
    );
  }
  bad += await room.finish(`roombar-${theme}`, { exit: false });
}
process.exit(bad > 0 ? 1 : 0);
