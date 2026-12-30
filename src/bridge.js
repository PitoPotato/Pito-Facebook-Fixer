import { MAX_TEXT, accountId, canonicalMessageId } from "./shared.js";

// Data-layer source for end-to-end encrypted Messenger chats.
//
// Messenger decrypts messages in a worker and hands each change to the page
// through one module, MAWBridgeUIEventHandler.handleEvents(ready, events).
// Every event is { tag, value }. This adapter only reads those events: the
// arguments, `this` and the return value reach Facebook unchanged, and any
// error here is swallowed. Measured on a test account (TODO 2.1):
// - "NewMsg" arrives before the row exists in the DOM, with the final message
//   ID, sender, timestamp and the text in Messenger's in-memory "vault" form,
//   which Messenger's own MAWVault.unvaultOrThrow turns back into text;
// - a recall is "DeleteMessages" with the original ID followed, in the same
//   batch, by a "NewMsg" of type "Revoked" with a new ID;
// - "MsgUpdated" carries an edit; Messenger's in-memory store (LS "messages")
//   still holds the text of a loaded message until its own delete handler runs.
const TARGET = "MAWBridgeUIEventHandler";
const TOKEN_BASE = 900000000;
// Chats that are not end-to-end encrypted (most groups) reach the page through
// Messenger's store procedures instead. Each is a function taking positional
// arguments; which position holds which field is read from the procedure's own
// source ("messageId:e[8]"), never assumed, so a reordering by Facebook is
// followed and an unreadable procedure is simply left alone. A recall there
// keeps the message ID and sets isUnsent.
const STORE_PROCEDURES = ["LSInsertMessage", "LSUpsertMessage", "LSDeleteThenInsertMessage"];
const STORE_FIELDS = ["messageId", "text", "senderId", "timestampMs", "isUnsent"];
const STORE_ID = /^mid\.\$[\w-]{6,200}$/;
const HOOK_ATTEMPTS = 400, FALLBACK_MS = 30000, MAX_KNOWN = 600;
// Messenger loads more messages than it draws, and loaded history arrives
// without an event. The in-memory table is read on a slow timer so those are
// saved too. The pause grows with the cost of a read.
const SWEEP_MS = 2500, SWEEP_HIDDEN_MS = 10000, SWEEP_COST = 60, MAX_SWEPT = 20000;

const digits = value => typeof value === "string" && /^\d{1,40}$/.test(value) ? value : undefined;

