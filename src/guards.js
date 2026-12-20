export function isComposer(element) {
  if (!(element instanceof HTMLElement)) return false;
  const editor = element.closest('[contenteditable="true"][role="textbox"],textarea');
  if (!editor || editor.closest('[data-pff-host]')) return false;
  const label = editor.getAttribute("aria-label") || "";
  return editor.hasAttribute("data-lexical-editor") || /message|tin nhắn|nhắn tin/i.test(label)
    || (/\/messages(?:\/|$)|\/t\//.test(location.pathname) && !/search|tìm kiếm|comment|bình luận/i.test(label));
}

const EDITABLE = '[contenteditable="true"],[contenteditable=""],textarea,input:not([type]),input[type="text"],input[type="search"]';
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

export function installFocusGuard(config, count) {
  const original = HTMLElement.prototype.focus, originalBlur = HTMLElement.prototype.blur;
  let owner = null, caret = null, touched = 0, restoring = false, lastIntent = 0, burst = { at: 0, count: 0 };
  // The lock lasts while the person stays in the field they chose. It ends
  // when they click elsewhere, press Tab or Escape, start typing elsewhere,
  // the field disappears, or after a long idle time.
  const IDLE_LIMIT = 10 * 60000;
  const activeLock = () => config().focusGuard && owner?.isConnected && Date.now() - touched < IDLE_LIMIT;
  const release = () => { owner = null; caret = null; };
  const rememberCaret = () => {
    if (!owner?.isConnected) return;
    if (owner.matches("textarea,input")) {
      if (document.activeElement === owner && owner.selectionStart != null) caret = { start: owner.selectionStart, end: owner.selectionEnd };
      return;
    }
    const s = document.getSelection();
    if (!s?.rangeCount || !owner.contains(s.anchorNode) || !owner.contains(s.focusNode)) return;
    const range = s.getRangeAt(0), start = textOffset(owner, range.startContainer, range.startOffset), end = textOffset(owner, range.endContainer, range.endOffset);
    caret = { range: range.cloneRange(), start, end };
  };
  const take = field => {
    if (field !== owner) { owner = field; caret = null; }
    touched = Date.now(); rememberCaret();
  };
  const remember = event => { const field = editableOf(event.target); if (field) take(field); };
  const restoreCaret = () => {
    if (!caret || !owner) return;
    if (owner.matches("textarea,input")) { try { owner.setSelectionRange(caret.start, caret.end); } catch {} return; }
    const s = document.getSelection();
    let range = caret.range;
    if (!range || !owner.contains(range.startContainer) || !owner.contains(range.endContainer) || !range.startContainer.isConnected) {
      if (caret.start == null) return;
      range = document.createRange();
      range.setStart(...pointAt(owner, caret.start)); range.setEnd(...pointAt(owner, caret.end ?? caret.start));
    }
    s.removeAllRanges(); s.addRange(range);
  };
  // A steal is focus going, without the person asking, to another message box
  // or anywhere inside another chat window.
  const isSteal = target => target !== owner && !owner.contains(target) && (isComposer(target) || otherChatWindow(target, owner));
  const giveBack = () => {
    // Never fight the page forever: after many attempts in a second, let go.
    const now = Date.now();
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
    if (owner?.contains(event.target)) touched = Date.now();
    else if (field) take(field);
    else release();
  }, true);
  document.addEventListener("keydown", event => {
    if (!event.isTrusted) return;
    intent();
    if (["Tab", "Escape"].includes(event.key)) { release(); return; }
    if (owner?.contains(event.target)) touched = Date.now();
  }, true);
  document.addEventListener("input", remember, true);
  document.addEventListener("keyup", event => { if (event.isTrusted && owner?.contains(event.target)) { touched = Date.now(); rememberCaret(); } }, true);
  document.addEventListener("compositionstart", remember, true);
  document.addEventListener("compositionend", remember, true);
  document.addEventListener("select", event => { if (event.target === owner) rememberCaret(); }, true);
  document.addEventListener("selectionchange", () => { if (!restoring && document.activeElement === owner) rememberCaret(); });
  HTMLElement.prototype.focus = function (...args) {
    if (!restoring && activeLock() && this instanceof Element && isSteal(this)) { count("focusBlocked"); return; }
    return Reflect.apply(original, this, args);
  };
  // Facebook can also blur the box directly when it opens another chat.
  HTMLElement.prototype.blur = function (...args) {
    if (!restoring && activeLock() && this === owner) { count("focusBlocked"); return; }
    return Reflect.apply(originalBlur, this, args);
  };
  document.addEventListener("focusin", event => {
    if (restoring || !activeLock()) return;
    const target = event.target;
    if (target === owner || owner.contains(target)) { touched = Date.now(); return; }
    // Another chat's box or window is never the person's choice while they
    // type here; any other move is theirs only right after a key or click.
    if (isSteal(target) || Date.now() - lastIntent > 1000) { giveBack(); return; }
    // The person moved on to another field by a route we did not see.
    if (editableOf(target)) release();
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
  const hidden = Object.getOwnPropertyDescriptor(Document.prototype, "hidden");
  let lastIntent = 0, returnedAt = 0;
  const feed = () => !/\/messages(?:\/|$)|\/t\/|\/login|\/checkpoint|\/settings|\/dialog|\/recover|\/logout/.test(location.pathname)
    && /(^|\.)facebook\.com$/.test(location.hostname);
  const enabled = () => config().antiReload && feed();
  const nativeHidden = () => hidden?.get?.call(document) ?? false;
  let wasHidden = nativeHidden();
  const intent = event => { if (event.isTrusted) lastIntent = Date.now(); };
  // Messenger popups share the feed's document. Their read acknowledgements
  // and notification state need the real visibility/focus signals, too.
  // Observe those signals without spoofing visibility or wrapping listeners;
  // cancel only the unwanted navigation itself below.
  document.addEventListener("pointerdown", intent, true); document.addEventListener("keydown", intent, true);
  document.addEventListener("visibilitychange", () => {
    if (nativeHidden()) wasHidden = true;
    else if (wasHidden) { returnedAt = Date.now(); wasHidden = false; }
  }, true);
  if (window.navigation) window.navigation.addEventListener("navigate", event => {
    if (!enabled() || !event.cancelable || event.userInitiated || Date.now() - lastIntent < 2000) return;
    const destination = new URL(event.destination.url);
    if (destination.origin !== location.origin) return;
    // Never block authentication, back/forward, user clicks or unrelated routes.
    const sameDocumentURL = destination.pathname === location.pathname && destination.search === location.search;
    const backgroundHomeReset = destination.pathname === "/" && (nativeHidden() || Date.now() - returnedAt < 30000);
    if ((event.navigationType === "reload" && sameDocumentURL) ||
        (["push", "replace"].includes(event.navigationType) && backgroundHomeReset)) {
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

// What opens a chat: a row of a chat list, a link to a conversation, or a
// "Message" button. Its popup may take a few seconds to load.
const OPENER = '[role="row"],[role="gridcell"],a[href*="/messages/"],a[href*="/t/"],[aria-label*="nhắn tin" i],[aria-label*="message" i]';
export function installPopupGuard(config, count, { modules = () => window.require?.("__debug")?.modulesMap } = {}) {
  const focus = HTMLElement.prototype.focus, blur = HTMLElement.prototype.blur;
  // `chosen` is the popup the person is in. `intent` is their last click or
  // key. Focus follows a click at once, so a click counts only for a moment
  // (and one inside a popup only for that popup); a click on something that
  // opens a chat counts until its popup can have loaded.
  let chosen = null, intent = { until: 0, tab: null };
  const enabled = () => config().focusGuard;
  const remember = target => {
    const tab = chatTabOf(target);
    const opener = !tab && target instanceof Element && target.closest(OPENER);
    intent = { until: Date.now() + (opener ? 8000 : 800), tab };
    return tab;
  };
  const asked = () => Date.now() < intent.until;
  const allowed = tab => {
    if (!tab || tab === chosen) return true;
    if (asked() && (intent.tab === null || intent.tab === tab)) { chosen = tab; return true; }
    return false;
  };
  document.addEventListener("pointerdown", event => { if (event.isTrusted) chosen = remember(event.target); }, true);
  document.addEventListener("keydown", event => {
    if (!event.isTrusted) return;
    // Tab, or Enter/Space anywhere but a message box, may open or move to a
    // chat. Typing, and Enter that sends a message, do not.
    if (event.key === "Tab" || (["Enter", " "].includes(event.key) && !isComposer(event.target) && !(event.key === " " && editableOf(event.target)))) remember(event.target);
  }, true);

  // The caret: no focus into a popup the person did not ask for.
  HTMLElement.prototype.focus = function (...args) {
    if (enabled() && this instanceof Element && !allowed(chatTabOf(this))) { count("focusBlocked"); return; }
    return Reflect.apply(focus, this, args);
  };
  document.addEventListener("focusin", event => {
    if (!enabled()) return;
    const tab = chatTabOf(event.target);
    if (allowed(tab)) return;
    // Focus got in by another route (the editor setting a selection). Messenger
    // must not see it, and the caret goes back where it was.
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

  // The read receipt: Messenger's chat state decides which tab is focused.
  // Its reducer is read from the module on every dispatch, so wrapping the
  // export covers every route that focuses a tab.
  const guard = reducer => {
    if (typeof reducer !== "function" || reducer.__pffPopup) return reducer;
    const wrapped = function (state, actions) {
      const next = reducer.apply(this, arguments);
      try {
        const to = next?.focusedTabId;
        if (!enabled() || to == null || to === state?.focusedTabId || asked()) return next;
        count("focusBlocked");
        const keep = state?.focusedTabId != null && next.tabs?.has?.(state.focusedTabId) ? state.focusedTabId : undefined;
        return { ...next, focusedTabId: keep };
      } catch { return next; }
    };
    wrapped.__pffPopup = true;
    return wrapped;
  };
  const NAME = "MWChatStateV2.react";
  const hook = () => {
    let exports;
    try { exports = modules()?.[NAME]?.exports; } catch { return false; }
    if (!exports || typeof exports.reducer !== "function") return false;
    try {
      let value = guard(exports.reducer);
      Object.defineProperty(exports, "reducer", { configurable: true, enumerable: true, get: () => value, set: next => { value = guard(next); } });
    } catch { try { exports.reducer = guard(exports.reducer); } catch {} }
    return true;
  };
  // The chat state module loads with the page's chat dock, sometimes late.
  // Messenger's own site has no chat popups.
  if (/(^|\.)messenger\.com$/.test(location.hostname) || hook()) return;
  const started = Date.now(), timer = setInterval(() => { if (hook() || Date.now() - started > 30 * 60000) clearInterval(timer); }, 1000);
}
