import { CHANNEL } from "./shared.js";

export function isComposer(element) {
  if (!(element instanceof HTMLElement)) return false;
  const editor = element.closest('[contenteditable="true"][role="textbox"],textarea');
  if (!editor || editor.closest('[data-pff-host]')) return false;
  const label = editor.getAttribute("aria-label") || "";
  return editor.hasAttribute("data-lexical-editor") || /message|tin nhắn|nhắn tin/i.test(label)
    || (/\/messages(?:\/|$)|\/t\//.test(location.pathname) && !/search|tìm kiếm|comment|bình luận/i.test(label));
}

const EDITABLE = '[contenteditable="true"],[contenteditable=""],textarea,input:not([type]),input[type="text"],input[type="search"]';
function threadKey(value) {
  if (Array.isArray(value)) {
    try { return window.require("I64").to_string(value); } catch { return null; }
  }
  return typeof value === "string" || typeof value === "number" ? String(value) : null;
}

const threadOf = tabType => threadKey(tabType?.threadKeyDescriptor?.threadKey);
const COMPOSER = '[contenteditable="true"][role="textbox"],textarea';
// The field a person types in: a chat box, but also a comment or search box.
export function editableOf(element) {
  if (!(element instanceof Element)) return null;
  const field = element.closest(EDITABLE);
  if (!field || field.closest('[data-pff-host]')) return null;
  // Nested contenteditable: the outermost editable root owns the caret.
  let root = field;
  while (root.parentElement?.closest('[contenteditable="true"],[contenteditable=""]')) root = root.parentElement.closest('[contenteditable="true"],[contenteditable=""]');
  return root.isContentEditable || root.matches("textarea,input") ? root : null;
}
// A chat window other than the one holding `owner`: the nearest ancestor of
// `element` that holds a message box. The page around every chat window holds
// `owner` too, so focus moving within the page or within the same chat is not
// treated as another window.
function otherChatWindow(element, owner) {
  let node = element instanceof Element ? element : null;
  for (let depth = 0; node && depth < 30; depth++, node = node.parentElement) {
    if (node === document.body || node === document.documentElement) return false;
    if (node.contains(owner)) return false;
    const composer = node.matches(COMPOSER) ? node : node.querySelector(COMPOSER);
    if (composer && isComposer(composer)) return true;
  }
  return false;
}
// Caret position as character offsets, so it survives the editor replacing
// its text nodes (Lexical rebuilds them on most keystrokes).
function textOffset(root, node, offset) {
  try { const range = document.createRange(); range.selectNodeContents(root); range.setEnd(node, offset); return range.toString().length; }
  catch { return null; }
}
function pointAt(root, chars) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = chars, last = null;
  while (walker.nextNode()) {
    const length = walker.currentNode.data.length;
    if (remaining <= length) return [walker.currentNode, remaining];
    remaining -= length; last = walker.currentNode;
  }
  return last ? [last, last.data.length] : [root, root.childNodes.length];
}

const focusChecks = [];
let blurCheck, releaseTyping;
function updateFocusMethods(config) {
  const prototype = HTMLElement.prototype, focus = prototype.focus, blur = prototype.blur;
  const methods = {
    focus(...args) {
      if (this instanceof HTMLElement && focusChecks.some(check => check(this))) return;
      return Reflect.apply(focus, this, args);
    },
    blur(...args) {
      if (blurCheck?.(this)) return;
      return Reflect.apply(blur, this, args);
    },
  };
  const update = () => {
    if (config().focusGuard) {
      if (prototype.focus === focus) prototype.focus = methods.focus;
      if (prototype.blur === blur) prototype.blur = methods.blur;
    } else {
      if (prototype.focus === methods.focus) prototype.focus = focus;
      if (prototype.blur === methods.blur) prototype.blur = blur;
    }
  };
  window.addEventListener("message", event => {
    if (event.source === window && event.origin === location.origin && event.data?.channel === CHANNEL &&
        event.data.direction === "extension" && event.data.type === "configure") update();
  });
  update();
}

