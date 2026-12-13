/**
 * Interface themes. A theme is only a look: CSS variables and skin rules in themes.css keyed by
 * `<html data-theme="…">`. The choice is per device (localStorage) and never sent to the server.
 */
export const THEMES = [
  { id: "party", name: "派对舞台", note: "黄底粉点、粗描边", color: "#ffd23f" },
  { id: "arcade", name: "霓虹街机", note: "深色底、霓虹描边，夜里不刺眼", color: "#0b0a1a" },
  { id: "kraft", name: "牛皮纸桌游", note: "牛皮纸桌面、米色卡片、印章红", color: "#b98d5c" },
  { id: "mono", name: "极简黑白", note: "默认：白纸黑字，只留一个蓝色强调", color: "#f4f4f1" },
  { id: "pocket", name: "像素掌机", note: "四色绿屏、方角像素边", color: "#c4d79b" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];
const KEY = "apr:theme";
/** What a device sees until someone picks another look. */
export const DEFAULT_THEME: ThemeId = "mono";
const known = (id: unknown): id is ThemeId => THEMES.some((t) => t.id === id);

export function currentTheme(): ThemeId {
  const id = document.documentElement.dataset.theme;
  return known(id) ? id : "party"; // no attribute = the base stylesheet, which is 派对舞台
}

/** Applies a theme to the page and remembers it on this device. */
export function applyTheme(id: ThemeId, remember = true) {
  const root = document.documentElement;
  if (id === "party") delete root.dataset.theme;
  else root.dataset.theme = id;
  // The phone's browser bar follows the theme.
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.append(meta);
  }
  meta.content = THEMES.find((t) => t.id === id)?.color ?? "#f4f4f1";
  if (!remember) return;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Private mode or storage disabled: the theme still applies for this visit.
  }
}

/** Restores the theme saved on this device; runs before the first render to avoid a flash. */
export function restoreTheme() {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    saved = null;
  }
  applyTheme(known(saved) ? saved : DEFAULT_THEME, false);
}
