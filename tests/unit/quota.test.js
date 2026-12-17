import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { Archive, isQuotaError } from "../../src/archive.js";
import { DEFAULTS } from "../../src/shared.js";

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