export function installFocusGuard(config, count) {
  const original = HTMLElement.prototype.focus;
  let owner = null, caret = null, touched = 0, restoring = false, composing = false, burst = { at: 0, count: 0 };
  // The lock lasts while the person stays in the field they chose. It ends
  // when they click elsewhere, press Tab or Escape, start typing elsewhere,
  // the field disappears, or after a long idle time.
  const IDLE_LIMIT = 10 * 60000;
  const activeLock = () => config().focusGuard && owner?.isConnected && performance.now() - touched < IDLE_LIMIT;
  const release = () => { owner = null; caret = null; composing = false; };
  const rememberCaret = () => {
    if (!owner?.isConnected) return;
    if (owner.matches("textarea,input")) {
      if (document.activeElement === owner && owner.selectionStart != null) caret = { start: owner.selectionStart, end: owner.selectionEnd };
      return;
    }
    const s = document.getSelection();
    if (!s?.rangeCount || !owner.contains(s.anchorNode) || !owner.contains(s.focusNode)) return;
    const range = s.getRangeAt(0), start = textOffset(owner, range.startContainer, range.startOffset), end = textOffset(owner, range.endContainer, range.endOffset);
    if (start == null || end == null) return;
    // A selectionchange after replacing a text node can report the browser's
    // collapsed range on the editor itself. Keep the last text position.
    if (caret?.node && !owner.contains(caret.node) && s.anchorNode === owner) return;
    caret = { node: s.anchorNode, start, end, backward: s.anchorNode === range.endContainer && s.anchorOffset === range.endOffset };
  };
  const take = field => {
    if (field !== owner) { owner = field; caret = null; }
    touched = performance.now(); rememberCaret();
  };
  const remember = event => { const field = editableOf(event.target); if (field) take(field); };
  const restoreCaret = () => {
    if (!caret || !owner) return;
    if (owner.matches("textarea,input")) { try { owner.setSelectionRange(caret.start, caret.end); } catch {} return; }
    const s = document.getSelection();
    const start = pointAt(owner, caret.start), end = pointAt(owner, caret.end);
    if (caret.backward) s.setBaseAndExtent(...end, ...start);
    else s.setBaseAndExtent(...start, ...end);
  };
  // A steal is focus going, without the person asking, to another message box
  // or anywhere inside another chat window.
  const isSteal = target => target !== owner && !owner.contains(target) && (isComposer(target) || otherChatWindow(target, owner));
  const giveBack = () => {
    // Never fight the page forever: after many attempts in a second, let go.
    const now = performance.now();
    if (now - burst.at > 1000) burst = { at: now, count: 0 };
    if (++burst.count > 20) { release(); return; }
    restoring = true;
    try { original.call(owner, { preventScroll: true }); restoreCaret(); count("focusBlocked"); }
    finally { restoring = false; }
  };
  const intent = () => { lastIntent = Date.now(); };
  // A real user action releases the lock before Facebook handles it.
  document.addEventListener("pointerdown", event => {
    if (!event.isTrusted) return;
    intent();
    const field = editableOf(event.target);
    if (owner?.contains(event.target)) touched = performance.now();
    else if (field) take(field);
    else release();
  }, true);
  document.addEventListener("keydown", event => {
    if (!event.isTrusted) return;
    intent();
    if (!composing && !event.isComposing && ["Tab", "Escape"].includes(event.key)) { release(); return; }
    if (owner?.contains(event.target)) touched = performance.now();
  }, true);
  document.addEventListener("input", remember, true);
  document.addEventListener("keyup", event => { if (event.isTrusted && owner?.contains(event.target)) { touched = performance.now(); rememberCaret(); } }, true);
  document.addEventListener("compositionstart", remember, true);
  document.addEventListener("compositionend", remember, true);
  document.addEventListener("select", event => { if (event.target === owner) rememberCaret(); }, true);
  document.addEventListener("selectionchange", () => { if (!restoring && document.activeElement === owner) rememberCaret(); });
  focusChecks.push(element => {
    if (restoring || !activeLock() || !isSteal(element)) return false;
    count("focusBlocked"); return true;
  });
  blurCheck = element => {
    if (restoring || !activeLock() || element !== owner) return false;
    count("focusBlocked"); return true;
  };
  releaseTyping = release;
  updateFocusMethods(config);
  document.addEventListener("focusin", event => {
    if (restoring || !activeLock()) return;
    const target = event.target;
    if (target === owner || owner.contains(target)) { touched = performance.now(); return; }
    if (isSteal(target)) { giveBack(); return; }
    release();
  }, true);
  // Focus dropped to nothing (the new window took it and went away, or the box
  // was blurred by a script) while the page still has focus.
  document.addEventListener("focusout", event => {
    if (restoring || event.target !== owner || event.relatedTarget) return;
    setTimeout(() => {
      if (!activeLock() || !document.hasFocus()) return;
      const active = document.activeElement;
      if (!active || active === document.body || active === document.documentElement) giveBack();
    }, 0);
  }, true);
}

