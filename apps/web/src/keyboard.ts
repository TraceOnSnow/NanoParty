/**
 * Phones: keep the page as tall as what is actually visible above the on-screen keyboard.
 * Android shrinks the page itself (interactive-widget in index.html). iOS Safari leaves the page
 * full height and slides it up under the keyboard, which pushes a game's header and countdown off
 * the screen; `--app-h` follows the visible height so the room can lay itself out inside it.
 */
export function followKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const update = () => {
    // Pinch-zoom also changes the visible size; only follow it at normal scale.
    if (Math.abs(vv.scale - 1) > 0.01) return;
    root.style.setProperty("--app-h", `${Math.round(vv.height)}px`);
    // Undo the slide iOS applied to bring the focused field into view; the layout already fits.
    if (vv.offsetTop > 0) window.scrollTo(0, 0);
  };
  vv.addEventListener("resize", update);
  vv.addEventListener("scroll", update);
  update();
}
