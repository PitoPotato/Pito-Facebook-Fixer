# Research: better recovery of recalled Messenger messages

Reviewed on 3 November 2026 against extension 0.2.0 (commit `e1873b2`). The data-layer capture proposed here shipped in 0.4.0; see the [changelog](../CHANGELOG.md) and [roadmap](roadmap.md).

## Conclusion

There is a basis for significantly improving **when and how much data is captured**, but no evidence that today's Messenger always resends the original content together with the recall flag. The independent archive should not be replaced by simply clearing `isUnsent`.

If the original data is still in the local model or cache, it can be shown again or backed up. If the device only receives a recall command or tombstone and no readable original remains, flipping a flag recreates nothing. A message that has reached the device must be distinguished from one that has been drawn as a chat row.

This is research into documentation and source code, **not a new test on production Facebook**. No personal Facebook profile or account was accessed. A hypothesis from the user about how Zalo works was not verified here.

## Evidence

1. **Meta, Messenger End-to-End Encryption Overview**, page 16, Sender Side Backfill: `remove for me` and `unsend` are control messages that do not contain the message content. This refutes the assumption that *the encrypted recall itself* carries the original. It does not prove every local cache or copy is gone.
   - https://engineering.fb.com/wp-content/uploads/2023/12/MessengerEnd-to-EndEncryptionOverview_12-6-2023.pdf

2. **mautrix/meta bridge source**, commit `62098b768bb36463f39e717bbd0768b54fa0306b` (2 November 2026 UTC): records have `Text`, `IsUnsent` and `UnsentTimestampMs`; the `handleDeleteThenInsertMessage` handler treats `IsUnsent` records as deletions by ID. The fields coexisting does not prove `Text` still holds the original after a recall. This is a third-party reverse-engineered implementation, not a Meta API contract or evidence about every encrypted path in the browser.
   - https://github.com/mautrix/meta/blob/62098b768bb36463f39e717bbd0768b54fa0306b/pkg/messagix/table/messages.go
   - https://github.com/mautrix/meta/blob/62098b768bb36463f39e717bbd0768b54fa0306b/pkg/connector/handlemeta.go

3. **Facebook handler samples saved by TextsHQ**, commit `ae9c68e380becd06b58081c9e39abf353bc36fc7` (last pushed in 2024): `LSDeleteThenInsertMessage` rewrites `text` from the new arguments along with `isUnsent`; `LSDeleteMessage` deletes the record. Historical samples show the change can affect data, not just the UI. Module names, table indexes and arguments must not be assumed stable for Facebook in 2026.
   - https://github.com/TextsHQ/platform-meta/blob/ae9c68e380becd06b58081c9e39abf353bc36fc7/docs/handlers/LSDeleteThenInsertMessage.js
   - https://github.com/TextsHQ/platform-meta/blob/ae9c68e380becd06b58081c9e39abf353bc36fc7/docs/handlers/LSDeleteMessage.js

4. **Meta on E2EE and Labyrinth**: content is decrypted on the device; encrypted history can be fetched on demand. Labyrinth 1.1 (May 2026) improves backups when a device is absent. None of this publishes an API for recovering recalled content or promises tombstones keep the original.
   - https://engineering.fb.com/2023/12/06/security/building-end-to-end-security-for-messenger/
   - https://engineering.fb.com/2026/05/11/security/labyrinth-1-1-end-to-end-encrypted-e2ee-backups-more-reliable/
   - https://engineering.fb.com/wp-content/uploads/2026/05/Minos-Updates-2026-Encrypted-Backups-White-Paper.pdf

5. **Media**, same E2EE overview, page 17: photos and audio are encrypted separately; the message carries a key and a pointer to the blob. A URL, flag or metadata is therefore not a recoverable file, and a key alone doesn't guarantee the blob is still downloadable. Keeping decrypted binaries in our own archive remains the more reliable option for received files.

## Weaknesses in 0.2.0

