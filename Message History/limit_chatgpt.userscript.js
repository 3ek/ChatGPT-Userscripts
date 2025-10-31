// ==UserScript==
// @name         ChatGPT • Limit message history
// @namespace    http://tampermonkey.net/
// @version      1.4.5
// @description  Limits view of the messages in conversation window.
// @author       3ek (Arkadiusz Gryska)
// @match        https://chat.openai.com/*
// @match        https://chatgpt.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  // ---- Config / state ----
  const STORAGE_KEY_LIMIT = "chx-visible-turns-limit";
  const STORAGE_KEY_MODE  = "chx-mode";
  const STORAGE_KEY_COLL  = "chx-panel-collapsed";
  const STORAGE_KEY_CV    = "chx-cv";
  const DEFAULT_LIMIT = 20;
  const DEFAULT_MODE  = "remove";
  const DEFAULT_COLL  = false;
  const DEFAULT_CV    = true; // ContentVis ON

  let limit  = readLimit();
  let mode   = readMode();
  let bypass = false;
  let removedCount = 0;
  let collapsed = readBool(STORAGE_KEY_COLL, DEFAULT_COLL);
  let cvOn     = readBool(STORAGE_KEY_CV, DEFAULT_CV);

  // ---- Styles (themed) ----
  const style = document.createElement("style");
  style.textContent = `
    :root{
      --chx-bg: var(--bg-primary, var(--token-bg-primary, #1c1c21));
      --chx-border: var(--bg-secondary, rgba(255,255,255,.12));
      --chx-fg: var(--black-theme-submit-btn-text, var(--black-theme-user-msg-text, #ffffff));
      --chx-shadow: 0 8px 28px rgba(0,0,0,.35);
    }
    .chx-hidden-turn { display: none !important; }

    #chx-panel{
      position:fixed; right:12px; top:72px; z-index:2147483647;
      font:12px/1.2 system-ui,-apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--chx-bg);
      backdrop-filter: blur(6px);
      border: 1px solid var(--chx-border);
      border-radius:10px; padding:8px 10px;
      box-shadow: var(--chx-shadow);
      display:flex; gap:8px; align-items:center; user-select:none;
      transform: translateX(0); opacity:1; transition: transform .2s, opacity .2s;
      pointer-events:auto;
    }
    #chx-panel.chx-collapsed{ transform: translateX(120%); opacity:.95; pointer-events:none; }

    #chx-panel .--text-primary { color: var(--text-primary, #000); }

    #chx-panel input[type="number"]{
      width:64px; padding:4px 6px; border-radius:8px;
      border:1px solid var(--chx-border);
      background: color-mix(in srgb, var(--chx-border) 12%, transparent);
      color: inherit; caret-color: currentColor; -webkit-text-fill-color: currentColor;
      outline: none;
    }

    #chx-panel button:not(.btn), #chx-panel select:not(.btn){
      color: var(--chx-fg);
      background: color-mix(in srgb, var(--chx-border) 12%, transparent);
      border: 1px solid var(--chx-border); border-radius:8px; padding:4px 8px;
      outline: none; cursor: pointer;
    }
    #chx-panel button:not(.btn):hover, #chx-panel select:not(.btn):hover{
      background: color-mix(in srgb, var(--chx-border) 22%, transparent);
    }
    #chx-panel .chx-badge{ opacity:.9; }
    #chx-panel .chx-sep{ opacity:.35; }

    #chx-tab{
      position:fixed; right:12px; top:80px; min-width:auto; height:auto; display:none;
      align-items:center; justify-content:center; gap:8px; padding:6px;
      background: var(--chx-bg); color: var(--chx-fg);
      border-left: 1px solid var(--chx-border);
      border-radius:10px;
      box-shadow: var(--chx-shadow); cursor:default; user-select:none;
      z-index:2147483648; font-weight:700;
    }
    #chx-tab.chx-visible{ display:flex; }

    :root.chx-cv-on article[data-testid^="conversation-turn-"]{
      content-visibility: auto; contain-intrinsic-size: 800px 1000px;
    }
    :root.chx-cv-on [data-turn-id]{
      content-visibility: auto; contain-intrinsic-size: 800px 1000px;
    }
  `;
  document.documentElement.appendChild(style);

  // ---- DOM ----
  const panel = document.createElement("div");
  panel.id = "chx-panel";
  panel.dataset.chxDock  = "tr";
  panel.dataset.chxRole  = "panel";
  panel.dataset.chxGroup = "limit-panel";
  panel.dataset.chxStack = "20";
  panel.innerHTML = `
    <button id="chx-collapse" class="btn relative btn-secondary btn-small" title="Zwiń panel"><div class="flex items-center justify-center">⮞</div></button>
    <span class="--text-primary chx-badge">Visible:</span>
    <input id="chx-limit" class="--text-primary" type="number" min="1" step="1" />
    <button id="chx-apply" class="btn relative btn-secondary btn-small" title="Apply limit"><div class="flex items-center justify-center">Apply</div></button>
    <span class="--text-primary chx-sep">|</span>
    <button id="chx-mode"  class="btn relative btn-secondary btn-small" title="Toggle mode Hide/Remove"><div class="flex items-center justify-center"></div></button>
    <button id="chx-toggle" class="btn relative btn-secondary btn-small" title="Temporarily show all"><div class="flex items-center justify-center">Show all</div></button>
    <span class="--text-primary chx-sep">|</span>
    <button id="chx-cv"    class="btn relative btn-secondary btn-small" title="Content-Visibility for turns"><div class="flex items-center justify-center">ContentVis</div></button>
    <button id="chx-reload" class="btn relative btn-secondary btn-small" title="Reload conversation to restore removed"><div class="flex items-center justify-center">Reload</div></button>
    <span id="chx-stats" class="--text-primary" title="Removed so far">Removed: 0</span>
  `;
  document.documentElement.appendChild(panel);

  const tab = document.createElement("div");
  tab.id = "chx-tab";
  tab.dataset.chxDock  = "tr";
  tab.dataset.chxRole  = "tab";
  tab.dataset.chxGroup = "limit-panel";
  tab.dataset.chxStack = "20";
  tab.innerHTML = `
    <button id="chx-expand" class="btn relative btn-secondary btn-small" title="Rozwiń panel">
      <div class="flex items-center justify-center">⮜</div>
    </button>
  `;
  document.documentElement.appendChild(tab);

  const input       = panel.querySelector("#chx-limit");
  const btnApply    = panel.querySelector("#chx-apply");
  const btnMode     = panel.querySelector("#chx-mode");
  const btnToggle   = panel.querySelector("#chx-toggle");
  const btnReload   = panel.querySelector("#chx-reload");
  const btnCV       = panel.querySelector("#chx-cv");
  const stats       = panel.querySelector("#chx-stats");
  const btnCollapse = panel.querySelector("#chx-collapse");
  const btnExpand   = tab.querySelector("#chx-expand");

  // ===== Reusable TOP-RIGHT anchoring under header (no-collision stacking) =====
  (function exposeAnchorHelper(){
    if (window.__chxAnchorTopRightUnderHeader) return;
    window.__chxAnchorTopRightUnderHeader = function(el, opts = {}) {
      const nullTab = opts.tab || null;
      const stack   = Number((el && el.dataset && el.dataset.chxStack) || 10);
      const gap     = opts.gap == null ? 8 : +opts.gap;

      const roHeader = new ResizeObserver(() => refresh());
      const roSelf   = new ResizeObserver(() => refresh());
      const roPeers  = new ResizeObserver(() => refresh());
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
        // użyj konkatenacji, bez backticków — brak ucieczek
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

  // użycie helpera
  const anchorCtrl = window.__chxAnchorTopRightUnderHeader(panel, {
    tab: tab,
    gap: 8
  });

  // Tab lustruje wysokość panelu
  const roPanel = new ResizeObserver(function() {
    tab.style.height = (panel.offsetHeight || 64) + "px";
    anchorCtrl.refresh();
  });
  try { roPanel.observe(panel); } catch {}

  // ===== UI sync =====
  function setVal(el, v){ const s=String(v); el.value=s; try{ el.setAttribute("value", s); }catch{} }
  function applyCV(on){ document.documentElement.classList.toggle("chx-cv-on", !!on); }
  function syncPanelCore() {
    setVal(input, clamp(limit));
    panel.querySelector("#chx-mode > div").textContent   = (mode === "remove") ? "Mode: Remove" : "Mode: Hide";
    panel.querySelector("#chx-toggle > div").textContent = bypass ? "Apply limit" : "Show all";
    panel.querySelector("#chx-cv > div").textContent     = "ContentVis: " + (cvOn ? "ON" : "OFF");
    stats.textContent     = "Removed: " + removedCount;
    panel.classList.toggle("chx-collapsed", collapsed);
    tab.classList.toggle("chx-visible", collapsed);
    applyCV(cvOn);
  }
  function syncPanel(){
    syncPanelCore();
    requestAnimationFrame(function(){ syncPanelCore(); setTimeout(syncPanelCore, 0); });
  }
  syncPanel();
  window.addEventListener("load", syncPanel);
  document.addEventListener("visibilitychange", function(){ if (!document.hidden) syncPanel(); });

  // collapse / expand
  btnCollapse.addEventListener("click", function(){
    collapsed = true; saveBool(STORAGE_KEY_COLL, collapsed);
    syncPanel(); anchorCtrl.refresh();
  });
  btnExpand.addEventListener("click", function(){
    collapsed = false; saveBool(STORAGE_KEY_COLL, collapsed);
    syncPanel(); anchorCtrl.refresh();
  });

  // actions
  btnApply.addEventListener("click", function(){
    const next = clamp(parseInt(input.value, 10)); if (!Number.isFinite(next)) return;
    limit = next; saveLimit(limit); bypass = false; syncPanel(); scheduleEnforce();
  });
  btnMode.addEventListener("click", function(){
    mode = (mode === "remove") ? "hide" : "remove"; saveMode(mode); bypass = false; syncPanel(); scheduleEnforce();
  });
  btnToggle.addEventListener("click", function(){
    if (mode === "remove" && !bypass && removedCount > 0) {
      if (!confirm('Starsze bąbelki zostały usunięte z DOM.\n"Show all" ich nie przywróci. Użyj "Reload". Kontynuować?')) return;
    }
    bypass = !bypass; syncPanel(); scheduleEnforce(true);
  });
  btnCV.addEventListener("click", function(){
    cvOn = !cvOn; saveBool(STORAGE_KEY_CV, cvOn); applyCV(cvOn); syncPanel();
  });
  btnReload.addEventListener("click", function(){ location.reload(); });

  // shortcuts
  window.addEventListener("keydown", function(e){
    if (!e.ctrlKey || !e.altKey) return;
    if (e.key === "]") { limit = clamp(limit + 1); saveLimit(limit); bypass = false; syncPanel(); scheduleEnforce(); }
    if (e.key === "[") { limit = clamp(limit - 1); saveLimit(limit); bypass = false; syncPanel(); scheduleEnforce(); }
    if (e.key === "\\"){ bypass = !bypass; syncPanel(); scheduleEnforce(true); }
    if (e.key === ";")  { mode = (mode === "remove") ? "hide" : "remove"; saveMode(mode); bypass = false; syncPanel(); scheduleEnforce(); }
    if ((e.key||"").toLowerCase() === "m") { collapsed = !collapsed; saveBool(STORAGE_KEY_COLL, collapsed); syncPanel(); anchorCtrl.refresh(); }
    if ((e.key||"").toLowerCase() === "v") { cvOn = !cvOn; saveBool(STORAGE_KEY_CV, cvOn); applyCV(cvOn); syncPanel(); }
  });

  // ===== Limit logic =====
  const HIDE_CLASS = "chx-hidden-turn";
  function getTurns() {
    let turns = Array.from(document.querySelectorAll('article[data-testid^="conversation-turn-"]'));
    if (turns.length) return turns;
    const nodes = Array.from(document.querySelectorAll('[data-message-author-role]')).map(function(el){ return el.closest('[data-turn-id]') || el; });
    return unique(nodes);
  }
  function enforceLimit(forceShowAll) {
    if (forceShowAll == null) forceShowAll = false;
    const turns = getTurns(); if (!turns.length) return;
    const showAll = bypass || forceShowAll; const keep = clamp(limit);
    for (let i=0;i<turns.length;i++) turns[i].classList.remove(HIDE_CLASS);
    if (showAll) return;
    const keepStart = Math.max(0, turns.length - keep);
    const older = turns.slice(0, keepStart);
    if (mode === "hide") { older.forEach(function(el){ el.classList.add(HIDE_CLASS); }); return; }
    if (!isNearBottom()) { older.forEach(function(el){ el.classList.add(HIDE_CLASS); }); return; }
    const beforeTop = getTopVisibleNode();
    const beforeTopRectTop = beforeTop ? beforeTop.getBoundingClientRect().top : 0;
    older.forEach(safeRemove);
    if (beforeTop) {
      const afterTopRectTop = beforeTop.getBoundingClientRect().top;
      const delta = afterTopRectTop - beforeTopRectTop;
      if (Math.abs(delta) > 0) window.scrollBy(0, delta);
    }
  }
  const scheduleEnforce = debounce(function(){
    if ("requestIdleCallback" in window) requestIdleCallback(function(){ enforceLimit(false); }, { timeout: 250 });
    else enforceLimit(false);
  }, 50);

  const mo = new MutationObserver(function(mutList){
    const relevant = mutList.some(function(m){
      return Array.from(m.addedNodes).some(function(n){
        return n.nodeType === 1 && (
          (n.matches && n.matches('article[data-testid^="conversation-turn-"]')) ||
          (n.querySelector && n.querySelector('article[data-testid^="conversation-turn-"]')) ||
          (n.hasAttribute && n.hasAttribute('data-message-author-role')) ||
          (n.querySelector && n.querySelector('[data-message-author-role]'))
        );
      });
    });
    if (relevant) scheduleEnforce();
  });
  mo.observe(document.body, { childList: true, subtree: true });

  let lastURL = location.href;
  setInterval(function(){
    if (location.href !== lastURL) {
      lastURL = location.href;
      setTimeout(function(){ enforceLimit(true); }, 400);
      setTimeout(scheduleEnforce, 900);
      removedCount = 0; stats.textContent = "Removed: " + removedCount;
      syncPanel(); anchorCtrl.refresh();
    }
  }, 600);

  document.addEventListener("visibilitychange", function(){ if (!document.hidden) scheduleEnforce(); });
  waitForChatRoot().then(function(){ scheduleEnforce(); syncPanel(); anchorCtrl.refresh(); });

  // ===== Helpers =====
  function clamp(n){ if(!Number.isFinite(n)) return DEFAULT_LIMIT; return Math.max(1, Math.min(9999, n)); }
  function readLimit(){ const raw = localStorage.getItem(STORAGE_KEY_LIMIT); return clamp(raw ? parseInt(raw,10) : DEFAULT_LIMIT); }
  function saveLimit(v){ localStorage.setItem(STORAGE_KEY_LIMIT, String(clamp(v))); }
  function readMode(){ const raw = localStorage.getItem(STORAGE_KEY_MODE); return (raw==="hide"||raw==="remove")?raw:DEFAULT_MODE; }
  function saveMode(v){ localStorage.setItem(STORAGE_KEY_MODE, v==="hide"?"hide":"remove"); }
  function readBool(k, d){ const v = localStorage.getItem(k); return v==null ? d : v==="1"; }
  function saveBool(k, v){ localStorage.setItem(k, v ? "1" : "0"); }
  function unique(list){ return Array.from(new Set(list.filter(Boolean))); }
  function debounce(fn, ms){ let t=null; return function(){ clearTimeout(t); const a=arguments; t=setTimeout(function(){ fn.apply(null,a); },ms); }; }
  function waitForChatRoot(){ return new Promise(function(res){ const check=function(){ if(getTurns().length){ res(); return; } requestAnimationFrame(check); }; check(); }); }
  function isNearBottom(th){ if (th==null) th=200; const se=document.scrollingElement||document.documentElement; return (se.scrollHeight-(se.scrollTop+se.clientHeight))<th; }
  function getTopVisibleNode(){ const turns=getTurns().slice(-limit); for(let i=0;i<turns.length;i++){ const el=turns[i]; const r=el.getBoundingClientRect(); if(r.bottom>=0) return el; } return null; }
  function safeRemove(el){ try{ el.remove(); }catch(_){ if (el.parentNode) el.parentNode.removeChild(el); } removedCount++; stats.textContent = "Removed: " + removedCount; }
})();
