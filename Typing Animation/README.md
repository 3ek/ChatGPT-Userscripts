# ChatGPT • Disable typing animations

*A Tampermonkey/Greasemonkey userscript that suppresses typing/streaming in ChatGPT to save CPU, with themed UI, top‑right anchoring, switches, and off‑screen optimization.*

**Version:** 1.3.0  
**Author:** 3ek (Arkadiusz Gryska)

---

## Overview

This userscript removes most rendering work during message streaming by temporarily hiding the assistant’s message content and showing a minimal overlay (_“Generating text (… characters)”_). It also applies **off‑screen optimization** (`content-visibility:auto`) to old, non‑visible turns to cut layout/paint cost on long threads. Settings persist in `localStorage`. A top‑right control panel (under the page header) lets you tweak behavior without overlapping other custom panels.

---

## Key features

- **Render suppression modes**
  - **ContentVis** *(default)* — `content-visibility:hidden` + `contain-intrinsic-size` placeholder; excellent CPU savings and stable reveal.
  - **Display:none** — strongest streaming reduction, single reflow on reveal.
  - **Visibility** — `visibility:hidden`; smoothest reveal, but higher CPU while streaming.

- **Off‑screen optimization (ON by default)**  
  Non‑visible conversation turns get `content-visibility:auto` and an intrinsic size hint (e.g. `auto 600px`) so the browser defers layout/paint until you scroll near them.

- **Lightweight overlay + counter**  
  Updates at a configurable interval (default **1800 ms**) with soft/hard safety caps to avoid heavy counting.

- **Themed, anchored panel (no overlap)**  
  Panel is docked **top‑right under `#page-header`** and uses a shared anchoring helper to avoid overlap with other panels (stacking via data attributes).

- **Switch-style toggles** for main options (enable/disable, live counter, off‑screen optimization).

- **Panic toggle:** `Ctrl + Alt + X` globally enables/disables suppression.

---

## Installation

1. Install **Tampermonkey** (Chrome/Edge/Brave/Opera/Firefox) or **Violentmonkey**.
2. Create a new userscript.
3. Paste the script source (`v1.3.0`).
4. Save, then open/refresh **chat.openai.com** or **chatgpt.com**.

> The script only interacts with the page DOM. **No network requests** and no special grants required.

---

## Usage

### Panel & controls

The panel appears at the **top‑right**, directly **under the page header**. Collapse it with `⮞`; expand via the small tab `⮜`.

Controls:

- **Disable typing** (switch) — main on/off.
- **Mode** — `ContentVis (hidden)` / `Display:none` / `Visibility`.
- **Quiet (ms)** — idle time without mutations before reveal (default **700**).
- **Live counter** (switch) — enable/disable overlay counter (default **ON**).
- **Every (ms)** — counter update interval (default **1800**).
- **Offscreen opt.** (switch) — enable/disable off‑screen optimization (default **ON**).
- **Apply** — **saves** settings and applies changes.

> Switches provide instant visual feedback; **changes are persisted and enforced only after clicking “Apply.”**

### Keyboard shortcut

- **Ctrl + Alt + X** — quick global toggle.

---

## How it works

- On a new assistant turn, the script:
  1. Estimates a placeholder height from the previous assistant turn (bounded 280–1000 px) to keep layout stable.
  2. Applies the selected **render suppression** mode:
     - `content-visibility:hidden` + `contain-intrinsic-size` *(default)*, or
     - `display:none`, or
     - `visibility:hidden` (via a wrapper class).
  3. Displays a minimal overlay with an optional character **counter**.
  4. When the DOM has been **quiet for `Quiet (ms)`** and the Stop button is gone, it **reveals** the content and removes the overlay.

- **Off‑screen optimization** uses an `IntersectionObserver` (`rootMargin: "200px 0px 600px 0px"`) to toggle `content-visibility:auto` on distant turns; the currently streaming turn is never marked off‑screen.