- `src/adapter.js` starts from the DOM (`ROW_SELECTOR`, `MutationObserver`) and only then reads that row's React props, so it still depends on the row having been drawn.
- `process()` runs 120 ms later, so a row may appear and be replaced or removed before it is read. A risk inferred from the code, not a reproduced bug.
- `describeRow()` recognises `isUnsent` / `is_unsent` / `isUnsentMessage`, but once `removed` the observation carries no original `text` and no media. If the real model still holds a reliable original payload when the flag is set, the current path may miss it. The original payload must be told apart from tombstone text, quotes and text the extension has just restored.
- Pairing rows after a recall has to handle ID changes and reused DOM. A data event carrying the original ID could reduce reliance on that pairing, if that path is reachable.
- `src/archive.js` already has an independent store, account separation, limits, cleanup and aliases, and should be reused by any new capture source.

## Options compared

| Option | Expected benefit | Limits |
|---|---|---|
| Only flip `isUnsent` | Light; may show the message again if the model still has the data | Cannot rebuild deleted text or binaries; not guaranteed after reload |
| Back up the payload left in the model/cache when a tombstone appears | May rescue some messages the DOM source missed | Depends on the data actually remaining and on verifying ID and account |
| Receive data events after decryption, before rendering | Can capture undrawn messages and original IDs; less DOM dependence | Must find the current encrypted path; modules/workers may differ between accounts |
| Back up before store overwrite/delete operations | Can keep data right before it leaves the cache | Schema-dependent; a generic IndexedDB hook easily misses workers and adds overhead |
| Read WebSocket/fetch directly | Useful for some unencrypted paths | With E2EE it may only see ciphertext; insufficient without decryption |

These are technical assessments, not success rates measured on real Facebook.

## Proposed architecture

Prefer a **read-only** data adapter that uses payloads after Messenger has decrypted and normalised them. Store by account + message ID in the existing bounded archive, updating a record only when its content changes. All sources share a bounded queue with commit acknowledgement; no extra unbounded history or RAM cache.

On a recall, mark the saved record by its original ID and show it through the existing layer. Keep the DOM/React adapter as a fallback and as the place where UI attaches. Media keeps storing real binaries when they can be downloaded, with preloading under the same budget. A path to rescue payloads left in the cache may be added, but only for verified content, never guessed from position, name or matching text.

Prefer backing up before a mutation over blocking Facebook's mutation: blocking deletes or overwrites can desync the store and UI, affect other messages in the same transaction, and doesn't survive reloading from the server. Don't modify Facebook's database or drop control packets wholesale as the main approach.

Hook points must be found by a separate experiment; no specific module or store has been confirmed to work for today's encrypted web path. A wrapper on `WebSocket`, `crypto.subtle` or `IDBObjectStore.put` does not by itself guarantee seeing every decryption path, especially with workers or WASM.

## Experiments needed before choosing

Only with a separate profile and test accounts. An observation counter going up is not a success criterion.

| Case | What to compare |
|---|---|
| Message seen, then recalled | What the payload/data store holds before and after; is flipping the flag enough |
| Message arrives while the chat isn't open | Is there a plaintext/ID event before rendering; does the archive commit |
| Message arrives outside the rendered area | Data source vs DOM adapter |
| Very fast recall, many single or identical messages | No events lost before commit; right ID and content |
| Device offline while sent and recalled | Once online: original payload, control message or only a tombstone; assume nothing |
| Photos, albums, unplayed voice | Metadata vs binary; hash and decode/play after the recall |
| Reload and browser restart | Restored from the independent archive; same account and ID |
| Full archive, protected messages, account switch | Limits held, protected copies kept, no mixing of data |

A flag-flip experiment only counts when done on a copy of the model or in a QA environment with before/after content recorded; one run on one account is not a conclusion about all of Messenger.

Criteria for moving to a new adapter: messages caught before rendering on a real test account; IDs stable across recalls; durable commits; media readable again; Messenger's flow unchanged; missed messages, commit latency, RAM/CPU and storage measured against 0.2.0. No promise can be made for messages whose original never reached the device, a cache or an accessible store.
