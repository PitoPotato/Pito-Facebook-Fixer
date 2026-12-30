/**
 * Does every message reach the archive, whichever way Messenger delivers it?
 * Each kind of text is sent through each delivery path, recalled, and must come
 * back exactly. After that come the awkward moments: bursts, edits, slow starts,
 * replaced extensions, cleared archives and data that must not be saved.
 */
import {assert, sleep, until, fixture} from './capture-harness-fixture.mjs';
import {messenger as page} from './messenger-fixture.mjs';

let serial = 7700000000000000000n;
const nextId = () => `20002@msgr.${++serial}`;
const canonical = id => id.startsWith('mid.') ? id : 'msgr.' + id.split('msgr.')[1];
const TEXTS = {
  plain: 'Tối nay đi ăn không?', oneLetter: 'k', number: '42', zero: '0', timeLike: '12:30', delivery: 'Sent', deliveryVi: 'Đã xem',
  emoji: '👍🏽👨‍👩‍👧', heart: '❤️', url: 'https://example.com/a?b=1&c=%20#d', markup: '<img src=x onerror=alert(1)> & "q" \'s\'',
  template: '${count} {count} %s \\n', rtl: 'مرحبا بالعالم \u202Eabc', cjk: '你好，世界。こんにちは', thai: 'สวัสดีครับ', combining: 'Tie\u0302\u0301ng Vie\u0323\u0302t',
  lines: 'dòng một\ndòng hai\n\ndòng bốn', noticeEn: 'You deleted a message', noticeVi: 'Bạn đã thu hồi một tin nhắn', labelLike: 'At 01:00, An: xin chào',
  json: '{"a":[1,2,{"b":null}]}', long: 'dài '.repeat(3000).trim(), surrogate: '𝒳'.repeat(300), proto: '__proto__', nullWord: 'null',
};
const PATHS = {
  // Delivered by Messenger's worker, never drawn.
  event: async (page, id, text) => page.evaluate(([id, text]) => fb.events([fb.message(id, text)]), [id, text]),
  // Already in memory when the chat was loaded: no event and no bubble.
  memory: async (page, id, text) => page.evaluate(([id, text]) => fb.db(id, text), [id, text]),
  // Chats without end-to-end encryption.
  store: async (page, id, text) => page.evaluate(([id, text]) => fb.store(id, text), [id, text]),
  // Drawn and in memory.
  drawn: async (page, id, text) => page.evaluate(([id, text]) => { fb.db(id, text); fb.row(id, text); }, [id, text]),
};
const failures = [];
let passed = 0;
async function check(name, work) {
  try { await work(); passed++; } catch (error) { failures.push(name); console.error('FAIL ' + name + ': ' + error.message.slice(0, 400)); }
}
const options = {fixture: page, settings: {bridgeCapture: true}};

// 1. Every text through every path, then recalled and restored in place.
await fixture('matrix', async ({page, rpc}) => {
  await until(() => page.evaluate(() => window.fb && fb.reads > 0 && fb.hooked()), 'memory sweep started', 9000);
  const cases = [];
  let n = 0;
  for (const path of Object.keys(PATHS)) for (const [kind, text] of Object.entries(TEXTS)) {
    const id = path === 'store' ? `mid.$cAAA${path}${++n}` : nextId();
    cases.push({path, kind, text, id}); await PATHS[path](page, id, text);
  }
  const all = async () => { const out = new Map(); let before = null; do { const r = await rpc({type: 'list', state: 'all', before}); for (const row of r.rows) out.set(row.id, row); before = r.next; } while (before); return out; };
  let saved;
  await until(async () => (saved = await all()).size >= cases.length, 'all matrix messages saved', 15000).catch(() => {});
  for (const item of cases) await check(`saved ${item.path}/${item.kind}`, () => assert.equal(saved.get(canonical(item.id))?.text, item.text));
  await page.evaluate(() => document.getElementById('chat').replaceChildren());
  for (const item of cases) {
    if (item.path === 'store') { await page.evaluate(id => { fb.store(id, null, true); fb.row(id, 'An unsent a message', 'At 01:00, An: Deleted message'); }, item.id); continue; }
    item.next = nextId();
    await page.evaluate(([id, next]) => { fb.recall(id, next); fb.rows.splice(fb.rows.findIndex(r => r.messageId === id), 1); fb.db(next, null, {isUnsent: true}); fb.row(next, 'An unsent a message', 'At 01:00, An: Deleted message'); }, [item.id, item.next]);
  }
  await until(async () => await page.locator('[data-pff-restored]').count() >= cases.length, 'all matrix messages restored', 20000).catch(() => {});
  const shown = new Map(await page.locator('[data-message-id]').evaluateAll(rows => rows.map(row => [row.dataset.messageId, row.querySelector('[data-pff-restored]')?.textContent ?? null])));
  saved = await all();
  for (const item of cases) await check(`restored ${item.path}/${item.kind}`, () => {
    assert.ok(saved.get(canonical(item.id))?.removedAt, 'not marked as recalled');
    // A bubble that already reads the same as its notice is left alone.
    if (item.text !== 'An unsent a message') assert.equal(shown.get(item.next || item.id), item.text);
  });
  console.log(`matrix: ${cases.length} messages over ${Object.keys(PATHS).length} paths`);
}, options);

