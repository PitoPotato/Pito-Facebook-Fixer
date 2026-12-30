import {readPageMedia} from '../../src/media-dom.js';
import {MAX_ASSET_BYTES} from '../../src/media.js';
import assert from 'node:assert/strict';
import test from 'node:test';

for (const length of [undefined, '1']) {
  test(`page media cancels at the byte limit with length ${length}`, async () => {
    let sent = 0, cancelled = false;
    const body = new ReadableStream({
      pull(controller) {
        if (sent === 24) return controller.close();
        sent++;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel() { cancelled = true; }
    });
    const headers = length ? {'content-length': length} : {};
    await assert.rejects(readPageMedia(new Response(body, {headers}), 'voice'), /errMediaLarge/);
    assert.equal(cancelled, true);
    assert.ok(sent <= MAX_ASSET_BYTES / (1024 * 1024) + 2);
  });
}

test('page media accepts valid content exactly at the limit', async () => {
  const bytes = new Uint8Array(MAX_ASSET_BYTES);
  bytes.set(new TextEncoder().encode('RIFF0000WAVE'));
  const blob = await readPageMedia(new Response(bytes), 'voice');
  assert.equal(blob.size, MAX_ASSET_BYTES);
  assert.equal(blob.type, 'audio/wav');
});
