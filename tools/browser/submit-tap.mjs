/**
 * Every text field that has its own submit button: with the field focused (keyboard up on a phone,
 * so the room's tab switcher is hidden), does the FIRST tap on the button submit?
 *
 * For each field: tap it, type, tap the button once and watch what leaves the page (a WebSocket
 * command, or a POST for the pages outside a room). If nothing left, the field is blurred and the
 * button tapped again: sent then = the first tap was lost; still nothing = the typed value was
 * refused (inconclusive). The button's position with and without focus is recorded too.
 *
 * Games are driven by the test API (autoplay) until a field shows on someone's screen.
 *   BASE=http://127.0.0.1:3199 node tools/browser/submit-tap.mjs          (server: pnpm dev:test)
 *   BASE=… WIDTH=1366 node tools/browser/submit-tap.mjs                   (mouse on a computer)
 *   GAMES=soup,converge … limits the game list.
 *   DEMO=http://127.0.0.1:4173/ node tools/browser/submit-tap.mjs         (the static demo instead)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:3100";
const WIDTH = Number(process.env.WIDTH ?? 390);
const PHONE = WIDTH < 700;
const OUT = `reports/artifacts/browser/submit-tap/${process.env.OUT ?? "now"}`;
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const results = [];
const WORDS = ["苹果", "香蕉", "西瓜", "葡萄", "橘子", "柠檬", "菠萝", "芒果", "樱桃", "草莓", "石榴", "桃子"];
/** A word not typed before in this run (games refuse repeats). */
const word = () => WORDS[results.length % WORDS.length];
const problems = [];

/** A page with counters of what it sends: WebSocket frames and POST requests. */
async function newPage(label, init) {
  const ctx = await browser.newContext({
    viewport: { width: WIDTH, height: PHONE ? 800 : 860 },
    deviceScaleFactor: 1,
    ...(PHONE ? { isMobile: true, hasTouch: true } : {}),
  });
  if (init) await ctx.addInitScript(init.fn, init.arg);
  const page = await ctx.newPage();
  page.sent = 0;
  page.on("websocket", (ws) => ws.on("framesent", () => page.sent++));
  page.on("request", (r) => r.method() === "POST" && page.sent++);
  page.on("pageerror", (e) => problems.push(`[${label}] page error: ${e.message}`));
  page.on("dialog", (d) => d.accept());
  return page;
}
const press = (loc) => (PHONE ? loc.tap({ timeout: 3000 }) : loc.click({ timeout: 3000 }));
function shownOutsideFields(text) {
  const copy = document.body.cloneNode(true);
  for (const el of copy.querySelectorAll("textarea, input")) el.remove();
  return copy.textContent.includes(text);
}
async function waitSent(page, before) {
  for (let t = 0; t < 20; t++) {
    if (page.sent > before) return true;
    // The static demo sends nothing; there the submitted text showing up on the page (outside the
    // field it was typed in) counts.
    if (page.shows && (await page.evaluate(shownOutsideFields, page.shows))) return true;
    await sleep(100);
  }
  return false;
}
const box = async (loc) => {
  const b = await loc.boundingBox();
  return b ? Math.round(b.y) : null;
};

/** The probe itself. `field` and `button` are locators; `value` is what gets typed. */
async function probe(page, where, field, button, value) {
  // Forms with several fields (three clues, four answers): the others are filled first, the
  // probed field is the one typed last, as a player would.
  const others = page.locator('[data-probe="sibling"]');
  for (let i = 0; i < (await others.count()); i++) await others.nth(i).fill(`${value}${i + 1}`);
  await press(field);
  await field.fill("");
  await page.keyboard.type(value);
  const focused = await field.evaluate((el) => el === document.activeElement);
  const tabsHidden = PHONE
    ? !(await page
        .locator(".room-tabs")
        .isVisible()
        .catch(() => false))
    : null;
  const yFocused = await box(button);
  if (page.demo) page.shows = value;
  const before = page.sent;
  await press(button).catch(() => {});
  const first = await waitSent(page, before);
  let second = null;
  let yBlurred = null;
  if (!first) {
    await field.evaluate((el) => el.isConnected && el.blur()).catch(() => {});
    await sleep(200);
    yBlurred = await box(button).catch(() => null);
    const again = page.sent;
    if (await button.isVisible().catch(() => false)) {
      await press(button).catch(() => {});
      second = await waitSent(page, again);
    }
  }
  const verdict = first ? "ok" : second ? "第一下丢了" : "没发出（值被拒或按钮不可用）";
  const r = { where, value, focused, tabsHidden, yFocused, yBlurred, first, second, verdict };
  results.push(r);
  console.log(
    `${first ? "✓" : second ? "✗" : "?"} ${where} — ${verdict}${yBlurred !== null && yFocused !== null ? ` (按钮 y ${yFocused}→${yBlurred})` : ""}`,
  );
  if (!first) await page.screenshot({ path: `${OUT}/${results.length}-${where.replace(/[\\/:*?"<>| ]/g, "_")}.png` });
  return r;
}

