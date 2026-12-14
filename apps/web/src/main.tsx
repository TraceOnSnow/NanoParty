import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { followKeyboard } from "./keyboard.ts";
import { restoreTheme } from "./theme.ts";
import "./styles.css";
import "./themes.css";

restoreTheme();
followKeyboard();

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
