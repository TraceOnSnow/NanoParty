/**
 * Phones: keep the page as tall as what is actually visible above the on-screen keyboard.
 * Android shrinks the page itself (interactive-widget in index.html). iOS Safari leaves the page
 * full height and slides it up under the keyboard, which pushes a game's header and countdown off
 * the screen; `--app-h` follows the visible height so the room can lay itself out inside it.
 *
 * Once the room is shorter, the field being typed in can end up below the bottom of its scrolling
 * panel (iOS only scrolled the page, which is undone here), so it is brought back into view.
 */
export function followKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  let frame = 0;
  const update = () => {
    // Pinch-zoom also changes the visible size; only follow it at normal scale.
    if (Math.abs(vv.scale - 1) > 0.01) return;
    root.style.setProperty("--app-h", `${Math.round(vv.height)}px`);
    // Undo the slide iOS applied to bring the focused field into view; the layout already fits.
    if (vv.offsetTop > 0) window.scrollTo(0, 0);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => revealTyping());
  };
  vv.addEventListener("resize", update);
  vv.addEventListener("scroll", update);
  update();
}

/** Scrolls the focused text field into view inside its panel, if it is out of sight. */
export function revealTyping(doc: Document = document) {
  const field = doc.activeElement;
  if (!(field instanceof HTMLElement) || !field.matches("input, textarea, [contenteditable]")) return;
  const r = field.getBoundingClientRect();
  const panel = field.closest(".main-panel, .side-panel")?.getBoundingClientRect();
  const top = Math.max(0, panel?.top ?? 0);
  const win = doc.defaultView;
  const visible = win?.visualViewport?.height ?? win?.innerHeight ?? r.bottom;
  const bottom = Math.min(visible, panel?.bottom ?? r.bottom);
  if (r.top >= top && r.bottom <= bottom) return;
  field.scrollIntoView({ block: "nearest" });
}