const EDGE = {
  async 'burst of 3000 events, none lost'({page, rpc}) {
    await page.evaluate(() => { const list = []; for (let i = 0; i < 3000; i++) list.push(fb.message('20002@msgr.' + (7800000000000000000n + BigInt(i)), 'burst ' + i)); for (let i = 0; i < 3000; i += 50) fb.events(list.slice(i, i + 50)); });
    await until(async () => (await rpc({type: 'status'})).stats.count >= 3000, 'burst saved', 40000);
  },
  async 'burst of 2500 in memory only, none lost'({page, rpc}) {
    await page.evaluate(() => { for (let i = 0; i < 2500; i++) fb.db('20002@msgr.' + (7810000000000000000n + BigInt(i)), 'mem ' + i); });
    await until(async () => (await rpc({type: 'status'})).stats.count >= 2500, 'memory saved', 40000);
  },
  async 'edited, then recalled: the last text comes back and the first is kept'({page, archived}) {
    const id = nextId(), next = nextId();
    await page.evaluate(id => fb.events([fb.message(id, 'bản đầu')]), id);
    await until(async () => (await archived(canonical(id)))?.text === 'bản đầu', 'first text');
    await page.evaluate(id => fb.events([{...fb.message(id, 'bản sửa'), tag: 'MsgUpdated'}]), id);
    await until(async () => (await archived(canonical(id)))?.text === 'bản sửa', 'edited text');
    await page.evaluate(([id, next]) => { fb.recall(id, next); fb.row(next, 'An unsent a message', 'At 01:00, An: Deleted message'); }, [id, next]);
    await until(() => page.locator('[data-pff-restored]').count(), 'restored');
    assert.equal(await page.locator('[data-pff-restored]').textContent(), 'bản sửa');
    assert.ok((await archived(canonical(id))).history.some(entry => entry.text === 'bản đầu'));
  },
  async 'edited in memory without an event'({page, archived}) {
    const id = nextId();
    await page.evaluate(id => fb.db(id, 'cũ'), id); await until(async () => (await archived(canonical(id)))?.text === 'cũ', 'old', 9000);
    await page.evaluate(id => fb.db(id, 'mới'), id); await until(async () => (await archived(canonical(id)))?.text === 'mới', 'new', 9000);
  },
  async 'sent and recalled in the same instant'({page, archived}) {
    const id = nextId(), next = nextId();
    await page.evaluate(([id, next]) => { fb.events([fb.message(id, 'nhanh tay')]); fb.recall(id, next); fb.row(next, 'An unsent a message', 'At 01:00, An: Deleted message'); }, [id, next]);
    await until(() => page.locator('[data-pff-restored]').count(), 'restored', 9000);
    assert.equal(await page.locator('[data-pff-restored]').textContent(), 'nhanh tay');
  },
  async 'only in memory when recalled: read at the last moment'({page}) {
    const id = nextId(), next = nextId();
    await page.evaluate(([id, next]) => { fb.db(id, 'phút chót'); fb.recall(id, next); fb.rows.length = 0; fb.row(next, 'An unsent a message', 'At 01:00, An: Deleted message'); }, [id, next]);
    await until(() => page.locator('[data-pff-restored]').count(), 'restored', 9000);
    assert.equal(await page.locator('[data-pff-restored]').textContent(), 'phút chót');
  },
  async 'group chat: recalled in memory without a procedure call'({page, archived}) {
    await page.evaluate(() => { fb.db('mid.$cAAgroup1', 'tin nhóm'); });
    await until(async () => (await archived('mid.$cAAgroup1'))?.text === 'tin nhóm', 'saved', 9000);
    await page.evaluate(() => fb.db('mid.$cAAgroup1', null, {isUnsent: true}));
    await until(async () => (await archived('mid.$cAAgroup1'))?.removedAt, 'recall noticed', 9000);
  },
  async 'temporary number becomes the final ID: one message'({page, state}) {
    await page.evaluate(() => { const row = fb.row('7820000000000000001', 'của tôi'); fb.db('7820000000000000001', 'của tôi'); setTimeout(() => { fb.rows.length = 0; fb.db('20002@msgr.7820000000000000001', 'của tôi'); row.dataset.messageId = '20002@msgr.7820000000000000001'; }, 700); });
    await sleep(4000);
    assert.deepEqual((await state()).map(row => row.id), ['msgr.7820000000000000001']);
  },
  async 'the same message from every path is one record'({page, state}) {
    const id = nextId();
    await page.evaluate(id => { fb.db(id, 'một'); fb.events([fb.message(id, 'một')]); fb.events([fb.message(id, 'một')]); fb.row(id, 'một'); }, id);
    await sleep(4000);
    const rows = await state(); assert.equal(rows.length, 1); assert.equal(rows[0].history.length, 0);
  },
  async 'not saved: notices, empty, unreadable, recalled, foreign IDs'({page, state}) {
    await page.evaluate(() => {
      fb.db('20002@msgr.7830000000000000001', 'An đã đổi tên nhóm', {isAdminMessage: true}); fb.db('20002@msgr.7830000000000000002', '   ');
      fb.db('20002@msgr.7830000000000000003', null); fb.db('20002@msgr.7830000000000000004', 'x', {text: 'V##BROKEN'}); fb.db('20002@msgr.7830000000000000005', 'đã thu hồi', {isUnsent: true});
      fb.db('E2EE_THREAD_DESCRIPTION', 'mô tả'); fb.db('20002@msgr.7830000000000000009', 'tin thường');
    });
    await sleep(5000);
    assert.deepEqual((await state()).map(row => row.text), ['tin thường']);
  },
  async 'one broken row does not stop the rest'({page, state}) {
    await page.evaluate(() => { fb.rows.push({messageId: 7, text: {}}, {messageId: null}, {}); fb.db('20002@msgr.7840000000000000001', 'vẫn lưu', {senderId: 'x', timestampMs: null}); });
    await until(async () => (await state()).some(row => row.text === 'vẫn lưu'), 'saved', 9000);
  },
  async 'Messenger memory unavailable for a while'({page, state}) {
    await page.evaluate(() => { fb.failReads = true; fb.db('20002@msgr.7850000000000000001', 'chờ lâu'); setTimeout(() => { fb.failReads = false; }, 5000); });
    await until(async () => (await state()).some(row => row.text === 'chờ lâu'), 'saved after recovery', 15000);
  },
  async 'drawn but unknown to Messenger memory: its own label is enough'({page, archived}) {
    const id = nextId();
    await page.evaluate(id => fb.row(id, 'chỉ có trên màn hình'), id);
    await until(async () => (await archived(canonical(id)))?.text === 'chỉ có trên màn hình', 'saved', 12000);
  },
  async 'a notice in an unknown language is not saved as a message'({page, state}) {
    await page.evaluate(id => fb.row(id, 'Повідомлення видалено', 'О 01:00, Ан: Видалене повідомлення'), nextId());
    await sleep(6500); assert.equal((await state()).length, 0);
  },
  async 'saving off keeps nothing; switching on picks up what is loaded'({page, rpc, state}) {
    await rpc({type: 'save', settings: {archive: false}}); await sleep(300);
    await page.evaluate(() => { fb.db('20002@msgr.7860000000000000001', 'lúc tắt'); fb.events([fb.message('20002@msgr.7860000000000000002', 'sự kiện lúc tắt')]); });
    await sleep(3500); assert.equal((await state()).length, 0);
    await rpc({type: 'save', settings: {archive: true}});
    await until(async () => (await state()).some(row => row.text === 'lúc tắt'), 'picked up', 9000);
  },
  async 'a cleared archive is not filled again with old messages'({page, rpc, state}) {
    await page.evaluate(() => fb.db('20002@msgr.7870000000000000001', 'đã xóa kho'));
    await until(async () => (await state()).length === 1, 'saved', 9000);
    await rpc({type: 'clear'}); await sleep(5500);
    assert.equal((await state()).length, 0);
    await page.evaluate(() => fb.db('20002@msgr.7870000000000000002', 'tin sau khi xóa'));
    await until(async () => (await state()).length === 1, 'new messages still saved', 9000);
  },
  async 'background tab still saves'({page, context, state}) {
    const front = await context.newPage(); await front.bringToFront();
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable: true, value: true}); document.dispatchEvent(new Event('visibilitychange')); fb.events([fb.message('20002@msgr.7880000000000000001', 'tab nền')]); fb.db('20002@msgr.7880000000000000002', 'tab nền, bộ nhớ'); });
    await until(async () => (await state()).length === 2, 'saved while hidden', 16000);
  },
  async 'page scripts see Messenger unchanged'({page}) {
    assert.equal(await page.evaluate(() => fb.events([fb.message('20002@msgr.7890000000000000001', 'x')])), 'fb');
    assert.equal(await page.evaluate(() => fb.store('mid.$cAAunchanged', 'x')), 'store');
  },
};
for (const [name, test] of Object.entries(EDGE)) {
  if (process.argv.length > 2 && !process.argv.slice(2).some(word => name.includes(word))) continue;
  await check(name, () => fixture('edge', async tools => { await until(() => tools.page.evaluate(() => window.fb && fb.reads > 0 && fb.hooked()), 'connected', 9000); await test(tools); }, options));
}
console.log(`${passed} passed, ${failures.length} failed`);
if (!failures.length) console.log('PASS every delivery path, text and edge case is saved and restored');
process.exitCode = failures.length ? 1 : 0;
