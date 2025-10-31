# ChatGPT • Limit message history (UserScript)

Limits how many conversation turns are kept visible in the ChatGPT thread view — to keep pages lightweight and snappy. Comes with a compact, themed control panel that docks under the page header (top‑right) and won’t overlap with other panels using the same helper.

> **Script name:** `ChatGPT • Limit message history`  
> **Version:** 1.4.5  
> **Author:** 3ek (Arkadiusz Gryska)  
> **Matches:** `https://chat.openai.com/*`, `https://chatgpt.com/*`

---

## Highlights

- **Keep last N messages** visible; older ones are **hidden or removed** (your choice).
- **Two strategies**:
  - **Hide** – keeps nodes in the DOM with `display:none` → reversible and safe.
  - **Remove** – **deletes** older turns from the DOM for maximum performance.
- **“Show all” bypass** toggle (with a safety prompt in *Remove* mode).
- **Global Content‑Visibility** helper (optional): turns use `content-visibility:auto` to cut offscreen rendering costs.
- **Top‑right anchoring** under the page header with **no overlap** with other panels (shared helper).
- **Compact UI** with collapse/expand tab; remembers your preferences in `localStorage`.
- **Keyboard shortcuts** for quick control.

---

## Installation

1. Install a userscript manager:
   - **Tampermonkey** (Chrome/Edge/Brave/Firefox) or **Violentmonkey**.
2. Create a new script and paste the contents of `ChatGPT • Limit message history.user.js`.
3. Save. The script runs on `chat.openai.com` and `chatgpt.com` at `document-idle`.

> No special permissions are required (`@grant none`).

---

## How it works

The script observes the conversation and applies your **visible count** to keep only the **last _N_ turns**.

- In **Hide** mode, older turns get a CSS class (`display:none`) — lightweight and fully reversible.
- In **Remove** mode, older turns are **deleted** from the DOM when you’re near the bottom of the page (to avoid scroll jank). If you’re reading history higher up, the script temporarily falls back to **Hide** to avoid surprising layout shifts.

The control panel is anchored just below the native header (top‑right). It shares a collision‑free stacking helper (`__chxAnchorTopRightUnderHeader`) with other panels so they stack rather than overlap.

Optionally, you can enable **Content‑Visibility**: offscreen turns get `content-visibility:auto; contain-intrinsic-size: 800px 1000px;` applied at the root element level. This reduces offscreen rendering work without changing what’s visible.

---

## UI & Controls

The panel appears **top‑right**. Click **⮞** to collapse, and use the slim **⮜** tab to expand.

**Fields & buttons:**

- **Visible:** number input — how many most recent turns to keep visible.
- **Apply** — enforces the current number.
- **Mode:** toggles between **Remove** and **Hide**.
- **Show all** — temporarily shows the full conversation (if you previously *removed* nodes, they won’t magically reappear — see warning below).
- **ContentVis** — toggles global `content-visibility:auto` on turns.
- **Reload** — reloads the page (useful to restore removed nodes).
- **Removed:** live counter for how many turns were physically removed in this page session.

**Keyboard shortcuts (global):**

| Shortcut                  | Action                                |
|---------------------------|----------------------------------------|
| **Ctrl + Alt + ]**        | Increase visible limit                 |
| **Ctrl + Alt + [**        | Decrease visible limit                 |
| **Ctrl + Alt + \\**       | Toggle **Show all**                    |
| **Ctrl + Alt + ;**        | Toggle **Mode** (Remove/Hide)          |
| **Ctrl + Alt + M**        | Collapse/expand the panel              |
| **Ctrl + Alt + V**        | Toggle **ContentVis**                  |

> **Note:** In *Remove* mode, if you click **Show all**, you’ll be warned that removed nodes can’t be restored by the bypass. Use **Reload** to fetch the full conversation again.

---

## Modes in detail

### Hide
- Adds a `.chx-hidden-turn` class → `display:none`.
- **Reversible** and safest.
- Slightly higher memory usage than *Remove* if your session is very long.

### Remove
- Physically **removes older turns** from the DOM when you are near the bottom of the thread (scroll proximity check).
- **Fastest** for heavy, long conversations.
- **Irreversible** within the current page session — use **Reload** to restore full history.

### Content‑Visibility (global helper)
- Toggles a root class that applies `content-visibility:auto` to turn containers (`article[data-testid^="conversation-turn-"]` and `[data-turn-id]`).
- Great for reducing offscreen render work, especially on Chromium‑based browsers.
- Can be switched on/off at any time.

---

## Persistence (localStorage)

The script stores your preferences using the following keys:

| Key                      | Type    | Default  | Description                            |
|--------------------------|---------|----------|----------------------------------------|
| `chx-visible-turns-limit` | number  | `20`     | Number of visible recent turns         |
| `chx-mode`               | string  | `"remove"` | `"remove"` or `"hide"`                 |
| `chx-panel-collapsed`    | boolean | `false`  | Collapsed state of the panel           |
| `chx-cv`                 | boolean | `true`   | Global Content‑Visibility toggle       |

---

## Top‑right anchoring (no overlap)

Panels participate in a shared **docking** system controlled by dataset attributes:

- `data-chx-dock="tr"` – dock top‑right under the header.
- `data-chx-group="limit-panel"` – group ID (panel & its tab share the same group).
- `data-chx-role="panel"` or `"tab"` – which element to consider for stacking.
- `data-chx-stack="20"` – stack order; **higher number → lower priority** (other panels with a smaller number appear *above* this one).

The helper function is exposed on `window` as `__chxAnchorTopRightUnderHeader(el, { tab, gap })` and can be reused by other scripts.

---

## Performance notes

- **Remove** mode cuts DOM size, improving style/layout/paint times on huge threads.  
  When not near the bottom (i.e., reading history), the script **falls back to Hide** to avoid layout jumps.
- **Content‑Visibility** further reduces offscreen costs without altering DOM structure.
- Critical operations run in debounced/idle callbacks to avoid blocking user input.

---

## Compatibility

- Designed for the current ChatGPT UI using `article[data-testid^="conversation-turn-"]` containers, with graceful fallbacks.
- Chromium‑based browsers benefit most from `content-visibility`.
- Should work in both **Light** and **Dark** themes thanks to tokenized CSS variables.

---

## Troubleshooting

- **“Show all” didn’t restore removed messages.** That’s expected in **Remove** mode — the nodes were deleted. Click **Reload** to fetch the full conversation again.
- **Panel overlaps with another panel.** Make sure each panel uses a unique `data-chx-group`, and consider adjusting the `data-chx-stack` values (smaller numbers stack higher).
- **No effect?** Ensure the site matches are correct and that your userscript manager is enabled on `chat.openai.com`/`chatgpt.com`.

---

## Changelog (1.4.5)

- Themed panel matching ChatGPT tokens.
- Collision‑free anchoring under header (shared helper).
- Content‑Visibility global toggle (`content-visibility:auto`) for turns.
- Safer removal behavior when not near bottom (falls back to Hide).
- Keyboard shortcuts added.
- Remembered state via `localStorage`.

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