// ---- The static demo (party.traceonsnow.com): DEMO=<where dist-demo is served>. Only its demo
// room has the tab switcher and the chat; its entry form sits on a plain page.
if (process.env.DEMO) {
  const page = await newPage("静态试玩");
  page.demo = true;
  await page.goto(process.env.DEMO);
  await probe(
    page,
    "静态试玩 线下开一桌（房间号）",
    page.locator('input[aria-label="房间号"]'),
    page.locator('form.static-mode button[type="submit"]'),
    "8270",
  );
  await page.goto(process.env.DEMO);
  await page.getByRole("button", { name: "进入演示房间" }).click();
  await page.waitForSelector(".room");
  if (PHONE) await press(page.locator(".room-tabs button").nth(1));
  await probe(
    page,
    "静态试玩 演示房间 聊天「发送」",
    page.locator(".chat-input textarea"),
    page.locator('.chat-input button[type="submit"]'),
    "演示房间里说一句",
  );
  await page.context().close();
  const lost = results.filter((r) => r.verdict === "第一下丢了");
  writeFileSync(
    `${OUT}/submit-tap.json`,
    `${JSON.stringify({ demo: process.env.DEMO, width: WIDTH, results, problems }, null, 2)}\n`,
  );
  for (const p of problems) console.log(`  ! ${p}`);
  await browser.close();
  process.exit(lost.length > 0 ? 1 : 0);
}

// ---- Pages outside a room
{
  const page = await newPage("首页");
  await page.goto(`${BASE}/`);
  const inputs = page.locator("form input");
  await inputs.nth(0).fill("测试");
  await inputs.nth(1).fill("阿明");
  await probe(
    page,
    "首页 建房（管理员密码框）",
    inputs.nth(2),
    page.locator('form button[type="submit"]'),
    "wrong-password",
  );
  await page.context().close();
}
{
  const page = await newPage("/gate");
  await page.goto(`${BASE}/gate`);
  await probe(
    page,
    "/gate 管理员密码页",
    page.locator('input[type="password"]'),
    page.locator('button[type="submit"]'),
    "wrong-password",
  );
  await page.context().close();
}

async function openTestRoom(players) {
  const res = await fetch(`${BASE}/api/test/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ players, names: ["阿明", "小白", "老陈", "琪琪", "大刘", "阿紫", "小周", "老吴"] }),
  });
  const { roomId, seats } = await res.json();
  const api = async (path, body) => {
    const r = await fetch(`${BASE}/api/test/rooms/${roomId}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return r.json();
  };
  const pages = [];
  for (const s of seats) {
    const page = await newPage(s.nickname, {
      fn: ([k, v]) => {
        localStorage.setItem(k, v);
        localStorage.setItem("apr:theme", "mono");
      },
      arg: [`apr:session:${roomId}`, s.sessionToken],
    });
    await page.goto(`${BASE}/room/${roomId}`);
    await page.waitForSelector(".room-bar");
    pages.push(page);
  }
  const close = async () => {
    for (const p of pages) await p.context().close();
  };
  return { roomId, seats, api, pages, close };
}

