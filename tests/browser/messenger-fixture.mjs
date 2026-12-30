// A page with the parts of Messenger the extension reads: the event bridge, a
// store procedure, the text vault, the in-memory table and message rows.
export const messenger = `<!doctype html><meta charset="utf-8"><body><main id="chat" role="log" data-thread-id="20002"></main><script>
(() => {
  const encode = text => 'V##' + btoa(String.fromCharCode(...new TextEncoder().encode(text)));
  const decode = value => new TextDecoder().decode(Uint8Array.from(atob(value.slice(3)), c => c.charCodeAt(0)));
  const rows = [], modulesMap = {}, i64 = n => [Math.floor(n / 4294967296), n % 4294967296];
  const modules = {
    __debug: {modulesMap}, CurrentUser: {getID: () => '10001'},
    MAWVault: {isVaulted: v => typeof v === 'string' && v.startsWith('V##'), unvaultOrThrow: v => { if (v.includes('BROKEN')) throw Error('vault'); return decode(v); }},
    I64: {to_string: v => String(v[0] * 4294967296 + v[1])},
    LSDatabaseSingleton: {LSDatabaseSingleton: Promise.resolve({tables: {messages: rows}})},
    ReQL: {fromTableAscending: t => ({rows: t, filter: f => ({rows: t.filter(f)})}), firstAsync: async q => q.rows[0],
      toArrayAsync: async q => { fb.reads++; if (fb.failReads) throw Error('closed'); return q.rows.slice(); }},
  };
  window.require = name => { if (!(name in modules) && !(name in modulesMap)) throw Error('unknown ' + name); return modules[name] || modulesMap[name].exports; };
  window.__d = () => {};
  const e2ee = {exports: {handleEvents() { return 'fb'; }}}; modulesMap.MAWBridgeUIEventHandler = e2ee;
  const insert = function () { var e = arguments; const row = {messageId: e[8], text: e[0], senderId: e[10], timestampMs: e[5], isUnsent: e[17]}; var shape = {messageId: e[8], text:e[0], senderId:e[10], timestampMs:e[5], isUnsent:e[17]}; fb.put(shape); return 'store'; };
  modulesMap.LSInsertMessage = {exports: insert, defaultExport: insert};
  const TS = 1794400000;
  window.fb = {rows, reads: 0, encode, i64,
    put(row) { const at = rows.findIndex(r => r.messageId === row.messageId); if (at >= 0) rows[at] = row; else rows.push(row); },
    db(id, text, extra = {}) { this.put({messageId: id, text: text == null ? null : encode(text), senderId: i64(20002), timestampMs: i64(TS * 1000), isUnsent: false, isAdminMessage: false, ...extra}); },
    events(list) { return e2ee.exports.handleEvents(null, list); },
    message(id, text, extra = {}) { return {tag: 'NewMsg', value: {msgId: id, chatJid: '20002@msgr', type_: 'Text', content: encode(text), sender: '20002', ts: TS, ...extra}}; },
    store(id, text, unsent = false) { const a = Array(40).fill(null); a[0] = text; a[5] = i64(TS * 1000); a[8] = id; a[10] = i64(20002); a[17] = unsent; return modulesMap.LSInsertMessage.exports(...a); },
    hooked() { return !/return 'fb'/.test(String(e2ee.exports.handleEvents)); },
    recall(id, next) { return this.events([{tag: 'DeleteMessages', value: {threadJid: '20002@msgr', messages: [{msgId: id}]}}, {tag: 'NewMsg', value: {msgId: next, chatJid: '20002@msgr', type_: 'Revoked', sender: '20002', ts: TS}}]); },
    row(id, text, label = 'At 01:00, An: ' + text) { const old = document.querySelector('[data-message-id="' + id + '"]'); const row = old || document.createElement('div'); row.setAttribute('role', 'row'); row.dataset.messageId = id; row.setAttribute('aria-label', label); row.replaceChildren(Object.assign(document.createElement('span'), {dir: 'auto', textContent: text})); if (!old) document.getElementById('chat').append(row); return row; },
  };
})();
</script></body>`;