export function installBridgeAdapter(config, emit, count) {
  let serial = 0, wrappedOnce = false, attempts = 0;
  const state = { hooked: false, patchedAt: null };
  const enabled = () => config().archive && config().bridgeCapture !== false;
  const required = name => { try { return window.require(name); } catch { return null; } };
  function unvault(value) {
    if (typeof value !== "string" || !value) return null;
    const vault = required("MAWVault");
    try { return vault?.isVaulted?.(value) ? vault.unvaultOrThrow(value) : value; } catch { return null; }
  }
  function observation(fields) {
    const account = accountId();
    if (!account || typeof fields.nativeId !== "string") return null;
    const id = canonicalMessageId(fields.nativeId);
    if (!/^msgr\.\d{16,}$/.test(id) && !STORE_ID.test(id)) return null;
    return { account, thread: "by-message-id", id, nativeId: fields.nativeId, token: `pff-${TOKEN_BASE + ++serial}`, media: [], source: "bridge", ...fields };
  }
  // Sender and send time of recent messages of any kind, by canonical ID. The
  // DOM source has neither for a photo or voice note; a recall batch with
  // several messages is paired through the send time kept here.
  const known = new Map(), recalled = new Map();
  function rememberRecall(id, details, originalId) {
    if (!id) return;
    id = canonicalMessageId(id);
    recalled.delete(id); recalled.set(id, { senderId: details?.senderId, sentAt: details?.sentAt, removed: true, originalId });
    if (recalled.size > MAX_KNOWN) recalled.delete(recalled.keys().next().value);
  }
  function remember(value) {
    if (typeof value.msgId !== "string") return;
    const id = canonicalMessageId(value.msgId), ts = Number(value.ts), order = Number(value.sortOrderMs);
    if (!/^msgr\.\d{16,}$/.test(id)) return;
    known.delete(id);
    known.set(id, { senderId: digits(value.sender), sentAt: Number.isSafeInteger(ts) && ts > 1e9 && ts < 4e9 ? ts * 1000 : undefined, order: Number.isSafeInteger(order) ? order : undefined });
    if (known.size > MAX_KNOWN) known.delete(known.keys().next().value);
  }
  const details = id => { const entry = enabled() && known.get(id); return entry ? { senderId: entry.senderId, sentAt: entry.sentAt } : null; };
  function capture(value) {
    const text = unvault(value.content);
    if (typeof text !== "string" || !text.trim()) return;
    const ts = Number(value.ts);
    const item = observation({ nativeId: value.msgId, removed: false, text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT,
      senderId: digits(value.sender), sentAt: Number.isSafeInteger(ts) && ts > 1e9 && ts < 4e9 ? ts * 1000 : undefined,
      replyText: typeof value.replyContent === "string" ? unvault(value.replyContent)?.slice(0, 500) : undefined });
    if (item && emit(item) !== false) { sweptMark(item.id, value.content, text); count("bridgeMessages"); }
  }
  // Messenger's in-memory database, resolved once so a read can start
  // synchronously, before Facebook's own delete handler runs.
  let database = null, databasePending = null;
  function loadDatabase() {
    if (database) return database;
    try {
      const value = required("LSDatabaseSingleton")?.LSDatabaseSingleton;
      if (value && typeof value.then === "function") databasePending ||= Promise.resolve(value).then(db => database = db, () => null);
      else if (value) database = value;
    } catch {}
    return database;
  }
  // One read of the table serves every row looked up in the same turn.
  let indexed = null;
  function tableIndex() {
    if (indexed) return indexed;
    const db = loadDatabase(), ReQL = required("ReQL");
    if (typeof ReQL?.toArrayAsync !== "function" || !ReQL.fromTableAscending || (!db && !databasePending)) return null;
    indexed = (async () => {
      const table = (db || await databasePending)?.tables?.messages;
      if (!table) return null;
      const rows = await ReQL.toArrayAsync(ReQL.fromTableAscending(table));
      return new Map(rows.map(row => [canonicalMessageId(row.messageId), row]));
    })().catch(() => null);
    setTimeout(() => { indexed = null; }, 0);
    return indexed;
  }
  // What was already handed over, so a sweep only reports what is new or edited.
  const swept = new Map();
  let sweeping = false, sweepTimer = null;
  function sweptMark(id, raw, text) {
    swept.delete(id); swept.set(id, { raw, text });
    if (swept.size > MAX_SWEPT) swept.delete(swept.keys().next().value);
  }
  async function sweep() {
    if (sweeping || !enabled()) return;
    sweeping = true;
    try {
      const index = await tableIndex();
      if (!index || !enabled()) return;
      for (const [id, row] of index) {
        const known = swept.get(id);
        if (row.isUnsent === true) {
          // Chats without end-to-end encryption keep the ID when a message is recalled.
          if (known && !known.removed && STORE_ID.test(id) && storeSeen.get(id) !== true) { known.removed = true; mark(id, true); recall(row.messageId, null, null, true); }
          continue;
        }
        if (row.isAdminMessage === true || typeof row.text !== "string" || !row.text || known?.raw === row.text) continue;
        const saved = readRow(row);
        if (!saved?.text?.trim()) continue;
        if (known?.text === saved.text) { known.raw = row.text; continue; }
        const item = observation({ nativeId: row.messageId, removed: false, text: saved.text.slice(0, MAX_TEXT), truncated: saved.text.length > MAX_TEXT,
          senderId: saved.senderId, sentAt: saved.sentAt, replyText: saved.replyText?.slice(0, 500) });
        if (!item) continue;
        if (emit(item) === false) return; // The queue is full: the rest waits for the next sweep.
        sweptMark(id, row.text, saved.text); count("storeSwept");
      }
    } catch { count("bridgeErrors"); }
    finally { sweeping = false; }
  }
  function scheduleSweep(delay = 0) {
    clearTimeout(sweepTimer);
    sweepTimer = setTimeout(async () => {
      const started = performance.now();
      await sweep();
      const cost = performance.now() - started;
      if (!closed) scheduleSweep(Math.max(document.hidden ? SWEEP_HIDDEN_MS : SWEEP_MS, Math.min(60000, cost * SWEEP_COST)));
    }, delay);
  }
  let closed = false;
  function inspect(nativeId) {
    if (!enabled()) return undefined;
    const id = canonicalMessageId(nativeId);
    if (recalled.has(id)) return recalled.get(id);
    const index = tableIndex();
    if (index) return index.then(rows => {
      const row = rows?.get(id);
      return recalled.get(id) || (row ? readRow(row, true) : null);
    });
    const db = loadDatabase(), ReQL = required("ReQL");
    if ((!db && !databasePending) || !ReQL?.firstAsync || !ReQL?.fromTableAscending) return wrappedOnce || storeOnce ? false : undefined;
    return (async () => {
      try {
        const table = (db || await databasePending)?.tables?.messages;
        if (!table) return null;
        const row = await ReQL.firstAsync(ReQL.fromTableAscending(table)
          .filter(row => canonicalMessageId(row.messageId) === id));
        return recalled.get(id) || readRow(row, true);
      } catch { return null; }
    })();
  }
  // Reads Messenger's in-memory row for a message that is about to be deleted.
  function rescue(nativeId) {
    try {
      const db = loadDatabase(), ReQL = required("ReQL"), table = db?.tables?.messages;
      if (!ReQL || !table) return Promise.resolve(null);
      return ReQL.firstAsync(ReQL.fromTableAscending(table).filter(r => r.messageId === nativeId)).then(row => readRow(row), () => null);
    } catch { return Promise.resolve(null); }
  }
  function readRow(row, includeUnsent = false) {
    try {
      if (!row || (!includeUnsent && row.isUnsent === true)) return null;
      const text = unvault(row.text), I64 = required("I64");
      const number = value => { try { return Array.isArray(value) ? I64?.to_string(value) : (typeof value === "string" || typeof value === "bigint" || Number.isSafeInteger(value)) ? String(value) : undefined; } catch { return undefined; } };
      const sent = Number(number(row.timestampMs));
      return { text, removed: row.isUnsent === true, senderId: digits(number(row.senderId)), sentAt: Number.isSafeInteger(sent) && sent > 1e12 && sent < 4e12 ? sent : undefined,
        replyText: unvault(row.replyMessageText) || undefined };
    } catch { return null; }
  }
  function recall(originalId, tombstoneId, saved, sameRow = false) {
    (async () => {
      const row = await saved;
      if (!enabled()) return;
      if (row?.text?.trim()) {
        const item = observation({ nativeId: originalId, removed: false, text: row.text.slice(0, MAX_TEXT), truncated: row.text.length > MAX_TEXT,
          senderId: row.senderId, sentAt: row.sentAt, replyText: row.replyText?.slice(0, 500) });
        if (item && emit(item) !== false) count("bridgeRescued");
      }
      rememberRecall(originalId, row || known.get(canonicalMessageId(originalId)));
      if (tombstoneId && canonicalMessageId(tombstoneId) !== canonicalMessageId(originalId))
        rememberRecall(tombstoneId, row || known.get(canonicalMessageId(originalId)), canonicalMessageId(originalId));
      const removal = observation({ nativeId: originalId, removed: true, tombstoneId: tombstoneId ? canonicalMessageId(tombstoneId) : undefined, recheck: tombstoneId || (sameRow ? originalId : undefined) });
      if (removal && emit(removal) !== false) count("bridgeRecalls");
    })().catch(() => count("bridgeErrors"));
  }
  // Another wrapper around this one (a second tool, a re-assignment) must not
  // make the same batch count twice.
  const seenBatches = new WeakSet();
  // Per installation: after an extension update a new copy hooks in over the old one.
  const own = new WeakSet(), trapped = new WeakSet(), attached = new WeakSet();
  function observe(events) {
    if (!Array.isArray(events) || seenBatches.has(events) || !enabled()) return;
    seenBatches.add(events);
    // Deletions are paired with the "Revoked" message that replaces them in the
    // same batch. A deletion without one (delete for me, expiry) is not a recall.
    const deletions = new Map();
    for (const event of events) {
      if (event?.tag !== "DeleteMessages") continue;
      const chat = event.value?.threadJid;
      for (const message of event.value?.messages || []) {
        if (typeof message?.msgId !== "string") continue;
        const list = deletions.get(chat) || []; if (!list.some(entry => entry.id === message.msgId)) list.push({ id: message.msgId, saved: rescue(message.msgId) }); deletions.set(chat, list);
      }
    }
    const revoked = new Map();
    for (const event of events) {
      const value = event?.value;
      if (!value || typeof value !== "object") continue;
      if (event.tag === "NewMsg" && value.type_ === "Revoked") {
        const ts = Number(value.ts), order = Number(value.sortOrderMs);
        const list = revoked.get(value.chatJid) || []; list.push({ id: value.msgId, senderId: digits(value.sender), sentAt: Number.isSafeInteger(ts) ? ts * 1000 : undefined, order: Number.isSafeInteger(order) ? order : undefined }); revoked.set(value.chatJid, list);
        continue;
      }
      if (event.tag === "NewMsg") remember(value);
      if ((event.tag === "NewMsg" || event.tag === "MsgUpdated") && typeof value.msgId === "string" && "content" in value) capture(value);
    }
    for (const [chat, list] of deletions) {
      const replacements = revoked.get(chat) || [];
      if (!replacements.length) continue;
      // One deletion and one replacement in a batch is an exact pair. With more,
      // a replacement keeps its original's send time: pair the ones where exactly
      // one deletion and one replacement share it. Anything else is still a
      // recall of each ID, without guessing which tombstone is whose.
      (async () => {
        const originals = await Promise.all(list.map(async entry => ({
          ...entry, row: await entry.saved, seen: known.get(canonicalMessageId(entry.id))
        })));
        if (!enabled()) return;
        const compatible = (original, item) => {
          const sender = original.seen?.senderId ?? original.row?.senderId;
          if (sender && item.senderId && sender !== item.senderId) return false;
          if (original.seen?.order !== undefined && item.order !== undefined) return original.seen.order === item.order;
          const sentAt = original.seen?.sentAt ?? original.row?.sentAt;
          return sentAt === undefined || item.sentAt === undefined || Math.floor(sentAt / 1000) === item.sentAt / 1000;
        };
        const same = (entry, item) => compatible(entry, item) &&
          ((entry.seen?.order !== undefined && item.order !== undefined) ||
            ((entry.seen?.sentAt ?? entry.row?.sentAt) !== undefined && item.sentAt !== undefined));
        for (const entry of originals) {
          const matches = originals.length === 1 && replacements.length === 1 ?
            replacements.filter(item => compatible(entry, item)) :
            replacements.filter(item => same(entry, item) && originals.filter(other => same(other, item)).length === 1);
          recall(entry.id, matches.length === 1 ? matches[0].id : null, entry.row);
        }
      })().catch(() => count("bridgeErrors"));
    }
  }
  function wrap(original) {
    if (typeof original !== "function" || own.has(original)) return original;
    loadDatabase();
    const wrapped = function () {
      try { observe(arguments[1]); } catch { count("bridgeErrors"); }
      return new.target ? Reflect.construct(original, arguments) : original.apply(this, arguments);
    };
    Object.defineProperty(wrapped, "length", { value: original.length });
    own.add(wrapped);
    if (!wrappedOnce) { wrappedOnce = true; state.patchedAt = Math.round(performance.now()); count("bridgeActive"); }
    return wrapped;
  }
  // handleEvents is assigned by the module's factory onto the exports object
  // the module system creates for it; both may be replaced, so both are watched.
  function trapExports(exports) {
    if (!exports || typeof exports !== "object" || trapped.has(exports)) return;
    try {
      trapped.add(exports);
      if (typeof exports.handleEvents === "function") { exports.handleEvents = wrap(exports.handleEvents); return; }
      let value;
      Object.defineProperty(exports, "handleEvents", { configurable: true, enumerable: true, get: () => value, set: next => { value = wrap(next); } });
    } catch {}
  }
  function attach(record) {
    if (!record || typeof record !== "object" || attached.has(record)) return;
    try {
      attached.add(record);
      let exports = record.exports; trapExports(exports);
      Object.defineProperty(record, "exports", { configurable: true, enumerable: true, get: () => exports, set: next => { exports = next; trapExports(next); } });
    } catch {}
  }
  // ---- Store procedures (chats that are not end-to-end encrypted) ----
  const layouts = new WeakMap(), storeSeen = new Map();
  let storeOnce = false;
  function layoutOf(procedure) {
    if (layouts.has(procedure)) return layouts.get(procedure);
    let layout = null;
    try {
      const source = Function.prototype.toString.call(procedure), name = source.match(/var (\w+)=arguments/)?.[1];
      if (name && source.length < 60000) {
        const found = {};
        for (const match of source.matchAll(new RegExp("(\\w+):" + name + "\\[(\\d+)\\]", "g"))) if (!(match[1] in found)) found[match[1]] = Number(match[2]);
        if (STORE_FIELDS.every(field => Number.isInteger(found[field]))) layout = found;
      }
    } catch {}
    if (!layout) count("storeUnreadable");
    layouts.set(procedure, layout);
    return layout;
  }
  function mark(id, value) { storeSeen.delete(id); storeSeen.set(id, value); if (storeSeen.size > MAX_KNOWN) storeSeen.delete(storeSeen.keys().next().value); }
  function observeStore(procedure, args) {
    if (!enabled()) return;
    const layout = layoutOf(procedure);
    if (!layout) return;
    const id = args[layout.messageId];
    if (typeof id !== "string" || !STORE_ID.test(id)) return;
    const I64 = required("I64"), number = value => { try { return Array.isArray(value) ? I64?.to_string(value) : typeof value === "string" ? value : undefined; } catch { return undefined; } };
    if (args[layout.isUnsent] === true) {
      if (storeSeen.get(id) === true) return;
      // Started before Messenger replaces its row, like the encrypted path.
      const saved = storeSeen.has(id) ? Promise.resolve(null) : rescue(id);
      mark(id, true);
      recall(id, null, saved, true);
      return;
    }
    const text = unvault(args[layout.text]);
    if (typeof text !== "string" || !text.trim() || storeSeen.get(id) === text) return;
    const sent = Number(number(args[layout.timestampMs])), sender = digits(number(args[layout.senderId]));
    const sentAt = Number.isSafeInteger(sent) && sent > 1e12 && sent < 4e12 ? sent : undefined;
    known.delete(id); known.set(id, { senderId: sender, sentAt }); if (known.size > MAX_KNOWN) known.delete(known.keys().next().value);
    const reply = Number.isInteger(layout.replyMessageText) ? args[layout.replyMessageText] : undefined;
    const item = observation({ nativeId: id, removed: false, text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT, senderId: sender, sentAt,
      replyText: typeof reply === "string" && reply ? reply.slice(0, 500) : undefined });
    if (item && emit(item) !== false) { mark(id, text); sweptMark(id, args[layout.text], text); count("bridgeMessages"); }
  }
  function wrapProcedure(procedure) {
    if (typeof procedure !== "function" || own.has(procedure)) return procedure;
    const wrapped = function () {
      try { observeStore(procedure, arguments); } catch { count("bridgeErrors"); }
      return new.target ? Reflect.construct(procedure, arguments) : procedure.apply(this, arguments);
    };
    Object.defineProperty(wrapped, "length", { value: procedure.length });
    wrapped.toString = () => Function.prototype.toString.call(procedure);
    own.add(wrapped);
    if (!storeOnce) { storeOnce = true; count("storeActive"); }
    return wrapped;
  }
  function attachProcedure(record) {
    if (!record || typeof record !== "object" || attached.has(record)) return;
    try {
      attached.add(record);
      for (const key of ["exports", "defaultExport"]) {
        let value = wrapProcedure(record[key]);
        Object.defineProperty(record, key, { configurable: true, enumerable: true, get: () => value, set: next => { value = wrapProcedure(next); } });
      }
    } catch {}
  }
  function watchProcedure(map, name) {
    try {
      if (map[name]) { attachProcedure(map[name]); return; }
      let record;
      Object.defineProperty(map, name, { configurable: true, enumerable: true, get: () => record, set: next => { record = next; attachProcedure(next); } });
    } catch {}
  }
  function hook() {
    if (state.hooked) return true;
    if (typeof window.require !== "function" || typeof window.__d !== "function" || ++attempts > HOOK_ATTEMPTS) return false;
    const map = required("__debug")?.modulesMap;
    if (!map || typeof map !== "object") return false;
    state.hooked = true;
    for (const name of STORE_PROCEDURES) watchProcedure(map, name);
    if (map[TARGET]) attach(map[TARGET]);
    else {
      let record;
      try { Object.defineProperty(map, TARGET, { configurable: true, enumerable: true, get: () => record, set: next => { record = next; attach(next); } }); } catch {}
    }
    loadDatabase();
    return true;
  }
  // The module registry appears with Messenger's first scripts. Look after each
  // parser insertion and on a short timer, and stop as soon as it is found.
  if (!hook()) {
    const observer = new MutationObserver(() => { if (hook()) stop(); });
    const timer = setInterval(() => { if (hook() || attempts > HOOK_ATTEMPTS) stop(); }, 25);
    const stop = () => { observer.disconnect(); clearInterval(timer); };
    observer.observe(document, { childList: true, subtree: true });
  }
  // Last resort if the module record was replaced wholesale: patch it once it settles.
  const fallback = setInterval(() => {
    try {
      const exports = required("__debug")?.modulesMap?.[TARGET]?.exports;
      if (exports && typeof exports.handleEvents === "function" && !own.has(exports.handleEvents)) exports.handleEvents = wrap(exports.handleEvents);
    } catch {}
  }, 500);
  setTimeout(() => clearInterval(fallback), FALLBACK_MS);
  scheduleSweep(1500);
  const onVisible = () => { if (!document.hidden) scheduleSweep(200); };
  document.addEventListener("visibilitychange", onVisible);
  return { state, details, inspect,
    // Everything loaded is offered again, for example after saving is switched on.
    rescan() { swept.clear(); scheduleSweep(0); },
    // Already read from the page: the sweep need not report it again.
    note(id, text) { if (swept.get(id)?.text !== text) sweptMark(id, undefined, text); },
    forget(id) { swept.delete(id); },
    stop() { closed = true; clearTimeout(sweepTimer); clearInterval(fallback); document.removeEventListener("visibilitychange", onVisible); } };
}
