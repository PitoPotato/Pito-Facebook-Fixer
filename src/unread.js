import { accountId } from "./shared.js";

// Experimental: a Discord-style "new messages" divider.
//
// Messenger keeps, for every chat, the time up to which the viewer has read
// (threads.lastReadWatermarkTimestampMs in its in-memory LS database). The
// server syncs it, so a chat read on the phone is read here too. Messenger's
// own unread hook (useThreadLastUnreadWatermarkAndMessages) counts as unread
// the messages after that time that are neither the viewer's own nor admin
// notices; this follows the same rule.
//
// Messenger moves the watermark as soon as a chat is opened, so the value is
// remembered before that: the threads table is read on a timer, and a chat
// opened within a moment of its watermark moving uses the value from before.
// Everything here only reads Messenger's data; the divider is our own node.
const POLL_MS = 1500, FAST_POLL_MS = 300, FAST_POLLS = 20, RECENT_MOVE_MS = 4000, GONE_MS = 2500, MAX_UNREAD_SCAN = 2000;
const ROW_ID = "[data-message-id]";
// Messenger paints each message row with --mwp-message-row-background over the
// chat's theme layer (white on the default theme, clear on picture themes);
// the line uses the same so it never shows the layer or covers the picture.
const STYLE = `
.pff-unread-divider{display:flex;align-items:center;gap:8px;padding:10px 12px 6px;background:var(--mwp-message-row-background,transparent);pointer-events:none;font:600 12px/16px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.pff-unread-divider::before,.pff-unread-divider::after{content:"";flex:1;height:1px;background:#f23f43}
.pff-unread-divider span{color:#f23f43;white-space:nowrap}
.pff-unread-divider b{background:#f23f43;color:#fff;border-radius:4px;padding:0 5px;font-size:10px;line-height:16px;letter-spacing:.3px}
.pff-unread-jump{position:absolute;top:0;left:50%;transform:translateX(-50%);z-index:3;display:flex;align-items:center;gap:8px;padding:5px 12px;border:0;border-radius:0 0 8px 8px;background:#5865f2;color:#fff;white-space:nowrap;max-width:calc(100% - 16px);overflow:hidden;text-overflow:ellipsis;cursor:pointer;font:600 12px/18px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 2px 6px rgba(0,0,0,.2)}
.pff-unread-jump[hidden]{display:none}
`;