export function installReloadGuard(config, count) {
  const enabled = () => config().antiReload && location.pathname === "/"
    && /(^|\.)facebook\.com$/.test(location.hostname);
  let lastIntent = -Infinity, returnedAt = -Infinity, wasHidden = document.hidden;
  const intent = event => { if (event.isTrusted) lastIntent = performance.now(); };
  document.addEventListener("pointerdown", intent, true); document.addEventListener("keydown", intent, true);
  // Only observed, never spoofed: chat popups on the feed need the real state.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) wasHidden = true;
    else if (wasHidden) { returnedAt = performance.now(); wasHidden = false; }
  }, true);
  window.navigation?.addEventListener("navigate", event => {
    if (!enabled() || !event.cancelable || event.userInitiated || event.formData || performance.now() - lastIntent < 2000) return;
    const destination = new URL(event.destination.url);
    // Home sends itself back to Home while the tab is in the background or just after returning.
    const homeReset = ["push", "replace"].includes(event.navigationType) && destination.origin === location.origin &&
      destination.pathname === "/" && (document.hidden || performance.now() - returnedAt < 30000);
    if (homeReset || (event.navigationType === "reload" && event.destination.url === location.href)) {
      event.preventDefault(); count("navigationsBlocked");
    }
  });
}

// Facebook opens a chat popup by itself when a message arrives. Messenger
// sends a read receipt for a popup only while it is the "focused" chat tab and
// the person is active on the page, and a focused tab also pulls the caret
// into its message box. A popup can become the focused tab without anyone
// touching it (it inherits focus from a tab it pushes aside, or a focusin lands
// in it), and the message then shows as seen although nobody read it.
// Only a click or key from the person may make a popup the focused tab, and
// focus stays out of a popup they did not open or click.
const CHAT_TAB = '[role="none"][tabindex="-1"]';
export function chatTabOf(element) {
  if (!(element instanceof Element) || /\/messages(?:\/|$)|\/t\//.test(location.pathname)) return null;
  for (let node = element.closest(CHAT_TAB); node; node = node.parentElement?.closest(CHAT_TAB) || null) {
    if (node.closest('[data-pff-host]')) return null;
    if (node.querySelector('[role="log"],[contenteditable="true"][role="textbox"]')) return node;
  }
  return null;
}

const TAB_ACTIONS = new Set(["UpdateTab", "UpdateTabByThreadKey", "UpsertTab"]);
const CHAT_ACTIONS = new Set(["SetBroadcast", "UpdateState", ...TAB_ACTIONS]);
const fullPageChat = () => /\/messages(?:\/|$)|\/t\//.test(location.pathname);

// The focus wrapper is below the host component in React's tree.
function popupIdentity(tab) {
  const fiber = Object.keys(tab).find(key => key.startsWith("__reactFiber$"));
  for (let node = tab[fiber], depth = 0; node && depth < 30; node = node.return, depth++) {
    const props = node.memoizedProps, model = props?.tab;
    const id = props?.tabId ?? model?.tabId;
    const thread = threadOf(props?.tabType ?? model?.tabType);
    if (id != null || thread != null) return { id, thread };
  }
  return {};
}

export function installPopupGuard(config, count, { modules = () => window.require?.("__debug")?.modulesMap } = {}) {
  if (/(^|\.)messenger\.com$/.test(location.hostname)) return;
  const focus = HTMLElement.prototype.focus, blur = HTMLElement.prototype.blur;
  let chosen = null, deliberate = null, sequential = null, focusEvent = null;
  let compatible = false, installed, gestureAt = -Infinity;
  // Facebook's production pages often carry no React keys on their elements,
  // so a popup's tab id is also learned from what a real click or key does.
  const GESTURE_MS = 1000, learned = new WeakMap();
  const identityOf = tab => {
    const identity = popupIdentity(tab);
    return identity.id != null || identity.thread != null ? identity : learned.get(tab) || {};
  };
  const known = identity => identity.id != null || identity.thread != null;
  const choose = tab => { chosen = tab; if (tab) { gestureAt = performance.now(); learned.delete(tab); } };
  const enabled = () => config().focusGuard && !fullPageChat() && hook() && compatible;
  const matches = (identity, id, thread) => identity.id != null && id != null
    ? identity.id === id : identity.thread != null && identity.thread === thread;
  const pending = () => deliberate && performance.now() < deliberate.until;

  const allow = tab => {
    if (!tab || tab === chosen) return true;
    if (!pending()) return false;
    const identity = identityOf(tab);
    if (known(identity)) {
      if (!matches(identity, deliberate.id, deliberate.thread)) return false;
      chosen = tab;
      deliberate = null;
    } else if (!deliberate.tab) {
      // Unidentified: the first popup to take focus is the one just opened,
      // unless Facebook's next focus update names another tab.
      const opened = deliberate;
      opened.tab = tab;
      setTimeout(() => { if (deliberate === opened) { chosen = tab; deliberate = null; } }, GESTURE_MS);
    } else if (deliberate.tab !== tab) return false;
    releaseTyping?.();
    return true;
  };
  document.addEventListener("pointerdown", event => {
    if (!event.isTrusted) return;
    choose(chatTabOf(event.target));
    deliberate = null;
  }, true);
  document.addEventListener("keydown", event => {
    if (!event.isTrusted || event.isComposing) return;
    if (event.key === "Escape") { deliberate = null; chosen = null; }
    if (event.key !== "Tab") return;
    deliberate = null;
    sequential = event;
    const move = event;
    setTimeout(() => { if (sequential === move) sequential = null; }, 0);
  }, true);

  focusChecks.unshift(element => {
    if (!enabled() || allow(chatTabOf(element))) return false;
    count("focusBlocked"); return true;
  });
  if (!releaseTyping) updateFocusMethods(config);
  window.addEventListener("focusin", event => {
    if (!enabled()) return;
    const tab = chatTabOf(event.target);
    // Default Tab/Shift+Tab focus arrives only after keydown dispatch.
    if (sequential && !sequential.defaultPrevented && sequential.eventPhase === Event.NONE && event.isTrusted) {
      sequential = null;
      choose(tab);
    }
    if (allow(tab)) {
      focusEvent = tab;
      queueMicrotask(() => { focusEvent = null; });
      return;
    }
    event.stopImmediatePropagation();
    count("focusBlocked");
    const back = event.relatedTarget;
    queueMicrotask(() => {
      const s = document.getSelection();
      if (s?.rangeCount && tab.contains(s.anchorNode)) s.removeAllRanges();
      if (!tab.contains(document.activeElement)) return;
      if (back instanceof HTMLElement && back.isConnected && !tab.contains(back)) Reflect.apply(focus, back, [{ preventScroll: true }]);
      if (tab.contains(document.activeElement)) Reflect.apply(blur, document.activeElement, []);
    });
  }, true);

  const guard = reducer => {
    if (typeof reducer !== "function") return reducer;
    return ({
      reducer(state, actions) {
        const next = Reflect.apply(reducer, this, arguments);
        try {
          compatible = state?.tabs instanceof Map && next?.tabs instanceof Map &&
            Array.isArray(actions) && actions.length > 0 && actions.every(action => CHAT_ACTIONS.has(action?.type));
          if (!compatible || !config().focusGuard || fullPageChat()) return next;
          const to = next.focusedTabId, thread = threadOf(next.tabs.get(to)?.tabType);
          if (to == null || !next.tabs.has(to)) return next;
          const open = actions.find(action => TAB_ACTIONS.has(action.type) && action.tabConfig?.shouldFocus === true &&
            (action.type === "UpdateTab" ? action.tabId === to : action.type === "UpdateTabByThreadKey"
              ? thread != null && threadKey(action.threadKey) === thread
              : thread != null ? threadOf(action.tabType) === thread
                : to === state.nextTabId && next.tabs.get(to)?.tabType === action.tabType));
          if (open) {
            deliberate = { id: to, thread, until: performance.now() + 30000 };
            return next;
          }
          // Facebook sends the focus update together with a SetBroadcast.
          const focusOnly = actions.some(action => action.type === "UpdateState") &&
            actions.every(action => action.type === "UpdateState" || action.type === "SetBroadcast");
          if (focusEvent && focusOnly && pending() && matches(deliberate, to, thread)) {
            if (!known(identityOf(focusEvent))) {
              chosen = focusEvent;
              learned.set(chosen, { id: to, thread });
              deliberate = null;
            }
          }
          if (chosen?.isConnected && focusOnly && performance.now() - gestureAt < GESTURE_MS && !known(identityOf(chosen)))
            learned.set(chosen, { id: to, thread });
          if (to === state.focusedTabId) return next;
          if (chosen?.isConnected && matches(identityOf(chosen), to, thread)) return next;
          count("focusBlocked");
          const keep = next.tabs.has(state.focusedTabId) ? state.focusedTabId : undefined;
          return { ...next, focusedTabId: keep };
        } catch { return next; }
      },
    }).reducer;
  };
  const hook = () => {
    try {
      const exports = modules()?.["MWChatStateV2.react"]?.exports;
      if (exports && exports === installed) return true;
      compatible = false;
      if (!exports || typeof exports.reducer !== "function") return false;
      let value = guard(exports.reducer);
      Object.defineProperty(exports, "reducer", { configurable: true, enumerable: true,
        get: () => value, set: next => { compatible = false; value = guard(next); } });
      installed = exports;
      return true;
    } catch { return false; }
  };
  hook();
  // The dock loads late and its module can be replaced during the session.
  // Recheck on interaction as well as while the visible feed is idle.
  setInterval(() => { if (!document.hidden && config().focusGuard && !fullPageChat()) hook(); }, 1000);
}
