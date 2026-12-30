import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { Archive, isQuotaError } from "../../src/archive.js";
import { DEFAULTS, MiB } from "../../src/shared.js";

// fake-indexeddb has no storage limit. This stands in for a full disk: while
// `full` says so, a write throws the same error Chrome raises.
let full = null;
const realPut = IDBObjectStore.prototype.put;
IDBObjectStore.prototype.put = function (value, ...rest) {
  if (this.name === "messages" && full?.(value)) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  return realPut.call(this, value, ...rest);
};
const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...Array(4000).fill(1)]);
const create = () => new Archive(`quota-${crypto.randomUUID()}`);
const text = (id, extra = {}) => ({ account: "10001", thread: "20002", id, text: `tin ${id}`, token: "pff-1", ...extra });
const photo = id => text(id, { assets: [{ kind: "image", mime: "image/png", data: png }] });
const recall = id => ({ account: "10001", thread: "20002", id, removed: true, token: "pff-1" });
const hasFile = value => (value.assets || []).some(asset => !asset.seal && asset.blob?.size);

test("recognises Chrome's quota errors", () => {
  assert.ok(isQuotaError(new DOMException("x", "QuotaExceededError")));
  assert.ok(isQuotaError(Object.assign(new Error("Internal error: Quota exceeded"), { name: "UnknownError" })));
  assert.ok(!isQuotaError(new DOMException("x", "AbortError")));
});

test("a full disk never deletes recalled messages and keeps the text of the batch", async () => {
  const db = create(), now = Date.now();
  await db.ingest([photo("mid.old1"), photo("mid.old2"), text("mid.keep")], DEFAULTS, now - 5000);
  await db.ingest([text("mid.recalled")], DEFAULTS, now - 4000);
  await db.ingest([recall("mid.recalled")], DEFAULTS, now - 3000);
  try {
    full = value => !value.removedAt && hasFile(value); // only new files no longer fit
    const result = await db.ingestSafely([photo("mid.new"), recall("mid.keep")], DEFAULTS, now);
    assert.equal(result.restored.length, 1, "the recall in the same batch is still restored");
    assert.equal(result.restored[0].text, "tin mid.keep");
    assert.ok(result.quota, "the caller is told storage is full");
    const rows = (await db.list({ state: "all" }, now)).rows, byId = Object.fromEntries(rows.map(row => [row.id, row]));
    assert.ok(byId["mid.recalled"]?.removedAt, "an earlier recalled message survives");
    assert.equal(byId["mid.new"]?.text, "tin mid.new", "the new message is saved as text");
    assert.equal(byId["mid.new"].assets.length, 0);
    assert.ok(byId["mid.old1"] && byId["mid.old1"].assets.length === 0, "old ordinary messages lose files before they lose text");
    const stats = await db.stats();
    assert.ok(stats.quotaFull, "the warning is visible in the stats");
    assert.equal(stats.removed, 2);
    assert.equal(stats.count, rows.length, "counters match what is stored");
  } finally { full = null; }
});

test("when nothing fits, the batch is reported once and nothing is half-written", async () => {
  const db = create(), now = Date.now();
  await db.ingest([text("mid.a")], DEFAULTS, now - 1000);
  await db.ingest([recall("mid.a")], DEFAULTS, now - 500);
  const before = await db.stats();
  try {
    full = () => true;
    const result = await db.ingestSafely([text("mid.b"), photo("mid.c")], DEFAULTS, now);
    assert.deepEqual(result.restored, []);
    assert.equal(result.quota.skippedMessages, 2);
  } finally { full = null; }
  const after = await db.stats();
  assert.equal(after.count, before.count); assert.equal(after.bytes, before.bytes);
  assert.equal(after.removed, 1, "the recalled message is untouched");
  assert.equal(after.quotaFull.dropped, 2);
  // Space came back: the next write succeeds and the warning stays for a while, then clears.
  await db.ingestSafely([text("mid.d")], DEFAULTS, now + 1000);
  assert.ok((await db.stats()).quotaFull);
  await db.ingestSafely([text("mid.e")], DEFAULTS, now + 16 * 60000);
  assert.equal((await db.stats()).quotaFull, undefined);
  assert.equal((await db.stats()).count, 3);
});

