import type { OverlayInfo, Rect } from "@shared/ipc";

/**
 * PRD §5 F4: region drag (+ arrow nudge, ↵ confirm, Esc cancel) and the
 * keyboard-driven window picker. Plain DOM on purpose — this page must be on
 * screen within a frame of the hotkey, and it has no state worth a framework.
 */

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`overlay: #${id} missing`);
  return el as T;
};

const NUDGE = 1;
const NUDGE_FAST = 10;

function displayAt(info: OverlayInfo, x: number, y: number) {
  const sx = x + info.origin.x;
  const sy = y + info.origin.y;
  // Undefined in the dead zone between non-rectangular display layouts:
  // there are no pixels there, so nothing can be captured.
  return info.displays.find(
    (d) => sx >= d.bounds.x && sx < d.bounds.x + d.bounds.width && sy >= d.bounds.y && sy < d.bounds.y + d.bounds.height,
  );
}

function region(info: OverlayInfo): void {
  const root = $("region");
  const sel = $("sel");
  const label = $("label");
  $("hint").textContent = "Drag to select · arrows nudge (⇧ ×10) · ↵ capture · Esc cancel";

  let start: { x: number; y: number } | null = null;
  let rect: Rect | null = null;
  let dragging = false;

  const paint = () => {
    if (rect === null) return;
    sel.dataset["live"] = "";
    Object.assign(sel.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    label.textContent = `${Math.round(rect.width)} × ${Math.round(rect.height)}`;
  };

  root.addEventListener("mousedown", (e) => {
    start = { x: e.clientX, y: e.clientY };
    dragging = true;
    rect = { x: e.clientX, y: e.clientY, width: 0, height: 0 };
    paint();
  });
  root.addEventListener("mousemove", (e) => {
    if (!dragging || start === null) return;
    rect = {
      x: Math.min(start.x, e.clientX),
      y: Math.min(start.y, e.clientY),
      width: Math.abs(e.clientX - start.x),
      height: Math.abs(e.clientY - start.y),
    };
    paint();
  });
  root.addEventListener("mouseup", () => {
    dragging = false;
  });

  const confirm = () => {
    if (rect === null || rect.width < 2 || rect.height < 2) return;
    const display = displayAt(info, rect.x, rect.y);
    if (display === undefined) return;
    // F4 AC1: the rect is clamped to the display it started on and expressed
    // relative to that display, in DIP; main scales by that display's factor.
    const local = {
      x: Math.max(0, rect.x + info.origin.x - display.bounds.x),
      y: Math.max(0, rect.y + info.origin.y - display.bounds.y),
      width: rect.width,
      height: rect.height,
    };
    local.width = Math.min(local.width, display.bounds.width - local.x);
    local.height = Math.min(local.height, display.bounds.height - local.y);
    if (local.width < 2 || local.height < 2) return;
    void window.orbit.overlay.done({ kind: "region", displayId: display.id, rect: local });
  };

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return void window.orbit.overlay.done({ kind: "cancel" });
    if (e.key === "Enter") return confirm();
    if (rect === null) return;
    const step = e.shiftKey ? NUDGE_FAST : NUDGE;
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (move === undefined) return;
    e.preventDefault();
    // ⌥ + arrows resizes instead of moving: the second most common fix-up
    // after a slightly-short drag.
    if (e.altKey) rect = { ...rect, width: Math.max(2, rect.width + (move[0] ?? 0)), height: Math.max(2, rect.height + (move[1] ?? 0)) };
    else rect = { ...rect, x: rect.x + (move[0] ?? 0), y: rect.y + (move[1] ?? 0) };
    paint();
  });
}

function picker(info: OverlayInfo): void {
  const picker = $("picker");
  const list = $("list");
  $("hint").textContent = "↑/↓ choose a window · ↵ capture · Esc cancel";
  picker.dataset["live"] = "";

  let index = 0;
  const items = info.sources.map((s, i) => {
    const el = document.createElement("div");
    el.className = "item";
    el.setAttribute("role", "option");
    const img = document.createElement("img");
    img.src = s.thumbnail;
    img.alt = "";
    const name = document.createElement("span");
    name.textContent = s.name;
    el.append(img, name);
    el.addEventListener("mousemove", () => select(i));
    el.addEventListener("click", () => confirm());
    list.append(el);
    return el;
  });

  const select = (i: number) => {
    index = (i + items.length) % items.length;
    items.forEach((el, j) => el.setAttribute("aria-selected", String(j === index)));
    items[index]?.scrollIntoView({ block: "nearest" });
  };
  const confirm = () => {
    const source = info.sources[index];
    if (source !== undefined) void window.orbit.overlay.done({ kind: "window", sourceId: source.id });
  };
  select(0);

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return void window.orbit.overlay.done({ kind: "cancel" });
    if (e.key === "Enter") return confirm();
    if (e.key === "ArrowDown") return select(index + 1);
    if (e.key === "ArrowUp") return select(index - 1);
  });
}

const info = await window.orbit.overlay.info();
if (info.mode === "region") region(info);
else picker(info);