// A closed or minimised chat can stay in the page, hidden or moved away.
function visible(element) {
  if (!element?.isConnected) return false;
  if (element.checkVisibility && !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
}

export function installUnreadDivider(config, count = () => {}) {
  const required = name => { try { return window.require(name); } catch { return null; } };
  // Texts come from the extension's language setting (English until configured).
  const ENGLISH = { unreadLabel: "New messages", unreadTag: "NEW", unreadJumpOne: "1 unread message · Jump", unreadJumpMany: "{count} unread messages · Jump", unreadAbove: "More unread above · Scroll up" };
  const say = key => config().texts?.[key] || ENGLISH[key];
  const language = () => say("unreadLabel") + "|" + say("unreadJumpMany");
  const text = {
    label: () => say("unreadLabel"),
    tag: () => say("unreadTag"),
    jump: (n, more) => n === 1 && !more ? say("unreadJumpOne") : say("unreadJumpMany").replace("{count}", `${n}${more ? "+" : ""}`),
    above: () => say("unreadAbove"),
  };
  let database = null, pollTimer = null, polls = 0, scanQueued = false;
  // thread -> { value, previous, movedAt }
  const marks = new Map();
  // thread -> { key (raw I64), watermark, cutoff, first, count, partial, cleared, seenAt, busy, divider, jump, list }
  const sessions = new Map();
  const lists = new WeakMap();

  const I64 = () => required("I64");
  const str = value => { try { return Array.isArray(value) ? I64().to_string(value) : typeof value === "string" ? value : value == null ? null : String(value); } catch { return null; } };
  const num = value => { const n = Number(str(value)); return Number.isFinite(n) ? n : null; };
  const enabled = () => config().unreadDivider !== false;

  function loadDatabase() {
    if (database) return database;
    try {
      const value = required("LSDatabaseSingleton")?.LSDatabaseSingleton;
      if (value && typeof value.then === "function") value.then(db => { database = db; }, () => {});
      else if (value) database = value;
    } catch {}
    return database;
  }
  const tables = () => { const db = loadDatabase(); return db?.tables?.threads && db.tables.messages ? db.tables : null; };

  // ---- Watermarks, remembered before a chat is opened ----
  async function poll() {
    const t = tables(), ReQL = required("ReQL");
    if (!t || !ReQL) return;
    const rows = await ReQL.toArrayAsync(ReQL.fromTableAscending(t.threads));
    const now = Date.now();
    for (const row of rows) {
      const key = str(row.threadKey), value = num(row.lastReadWatermarkTimestampMs);
      if (!key || value === null) continue;
      const mark = marks.get(key);
      if (!mark) marks.set(key, { value, previous: value, movedAt: 0, raw: row.threadKey, last: num(row.lastActivityTimestampMs) });
      else {
        // A move while the chat is open is Messenger marking what is on screen;
        // only a move just before it opens is kept as "from before".
        // The timer may only see the move just after the chat closed.
        const open = sessions.has(key) || now - (mark.closedAt || 0) < POLL_MS * 2;
        if (mark.value !== value) { mark.previous = open ? value : mark.value; mark.value = value; mark.movedAt = open ? 0 : now; }
        mark.raw = row.threadKey; mark.last = num(row.lastActivityTimestampMs);
      }
    }
    for (const [key, session] of sessions) if (!session.cleared && session.first) checkReplied(key, session);
  }
  function schedule() {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => { poll().catch(() => count("unreadErrors")).finally(schedule); }, polls++ < FAST_POLLS ? FAST_POLL_MS : POLL_MS);
  }

  // ---- Which chat a message list shows ----
  function threadFromURL() {
    const match = location.pathname.match(/\/(?:messages\/)?(?:e2ee\/)?t\/(\d{5,25})\/?$/);
    return match?.[1] || null;
  }
  async function threadOfMessage(id) {
    const t = tables(), ReQL = required("ReQL");
    if (!t || !ReQL) return null;
    const row = await ReQL.firstAsync(ReQL.fromTableAscending(t.messages).filter(r => r.messageId === id));
    return row ? str(row.threadKey) : null;
  }
  function listThread(list) {
    // The full-page chat is named by the address; a chat popup by one of its messages.
    if (list.closest('[role="main"]') && threadFromURL()) return threadFromURL();
    const sample = list.querySelector(ROW_ID)?.getAttribute("data-message-id");
    if (!sample) return null;
    const known = lists.get(list);
    if (known && known.sample === sample) return known.thread;
    if (known?.pending === sample) return null;
    lists.set(list, { pending: sample });
    threadOfMessage(sample).then(thread => { lists.set(list, { sample, thread }); queueScan(); }, () => lists.delete(list));
    return null;
  }

  // ---- Unread messages of an opened chat ----
  function openSession(key, list) {
    const mark = marks.get(key);
    if (!mark) return null; // not read yet: wait for the next poll
    // Opening only moves the position forward; a move back is "mark as unread".
    const moved = mark.movedAt && Date.now() - mark.movedAt < RECENT_MOVE_MS && mark.value > mark.previous;
    const watermark = moved ? mark.previous : mark.value;
    // Messages that arrive while the chat is open are seen, not unread. The cut
    // is the chat's own last activity, in server time, so a wrong clock here
    // cannot hide or add messages.
    const session = { key: mark.raw, watermark, cutoff: mark.last ?? Number.MAX_SAFE_INTEGER, first: null, count: 0, partial: false, cleared: false, seenAt: Date.now(), busy: false, list, divider: null, jump: null, tried: 0 };
    sessions.set(key, session);
    count("unreadSessions");
    computeUnread(key, session);
    return session;
  }
  async function computeUnread(thread, session) {
    const t = tables(), ReQL = required("ReQL"), me = accountId();
    if (!t || !ReQL || !me || session.busy) return;
    session.busy = true;
    try {
      const all = await ReQL.toArrayAsync(ReQL.fromTableAscending(t.messages).getKeyRange(session.key));
      let first = null, total = 0, oldest = null;
      for (const row of all.slice(-MAX_UNREAD_SCAN)) {
        const ts = num(row.timestampMs);
        if (ts === null || ts <= 0) continue;
        if (oldest === null || ts < oldest) oldest = ts;
        if (ts <= session.watermark || ts > session.cutoff || row.isAdminMessage || str(row.senderId) === me || row.isUnsent) continue;
        total++;
        if (!first || ts < first.ts) first = { id: row.messageId, ts };
      }
      session.first = first; session.count = total;
      // Older history not loaded yet may hold earlier unread messages.
      session.partial = !!first && oldest !== null && oldest > session.watermark && session.watermark >= 0 && all.length > 0 && oldest === first.ts;
    } finally { session.busy = false; session.tried++; }
    queueScan();
  }
  async function checkReplied(thread, session) {
    const t = tables(), ReQL = required("ReQL"), me = accountId();
    if (!t || !ReQL || !me) return;
    const mine = await ReQL.firstAsync(ReQL.fromTableDescending(t.messages).getKeyRange(session.key).filter(r => str(r.senderId) === me && num(r.timestampMs) > session.cutoff));
    // Like Discord: answering in the chat means it has been read.
    if (mine) { session.cleared = true; remove(session); }
  }

  // ---- Drawing ----
  function ensureStyle() {
    if (document.getElementById("pff-unread-style")) return;
    const style = document.createElement("style");
    style.id = "pff-unread-style"; style.textContent = STYLE;
    (document.head || document.documentElement).append(style);
  }
  // The row is the message's ancestor that is one item of the list: climb from
  // its article while the parent holds nothing else.
  function rowOf(element, list) {
    let node = element.closest('[role="article"]') || element;
    while (node.parentElement && node.parentElement !== list && node.parentElement.children.length === 1) node = node.parentElement;
    return list.contains(node) ? node : null;
  }
  // Messenger scrolls an element inside the list, so look up from a message.
  function scroller(list) {
    for (let node = list.querySelector(ROW_ID); node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) return node;
    }
    return null;
  }
  function remove(session) {
    session.divider?.remove(); session.divider = null;
    session.jump?.remove(); session.jump = null;
  }
  function draw(session) {
    if (!session.first || session.cleared) return remove(session);
    ensureStyle();
    const target = session.list.querySelector(`[data-message-id="${CSS.escape(session.first.id)}"]`);
    const row = target && rowOf(target, session.list);
    if (row) {
      let divider = session.divider;
      if (!divider) {
        divider = session.divider = document.createElement("div");
        divider.className = "pff-unread-divider"; divider.setAttribute("role", "separator");
        divider.dataset.pffUnread = "";
      }
      if (divider.dataset.lang !== language()) {
        divider.dataset.lang = language();
        const label = document.createElement("span"); label.textContent = text.label();
        const tag = document.createElement("b"); tag.textContent = text.tag();
        divider.replaceChildren(label, tag);
        divider.setAttribute("aria-label", text.label());
      }
      if (divider.parentElement !== row || row.firstElementChild !== divider) row.prepend(divider);
    } else if (session.divider && !session.divider.isConnected) session.divider = null;
    placeJump(session, row);
  }
  // The bar lives inside the chat's own list, pinned to its top edge, so it
  // moves, hides and is covered together with the chat window.
  function placeJump(session, row) {
    const box = scroller(session.list);
    if (!box) { session.jump?.remove(); session.jump = null; return; }
    const area = box.getBoundingClientRect();
    const above = row ? session.divider && session.divider.getBoundingClientRect().bottom < area.top + 4 : session.partial || session.count > 0;
    if (!above || area.width < 120) { if (session.jump) session.jump.hidden = true; return; }
    let jump = session.jump;
    if (!jump) {
      jump = session.jump = document.createElement("button");
      jump.type = "button"; jump.className = "pff-unread-jump";
      jump.addEventListener("click", () => {
        const s = [...sessions.values()].find(item => item.jump === jump);
        if (!s) return;
        if (s.divider?.isConnected) s.divider.scrollIntoView({ block: "center", behavior: "smooth" });
        else { const b = scroller(s.list); if (b) b.scrollTop -= b.clientHeight * 0.9; }
      });
    }
    if (jump.parentElement !== session.list) {
      if (getComputedStyle(session.list).position === "static") session.list.style.position = "relative";
      session.list.append(jump);
    }
    jump.hidden = false;
    const label = row ? text.jump(session.count, session.partial) : text.above();
    if (jump.textContent !== label) jump.textContent = label;
  }

  // ---- Scan: runs after page changes, at most once a frame ----
  function scan() {
    scanQueued = false;
    if (!enabled()) { for (const session of sessions.values()) remove(session); sessions.clear(); return; }
    const now = Date.now(), seen = new Set();
    for (const list of document.querySelectorAll('[role="log"]')) {
      if (!list.querySelector(ROW_ID) || !visible(list)) continue;
      const thread = listThread(list);
      if (!thread || seen.has(thread)) continue;
      seen.add(thread);
      let session = sessions.get(thread);
      if (session && session.list !== list) { remove(session); session.list = list; }
      if (!session) session = openSession(thread, list);
      if (!session) continue;
      session.seenAt = now;
      // Older messages load as the user scrolls up; look again for an earlier one.
      if (!session.busy && (session.partial || (!session.first && session.tried < 6)) && list.querySelectorAll(ROW_ID).length !== session.rows) {
        session.rows = list.querySelectorAll(ROW_ID).length;
        computeUnread(thread, session);
      }
      draw(session);
    }
    for (const [thread, session] of sessions) {
      if (seen.has(thread)) continue;
      // Out of sight now: the bar goes at once, the session after a grace period
      // (Messenger sometimes rebuilds a chat's list).
      if (session.jump) session.jump.hidden = true;
      // A list now showing another chat, or a chat gone for a while, ends its session.
      const reused = [...sessions].some(([other, item]) => other !== thread && seen.has(other) && item.list === session.list) ||
        // The full-page chat switched to another one (its list may be a new element).
        (!session.list.isConnected && !!threadFromURL() && threadFromURL() !== thread && seen.has(threadFromURL()));
      if (reused || now - session.seenAt > GONE_MS) { remove(session); sessions.delete(thread); const mark = marks.get(thread); if (mark) mark.closedAt = now; }
    }
  }
  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(() => setTimeout(scan, 0));
  }

  const observer = new MutationObserver(records => {
    for (const record of records) {
      // Our own nodes do not need a rescan.
      const ours = node => node.nodeType === 1 && (node.matches(".pff-unread-divider,.pff-unread-jump") || !!node.closest(".pff-unread-divider,.pff-unread-jump"));
      if (ours(record.target) || [...record.addedNodes, ...record.removedNodes].every(ours)) continue;
      queueScan(); return;
    }
  });
  const start = () => {
    if (!document.body) return void document.addEventListener("DOMContentLoaded", start, { once: true });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("scroll", () => { for (const s of sessions.values()) if (s.first && !s.cleared) placeJump(s, s.divider?.parentElement || null); }, { capture: true, passive: true });
    window.addEventListener("resize", queueScan, { passive: true });
    queueScan();
  };
  start();
  schedule();
  // Removed sessions return when the chat is opened again, from the watermark then.
  setInterval(queueScan, 2000);
  return { sessions, marks, scan: queueScan };
}