// ---- Join page (invite link)
{
  const room = await openTestRoom(2);
  const view = await room.api(`/view/${room.seats[0].playerId}`);
  const page = await newPage("加入页");
  await page.goto(`${BASE}/join/${view.inviteToken}`);
  await page.waitForSelector("form input");
  await probe(page, "加入页 昵称", page.locator("form input"), page.locator('form button[type="submit"]'), "新朋友");
  await page.context().close();

  // ---- Lobby: the party's preferences (host) and a player's suggestion; chat
  const [host, guest] = room.pages;
  const blurActive = (p) =>
    p.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
  const showMain = async (p) => {
    if (!PHONE) return;
    await blurActive(p);
    await p.locator(".room-tabs button").first().tap();
  };
  const showChat = async (p) => {
    if (!PHONE) return;
    await blurActive(p);
    await p.locator(".room-tabs button").nth(1).tap();
  };
  await showMain(guest);
  await guest.locator('summary:has-text("调整派对偏好")').click();
  await probe(
    guest,
    "大厅 派对偏好·提建议",
    guest.locator('.prefs input[placeholder^="我的建议"]'),
    guest.locator('.prefs form button[type="submit"]'),
    "想玩魂系",
  );
  await host.locator('summary:has-text("调整派对偏好")').click();
  await probe(
    host,
    "大厅 派对偏好·房主保存",
    host.locator('.prefs input[placeholder^="例如：换换口味"]'),
    host.locator('.prefs button:has-text("保存偏好")'),
    "魂系",
  );
  await showChat(guest);
  await probe(
    guest,
    "聊天 发送",
    guest.locator(".chat-input textarea"),
    guest.locator('.chat-input button[type="submit"]'),
    "大家好",
  );
  await showMain(guest);

  // ---- Settlement: the host's manual adjustment (reason field + 提出方案)
  await room.api("/act", {
    playerId: room.seats[0].playerId,
    command: { type: "startGame", gameId: "estimate", config: {} },
  });
  await sleep(500);
  const seg = (await room.api("/state")).segment;
  await room.api("/act", {
    playerId: room.seats[0].playerId,
    command: { type: "endSegment", segmentId: seg.id, mode: "settle" },
  });
  await host.waitForSelector(".manual-adjust", { timeout: 8000 }).catch(() => {});
  if (await host.locator(".manual-adjust").count()) {
    await host.locator(".manual-adjust summary").click();
    await host.locator('.manual-adjust input[type="number"]').first().fill("1");
    await probe(
      host,
      "结算 手动调分·理由",
      host.locator('.manual-adjust input[placeholder^="理由"]'),
      host.locator('.manual-adjust button:has-text("提出方案")'),
      "补一分",
    );
  } else console.log("? 结算 手动调分 —— 没走到结算页");
  await room.close();
}

// ---- Every game: autoplay until a text field with its own submit button shows on someone's screen.
const FIELD =
  ':is(input:not([type]), input[type="text"], input[type="number"], input[type="search"], textarea):not(:disabled)';
/** Marks the first visible field in the main panel and its submit button; returns its placeholder. */
/** A click that gives up quietly when the screen keeps changing under it. */
const tryClick = (locator) =>
  locator.click({ timeout: 5000 }).then(
    () => true,
    () => false,
  );

