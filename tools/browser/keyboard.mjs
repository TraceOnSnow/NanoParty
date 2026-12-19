/**
 * The on-screen keyboard, as far as a desktop browser can stand in for it. A field is focused on
 * a full-height phone screen, then the keyboard "opens" (the order a real phone does it in), and
 * the field must still be in sight. Two keyboards:
 *  - Android style: the screen itself shrinks (the browser window is resized);
 *  - iOS style: the page keeps its full height and only `visualViewport` reports the smaller
 *    visible area, the way Safari does it. This one is imitated by replacing `visualViewport`
 *    before the app loads; what Safari really does (its own scrolling, timing) needs an iPhone.
 *   BASE=http://localhost:3199 node tools/browser/keyboard.mjs      (server: pnpm dev:test)
 */
process.env.WIDTH ??= "390";
const { openRoom, sleep } = await import("./lib.mjs");

const OUT = `reports/artifacts/browser/keyboard/${process.env.OUT ?? "now"}`;
const names = ["阿明", "小白", "老陈", "琪琪"];
const room = await openRoom({ players: 4, names, outDir: OUT, theme: process.env.THEME ?? "mono", shots: "failed" });
const { pages, api, seats, state, check } = room;
const act = (who, command) => api("/act", { playerId: seats[who].playerId, command });
const segment = async () => (await state()).segment;

const FULL = { width: 390, height: 800 };
const IOS_KEYBOARD = 430;
const KEYBOARD = { width: 390, height: 430 };

/** Whether the focused field is fully inside its scrolling panel and the screen. */
const focusedInSight = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || !el.matches("input, textarea")) return false;
    const r = el.getBoundingClientRect();
    const panel = el.closest(".main-panel, .side-panel")?.getBoundingClientRect();
    const h = window.visualViewport?.height ?? window.innerHeight;
    return r.height > 0 && r.top >= (panel?.top ?? 0) - 1 && r.bottom <= Math.min(h, panel?.bottom ?? h) + 1;
  });

async function typeWithKeyboard(id, text, page, selector, prepare) {
  await page.setViewportSize(FULL);
  await sleep(300);
  await prepare?.();
  await page.locator(selector).focus();
  await sleep(300);
  await page.setViewportSize(KEYBOARD);
  await sleep(600);
  await page.screenshot({ path: `${OUT}/${id}.png` });
  await check(id, text, await focusedInSight(page), pages.indexOf(page));
  await page.locator(selector).blur();
  await page.setViewportSize(FULL);
}

/** iOS style: the visible area shrinks while the page does not. */
async function iosKeyboard(page, height) {
  await page.evaluate((h) => window.__keyboard(h), height);
}
for (const page of pages) {
  await page.context().addInitScript(() => {
    const real = window.visualViewport;
    const listeners = [];
    let height = null;
    const fake = {
      get height() {
        return height ?? real.height;
      },
      get width() {
        return real.width;
      },
      get scale() {
        return real.scale;
      },
      get offsetTop() {
        return 0;
      },
      addEventListener(type, fn) {
        listeners.push([type, fn]);
        real.addEventListener(type, fn);
      },
      removeEventListener(type, fn) {
        real.removeEventListener(type, fn);
      },
    };
    Object.defineProperty(window, "visualViewport", { get: () => fake });
    window.__keyboard = (h) => {
      height = h;
      for (const [type, fn] of listeners) if (type === "resize") fn(new Event("resize"));
    };
  });
  await page.reload();
  await page.waitForSelector(".lobby");
}

// 不约而同 after a few tries: the field sits under a growing sheet.
await act(0, { type: "startGame", gameId: "converge", config: { rounds: 3, maxTries: 10, writeSeconds: 0 } });
await pages[1].waitForSelector(".converge input");
for (let t = 0; t < 8; t++) {
  const seg = await segment();
  for (let i = 0; i < 4; i++) {
    await act(i, {
      type: "gameAction",
      segmentId: seg.id,
      action: { type: "write", text: `词${t}${"甲乙丙丁"[i]}`, step: seg.state.step },
    });
  }
}
await sleep(500);
await typeWithKeyboard(
  "KB-01",
  "不约而同第 9 次，输入框在屏幕最下面：点它后键盘升起，输入框仍在屏内",
  pages[1],
  ".converge input",
  // The field at the very bottom of the screen, where a thumb taps it.
  () => pages[1].locator(".converge input").evaluate((el) => el.scrollIntoView({ block: "end" })),
);

// The same, with an iOS style keyboard.
await pages[1].locator(".converge input").evaluate((el) => el.scrollIntoView({ block: "end" }));
await pages[1].locator(".converge input").focus();
await sleep(300);
await iosKeyboard(pages[1], IOS_KEYBOARD);
await sleep(600);
await pages[1].screenshot({ path: `${OUT}/KB-03.png` });
await check(
  "KB-03",
  "同上，iOS 方式（页面不变矮，只是可见区域变小）：输入框仍在可见区域内",
  await focusedInSight(pages[1]),
  1,
);
await iosKeyboard(pages[1], null);
await pages[1].locator(".converge input").blur();
await sleep(300);

// The chat, on its own tab.
await pages[2].locator(".room-tabs button", { hasText: "聊天" }).click();
await typeWithKeyboard("KB-02", "聊天页：点输入框后键盘升起，输入框仍在屏内", pages[2], ".chat-input textarea");

await room.finish("keyboard");