- The **anchoring helper** `window.__chxAnchorTopRightUnderHeader(el, { tab, gap })` pins the panel under the header and computes vertical offsets so multiple panels don’t collide. Panels declare:
  - `data-chx-dock="tr"` (top‑right),
  - `data-chx-group="notype-panel"` (unique per panel family),
  - `data-chx-role="panel"` / `"tab"`,
  - `data-chx-stack="10"` (lower = closer to header).

---

## Performance guidance

- **Lowest CPU while streaming:** `ContentVis (hidden)` *(default)* and `Display:none)`.
- **Smoothest reveal:** `Visibility` (but higher streaming CPU).
- **Long threads:** keep **Offscreen opt.** ON to cut layout/paint work for distant messages.
- Counter is deliberately **lightweight**: lower per‑flush budgets and **soft cap (~200k)** + **hard cap (1M)** to prevent spikes.

---

## Defaults & storage keys

All settings persist in `localStorage`:

| Key                 | Default       | Meaning |
|---------------------|---------------|---------|
| `chx-nt-enabled`    | `"1"`         | Master enable (switch). |
| `chx-nt-mode`       | `"contentvis"`| Mode: `"contentvis" \| "displaynone" \| "visibility"`. |
| `chx-nt-quietms`    | `700`         | Idle ms before reveal. |
| `chx-nt-interval`   | `1800`        | Counter update interval (ms). |
| `chx-nt-counter`    | `"1"`         | Live counter on/off. |
| `chx-nt-collapsed`  | `"0"`         | Panel collapsed state. |
| `chx-nt-offscreen`  | `"1"`         | Off‑screen optimization on/off. |

**Reset:** remove these keys in DevTools → `Application` → `Local Storage`, then refresh.

---

## Styling & theme

The panel uses ChatGPT theme tokens with fallbacks:

- Background: `--bg-primary` → `--token-bg-primary` → `#1c1c21`
- Border: `--bg-secondary` → `rgba(255,255,255,.12)`
- Text: `--black-theme-submit-btn-text` → `--black-theme-user-msg-text` → `#fff`
- Accent (switch ON): `--token-accent` → `#60a5fa`

Inputs inherit text color and set `caret-color` for visibility in dark themes.

---

## Compatibility

- **Chromium** (Chrome/Edge/Brave/Opera): full `content-visibility` support.
- **Firefox**: newer versions support `content-visibility`; if unsupported, the script **falls back** to `display:none` for the hidden mode and disables off‑screen CV behavior.
- Uses: `MutationObserver`, `IntersectionObserver`, `ResizeObserver`, `requestAnimationFrame`, `localStorage`.

---

## Troubleshooting

- **Panels overlap** — Ensure panels have **unique** `data-chx-group` and sensible `data-chx-stack`; the anchoring helper spaces them automatically.
- **ContentVis ineffective** — Your browser may not fully support `content-visibility`. The script automatically **falls back** to `display:none` where needed.
- **Counter shows `≈` / stops increasing** — That’s intentional after soft/hard caps to keep CPU usage low.
- **Choppy reveal** — Try `ContentVis (hidden)` (default). For the smoothest reveal at the cost of CPU during streaming, use `Visibility`.

---

## Security & privacy

No network calls, no external resources. The script only manipulates the DOM and stores settings locally.

---

## Changelog

**1.3.0**  
- Default mode switched to **ContentVis (hidden)**.  
- **Off‑screen optimization** (`content-visibility:auto`) enabled by default.  
- Counter budgets lowered; **soft cap ~200k** and **hard cap 1M**.  
- Shared top‑right **anchoring helper** with group/stack to prevent overlap.  
- Style tokens aligned with site theme.

---

## License

Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License

Copyright (c) 2025 Arkadiusz Gryska

This work is licensed under the Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License.
You may copy, modify, and distribute this work for noncommercial purposes only, 
as long as you give appropriate credit to the original author (Arkadiusz Gryska),
provide a link to the license, and indicate if changes were made.
If you remix, transform, or build upon this work, you must distribute your contributions 
under the same license as the original.

No warranties are provided. Use at your own risk.

To view a copy of this license, visit:
https://creativecommons.org/licenses/by-nc-sa/4.0/