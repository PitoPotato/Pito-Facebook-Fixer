import { CHANNEL, accountId } from "./shared.js";

// Experimental: a Discord-style "new messages" divider.
//
// Messenger keeps, for every chat, the time up to which the viewer has read
// (threads.lastReadWatermarkTimestampMs in its in-memory LS database). The
// server syncs it, so a chat read on the phone is read here too. Messenger's
// own unread hook (useThreadLastUnreadWatermarkAndMessages) counts as unread
// the messages after that time that are neither the viewer's own nor admin
// notices; this follows the same rule.
//
// Capture the read position as a conversation opens and only query active chats.
const POLL_MS = 1500, PROVISIONAL_REFRESH_MS = 6000, MAX_UNREAD_SCAN = 2000;
const ROW_ID = "[data-message-id]";
// Messenger paints each message row with --mwp-message-row-background over the
// chat's theme layer (white on the default theme, clear on picture themes);
// the line uses the same so it never shows the layer or covers the picture.
const STYLE = `
.pff-unread-divider{display:flex;align-items:center;gap:8px;padding:10px 12px 6px;background:var(--mwp-message-row-background,transparent);pointer-events:none;font:600 12px/16px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.pff-unread-divider::before,.pff-unread-divider::after{content:"";flex:1;height:1px;background:#f23f43}
.pff-unread-divider span{color:#f23f43;white-space:nowrap}
.pff-unread-divider b{background:#f23f43;color:#fff;border-radius:4px;padding:0 5px;font-size:10px;line-height:16px;letter-spacing:.3px}
.pff-unread-jump{position:fixed;transform:translateX(-50%);z-index:3;display:flex;align-items:center;gap:8px;padding:5px 12px;border:0;border-radius:0 0 8px 8px;background:#5865f2;color:#fff;white-space:nowrap;max-width:calc(100% - 16px);overflow:hidden;text-overflow:ellipsis;cursor:pointer;font:600 12px/18px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 2px 6px rgba(0,0,0,.2)}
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
  const ENGLISH = { unreadLabel: "New messages", unreadTag: "NEW", unreadJumpOne: "1 unread message · Jump", unreadJumpMany: "{count} unread messages · Jump" };
  const say = key => config().texts?.[key] || ENGLISH[key];
  const language = () => say("unreadLabel") + "|" + say("unreadJumpMany");
  const text = {
    label: () => say("unreadLabel"),
    tag: () => say("unreadTag"),
    jump: (n, more) => n === 1 && !more ? say("unreadJumpOne") : say("unreadJumpMany").replace("{count}", `${n}${more ? "+" : ""}`),
  };
  const sessions = new Map();
  let lists = new WeakMap(), singleton, viewer, database, store, opening;
  let pollTimer, observing = false, scanQueued = false, previousRoute;
  const enabled = () => config().unreadDivider !== false && !document.hidden;
  const str = value => {
    if (Array.isArray(value)) return required("I64")?.to_string(value) ?? null;
    return typeof value === "string" || typeof value === "number" ? String(value) : null;
  };
  const num = value => {
    const raw = str(value);
    if (!raw || !/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) ? n : null;
  };
  const threadFromURL = (pathname = location.pathname) =>
    pathname.match(/\/(?:messages\/)?(?:e2ee\/)?t\/(\d{5,25})\/?$/)?.[1] ?? null;
  function clear() {
    for (const session of sessions.values()) remove(session);
    sessions.clear();
    lists = new WeakMap();
    opening = null;
  }
  function source() {
    const me = accountId(), value = required("LSDatabaseSingleton")?.LSDatabaseSingleton;
    if (viewer !== me || singleton !== value) {
      clear();
      viewer = me; singleton = value;
      store = value?.tables ? value : null;
      database = value && Promise.resolve(value).catch(() => null);
      database?.then?.(resolved => { if (singleton === value) store = resolved; });
    }
    return database;
  }
  function readThread(thread, db) {
    const read = resolved => {
      const table = resolved?.tables?.threads, ReQL = required("ReQL");
      if (!table || !ReQL) return null;
      return ReQL.firstAsync(ReQL.fromTableAscending(table).filter(row => str(row.threadKey) === thread));
    };
    return store ? read(store) : Promise.resolve(db).then(read);
  }
  const queryError = () => count("unreadErrors");

  function listThread(list, db) {
    const route = list.closest('[role="main"]') && threadFromURL();
    if (route) return route;
    const sample = list.querySelector(ROW_ID)?.getAttribute("data-message-id");
    if (!sample) return null;
    const known = lists.get(list);
    if (known?.sample === sample && (known.thread || !known.retry || performance.now() < known.retry)) return known.thread ?? null;
    const entry = { sample, retry: 0 };
    lists.set(list, entry);
    (async () => {
      const table = (await db)?.tables?.messages, ReQL = required("ReQL");
      if (!table || !ReQL) return;
      const row = await ReQL.firstAsync(ReQL.fromTableAscending(table).filter(r => r.messageId === sample));
      if (db !== source() || lists.get(list) !== entry || !list.isConnected ||
          list.querySelector(ROW_ID)?.getAttribute("data-message-id") !== sample) return;
      entry.thread = str(row?.threadKey);
      if (entry.thread) queueScan();
    })().catch(queryError).finally(() => { entry.retry = performance.now() + POLL_MS; });
    return null;
  }

  async function computeUnread(thread, session, db) {
    if (session.busy || session.cleared) return;
    session.busy = true;
    const current = () => enabled() && db === source() && sessions.get(thread) === session;
    try {
      const mark = await (session.snapshot ?? readThread(thread, db));
      session.snapshot = null;
      if (!current()) return;
      const value = num(mark?.lastReadWatermarkTimestampMs), last = num(mark?.lastActivityTimestampMs);
      if (value === null || last === null) {
        session.first = null;
        session.computed = null;
        return;
      }
      const computed = session.computed;
      if (computed?.value === value && computed.last === last && computed.ids === session.ids &&
          (!session.partial || performance.now() - computed.at < PROVISIONAL_REFRESH_MS)) return;
      if (session.watermark == null || value < session.watermark) {
        session.watermark = value; session.cutoff = last; session.openedAt = last;
      } else if (value === session.watermark) {
        session.cutoff = last;
      }
      const table = (await db)?.tables?.messages, ReQL = required("ReQL");
      if (!table || !ReQL || !current()) return;
      const query = ReQL.fromTableDescending(table).getKeyRange(mark.threadKey);

      // firstAsync stops at the bound, without materializing the whole history.
      // Stop at the watermark too, including read admin notices in the range.
      let first = null, total = 0, scanned = 0, complete = false, replied = false;
      const timestamps = new Map();
      await ReQL.firstAsync(query.filter(row => {
        if (complete || replied || scanned >= MAX_UNREAD_SCAN) return true;
        scanned++;
        const ts = num(row.timestampMs);
        if (ts === null) return scanned === MAX_UNREAD_SCAN;
        timestamps.set(row.messageId, ts);
        const mine = str(row.senderId) === viewer;
        if (mine && !row.isAdminMessage && ts > session.openedAt) { replied = true; return true; }
        if (ts <= session.watermark && !row.isAdminMessage) { complete = true; return true; }
        if (ts > session.watermark && ts <= session.cutoff && !row.isAdminMessage && !mine && !row.isUnsent &&
            typeof row.messageId === "string") {
          total++;
          if (!first || ts < first.ts) first = { id: row.messageId, ts };
        }
        return scanned === MAX_UNREAD_SCAN;
      }));
      if (!current()) return;
      if (replied) { session.cleared = true; return; }
      if (first && !session.list.querySelector(`[data-message-id="${CSS.escape(first.id)}"]`)) {
        // A virtual window can sit entirely on the read side of our scan.
        // Read its edges by ID to determine which way the native scroller moves.
        const rows = session.list.querySelectorAll(ROW_ID);
        const edges = new Set([rows[0]?.dataset.messageId, rows[rows.length - 1]?.dataset.messageId]);
        for (const id of edges) {
          if (!id || timestamps.has(id)) continue;
          const edge = await ReQL.firstAsync(ReQL.fromTableAscending(table)
            .filter(row => row.messageId === id && str(row.threadKey) === thread));
          if (!current()) return;
          const ts = num(edge?.timestampMs);
          if (ts !== null) timestamps.set(id, ts);
        }
      }
      session.first = first; session.count = total; session.timestamps = timestamps;
      session.partial = !!first && !complete;
      session.computed = { value, last, ids: session.ids, at: performance.now() };
    } catch {
      if (current()) { session.first = null; session.computed = null; queryError(); }
    } finally {
      session.busy = false;
      if (current()) draw(session);
    }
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
    for (let node = list.querySelector(ROW_ID); node && list.contains(node); node = node.parentElement) {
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
    } else {
      session.divider?.remove(); session.divider = null;
    }
    placeJump(session, row);
  }
  // Keep the bar in the chat's DOM for visibility and stacking, without
  // making the native list a containing block for its own overlays.
  function placeJump(session, row) {
    const box = scroller(session.list), area = box?.getBoundingClientRect();
    let direction = 0;
    if (area && row) {
      const target = session.divider.getBoundingClientRect();
      direction = target.bottom < area.top + 4 ? -1 : target.top >= area.bottom ? 1 : 0;
    } else if (area) {
      const times = [...session.list.querySelectorAll(ROW_ID)]
        .map(node => session.timestamps?.get(node.getAttribute("data-message-id"))).filter(ts => ts != null);
      if (times.length) direction = session.first.ts < Math.min(...times) ? -1 : session.first.ts > Math.max(...times) ? 1 : 0;
    }
    if (!direction || area.width < 120 || !visible(session.list)) {
      if (session.jump) session.jump.hidden = true;
      return;
    }
    session.direction = direction;
    let jump = session.jump;
    if (!jump) {
      jump = session.jump = document.createElement("button");
      jump.type = "button"; jump.className = "pff-unread-jump";
      jump.addEventListener("click", () => {
        const b = scroller(session.list);
        if (!b) return;
        const target = session.divider?.getBoundingClientRect(), bounds = b.getBoundingClientRect();
        const top = target ? target.top - bounds.top - (b.clientHeight - target.height) / 2
          : session.direction * b.clientHeight * 0.9;
        b.scrollBy({ top, behavior: "smooth" });
      });
      session.list.append(jump);
    }
    jump.style.left = (area.left + area.width / 2) + "px";
    jump.style.top = area.top + "px";
    jump.style.maxWidth = (area.width - 16) + "px";
    jump.hidden = false;
    const label = text.jump(session.count, session.partial);
    if (jump.textContent !== label) jump.textContent = label;
  }

  function scan(refresh = false) {
    scanQueued = false;
    if (!enabled()) return;
    const db = source(), route = threadFromURL();
    if (!db || !viewer) return;
    const seen = new Set();
    for (const list of document.querySelectorAll('[role="log"]')) {
      if (!list.querySelector(ROW_ID) || !visible(list)) continue;
      const thread = listThread(list, db);
      if (!thread || seen.has(thread)) continue;
      seen.add(thread);
      let session = sessions.get(thread);
      if (!session) {
        session = { list, snapshot: opening?.thread === thread && opening.db === db ? opening.mark : null };
        if (opening?.thread === thread) opening = null;
        sessions.set(thread, session);
        count("unreadSessions");
      }
      if (session.list !== list) { remove(session); session.list = list; }
      const ids = Array.from(list.querySelectorAll(ROW_ID), node => node.dataset.messageId).join("\n");
      if (refresh || ids !== session.ids) {
        if (!session.busy) session.ids = ids;
        computeUnread(thread, session, db);
      }
      draw(session);
    }
    for (const [thread, session] of sessions) {
      if (seen.has(thread)) continue;
      if (!session.list.isConnected || session.list.closest('[role="main"]') && route !== thread ||
          [...sessions].some(([key, other]) => seen.has(key) && other.list === session.list)) {
        remove(session);
        sessions.delete(thread);
      } else if (session.jump) session.jump.hidden = true;
    }
  }
  function queueScan() {
    if (!enabled() || scanQueued) return;
    scanQueued = true;
    queueMicrotask(() => { if (scanQueued) scan(); });
  }

  const ours = node => node.nodeType === 1 && !!node.closest(".pff-unread-divider,.pff-unread-jump");
  const log = '[role="log"]';
  const changesLog = node => node.nodeType === 1 && (node.matches(log) || node.querySelector(log));
  const observer = new MutationObserver(records => {
    if (records.some(record => {
      if (ours(record.target)) return false;
      const nodes = [...record.addedNodes, ...record.removedNodes];
      if (record.target.closest?.(log)) return record.type === "attributes" || nodes.some(node => !ours(node));
      return nodes.some(changesLog);
    })) queueScan();
  });
  function refresh() {
    pollTimer = null;
    if (!enabled()) return;
    scan(true);
    pollTimer = setTimeout(refresh, POLL_MS);
  }
  function update() {
    if (!enabled()) {
      observer.disconnect(); observing = false;
      clearTimeout(pollTimer); pollTimer = null;
      if (config().unreadDivider === false) clear();
      return;
    }
    if (!document.body) return;
    if (!observing) {
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-message-id", "hidden"] });
      observing = true;
    }
    if (pollTimer == null) refresh();
    else queueScan();
  }
  window.navigation?.addEventListener("navigate", event => {
    if (!enabled()) return;
    const destination = new URL(event.destination.url);
    const thread = destination.origin === location.origin && threadFromURL(destination.pathname);
    if (!thread || thread === threadFromURL()) return;
    const db = source();
    if (!db) return;
    // Capture the destination's current position before its open handlers run.
    let mark;
    try { mark = Promise.resolve(readThread(thread, db)).catch(() => null); }
    catch { return; }
    opening = { thread, db, mark };
  });
  window.navigation?.addEventListener("currententrychange", () => {
    const route = threadFromURL();
    if (previousRoute && route !== previousRoute) {
      const old = sessions.get(previousRoute);
      if (old) { remove(old); sessions.delete(previousRoute); }
    }
    previousRoute = route;
    if (opening?.thread !== route) opening = null;
    queueScan();
  });
  previousRoute = threadFromURL();
  document.addEventListener("scroll", event => {
    for (const session of sessions.values()) {
      if (session.first && !session.cleared && (event.target === document || event.target.contains?.(session.list) ||
          session.list.contains(event.target))) placeJump(session, session.divider?.parentElement || null);
    }
  }, { capture: true, passive: true });
  window.addEventListener("resize", queueScan, { passive: true });
  window.addEventListener("message", event => {
    if (event.source === window && event.origin === location.origin && event.data?.channel === CHANNEL &&
        event.data.direction === "extension" && event.data.type === "configure") update();
  });
  document.addEventListener("visibilitychange", update);
  document.addEventListener("DOMContentLoaded", update, { once: true });
  update();
  return { sessions, scan: update };
}
