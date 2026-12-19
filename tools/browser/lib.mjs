/**
 * Helpers for browser acceptance runs: several ISOLATED browser contexts, one per player,
 * each holding its own session token — the same as four people on four computers.
 * Rooms are created through /api/test (TEST_MODE instances only).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

export const BASE = process.env.BASE ?? "http://localhost:3100";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * `theme`: interface theme id stored on every player's device (default: the built-in look).
 * `shots`: "all" keeps a screenshot for every check, "failed" only for checks that fail.
 * `roomName`: the room's name (default: the server's test name).
 */
export async function openRoom({ players = 4, names, outDir, theme, shots = "all", roomName }) {
  mkdirSync(outDir, { recursive: true });
  const res = await fetch(`${BASE}/api/test/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ players, names, roomName }),
  });
  if (!res.ok) throw new Error(`cannot create a test room (is the server running with TEST_MODE=true?) ${res.status}`);
  const { roomId, seats } = await res.json();
  // CHROMIUM_PATH: use an already installed Chromium when Playwright's own download is missing.
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const problems = [];
  const network = [];
  const pages = [];
  for (const [i, seat] of seats.entries()) {
    // WIDTH=390 reviews the phone layout.
    const width = Number(process.env.WIDTH ?? 1366);
    const phone = width < 700;
    const context = await browser.newContext({
      viewport: { width, height: phone ? 800 : 860 },
      ...(phone ? { isMobile: true, hasTouch: true } : {}),
    });
    await context.addInitScript(
      ([k, v, t]) => {
        localStorage.setItem(k, v);
        if (t) localStorage.setItem("apr:theme", t);
      },
      [`apr:session:${roomId}`, seat.sessionToken, theme ?? ""],
    );
    const page = await context.newPage();
    page.on("pageerror", (e) => problems.push(`[${seat.nickname}] page error: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && problems.push(`[${seat.nickname}] console: ${m.text()}`));
    page.on("dialog", (d) => d.accept());
    // Everything the server pushes to this player, for leak checks.
    page.on("websocket", (ws) => ws.on("framereceived", (f) => network.push({ player: i, data: String(f.payload) })));
    await page.goto(`${BASE}/room/${roomId}`);
    await page.waitForSelector(".lobby");
    pages.push(page);
  }
  const api = async (path, body) => {
    const r = await fetch(`${BASE}/api/test/rooms/${roomId}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return r.json();
  };
  const results = [];
  /** Records one acceptance check; `evidence` is a screenshot name taken from player `who`. */
  async function check(id, text, ok, who = 0) {
    const file = `${id}-${results.filter((r) => r.id === id).length + 1}.png`;
    const keep = shots === "all" || !ok;
    if (keep) await pages[who].screenshot({ path: `${outDir}/${file}`, fullPage: true });
    results.push({ id, text, ok: Boolean(ok), evidence: keep ? file : null });
    console.log(`${ok ? "✓" : "✗"} ${id} ${text}`);
  }
  return {
    roomId,
    seats,
    pages,
    problems,
    network,
    api,
    check,
    results,
    state: () => api("/state"),
    /** Index of the player who holds `playerId`. */
    indexOf: (playerId) => seats.findIndex((s) => s.playerId === playerId),
    /** Writes the report and closes the browser; exits the process unless `exit` is false. */
    async finish(name, { exit = true } = {}) {
      const failed = results.filter((r) => !r.ok);
      writeFileSync(
        `${outDir}/${name}.json`,
        `${JSON.stringify({ name, base: BASE, roomId, theme: theme ?? null, at: new Date().toISOString(), results, problems }, null, 2)}\n`,
      );
      console.log(
        `\n${name}: ${results.length - failed.length}/${results.length} checks ok, ${problems.length} page problems`,
      );
      for (const p of problems) console.log(`  ! ${p}`);
      await browser.close();
      const bad = failed.length + problems.length;
      if (exit) process.exit(bad > 0 ? 1 : 0);
      return bad;
    },
  };
}

/** Clicks the first visible, enabled match. Returns false if there is none within the timeout. */
export async function click(page, selector, timeout = 4000) {
  const loc = page.locator(selector).locator("visible=true").first();
  try {
    await loc.waitFor({ timeout });
    await loc.click({ timeout });
    await sleep(250);
    return true;
  } catch {
    return false;
  }
}

export const has = async (page, selector) => (await page.locator(selector).locator("visible=true").count()) > 0;
export const text = async (page, selector) => (await page.locator(selector).allInnerTexts()).join("\n");

/** Starts a game from the lobby: choose its tile, then press the start button of the detail panel. */
export async function startGame(page, name) {
  await page.locator(".game-tile", { has: page.locator(`.cover-name:text-is("${name}")`) }).click();
  await page.locator(".game-detail button.primary").click();
}
