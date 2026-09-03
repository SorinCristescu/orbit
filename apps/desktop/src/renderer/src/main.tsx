import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import "./globals.css";
import { startTelemetry } from "./telemetry";
import { bootTheme } from "@orbit/ui";

// Before the first paint, and bundled so the production CSP (script-src
// 'self') allows it where an inline <script> would be blocked.
bootTheme();

startTelemetry();

const root = document.getElementById("root");
if (root === null) throw new Error("#root missing from index.html");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