async function findField(page) {
  return page.evaluate((sel) => {
    for (const el of document.querySelectorAll("[data-probe]")) el.removeAttribute("data-probe");
    const panel = document.querySelector(".main-panel");
    if (!panel) return null;
    for (const field of panel.querySelectorAll(sel)) {
      const r = field.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (field.closest(".game-toolbar, .lobby, .prefs, .manual-adjust, .options")) continue;
      const form = field.closest("form") ?? field.closest(".answer-row");
      // Many buttons stay disabled until something is typed, so a disabled one still counts.
      const button = form?.querySelector('button[type="submit"]') ?? form?.querySelector("button");
      if (!button) continue;
      // With several fields, probe the last one and fill the rest first.
      const all = [...form.querySelectorAll(sel)].filter((f) => f.getBoundingClientRect().height > 0);
      const last = all.at(-1) ?? field;
      for (const f of all) if (f !== last) f.setAttribute("data-probe", "sibling");
      last.setAttribute("data-probe", "field");
      button.setAttribute("data-probe", "button");
      return {
        key: last.getAttribute("placeholder") || last.getAttribute("aria-label") || last.type,
        numeric: last.type === "number" || ["numeric", "decimal"].includes(last.inputMode),
        text: button.textContent.trim(),
      };
    }
    return null;
  }, FIELD);
}
const ids = process.env.GAMES?.split(",");
const lobby = await openTestRoom(4);
const games = (await lobby.api(`/view/${lobby.seats[0].playerId}`)).games.filter((g) => !ids || ids.includes(g.id));
await lobby.close();
const noField = [];
for (const g of games) {
  const players = Math.min(g.maxPlayers, Math.max(g.minPlayers, 4));
  const room = await openTestRoom(players);
  const host = room.seats[0].playerId;
  const config = g.id === "converge" ? { maxTries: 0 } : {};
  const started = await room.api("/act", { playerId: host, command: { type: "startGame", gameId: g.id, config } });
  if (!started.ok) {
    console.log(`? ${g.name} —— 开不了：${started.error}`);
    await room.close();
    continue;
  }
  const seen = new Set();
  let toolbarDone = false;
  for (let step = 0; step < 30; step++) {
    await sleep(350);
    for (const page of room.pages) {
      const found = await findField(page);
      if (!found || seen.has(found.key)) continue;
      seen.add(found.key);
      await probe(
        page,
        `${g.name} 「${found.text}」（${found.key}）`,
        page.locator('[data-probe="field"]'),
        page.locator('[data-probe="button"]'),
        found.numeric ? "42" : word(),
      );
      break;
    }
    // Once per run: the feedback note under a game.
    if (!toolbarDone && g.id === "estimate") {
      toolbarDone = true;
      const p = room.pages[1];
      const summary = p.locator(".game-toolbar details summary");
      if (await summary.count()) {
        await summary.click();
        await probe(
          p,
          "游戏下方 反馈问题·补充说明",
          p.locator(".game-toolbar details input"),
          p.locator(".game-toolbar details .host-row button").first(),
          "题目有歧义",
        );
      }
    }
    // 海龟汤: the theory form opens from a button under the question field.
    if (g.id === "soup" && !seen.has("theory")) {
      for (const page of room.pages) {
        const open = page.locator(".solve-open:visible");
        if (!(await open.count())) continue;
        // The screen can re-render under the click; try again on the next step.
        if (!(await tryClick(open.first()))) break;
        const found = await findField(page);
        if (found) {
          seen.add("theory");
          await probe(
            page,
            `${g.name} 「${found.text}」（写推理）`,
            page.locator('[data-probe="field"]'),
            page.locator('[data-probe="button"]'),
            word(),
          );
        }
        break;
      }
    }
    // Picking a topic: the picker can open a form to write their own.
    if (!seen.has("custom")) {
      for (const page of room.pages) {
        const own = page.locator(".main-panel button:visible", { hasText: "自己出题" });
        if (!(await own.count())) continue;
        if (!(await tryClick(own.first()))) break;
        const found = await findField(page);
        if (found) {
          seen.add("custom");
          seen.add(found.key);
          await probe(
            page,
            `${g.name} 「${found.text}」（自己出题）`,
            page.locator('[data-probe="field"]'),
            page.locator('[data-probe="button"]'),
            found.numeric ? "42" : word(),
          );
        }
        break;
      }
    }
    const state = await room.api("/state");
    if (!state.segment) break;
    // 海龟汤: only the soup master moves on its own; the others must keep their question field.
    const only = g.id === "soup" ? { players: [state.segment.state.master] } : {};
    await room.api("/autoplay", only);
  }
  if (seen.size === 0) noField.push(g.name);
  await room.close();
}

// 不约而同 with a long history: its field sits in a dock pinned to the bottom of the screen.
if (!ids || ids.includes("converge")) {
  const room = await openTestRoom(4);
  const act = (i, command) => room.api("/act", { playerId: room.seats[i].playerId, command });
  await act(0, { type: "startGame", gameId: "converge", config: { rounds: 1, maxTries: 0 } });
  for (let t = 0; t < 30; t++) {
    for (let i = 0; i < 4; i++) {
      const seg = (await room.api("/state")).segment;
      const action = { type: "write", text: `第${t + 1}回${"甲乙丙丁"[i]}`, step: seg.state.step };
      await act(i, { type: "gameAction", segmentId: seg.id, action });
    }
  }
  await sleep(600);
  const page = room.pages[1];
  const found = await findField(page);
  if (!found) console.log("? 不约而同（长历史）—— 输入栏没出现");
  else
    await probe(
      page,
      "不约而同「写好了」（30 次之后，输入栏钉在屏幕底部）",
      page.locator('[data-probe="field"]'),
      page.locator('[data-probe="button"]'),
      word(),
    );
  await room.close();
}

writeFileSync(
  `${OUT}/submit-tap.json`,
  `${JSON.stringify({ base: BASE, width: WIDTH, at: new Date().toISOString(), results, noField, problems }, null, 2)}\n`,
);
const lost = results.filter((r) => r.verdict === "第一下丢了");
console.log(`\n${results.length} 处：第一下就生效 ${results.filter((r) => r.first).length}，第一下丢了 ${lost.length}`);
console.log(`没有文本输入（或测试机器人没走到）：${noField.join("、")}`);
for (const p of problems) console.log(`  ! ${p}`);
await browser.close();
process.exit(lost.length > 0 ? 1 : 0);
