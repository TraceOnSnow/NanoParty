/**
 * Sending a chat message on a phone: type, then tap 发送 / 发送并找 AI while the field still has
 * focus (the keyboard is up). The tap must send on the first try. Also checks Enter, that the tab
 * switcher stays out of the way while typing, and (WIDTH=1366) a mouse click on a computer.
 *   BASE=http://127.0.0.1:3199 node tools/browser/chat-send.mjs            (server: pnpm dev:test)
 *   BASE=… WIDTH=1366 node tools/browser/chat-send.mjs
 */
process.env.WIDTH ??= "390";
const { openRoom, sleep } = await import("./lib.mjs");

const phone = Number(process.env.WIDTH) < 700;
const OUT = `reports/artifacts/browser/chat-send/${process.env.OUT ?? "now"}`;
const room = await openRoom({ players: 2, names: ["阿明", "小白"], outDir: OUT, theme: "mono", shots: "failed" });
const { pages, check } = room;
const page = pages[1];
const field = page.locator(".chat-input textarea");
const press = (loc) => (phone ? loc.tap() : loc.click());
/** True once the other player's chat list shows the message (it went through the server). */
const sent = async (text) => {
  for (let t = 0; t < 20; t++) {
    if ((await pages[0].locator(".chat-list .text").allTextContents()).includes(text)) return true;
    await sleep(100);
  }
  return false;
};
const tabsShown = () => page.locator(".room-tabs").isVisible();
const focused = () => field.evaluate((el) => el === document.activeElement);

if (phone) await press(page.locator(".room-tabs button").nth(1));
await page.waitForSelector(".chat-input textarea");

// Typing: the field has focus, the tab switcher gives its row to the keyboard (as before).
await press(field);
await page.keyboard.type("第一句");
await check("CS-01", "打字时输入框有焦点，底部标签让出位置", (await focused()) && (!phone || !(await tabsShown())), 1);

// The first tap on 发送 sends; the field empties and keeps focus, so the keyboard stays up.
await press(page.locator('.chat-input button[type="submit"]'));
await check("CS-02", "输入框有焦点时点一下「发送」就发出", await sent("第一句"), 1);
await check(
  "CS-03",
  "发送后输入框清空、焦点留在输入框，标签仍让出位置",
  (await field.inputValue()) === "" && (await focused()) && (!phone || !(await tabsShown())),
  1,
);

// Enter still sends (starting from an empty field whatever happened above).
await press(field);
await field.fill("");
await page.keyboard.type("第二句");
await page.keyboard.press("Enter");
await check("CS-04", "回车发送", (await sent("第二句")) && (await field.inputValue()) === "", 1);

// 发送并找 AI, when the room has AI: same first tap.
const ask = page.locator(".chat-input .ask-ai");
if (await ask.isEnabled()) {
  await press(field);
  await field.fill("");
  await page.keyboard.type("@AI 第三句");
  await press(ask);
  await check("CS-05", "输入框有焦点时点一下「发送并找 AI」就发出", await sent("@AI 第三句"), 1);
}

// Leaving the field (tapping elsewhere) brings the tabs back.
await press(page.locator(".chat-list"));
await sleep(200);
await check("CS-06", "离开输入框后底部标签回来", !phone || (await tabsShown()), 1);

await room.finish("chat-send");
