import { MAX_TEXT, accountId, canonicalMessageId } from "./shared.js";
import {textWithEmoji,emojiOnly} from './media.js';
import {collectMedia,voiceRow,requestVoicePreload} from './media-dom.js';

export const ROW_SELECTOR = '[data-message-id],[data-mid],[id^="mid."],[role="row"]';
const scalar = value => {
  if (typeof value === "string" && value.length <= 200) return value;
  if (typeof value === "bigint" || (typeof value === "number" && Number.isSafeInteger(value))) return String(value);
  // Meta uses I64 tuples for thread keys; let its own converter interpret them.
  if (Array.isArray(value) && value.length === 2 && value.every(Number.isInteger)) {
    try { const out = window.require?.("I64")?.to_string?.(value); if (/^\d+$/.test(out)) return out; } catch {}
  }
  return null;
};
const fromURL = value => {
  try {
    if (!value) return null;
    const url = new URL(value, location.origin);
    if (url.origin !== location.origin) return null;
    return url.searchParams.get("thread_id") || url.pathname.match(/\/(?:messages\/(?:e2ee\/)?)?t\/([^/]+)/)?.[1] || null;
  }
  catch { return null; }
};
function modelFromReact(row) {
  let message = null, thread = null;
  // Only inspect known message/thread props. No whole React-tree crawl or cache.
  let fiber = row[Object.keys(row).find(key => key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$"))];
  for (let hops = 0; fiber && hops < 16; hops++, fiber = fiber.return) {
    const props = fiber.memoizedProps;
    if (!props || typeof props !== "object") continue;
    thread ||= scalar(props.threadKey ?? props.threadId ?? props.threadID ?? props.thread?.threadKey ?? props.thread?.id);
    for (const candidate of [props.message, props.messageData, props.message?.message, props]) {
      if (!candidate || typeof candidate !== "object") continue;
      const id = scalar(candidate.messageId ?? candidate.message_id ?? candidate.messageID);
      if (id) {
        message ||= { ...pickMessage(candidate), id };
        thread ||= scalar(candidate.threadKey ?? candidate.threadId ?? candidate.thread_id);
      }
    }
    if (message && thread) break;
  }
  return { message, thread };
}
const timestampOf = value => {
  const out = Number(scalar(value));
  return Number.isSafeInteger(out) && out >= 1e12 && out <= 4e12 ? out : undefined;
};
function pickMessage(value) {
  const text = typeof value.text === "string" ? value.text :
    typeof value.body === "string" ? value.body : typeof value.text?.text === "string" ? value.text.text : null;
  const reply = value.replySnippet ?? value.reply_snippet;
  return { text, removed: value.isUnsent === true || value.is_unsent === true || value.isUnsentMessage === true ||
    value.message_unsendability_status === "deny_tombstone_message",
    senderId: scalar(value.senderId ?? value.sender_id ?? value.senderID ?? value.authorId ?? value.author_id) || undefined,
    sentAt: timestampOf(value.timestampMs ?? value.timestamp_ms ?? value.timestamp),
    replyText: typeof reply === "string" ? reply : undefined };
}
// English and Vietnamese wordings were checked on Facebook. The others follow
// published translations and are UNVERIFIED until tested on a live account; they
// are kept to the specific "unsent" phrasing so ordinary sentences don't match.
const TOMBSTONES = [
  /^(?:you|.+?) (?:unsent|removed|deleted) a message\.?$/i,
  /^(?:bạn|.+?) đã (?:thu hồi|xóa|xoá) (?:một )?tin nhắn\.?$/i,
  /^(?:anulaste|.+? anuló) el envío de un mensaje\.?$/i,
  /^(?:vous avez|.+? a) retiré un message\.?$/i,
  /^(?:du hast|.+? hat) eine nachricht (?:zurückgerufen|zurückgezogen)\.?$/i,
  /^(?:hai|.+? ha) annullato l['’]invio di un messaggio\.?$/i,
  /^(?:você|.+?) cancelou o envio de uma mensagem\.?$/i,
  /^(?:anda|.+?) membatalkan pengiriman pesan\.?$/i,
];
export function tombstone(text) {
  const normalized = text.replace(/\s+/g, " ").trim();
  return TOMBSTONES.some(pattern => pattern.test(normalized));
}
const rawMessageId = row => row.getAttribute('data-message-id') || row.getAttribute('data-mid') || (row.id.startsWith('mid.') ? row.id : null);
export const nativeMessageId = row => canonicalMessageId(rawMessageId(row));
export function restoredBubble(row) {
  return row.matches('[data-pff-restored]') ? row : row.querySelector('[data-pff-restored]');
}
const exclusions = 'button,[role="button"],[role="toolbar"],[contenteditable="true"],blockquote,[role="heading"],h1,h2,h3,h4,h5,h6,[data-pff-host],[data-pff-media]';
const normalized = text => text.replace(/\s+/g, " ").trim();
const labelMatches = (label, text) => !!text && label.endsWith(`: ${text}`);
const leavesOf = (row, selector) => [...row.querySelectorAll(selector)].filter(node =>
  !node.querySelector(selector) && !node.closest(exclusions));
export function tombstoneBubble(row, notice) {
  const leaves = leavesOf(row, '[dir="auto"],[data-message-text]').filter(node => !node.closest('a'));
  if (!row.children.length) leaves.push(row);
  const matching = leaves.filter(node => {
    const text = normalized(node.textContent || "");
    return notice ? text === notice : tombstone(text);
  });
  return matching.length === 1 ? matching[0] : null;
}
function structuredBubble(row, label) {
  const leaves = leavesOf(row, '[dir="auto"],[data-message-text]').filter(node => !node.closest('a'));
  if (!row.children.length) leaves.push(row);
  const matching = leaves.filter(node => labelMatches(label, normalized(node.textContent || "")));
  return matching.length === 1 ? matching[0] : leaves.length === 1 ? leaves[0] : null;
}
export function describeRow(row, skipped = () => {}, options = {}, evidence) {
  if (!row.isConnected || row.closest('[data-pff-host]')) return null;
  const fail = reason => { skipped(reason); return null; };
  const account = accountId(); if (!account) return fail("missingAccount");
  const model = modelFromReact(row);
  const nativeId = rawMessageId(row) || model.message?.id;
  if (!nativeId || nativeId.length > 200) return fail("missingMessageId");
  if (/@msgrCUTOVER\./.test(nativeId)) return null; // Encryption notice, not a user message.
  const id = canonicalMessageId(nativeId);
  const message = canonicalMessageId(model.message?.id) === id ? model.message : null;
  const restored = restoredBubble(row);
  // Our replacement text must never be mistaken for a new Facebook message.
  // A recycled row is ignored until the isolated renderer removes its patch.
  if (restored && restored.getAttribute('data-pff-restored') !== id) return null;
  // A message identity is required. Text/position are never used as keys.
  const container = row.closest('[data-thread-id],[data-thread-key],[role="log"],[role="dialog"],[role="grid"]');
  const thread = id.startsWith("msgr.") ? "by-message-id" : row.getAttribute("data-thread-id") || container?.getAttribute("data-thread-id") ||
    container?.getAttribute("data-thread-key") || (message || !model.message ? model.thread : null) ||
    nativeId.match(/^(\d+)@msgr\./)?.[1] ||
    fromURL(container?.querySelector('a[href*="/t/"],a[href*="thread_id="]')?.getAttribute("href")) || fromURL(location.href) ||
    (/^mid\./.test(id) ? "by-message-id" : null);
  // Facebook message IDs are globally unique. A popup without an exposed
  // thread key can still be keyed by its actual message ID, never its title.
  if (!thread || thread.length > 200) return fail("missingThread");
  const explicitNode=row.querySelector('[data-message-text]');
  const explicitText = explicitNode?textWithEmoji(explicitNode):undefined;
  const allLeaves = leavesOf(row, '[dir="auto"],a[href]');
  const leaves = allLeaves.filter(node => !node.closest('a,[data-pff-restored]'));
  const accessibleLabel = normalized(row.getAttribute("aria-label") || "");
  const labelledLeaves = allLeaves.filter(node => !node.closest('[data-pff-restored]') &&
    labelMatches(accessibleLabel, normalized(textWithEmoji(node))));
  const labelledText = labelledLeaves.length === 1 ? textWithEmoji(labelledLeaves[0]) : undefined;
  let text = restored ? undefined : evidence?.text || message?.text || explicitText || labelledText;
  const leafText = leaves.length === 1 ? textWithEmoji(leaves[0]) : null;
  const phrase = tombstoneBubble(row);
  const structured = evidence?.removed ?? (message?.removed || row.getAttribute("data-is-unsent") === "true");
  const knownContent = evidence?.removed === false || !!(message?.text || explicitText || labelledText);
  const removed = !!restored || structured || (!knownContent && !!phrase);
  // If a data source is available but hasn't identified this row, an
  // unmarked DOM payload can be a localized notice. Wait for stronger evidence.
  const ambiguous = evidence === null && !removed && !message?.text && !explicitText &&
    !(options.settled && labelledText);
  const target = phrase || (structured && structuredBubble(row, accessibleLabel));
  const notice = removed ? normalized(target?.textContent || "") || undefined : undefined;
  if (!removed && text == null) {
    // Conservative DOM fallback: a single text bubble, no quote/reply ambiguity.
    if (leaves.length === 1) text = leafText;
  }
  const media=removed?[]:collectMedia(row,options);
  if((media.length||(!message?.text&&!explicitText&&!labelledText))&&/^(?:sent|delivered|seen|đã gửi|đã nhận|đã xem|\d{1,2}:\d{2})$/i.test(text||''))text='';
  if(ambiguous || !removed&&voiceRow(row))text=''; // Never archive a timer or delivery state as the voice body.
  const waitingVoice=!removed&&voiceRow(row)&&!media.length;
  if (!removed && (typeof text !== "string" || !text.trim())&&!media.length&&!waitingVoice) return fail("missingText");
  const payload = notice || (typeof text === "string" ? normalized(text) : "");
  const identityStamp = payload && accessibleLabel.endsWith(`: ${payload}`) ? accessibleLabel.slice(0, -payload.length - 2) : accessibleLabel;
  const details = removed ? {} : {
    senderId: evidence?.senderId || message?.senderId, sentAt: evidence?.sentAt || message?.sentAt, label: identityStamp || undefined,
    senderName: normalized(row.querySelector('h1,h2,h3,h4,h5,h6,[role="heading"]')?.textContent || '').slice(0, 120) || undefined,
    replyText: message?.replyText || normalized(row.querySelector('blockquote')?.textContent || '').slice(0, 500) || undefined,
  };
  return { account, thread, id, nativeId, identityStamp, notice, removed: !!removed, text: removed ? undefined : (text||'').slice(0, MAX_TEXT),
    media,waitingVoice,kind:!media.length&&emojiOnly(text)?'emoji':undefined,truncated: !removed && (text||'').length > MAX_TEXT, ...details };
}

// A chat in the conversation list is a [role=row] too, but it is a link to a
// conversation, not a message. Reading it costs a React walk and counts as an
// unidentified message, so it is left alone: rows the labels feature marked or
// copied, and rows that are mostly one link to /t/<id> without a message ID.
const THREAD_LINK = /\/(?:messages\/(?:e2ee\/)?)?t\/[^/?#]+\/?$/;
export function chatListRow(row) {
  if (row.hasAttribute("data-pff-cl-thread") || row.closest("[data-pff-cl-ui]")) return true;
  if (row.hasAttribute("data-message-id") || row.hasAttribute("data-mid") || row.id.startsWith("mid.") || row.getAttribute("role") !== "row") return false;
  // Inside a conversation, a message that is only a chat link is still a message.
  if (row.closest('[role="log"]') || !row.closest('[role="grid"]')) return false;
  for (const link of row.querySelectorAll('a[href*="/t/"]')) {
    let path = "";
    try { path = new URL(link.getAttribute("href"), location.origin).pathname; } catch {}
    if (THREAD_LINK.test(path) && link.textContent.length * 2 >= row.textContent.length) return true;
  }
  return false;
}

const SCROLL_QUIET_MS = 120, SCROLL_MAX_WAIT_MS = 400, MAX_SCOPES = 64, SCOPE_PRUNE_MS = 30000;
const SCOPE_SELECTOR = '[data-thread-id],[data-thread-key],[role="log"],[role="dialog"],[role="grid"]';
const DETAIL_OPTIONS = { subtree: true, characterData: true, attributes: true, attributeFilter: ["src", "srcset", "alt"] };
// The identity attributes of a row. If these and its DOM are unchanged, reading
// the row again cannot give a different answer.
const rowKey = row => [row.getAttribute("data-message-id"), row.getAttribute("data-mid"), row.id, row.getAttribute("aria-label"), row.getAttribute("data-is-unsent")].join("\u0000");
// React gives a host element a new props object whenever it renders it again,
// including when a virtualized list reuses the node for another message.
// The key carries a per-page random suffix; find it once, then read it directly.
let knownFiberKey = null;
const fiberKey = row => {
  if (knownFiberKey && knownFiberKey in row) return knownFiberKey;
  const key = Object.keys(row).find(name => name.startsWith("__reactFiber$") || name.startsWith("__reactInternalInstance$"));
  if (key) knownFiberKey = key;
  return key || null;
};
// React DOM refreshes __reactProps$ on every commit, while the fiber pointer of a
// node can lag one commit behind (double buffering), so prefer the props key.
let knownPropsKey = null;
const rowProps = row => {
  if (!knownPropsKey || !(knownPropsKey in row)) {
    const key = Object.keys(row).find(name => name.startsWith("__reactProps$"));
    if (key) knownPropsKey = key;
    else { const fiber = fiberKey(row); return fiber ? row[fiber]?.memoizedProps ?? null : null; }
  }
  return row[knownPropsKey] ?? null;
};

export function installMessageAdapter(config, emit, count, inspect = () => undefined) {
  const pending = new Set(), scopes = new Set(), scrollTargets = new Set();
  let timer = null, serial = 0, seen = new WeakMap(), failed = new WeakMap(), dirty = new WeakSet(), evidenceByRow = new WeakMap(),
    snapshots = new WeakMap(), replacements = new WeakMap(), sweep = null, repeatSweep = false,
    scrollTimer = null, scrollDeadline = 0, scrollOverflow = false, wideDetail = false, lastScopePrune = 0;
  const rowWalker = root => document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
    acceptNode:node => node.matches(ROW_SELECTOR) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
  });
  const markDirty = row => { for (let node = row; node; node = node.parentElement?.closest(ROW_SELECTOR)) dirty.add(node); };
  function requestSweep() {
    if (!sweep) sweep = rowWalker(document); else repeatSweep = true;
  }
  function flushScroll() {
    scrollTimer = null;
    const targets = [...scrollTargets], everything = scrollOverflow; scrollTargets.clear(); scrollOverflow = false;
    if (!config().archive) return;
    if (everything) scan(document, true);
    else for (const target of targets) if (target.isConnected) scan(target, true);
  }
  document.addEventListener("scroll", event => {
    if (!config().archive || !(event.target instanceof Element)) return;
    if (scrollTargets.size < 8) scrollTargets.add(event.target); else scrollOverflow = true;
    const now = performance.now();
    if (scrollTimer === null) scrollDeadline = now + SCROLL_MAX_WAIT_MS; else clearTimeout(scrollTimer);
    scrollTimer = setTimeout(flushScroll, Math.max(0, Math.min(SCROLL_QUIET_MS, scrollDeadline - now)));
  }, { capture: true, passive: true });
  const queue = row => {
    if (chatListRow(row)) return true;
    const accepted = pending.has(row) || pending.size < 256;
    if (accepted) pending.add(row); else requestSweep();
    if (!timer) timer = setTimeout(process, 120);
    return accepted;
  };
  // A scroll only needs to re-read a row whose DOM or identity changed.
  function queueScrolled(row) {
    const key = rowKey(row), known = seen.get(row);
    if (!dirty.has(row)) {
      if (known && known.key === key && known.props === rowProps(row) && !known.waitingVoice) {
        return true;
      }
      if (failed.get(row) === key) return true;
    }
    return queue(row);
  }
  function watchEverywhere() {
    handle(detail.takeRecords()); detail.disconnect(); scopes.clear(); wideDetail = true;
    detail.observe(document.documentElement, DETAIL_OPTIONS);
  }
  function pruneScopes() {
    lastScopePrune = performance.now();
    if ([...scopes].every(scope => scope.isConnected)) return;
    handle(detail.takeRecords()); detail.disconnect();
    for (const scope of [...scopes]) if (scope.isConnected) detail.observe(scope, DETAIL_OPTIONS); else scopes.delete(scope);
  }
  // Text and image changes are noisy across a Facebook page, so they are only
  // watched around rows that exist. Structure is still watched everywhere.
  function watchScope(row) {
    if (wideDetail) return;
    const scope = row.closest(SCOPE_SELECTOR) || row.parentElement || row;
    if (scopes.has(scope)) return;
    if (scopes.size >= MAX_SCOPES) { pruneScopes(); if (scopes.size >= MAX_SCOPES) { watchEverywhere(); return; } }
    scopes.add(scope); detail.observe(scope, DETAIL_OPTIONS);
  }
  function watchEvidence(row, request, lookup) {
    lookup.then(value => {
      if (evidenceByRow.get(row) !== request || !row.isConnected || !config().archive) return;
      request.value = value; request.pending = false;
      queue(row);
      // LS can update just after React commits a notice. Re-read briefly
      // when the new DOM still corresponds to a previously captured ID.
      const delay = [250, 1000, 3000][request.attempts++];
      const missing = value === null;
      const staleText = value?.removed === false && value.text &&
        !leavesOf(row, '[dir="auto"],[data-message-text],a[href]').some(node => normalized(textWithEmoji(node)) === normalized(value.text));
      if (delay && (missing || staleText)) setTimeout(() => {
        if (evidenceByRow.get(row) !== request || !row.isConnected || !config().archive) return;
        const next = inspect(rawMessageId(row));
        if (next?.then) watchEvidence(row, request, next);
      }, delay);
      // Messenger never named this row. Its own label repeating the bubble's
      // text is enough to save it; a notice is worded differently from its label.
      else if (missing && snapshots.get(row)?.id !== nativeMessageId(row)) { request.settled = true; queue(row); }
    });
  }
  function process() {
    timer = null;
    if (!config().archive) { pending.clear(); return; }
    const rows = [...pending]; pending.clear();
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (!row.isConnected) continue;
      watchScope(row);
      dirty.delete(row);
      const key = rowKey(row), nativeId = nativeMessageId(row);
      if (nativeId && restoredBubble(row)?.getAttribute('data-pff-restored') === nativeId &&
          seen.get(row)?.nativeId === nativeId) continue;
      const signature = JSON.stringify([key, row.textContent]);
      let evidence = evidenceByRow.get(row);
      if (evidence?.signature !== signature) {
        const lookup = rawMessageId(row) ? inspect(rawMessageId(row)) : undefined;
        const request = { signature, pending: !!lookup?.then, value: lookup, attempts: 0 };
        evidenceByRow.set(row, request); evidence = request;
        if (request.pending) watchEvidence(row, request, lookup);
      }
      if (evidence.pending) continue;
      let item;
      try { item = describeRow(row, count, evidence.settled ? { ...config(), settled: true } : config(), evidence.value); } catch { count("adapterErrors"); continue; }
      if (!item) { failed.set(row, key); count("unidentifiedRows"); continue; }
      failed.delete(row);
      const prior = replacements.get(row);
      if (item.removed && evidence.value?.originalId) {
        item.tombstoneId = item.id; item.id = evidence.value.originalId;
      } else if (item.removed && evidence.value === undefined && prior && prior.expiresAt > Date.now() &&
          item.id !== prior.id && item.account === prior.account && item.identityStamp && item.identityStamp === prior.identityStamp &&
          prior.neighbours.every(({node, stamp}) =>
            node.parentNode === prior.root.parentNode && (node === prior.root.previousSibling || node === prior.root.nextSibling) &&
            neighbourStamp(node) === stamp) && prior.root.parentNode === prior.parent && prior.root.contains(row)) {
        // The slot can support a transient restore. Only the bridge can
        // authorize an archive alias for a different ID.
        item.id = prior.id; item.thread = prior.thread;
      }
      if (!item.removed) snapshots.set(row, { row, id: item.id, account: item.account, thread: item.thread,
        identityStamp: item.identityStamp, stamp: signature });
      const fingerprint = JSON.stringify([item.account, item.thread, item.id, item.removed, item.text, item.notice,item.tombstoneId,item.media.map(m=>[m.kind,m.sourceId,m.position,m.subtype]),item.kind,item.senderId,item.sentAt,item.senderName,item.replyText]);
      const previous = seen.get(row);
      if (previous?.fingerprint === fingerprint) { previous.key = key; previous.props = rowProps(row); previous.waitingVoice = !!item.waitingVoice; if(item.waitingVoice)requestVoicePreload(row,{...item,token:row.getAttribute('data-pff-row')});continue; }
      const token = `pff-${++serial}`;
      if (!item.waitingVoice&&emit({ ...item, token }) === false) {
        for (const waiting of rows.slice(index)) pending.add(waiting);
        break;
      }
      for (const host of row.querySelectorAll('[data-pff-host]')) host.remove();
      row.setAttribute("data-pff-row", token);
      row.setAttribute("data-pff-key", JSON.stringify([item.account, item.thread, item.id]));
      if(item.waitingVoice)requestVoicePreload(row,{...item,token});
      seen.set(row, { fingerprint, key, nativeId, props: rowProps(row), waitingVoice: !!item.waitingVoice });
      count(item.removed ? "tombstonesObserved" : "messagesObserved");
    }
    // Resume a bounded DOM walk when a burst exceeds the retained row set.
    // Keep a cursor, rather than restarting at the first 256 rows or dropping
    // the rest of a long initial scan.
    while (sweep && pending.size < 256) {
      const row = sweep.nextNode();
      if (row) pending.add(row);
      else { sweep = repeatSweep ? rowWalker(document) : null; repeatSweep = false; }
    }
    if ((pending.size || sweep) && !timer) timer = setTimeout(process, 120);
  }
  const scan = (root, scrolled = false) => {
    if (!(root instanceof Element || root instanceof Document)) return;
    if (root instanceof Element) {
      if (root.closest('[data-pff-host],[data-pff-media]')) return;
      const closest = root.closest(ROW_SELECTOR); if (closest) (scrolled ? queueScrolled : queue)(closest);
    }
    // Bound retained nodes even on a busy feed or very long conversation.
    for (const row of root.querySelectorAll(ROW_SELECTOR)) if (!(scrolled ? queueScrolled : queue)(row)) break;
  };
  function neighbourStamp(node) {
    const row = node.matches(ROW_SELECTOR) ? node : node.querySelector(ROW_SELECTOR);
    const snapshot = row && snapshots.get(row);
    return snapshot && snapshot.stamp === JSON.stringify([rowKey(row), row.textContent]) ? snapshot.stamp : null;
  }
  function handle(mutations) {
    if (!config().archive || !mutations.length) return;
    if (performance.now() - lastScopePrune > SCOPE_PRUNE_MS && scopes.size) pruneScopes();
    const slots = new Map(), addedByMutation = new Map();
    const rowsIn = node => node instanceof Element ? [...(node.matches(ROW_SELECTOR) ? [node] : []), ...node.querySelectorAll(ROW_SELECTOR)] : [];
    for (const mutation of mutations) {
      if (mutation.type !== "childList" || mutation.target.parentElement?.closest('[data-pff-host]')) continue;
      const removed = [...mutation.removedNodes].flatMap(rowsIn), added = [...mutation.addedNodes].flatMap(rowsIn);
      addedByMutation.set(mutation, added);
      if ((!removed.length && !added.length) || removed.length > 1 || added.length > 1 || mutation.removedNodes.length > 1 || mutation.addedNodes.length > 1) continue;
      const previous = mutation.previousSibling, next = mutation.nextSibling;
      const neighbours = [previous, next].filter(node => node instanceof Element && node.parentNode === mutation.target && neighbourStamp(node))
        .map(node => ({node, stamp: neighbourStamp(node)}));
      if (!neighbours.length) continue;
      let candidates = slots.get(mutation.target);
      if (!candidates) slots.set(mutation.target, candidates = new Map());
      let byNext = candidates.get(previous);
      if (!byNext) candidates.set(previous, byNext = new Map());
      let slot = byNext.get(next);
      if (!slot) byNext.set(next, slot = {removed: [], added: [], neighbours});
      slot.removed.push(...removed); slot.added.push(...added.map(row => ({row, root: mutation.addedNodes[0]})));
    }
    for (const [parent, candidates] of slots) for (const byNext of candidates.values()) for (const slot of byNext.values()) {
      if (slot.removed.length !== 1 || slot.added.length !== 1) continue;
      const prior = snapshots.get(slot.removed[0]);
      const {row, root} = slot.added[0];
      if (prior && !prior.row.isConnected) replacements.set(row, {...prior, parent, root,
        neighbours: slot.neighbours, expiresAt: Date.now() + 8000});
    }
    const visited = new Set();
    for (const mutation of mutations) {
      const target = mutation.target.nodeType === Node.ELEMENT_NODE ? mutation.target : mutation.target.parentElement;
      // Many mutations share one parent during a React commit; check it once.
      if (target && !visited.has(target)) {
        visited.add(target);
        if (!target.closest('[data-pff-host],[data-pff-media]')) {
          const row = target.closest(ROW_SELECTOR);
          if (row) { markDirty(row); queue(row); }
        }
      }
      // Rows inside added nodes were already found above; queue them without a second search.
      for (const row of addedByMutation.get(mutation) || []) { if (row.closest('[data-pff-host],[data-pff-media]')) continue; if (!queue(row)) break; }
    }
  }
  const structure = new MutationObserver(handle), detail = new MutationObserver(handle);
  const start = () => {
    structure.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-message-id", "data-mid", "id", "aria-label", "data-is-unsent"] });
    scan(document);
  };
  if (document.documentElement) start(); else document.addEventListener("DOMContentLoaded", start, { once: true });
  return { mediaChanged(row, sourceChanged = false){seen.delete(row);if(sourceChanged)evidenceByRow.delete(row);queue(row);},
    forget(token){if(typeof token!=='string'||!/^pff-\d+$/.test(token))return;const row=document.querySelector(`[data-pff-row="${token}"]`);if(row){seen.delete(row);failed.delete(row);dirty.add(row);}},rescan() { seen = new WeakMap(); failed = new WeakMap(); scan(document); }, reset() { seen = new WeakMap(); failed = new WeakMap(); dirty = new WeakSet(); evidenceByRow = new WeakMap();snapshots=new WeakMap();replacements=new WeakMap();pending.clear();sweep=null;repeatSweep=false; }, stop() { this.reset();structure.disconnect();detail.disconnect();scopes.clear();clearTimeout(timer);clearTimeout(scrollTimer);scrollTargets.clear(); } };
}
