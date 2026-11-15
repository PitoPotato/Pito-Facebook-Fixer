export function isComposer(element) {
  if (!(element instanceof HTMLElement)) return false;
  const editor = element.closest('[contenteditable="true"][role="textbox"],textarea');
  if (!editor || editor.closest('[data-pff-host]')) return false;
  const label = editor.getAttribute("aria-label") || "";
  return editor.hasAttribute("data-lexical-editor") || /message|tin nhắn|nhắn tin/i.test(label)
    || (/\/messages(?:\/|$)|\/t\//.test(location.pathname) && !/search|tìm kiếm|comment|bình luận/i.test(label));
}

export function installFocusGuard(config, count) {
  const original = HTMLElement.prototype.focus;
  let owner = null, selection = null, touched = 0, composing = false, restoring = false;
  const activeLock = () => config().focusGuard && owner?.isConnected && Date.now() - touched < 30000;
  const rememberSelection = () => {
    if (!owner?.isConnected) return;
    const s = document.getSelection();
    if (s?.rangeCount && owner.contains(s.anchorNode) && owner.contains(s.focusNode)) selection = s.getRangeAt(0).cloneRange();
  };
  const remember = event => {
    if (!isComposer(event.target)) return;
    owner = event.target.closest('[contenteditable="true"][role="textbox"],textarea'); touched = Date.now(); rememberSelection();
  };
  // A real user action releases the lock before Facebook handles it.
  document.addEventListener("pointerdown", event => {
    if (event.isTrusted && !owner?.contains(event.target)) { owner = null; selection = null; composing = false; }
  }, true);
  document.addEventListener("keydown", event => {
    if (event.isTrusted && ["Tab", "Escape"].includes(event.key)) { owner = null; selection = null; composing = false; }
  }, true);
  document.addEventListener("input", remember, true);
  document.addEventListener("keyup", remember, true);
  document.addEventListener("compositionstart", event => { if (isComposer(event.target)) { remember(event); composing = true; } }, true);
  document.addEventListener("compositionend", event => { composing = false; remember(event); }, true);
  document.addEventListener("selectionchange", rememberSelection);
  HTMLElement.prototype.focus = function (...args) {
    if (!restoring && activeLock() && this !== owner && isComposer(this)) { count("focusBlocked"); return; }
    return Reflect.apply(original, this, args);
  };
  document.addEventListener("focusin", event => {
    if (restoring || !activeLock() || event.target === owner || !isComposer(event.target)) return;
    restoring = true;
    try {
      original.call(owner, { preventScroll: true });
      if (!composing && selection && owner.contains(selection.startContainer) && owner.contains(selection.endContainer)) {
        const s = document.getSelection(); s.removeAllRanges(); s.addRange(selection);
      }
      count("focusBlocked");
    } finally { restoring = false; }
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