test("other errors are not mistaken for a full disk", async () => {
  const db = create();
  try {
    full = null;
    const original = db.ingest;
    db.ingest = async () => { throw new DOMException("x", "DataError"); };
    await assert.rejects(() => db.ingestSafely([text("mid.x")], DEFAULTS), { name: "DataError" });
    db.ingest = original;
  } finally { full = null; }
});

test("quota cleanup scans past thousands of recalls and skips a recent empty scan", async () => {
  const db = create(), now = Date.now(), connection = await db.open();
  const tx = connection.transaction(["messages", "meta"], "readwrite"), store = tx.objectStore("messages"), meta = tx.objectStore("meta");
  const row = { account: "10001", thread: "20002", capturedAt: now - 1000, removedAt: now, bytes: 1000 };
  for (let i = 0; i < 5000; i++) store.put({ ...row, id: `mid.recalled.${i}` });
  meta.put({ count: 5000, removed: 5000, bytes: 5000000, removedBytes: 5000000 }, "stats");
  meta.put(1, "policyVersion");
  await new Promise(resolve => { tx.oncomplete = resolve; });
  await db.ingest([photo("mid.last")], DEFAULTS, now);
  let scans = 0;
  const open = IDBIndex.prototype.openCursor;
  IDBIndex.prototype.openCursor = function (...args) {
    if (this.name === "capturedOrder") scans++;
    return open.apply(this, args);
  };
  try {
    const freed = await db.freeSpace(MiB, now);
    assert.equal(freed.freedFiles, 1);
    assert.ok(freed.freedBytes > 0);
    assert.equal((await db.freeSpace(0, now, new Set(), MiB)).freedMessages, 1);
    assert.equal((await db.stats()).removed, 5000);
    await db.freeSpace(MiB, now);
    const previous = scans;
    await db.freeSpace(MiB, now + 1);
    assert.equal(scans, previous);
  } finally { IDBIndex.prototype.openCursor = open; }
});

test("an aborted quota cleanup reports only committed bytes and files", async () => {
  const db = create();
  await db.ingest([photo("mid.photo")], DEFAULTS);
  const before = await db.stats();
  const update = IDBCursor.prototype.update;
  IDBCursor.prototype.update = function (...args) {
    const req = update.apply(this, args), tx = this.source.objectStore.transaction;
    req.addEventListener("success", () => {
      tx.abort();
      tx.error = new DOMException("Synthetic disk-full abort", "QuotaExceededError");
    });
    return req;
  };
  try {
    assert.deepEqual(await db.freeSpace(MiB), { freedBytes: 0, freedMessages: 0, freedFiles: 0 });
    assert.equal((await db.stats()).bytes, before.bytes);
    assert.equal((await db.list({ state: "all" })).rows[0].assets.length, 1);
  } finally { IDBCursor.prototype.update = update; }
});

test("an oversized capture keeps the text and leaves room for later small messages", async () => {
  const db = create(), settings = { ...DEFAULTS, maxBytes: 2 * MiB, cleanupRemoved: false };
  const large = size => { const data = new Uint8Array(size); data.set(png); return [{ kind: "image", data }]; };
  for (let i = 0; i < 5; i++) {
    const id = `mid.protected.${i}`;
    await db.ingest([text(id, { assets: large(400000) }), recall(id)], settings);
  }
  const before = await db.stats();
  assert.equal(before.removed, 5);
  await db.ingest([text("mid.large", { assets: large(200000) }), text("mid.file-only", { text: "", assets: large(200000) })], settings);
  await db.ingest([text("mid.small")], settings);
  const rows = (await db.list({ state: "all" })).rows;
  assert.equal(rows.find(row => row.id === "mid.large")?.text, "tin mid.large");
  assert.deepEqual(rows.find(row => row.id === "mid.large").assets, []);
  assert.ok(rows.some(row => row.id === "mid.small"));
  assert.ok(!rows.some(row => row.id === "mid.file-only"));
  assert.equal((await db.stats()).capacityBlocked, false);
});
