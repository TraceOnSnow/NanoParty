import { useState } from "react";
import { applyTheme, currentTheme, THEMES, type ThemeId } from "../theme.ts";

/** Interface theme for this device only; nobody else in the room sees the choice. */
export function ThemePicker() {
  const [theme, setTheme] = useState<ThemeId>(currentTheme);
  return (
    <details className="card theme-picker">
      <summary>
        <strong>界面主题</strong>
        <span className="muted small"> · {THEMES.find((t) => t.id === theme)?.name}（只改这台设备）</span>
      </summary>
      <div className="theme-options">
        {THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={t.id === theme}
            className={t.id === theme ? "theme-option on" : "theme-option"}
            onClick={() => {
              applyTheme(t.id);
              setTheme(t.id);
            }}
          >
            <span className="theme-swatch" data-swatch={t.id} aria-hidden="true" />
            <span>
              <strong>{t.name}</strong>
              <span className="muted small">{t.note}</span>
            </span>
          </button>
        ))}
      </div>
    </details>
  );
}
