// ==UserScript==
// @name         ChatGPT • Disable typing animations
// @namespace    http://tampermonkey.net/
// @version      1.3.0
// @description  Suppress typing/streaming to save CPU.
// @author       3ek (Arkadiusz Gryska)
// @match        https://chat.openai.com/*
// @match        https://chatgpt.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  // ===== Config / Storage =====
  const K_ENABLED     = "chx-nt-enabled";
  const K_MODE        = "chx-nt-mode";           // "contentvis" | "displaynone" | "visibility"
  const K_QUIETMS     = "chx-nt-quietms";
  const K_INTERVAL    = "chx-nt-interval";
  const K_COUNTER     = "chx-nt-counter";
  const K_COLLAPSED   = "chx-nt-collapsed";
  const K_OFFSCREEN   = "chx-nt-offscreen";      // offscreen optimization (CV:auto)

  const DEF_ENABLED   = true;
  const DEF_MODE      = "contentvis";            // NEW: default to content-visibility hidden (fallback handled)
  const DEF_QUIETMS   = 700;
  const DEF_INTERVAL  = 1800;                    // NEW: rarer overlay updates by default (~1.8s)
  const DEF_COUNTER   = true;
  const DEF_COLLAPSED = false;
  const DEF_OFFSCREEN = true;                    // NEW: enable offscreen optimization by default

  // Safety (counter)
  const MAX_NODES_PER_FLUSH = 200;               // a bit lower to reduce CPU
  const MAX_CHARS_PER_FLUSH = 40000;             // lower budget per flush
  const SOFT_CHAR_CAP       = 200000;            // NEW: stop counting after ~200k
  const HARD_CHAR_CAP       = 1000000;
  const STREAM_BURST_MS     = 500;
  const STREAM_BURST_MIN    = 2;

  // ===== State =====
  let enabled       = readBool(K_ENABLED, DEF_ENABLED);
  let mode          = readMode(K_MODE, DEF_MODE);
  let quietMs       = readInt (K_QUIETMS, DEF_QUIETMS);
  let overlayEveryMs= readInt (K_INTERVAL, DEF_INTERVAL);
  let showCounter   = readBool(K_COUNTER, DEF_COUNTER);
  let collapsed     = readBool(K_COLLAPSED, DEF_COLLAPSED);
  let offscreenOpt  = readBool(K_OFFSCREEN, DEF_OFFSCREEN);

  let currentTurn = null, currentRoot = null, turnObserver = null;
  let lastMutationTs = 0, settleTimer = null;

  let streamingActive = false, burstCount = 0, burstStartTs = 0;

  let counterTimer = null, charCount = 0, approxMode = false, counterDisabled = false;
  const textLenMap = new WeakMap();

  // ===== Shared theming + switches =====
  const style = document.createElement("style");
  style.textContent = `
    :root{
      --chx-bg: var(--bg-primary, var(--token-bg-primary, #1c1c21));
      --chx-border: var(--bg-secondary, rgba(255,255,255,.12));
      --chx-fg: var(--black-theme-submit-btn-text, var(--black-theme-user-msg-text, #ffffff));
      --chx-shadow: 0 8px 28px rgba(0,0,0,.35);
      --chx-accent: var(--token-accent, #60a5fa); /* fallback: blue-400 */
    }

    #chx-notype-panel{
      position:fixed; right:12px; top:72px; z-index:2147483647;
      font:12px/1.2 system-ui,-apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--chx-bg);
      color: var(--chx-fg);
      backdrop-filter: blur(6px);
      border: 1px solid var(--chx-border);
      border-radius:10px; padding:8px 10px;
      box-shadow: var(--chx-shadow);
      display:flex; gap:8px; align-items:center; user-select:none;
      transform: translateX(0); opacity:1; transition: transform .2s, opacity .2s;
      pointer-events:auto;
    }
    #chx-notype-panel.chx-collapsed{ transform: translateX(120%); opacity:.95; pointer-events:none; }

    #chx-notype-panel .--text-primary { color: var(--text-primary, #000); }

    #chx-notype-panel input[type="number"], #chx-notype-panel select{
      padding:4px 6px; border-radius:8px; border:1px solid var(--chx-border);
      background: color-mix(in srgb, var(--chx-border) 12%, transparent);
      color: inherit; caret-color: currentColor; -webkit-text-fill-color: currentColor;
      outline:none;
    }
    #chx-notype-panel .chx-sep{ opacity:.35; }

    /* Collapsed tab */
    #chx-nt-tab{
      position:fixed; right:12px; top:80px; min-width:auto; height:auto; display:none;
      align-items:center; justify-content:center; gap:8px; padding:6px;
      background: var(--chx-bg); color: var(--chx-fg);
      border: 1px solid var(--chx-border);
      border-radius:10px;
      box-shadow: var(--chx-shadow);
      cursor:default; user-select:none; z-index:2147483648; font-weight:700;
    }
    #chx-nt-tab.chx-visible{ display:flex; }

    /* Switch (suwak) */
    .chx-switch{
      position:relative; box-sizing:content-box;
      width:28px; height:16px; padding:2px;
      border-radius:9999px; outline:none; border:1px solid var(--chx-border);
      display:inline-flex; align-items:center;
      background: color-mix(in srgb, var(--chx-border) 20%, transparent);
      transition: background .12s ease;
      cursor:pointer;
    }
    .chx-switch[aria-checked="true"]{
      background: var(--chx-accent);
      border-color: color-mix(in srgb, var(--chx-accent) 70%, #0000);
    }
    .chx-switch-thumb{
      width:12px; height:12px; border-radius:9999px;
      background:#fff;
      transform: translateX(0);
      transition: transform .12s ease;
      box-shadow: 0 1px 2px rgba(0,0,0,.25);
    }
    .chx-switch[aria-checked="true"] .chx-switch-thumb{ transform: translateX(12px); }

    /* Streaming overlay */
    .chx-hiding { position: relative; }
    .chx-hiding > *:not(.chx-stream-overlay) { visibility: hidden !important; }
    .chx-stream-overlay{
      position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
      pointer-events:none; font-weight:600; font-size:13px; letter-spacing:.2px;
      background: var(--bg-primary, var(--token-main-surface-primary, #fff));
      color:#000; text-shadow:none;
      border: 1px solid var(--bg-secondary, rgba(0,0,0,.06));
    }

    /* Hide cursors/blinkers */
    [data-testid*="cursor"], .result-cursor, .result-streaming .cursor, .typing, .blinking-cursor {
      display: none !important;
    }
  `;
  document.documentElement.appendChild(style);

  // ===== Panel + Tab (host button classes) =====
  const panel = document.createElement("div");
  panel.id = "chx-notype-panel";
  panel.dataset.chxDock  = "tr";
  panel.dataset.chxRole  = "panel";
  panel.dataset.chxGroup = "notype-panel"; // unikalna grupa
  panel.dataset.chxStack = "10";           // mniejszy niż panel limitu (20)

  panel.innerHTML = `
    <button id="chx-collapse" class="btn relative btn-secondary btn-small" title="Zwiń panel"><div class="flex items-center justify-center">⮞</div></button>

    <span class="--text-primary">Disable typing</span>
    <button id="chx-enabled-sw" type="button" role="switch" aria-checked="false" aria-label="Disable typing" class="chx-switch" tabindex="0">
      <span class="chx-switch-thumb"></span>
    </button>

    <span class="--text-primary chx-sep">|</span>

    <label class="--text-primary" style="display:inline-flex;align-items:center;gap:6px">
      Mode:
      <select id="chx-mode">
        <option value="contentvis">ContentVis</option>
        <option value="displaynone">Display:none</option>
        <option value="visibility">Visibility</option>
      </select>
    </label>

    <label class="--text-primary" style="display:inline-flex;align-items:center;gap:6px">
      Quiet (ms): <input id="chx-quiet" class="--text-primary" type="number" min="200" step="50" style="width:90px">
    </label>

    <span class="--text-primary">Live counter</span>
    <button id="chx-counter-sw" type="button" role="switch" aria-checked="false" aria-label="Live counter" class="chx-switch" tabindex="0">
      <span class="chx-switch-thumb"></span>
    </button>

    <label class="--text-primary" style="display:inline-flex;align-items:center;gap:6px">
      Every (ms): <input id="chx-interval" class="--text-primary" type="number" min="500" step="100" style="width:90px">
    </label>

    <span class="--text-primary">Offscreen opt.</span>
    <button id="chx-offscreen-sw" type="button" role="switch" aria-checked="false" aria-label="Offscreen optimization" class="chx-switch" tabindex="0">
      <span class="chx-switch-thumb"></span>
    </button>

    <button id="chx-apply" class="btn relative btn-secondary btn-small" title="Apply">
      <div class="flex items-center justify-center">Apply</div>
    </button>
  `;
  document.body.appendChild(panel);

  const tab = document.createElement("div");
  tab.id = "chx-nt-tab";
  tab.dataset.chxDock  = "tr";
  tab.dataset.chxRole  = "tab";
  tab.dataset.chxGroup = "notype-panel";
  tab.dataset.chxStack = "10";
  tab.innerHTML = `
    <button id="chx-expand" class="btn relative btn-secondary btn-small" title="Rozwiń panel">
      <div class="flex items-center justify-center">⮜</div>
    </button>
  `;
  document.body.appendChild(tab);

  const selMode     = panel.querySelector("#chx-mode");
  const inpQuiet    = panel.querySelector("#chx-quiet");
  const inpInter    = panel.querySelector("#chx-interval");
  const btnApply    = panel.querySelector("#chx-apply");
  const btnCollapse = panel.querySelector("#chx-collapse");
  const btnExpand   = tab.querySelector("#chx-expand");
  const swEnabled   = panel.querySelector("#chx-enabled-sw");
  const swCounter   = panel.querySelector("#chx-counter-sw");
  const swOffscreen = panel.querySelector("#chx-offscreen-sw");

  // ===== Reusable TOP-RIGHT anchoring (shared, no-overlap) =====
  (function exposeAnchorHelper(){
    if (window.__chxAnchorTopRightUnderHeader) return;
    window.__chxAnchorTopRightUnderHeader = function(el, opts = {}) {
      const nullTab = opts.tab || null;
      const stack   = Number((el && el.dataset && el.dataset.chxStack) || 10);
      const gap     = opts.gap == null ? 8 : +opts.gap;

      const roHeader = new ResizeObserver(refresh);
      const roSelf   = new ResizeObserver(refresh);
      const roPeers  = new ResizeObserver(refresh);
      let headerEl = null, raf = 0;

      function findHeader() {
        return (
          document.getElementById("page-header") ||
          document.querySelector('[data-testid="page-header"]') ||
          document.querySelector("header#page-header") ||
          document.querySelector("header.draggable") ||
          document.querySelector('header[role="banner"]') || null
        );
      }
      function headerBottomPx() {
        const h = headerEl || (headerEl = findHeader());
        if (h) { try{ roHeader.observe(h); }catch{} const r = h.getBoundingClientRect(); return Math.max(0, r.bottom); }
        return 64;
      }
      function isVisible(node){
        if (!node) return false;
        const cs = getComputedStyle(node);
        if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
        const r = node.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }
      function chosenForGroup(group){
        const selPanel = '[data-chx-group="' + group + '"][data-chx-role="panel"]';
        const selTab   = '[data-chx-group="' + group + '"][data-chx-role="tab"]';
        const p = document.querySelector(selPanel);
        const t = document.querySelector(selTab);
        if (p && isVisible(p) && !p.classList.contains("chx-collapsed")) return p;
        if (t && isVisible(t)) return t;
        return (p && isVisible(p)) ? p : ((t && isVisible(t)) ? t : null);
      }
      function peersSorted() {
        const nodes = Array.from(document.querySelectorAll('[data-chx-dock="tr"]'));
        const groups = new Map();
        for (const n of nodes) {
          const g = n.getAttribute("data-chx-group") || (n.id || ("ungrouped-" + Math.random().toString(36).slice(2)));
          if (groups.has(g)) continue;
          const chosen = chosenForGroup(g);
          if (!chosen) continue;
          groups.set(g, chosen);
        }
        const list = Array.from(groups.values()).filter(n => n !== el && n !== nullTab);
        return list.sort((a,b) => {
          const sa = Number(a.getAttribute("data-chx-stack") || 10);
          const sb = Number(b.getAttribute("data-chx-stack") || 10);
          if (sa !== sb) return sa - sb;
          const ga = a.getAttribute("data-chx-group") || "";
          const gb = b.getAttribute("data-chx-group") || "";
          return ga.localeCompare(gb);
        });
      }
      function computeOffset() {
        const mine = stack;
        let sum = 0;
        const peers = peersSorted();
        for (let i=0; i<peers.length; i++) {
          const p = peers[i];
          const s = Number(p.getAttribute("data-chx-stack") || 10);
          if (s < mine) {
            const r = p.getBoundingClientRect();
            sum += Math.round(r.height) + gap;
          }
        }
        return sum;
      }
      function refresh() {
        if (!el) return;
        if (raf) return;
        raf = requestAnimationFrame(function() {
          raf = 0;
          const top = Math.round(headerBottomPx() + gap + computeOffset());
          el.style.top = top + "px";
          if (nullTab) nullTab.style.top = Math.max(gap, top) + "px";
        });
      }

      try { roSelf.observe(el); } catch {}
      if (nullTab) { try { roSelf.observe(nullTab); } catch {} }
      const peerWatch = setInterval(function() {
        const peers = document.querySelectorAll('[data-chx-dock="tr"]');
        peers.forEach(function(p){ try { roPeers.observe(p); } catch {} });
        refresh();
      }, 1200);

      window.addEventListener("scroll", refresh, { passive:true });
      window.addEventListener("resize", refresh);

      refresh();

      return {
        refresh: refresh,
        dispose: function(){
          roHeader.disconnect(); roSelf.disconnect(); roPeers.disconnect();
          clearInterval(peerWatch);
          window.removeEventListener("scroll", refresh);
          window.removeEventListener("resize", refresh);
        }
      };
    };
  })();

  const anchorCtrl = window.__chxAnchorTopRightUnderHeader(panel, { tab, gap: 8 });

  const roPanel = new ResizeObserver(function(){
    tab.style.height = (panel.offsetHeight || 64) + "px";
    anchorCtrl.refresh();
  });
  try { roPanel.observe(panel); } catch {}

  // ===== Switch helpers =====
  function setSwitch(el, on){ el.setAttribute("aria-checked", on ? "true" : "false"); }
  function getSwitch(el){ return el.getAttribute("aria-checked") === "true"; }
  function toggleSwitch(el){ setSwitch(el, !getSwitch(el)); }
  function attachSwitch(el, onToggle){
    el.addEventListener("click", (e) => { e.preventDefault(); toggleSwitch(el); onToggle && onToggle(getSwitch(el)); });
    el.addEventListener("keydown", (e) => {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggleSwitch(el); onToggle && onToggle(getSwitch(el)); }
    });
  }

  // ===== UI =====
  function applyCollapsedUI() {
    panel.classList.toggle("chx-collapsed", collapsed);
    tab.classList.toggle("chx-visible", collapsed);
    saveBool(K_COLLAPSED, collapsed);
    anchorCtrl.refresh();
  }
  function syncPanelControls() {
    setSwitch(swEnabled,   enabled);
    setSwitch(swCounter,   showCounter);
    setSwitch(swOffscreen, offscreenOpt);
    selMode.value = mode;
    inpQuiet.value = String(quietMs);
    inpInter.value = String(overlayEveryMs);
    applyCollapsedUI();
  }
  syncPanelControls();

  // switches interactive (instant feedback only; zapis przez Apply)
  attachSwitch(swEnabled,   null);
  attachSwitch(swCounter,   null);
  attachSwitch(swOffscreen, null);

  tab.addEventListener("click", () => {});
  btnCollapse.addEventListener("click", () => { collapsed = true;  applyCollapsedUI(); });
  btnExpand  .addEventListener("click", () => { collapsed = false; applyCollapsedUI(); });

  btnApply.addEventListener("click", () => {
    enabled        = getSwitch(swEnabled);
    showCounter    = getSwitch(swCounter);
    offscreenOpt   = getSwitch(swOffscreen);
    mode           = (selMode.value === "visibility") ? "visibility"
                    : (selMode.value === "displaynone") ? "displaynone" : "contentvis";
    quietMs        = clampInt(parseInt(inpQuiet.value, 10), 200, 30000);
    overlayEveryMs = clampInt(parseInt(inpInter.value, 10), 500, 60000);

    saveBool(K_ENABLED, enabled);
    saveMode(K_MODE, mode);
    saveInt (K_QUIETMS, quietMs);
    saveBool(K_COUNTER, showCounter);
    saveInt (K_INTERVAL, overlayEveryMs);
    saveBool(K_OFFSCREEN, offscreenOpt);

    if (!enabled) revealNow(true);
    anchorCtrl.refresh();
    refreshOffscreenObserver();   // rearm with new setting
  });

  // Panic toggle: Ctrl+Alt+X
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.altKey && e.key.toLowerCase() === "x") {
      toggleSwitch(swEnabled);
      btnApply.click();
    }
  });

  // ===== Lightweight polling for new assistant turn =====
  setInterval(() => {
    const last = getLastAssistantTurn();
    if (last && last !== currentTurn) switchTurn(last);
  }, 800);

  // SPA route changes
  let lastURL = location.href;
  setInterval(() => {
    if (location.href !== lastURL) {
      lastURL = location.href;
      switchTurn(getLastAssistantTurn());
      // also refresh offscreen observation on navigation
      queueObserveAllTurns();
    }
  }, 1000);

  waitForTurns().then(() => {
    switchTurn(getLastAssistantTurn());
    queueObserveAllTurns();
  });

  // ===== Offscreen optimization (Feature #2) =====
  let ioOffscreen = null;
  let observeRAF = 0;

  function supportsCV(){
    try { return CSS && CSS.supports && CSS.supports("content-visibility:auto") && CSS.supports("content-visibility:hidden"); }
    catch { return false; }
  }

  function applyOffscreenCV(el){
    if (!supportsCV()) return;
    if (el === currentTurn) return; // don't fight with streaming turn
    if (!el.dataset.chxCVA) {
      el.dataset.chxCVA = JSON.stringify({
        cv: el.style.contentVisibility || "",
        cis: el.style.containIntrinsicSize || ""
      });
    }
    el.style.contentVisibility = "auto";
    el.style.containIntrinsicSize = "auto 600px";
  }
  function restoreOffscreenCV(el){
    if (!el || !el.dataset.chxCVA) return;
    try{
      const prev = JSON.parse(el.dataset.chxCVA);
      el.style.contentVisibility = prev.cv;
      el.style.containIntrinsicSize = prev.cis;
    }catch{}
    delete el.dataset.chxCVA;
  }

  function ensureOffscreenObserver(){
    if (ioOffscreen) return;
    if (!supportsCV()) return;
    ioOffscreen = new IntersectionObserver((entries) => {
      if (!offscreenOpt) return;
      for (const entry of entries) {
        const el = entry.target;
        if (el === currentTurn) { restoreOffscreenCV(el); continue; }
        if (entry.isIntersecting) restoreOffscreenCV(el);
        else applyOffscreenCV(el);
      }
    }, {
      root: null,
      // pokaż jako „widoczne” gdy wpadnie w bufor ~200px nad/600px pod viewportem
      rootMargin: "200px 0px 600px 0px",
      threshold: 0
    });
  }

  function observeTurn(el){
    if (!ioOffscreen || !el) return;
    try { ioOffscreen.observe(el); } catch {}
  }
  function unobserveTurn(el){
    if (!ioOffscreen || !el) return;
    try { ioOffscreen.unobserve(el); } catch {}
  }

  function observeAllTurns(){
    if (!offscreenOpt || !supportsCV()) return;
    ensureOffscreenObserver();
    const turns = getTurns();
    for (const t of turns) observeTurn(t);
  }
  function unobserveAllTurns(){
    if (!ioOffscreen) return;
    const turns = getTurns();
    for (const t of turns) unobserveTurn(t);
  }
  function queueObserveAllTurns(){
    if (observeRAF) return;
    observeRAF = requestAnimationFrame(() => {
      observeRAF = 0;
      if (!offscreenOpt || !supportsCV()) { unobserveAllTurns(); return; }
      observeAllTurns();
    });
  }
  function refreshOffscreenObserver(){
    if (!supportsCV()) return;
    if (!offscreenOpt) { unobserveAllTurns(); return; }
    ensureOffscreenObserver();
    queueObserveAllTurns();
  }

  // ===== Turn lifecycle & streaming detection =====
  function switchTurn(turn){
    teardownTurnObserver();
    stopCounter();
    restoreHiddenState();

    currentTurn = turn;
    currentRoot = null;

    streamingActive = false; burstCount = 0; burstStartTs = 0;
    charCount = 0; approxMode = false; counterDisabled = false;

    if (!currentTurn) return;

    currentRoot = findAssistantRoot(currentTurn) || currentTurn;

    turnObserver = new MutationObserver(onTurnMutations);
    turnObserver.observe(currentTurn, { childList:true, subtree:true, characterData:true });

    lastMutationTs = performance.now();
    scheduleSettleCheck();

    // offscreen: upewnij się, że bieżąca tura NIE ma CV:auto
    restoreOffscreenCV(currentTurn);
  }

  function onTurnMutations(mutationList){
    lastMutationTs = performance.now();

    const stopBtn = hasStopGeneratingButton();
    const now = performance.now();
    if (!streamingActive) {
      if (burstStartTs === 0) burstStartTs = now;
      if (now - burstStartTs <= STREAM_BURST_MS) {
        if (hasMeaningfulMutation(mutationList)) burstCount++;
      } else {
        burstStartTs = now; burstCount = hasMeaningfulMutation(mutationList) ? 1 : 0;
      }
      if (stopBtn || burstCount >= STREAM_BURST_MIN) {
        streamingActive = true;
        engageSuppression();
      } else {
        return;
      }
    }

    // Lightweight counter
    if (showCounter && !counterDisabled) {
      let nodesSeen = 0, charsAdded = 0;
      for (const m of mutationList) {
        if (nodesSeen > MAX_NODES_PER_FLUSH || charsAdded > MAX_CHARS_PER_FLUSH) { approxMode = true; break; }
        if (m.type === "characterData" && m.target && m.target.nodeType === 3) {
          const t = m.target, prev = textLenMap.get(t) || 0, cur = t.data.length;
          const delta = Math.max(0, cur - prev); textLenMap.set(t, cur); charsAdded += delta;
        }
        if (m.addedNodes && m.addedNodes.length) {
          for (const n of m.addedNodes) {
            if (nodesSeen++ > MAX_NODES_PER_FLUSH) { approxMode = true; break; }
            if (isOverlayNode(n)) continue;
            charsAdded += measureNodeText(n, MAX_CHARS_PER_FLUSH - charsAdded);
            if (charsAdded > MAX_CHARS_PER_FLUSH) { approxMode = true; break; }
          }
        }
      }
      charCount += charsAdded;
      if (charCount > SOFT_CHAR_CAP || charCount > HARD_CHAR_CAP) { approxMode = true; counterDisabled = true; }
    }
  }

  function hasMeaningfulMutation(muts){
    for (const m of muts) {
      if (m.type === "characterData") return true;
      if (m.addedNodes && m.addedNodes.length) {
        for (const n of m.addedNodes) {
          if (n.nodeType === 3 && n.data && n.data.trim()) return true;
          if (n.nodeType === 1 && hasAnyText(n)) return true;
        }
      }
    }
    return false;
  }
  function hasAnyText(node){
    const tw = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, null);
    return !!tw.nextNode();
  }

  function scheduleSettleCheck(){
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      const idle = performance.now() - lastMutationTs;
      if (idle >= quietMs && !hasStopGeneratingButton()) {
        revealNow();
        teardownTurnObserver();
      } else {
        scheduleSettleCheck();
      }
    }, quietMs);
  }

  // ===== Suppress / Reveal =====
  function engageSuppression(){
    if (!enabled || !currentTurn) return;

    const ov = ensureOverlay();
    ensureMinHeight(currentTurn);
    const ph = Number(currentTurn.dataset.chxMinH) || 420;

    currentTurn.classList.remove("chx-hiding");

    if (mode === "contentvis") {
      applyContentVisHidden(currentRoot, ph);
    } else if (mode === "displaynone") {
      applyDisplayNone(currentRoot);
    } else {
      currentTurn.classList.add("chx-hiding"); // visibility
    }

    if (showCounter) startCounter(ov);
    else { ov.textContent = "Generating text"; stopCounter(); }
  }

  function revealNow(force=false){
    if (!currentTurn) return;
    if (!enabled && !force) return;

    restoreHiddenState();
    const ov = currentTurn.querySelector(":scope > .chx-stream-overlay");
    ov && ov.remove();
    stopCounter();
  }

  function restoreHiddenState(){
    if (!currentTurn) return;
    const root = currentRoot || findAssistantRoot(currentTurn) || currentTurn;
    restoreContentVisHidden(root);
    restoreDisplayNone(root);
    currentTurn.classList.remove("chx-hiding");
    clearMinHeight(currentTurn);
  }

  // ===== Overlay & Counter (Feature #4 tuning) =====
  function ensureOverlay(){
    let ov = currentTurn.querySelector(":scope > .chx-stream-overlay");
    if (!ov) {
      ov = document.createElement("div");
      ov.className = "chx-stream-overlay";
      ov.textContent = "Generating text";
      currentTurn.style.position = currentTurn.style.position || "relative";
      currentTurn.appendChild(ov);
    }
    return ov;
  }
  function isOverlayNode(n){
    try { return n.nodeType === 1 && (n.classList?.contains("chx-stream-overlay") || n.closest?.(".chx-stream-overlay")); }
    catch { return false; }
  }

  function startCounter(overlayEl){
    overlayEl.textContent = formatCounter();
    if (counterTimer) return;
    counterTimer = setInterval(() => {
      if (document.hidden) return;
      if (counterDisabled) return;       // stop updates when disabled
      const ov = ensureOverlay();
      ov.textContent = formatCounter();
    }, overlayEveryMs);
  }
  function stopCounter(){
    if (counterTimer) { clearInterval(counterTimer); counterTimer = null; }
  }
  function formatCounter(){
    const n = Math.max(0, charCount | 0);
    const capped = (n >= SOFT_CHAR_CAP) ? `${(SOFT_CHAR_CAP).toLocaleString()}+` : n.toLocaleString();
    const txt = approxMode ? `≈${capped}` : capped;
    return `Generating text (${txt} characters)`;
  }

  // ===== display:none helpers =====
  function applyDisplayNone(root){
    if (!root) return;
    if (!root.dataset.chxOrigDisplay) root.dataset.chxOrigDisplay = root.style.display || "";
    if (root.style.display !== "none") root.style.display = "none";
  }
  function restoreDisplayNone(root){
    if (!root) return;
    if (root.style.display === "none") root.style.display = root.dataset.chxOrigDisplay || "";
    if (root.dataset) delete root.dataset.chxOrigDisplay;
  }

  // ===== content-visibility:hidden helpers =====
  function applyContentVisHidden(root, phHeightPx){
    if (!root) return;
    if (!supportsCV()) { applyDisplayNone(root); return; }
    if (!root.dataset.chxCVH){
      root.dataset.chxCVH = JSON.stringify({
        cv: root.style.contentVisibility || "",
        cis: root.style.containIntrinsicSize || "",
        contain: root.style.contain || ""
      });
    }
    const h = Math.max(200, Math.min(Number(phHeightPx)||420, 2000));
    root.style.contentVisibility = "hidden";
    root.style.containIntrinsicSize = `auto ${h}px`;
    root.style.contain = "size layout style paint";
  }
  function restoreContentVisHidden(root){
    if (!root || !root.dataset.chxCVH) return;
    try {
      const prev = JSON.parse(root.dataset.chxCVH);
      root.style.contentVisibility    = prev.cv;
      root.style.containIntrinsicSize = prev.cis;
      root.style.contain              = prev.contain;
    } catch {}
    delete root.dataset.chxCVH;
  }

  // ===== Height placeholder =====
  function ensureMinHeight(turn){
    if (turn.dataset.chxMinH) return;
    const prev = getPrevAssistantTurn(turn);
    let h = 0; if (prev) { try { h = Math.round(prev.getBoundingClientRect().height); } catch {} }
    if (!h || !Number.isFinite(h)) h = 420;
    h = Math.max(280, Math.min(h, 1000));
    turn.style.minHeight = h + "px";
    turn.style.position = turn.style.position || "relative";
    turn.dataset.chxMinH = String(h);
  }
  function clearMinHeight(turn){
    if (!turn) return;
    turn.style.minHeight = "";
    delete turn.dataset.chxMinH;
  }

  // ===== Incremental text measurement =====
  function measureNodeText(node, budget){
    if (budget <= 0) return 0;
    if (node.nodeType === 3) {
      const len = node.data ? node.data.length : 0;
      textLenMap.set(node, len);
      return Math.min(len, budget);
    }
    if (node.nodeType !== 1) return 0;
    if (isOverlayNode(node)) return 0;

    let added = 0, steps = 0;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, null);
    let t;
    while ((t = walker.nextNode())) {
      if (++steps > MAX_NODES_PER_FLUSH) { approxMode = true; break; }
      const cur = t.data ? t.data.length : 0;
      textLenMap.set(t, cur);
      added += cur;
      if (added >= budget) { approxMode = true; break; }
    }
    return Math.min(added, budget);
  }

  // ===== Helpers =====
  function getTurns(){
    return Array.from(document.querySelectorAll('article[data-testid^="conversation-turn-"]'));
  }
  function getLastAssistantTurn(){
    const turns = getTurns();
    for (let i = turns.length - 1; i >= 0; i--) {
      const t = turns[i];
      if (t.querySelector('[data-message-author-role="assistant"]')) return t;
    }
    return null;
  }
  function getPrevAssistantTurn(turn){
    const turns = getTurns();
    const idx = turns.indexOf(turn);
    for (let i = idx - 1; i >= 0; i--) {
      const t = turns[i];
      if (t.querySelector('[data-message-author-role="assistant"]')) return t;
    }
    return null;
  }
  function findAssistantRoot(turn){
    let el = turn.querySelector(':scope [data-message-author-role="assistant"]');
    if (el) return el;
    el = turn.querySelector(':scope .markdown, :scope [data-testid*="message-content"]');
    if (el) return el;
    return turn.children[1] || turn.firstElementChild;
  }
  function hasStopGeneratingButton(){
    return !!(document.querySelector('button[data-testid*="stop"]') ||
              document.querySelector('button[aria-label*="Stop"]') ||
              document.querySelector('button[aria-label*="Zatrzymaj"]'));
  }
  function waitForTurns(){
    return new Promise((resolve) => {
      const check = () => { if (getTurns().length) { resolve(); return; } requestAnimationFrame(check); };
      check();
    });
  }
  function teardownTurnObserver(){
    if (turnObserver) { turnObserver.disconnect(); turnObserver = null; }
    if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
  }

  // ===== Storage =====
  function readBool(key, def){ const v = localStorage.getItem(key); return v == null ? def : v === "1"; }
  function saveBool(key, v){ localStorage.setItem(key, v ? "1" : "0"); }
  function readInt(key, def){ const raw = localStorage.getItem(key); const n = raw ? parseInt(raw,10) : def; return Number.isFinite(n) ? n : def; }
  function saveInt(key, n){ localStorage.setItem(key, String(n)); }
  function readMode(key, def){
    const v = localStorage.getItem(key);
    if (!v) return def;
    return (v === "visibility" || v === "displaynone" || v === "contentvis") ? v : def;
  }
  function saveMode(key, v){
    const clean = (v === "visibility" || v === "displaynone" || v === "contentvis") ? v : "contentvis";
    localStorage.setItem(key, clean);
  }
  function clampInt(n, min, max){ if (!Number.isFinite(n)) return min; return Math.max(min, Math.min(max, n)); }
})();
