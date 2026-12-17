# Roadmap

Open work, experiments and decisions for capturing and keeping messages. Last reviewed for 0.4.0 (November 2026); later releases are in the [changelog](../CHANGELOG.md). Evidence lives in [test-results.md](test-results.md); background research in [message-recovery-research.md](message-recovery-research.md).

Rules for every item: follow [testing.md](testing.md). Never use the main Facebook account, only a separate profile and test accounts. A passing fixture is not a passing production test, and an observation counter is not proof that something was saved.

Status tags: **[Done]** passes automated tests; **[Real Facebook]** also tried on a test account; **[Partial]** something is missing, as noted. Confidence tags: **[Code]** confirmed by reading the code, not yet measured; **[Hypothesis]** untested, needs an experiment first.

## Open

### Data-layer capture (started in 0.4.0)

`src/bridge.js` reads `MAWBridgeUIEventHandler.handleEvents` (encrypted chats) and the `LSInsertMessage` / `LSUpsertMessage` / `LSDeleteThenInsertMessage` procedures (group and regular chats), rescues the original row from Messenger's memory before it is deleted, and takes `senderId`, `timestampMs` and edit history. **[Real Facebook]** for encrypted chats and group recalls.

Answers found: messages are caught before they are drawn; this works for chats that are not open (text only); encrypted chats change the ID on recall (a new "Revoked" message in the same batch) while regular chats keep it; the two kinds of chat take different paths.

Still to do:
- [ ] Group edits (`LSEditMessage`).
- [ ] Photos in chats that are not open.
- [ ] Measure RAM/CPU on real Facebook.
- [ ] The remaining cases of the test matrix below.

### Media

- [ ] **Wrap `URL.createObjectURL` to keep decoded Blobs.** Tried: it only sees outgoing photos, not received ones. Not pursued.
- [x] **Store `media_key` and a blob pointer instead of the file.** Not feasible from the page: the keys live inside Facebook's encrypted store.

### Coverage

- [ ] Option to keep one Messenger tab from being discarded (`autoDiscardable: false`); with no tab open nothing can be captured. A prototype exists on branch `exp/2.3a-keep-tab`, not merged.
- [x] Hook `Notification` and the chat-list preview text. No data: the page shows no notifications. If revisited, such entries have no ID and must **only appear on the archive page with a low-confidence label, never inside bubbles**.
- [ ] The 120 ms scan delay may let a row be replaced before it is read. May be moot with the data-layer source. [Hypothesis]

### Disappearing and view-once messages

- [ ] Detect disappearing messages from model fields (`EphemeralSettingsUpdatedForUI` and `MsgsStartCountdown` exist), never from an element vanishing while scrolling. The moment of expiry has not been observed yet.
- [ ] Save and show them on the archive page as "disappeared". Option **off by default**.
- [ ] Check whether the row disappears completely or leaves a tombstone. Needs a second test account. [Hypothesis]
- **View-once:** current decision is **no "unlocking" and no automatic opening**. If ever done, only save what the user opens themselves, off by default.

### Testing gaps

- [ ] Two-account send/receive tests on real Facebook. Needs a second test account signed in by the user.
- [ ] Typing focus with a real Vietnamese IME.
- [ ] Recall patterns beyond EN/VI (ES/FR/DE/IT/PT/ID) checked against Facebook in those languages.
- [ ] Recalled photos received from another account, real phone albums and chat popups (0.3.1 fix).
- [ ] Story "seen" blocking remains disabled and marked In development.

### Legal

- [ ] Before any public release, check against Vietnam's Law 91/2025/QH15 and Decree 330/2026/NĐ-CP. Keep data local and unsynced.

### Test matrix for new capture sources

From [message-recovery-research.md](message-recovery-research.md): seen then recalled; chat not open; outside the rendered area; very fast recall; offline; photos, albums, unplayed voice; reload; full archive; account switch. Plus: edited then recalled; disappearing message expiring.

## Considered and rejected

- `TextDecoder.decode`: would need stack guessing, random IDs and costs performance.
- Matching messages by timestamp or surrounding text: breaks the project's no-guessing rule.
- Only flipping the `isUnsent` flag: the encrypted recall message carries no content (Meta E2EE whitepaper, p. 16).
- Blocking Facebook's delete commands: leaves the store and UI out of sync.
- Recovering from "Download your information" or Labyrinth backups: no evidence they keep recalled messages.
- An always-on companion device like mautrix: later, if ever; it must hold a login session and risks account locks.

## Done

### Archive and data safety (0.3.0)

- [x] Ordinary messages are removed before recalled ones when the archive is full. **[Done]**
- [x] Retention for recalled messages counts from the recall; older records are recalculated on the next cleanup. **[Done]**
- [x] Failed batches are retried 3 times (5/20/60 s) within 128 messages and 64 MiB; a recall during the wait queues behind the original; after that the row is re-read when it changes or scrolls. **[Done]**
- [x] Encrypted `.pffbak` export/import, checked end to end before import, never overwriting or evicting; `persist()` and real usage shown. **[Done]**
- [x] Up to 5 earlier edits kept. **[Real Facebook]**
- [x] Sender name and reply quote saved; sender ID and send time came with the data-layer source in 0.4.0. **[Partial → Done in 0.4.0]**
- [x] Archive page filter *Recalled / Not recalled / All*; *Disappeared* locked as In development. **[Done]**
- [x] Worker-side search across the whole archive, including old edits and names, up to 4,000 messages per step (400 while locked). **[Done]**
- [x] Stickers, GIFs, direct-link files (`.fbsbx.com`) and optional video (1–64 MiB). **[Done]**, not yet on real Facebook.
- [x] Optional password lock (RSA-OAEP + AES-GCM, private key only in session storage). **[Real Facebook]**
- [x] Error messages use stable codes translated at display time, with a test blocking hard-coded Vietnamese errors. **[Done]**
- [x] Unused `normalized` variable in `detectedMime` removed. **[Done]**

Schema raised to 5 (indexes only), keeping old data; upgrading an archive written by the real 0.2.0 was tested.

### Recalled photos (0.3.1)

- [x] A recalled photo showed only the alt text "Recalled photo — saved on this device". Causes reproduced: one transient read error was never retried, redraws restarted reading from scratch, and reads queued behind writes. Fixed with per-chunk retries, one shared read for every place a file is shown, and reads that bypass the write queue; added the in-bubble grid and the zoom/switch viewer. **[Done]**, not yet on real Facebook.

### Performance (0.3.0)

Measured with `tests/perf/capture.mjs` on fixtures; numbers in [test-results.md](test-results.md).

- [x] Skip rows that were already processed before parsing them. Scrolling a 600-message chat: 682–943 ms → 83–262 ms. **[Done]**
- [x] Scan after 120 ms of quiet, at most every 400 ms, instead of on every scroll event. **[Done]**
- [x] Narrower `MutationObserver`: structure still watched page-wide (so popups aren't missed), text and images only inside up to 64 chat areas; the isolated world only watches rows showing a saved copy. The two observers can't be merged because they live in different worlds. **[Done]**
- [x] `textContent` instead of `innerText`. **[Done]**
- [x] No re-download of saved photos: 48 → 0 after 2 reloads. **[Done]**
- [x] Blobs passed between worlds and to the worker in 1 MiB chunks instead of whole-file base64. Worker peak 222–224 → 26–27 MiB. **[Done]**
- [x] Cleanup only rewrites changed records: ~21,000 messages, 12.0–15.4 s → 0.9–1.2 s. **[Done]**
- [x] Cleanup in transactions of 256 so new writes aren't blocked: wait 11.1 s → 0.18 s. **[Done]**
- [x] Real disk usage via `navigator.storage.estimate()` shown next to the logical size. **[Done]**
- [x] Separate limits for video and files (video 1–64 MiB, default 32; files 8 MiB). **[Done]**

### Live QA (0.3.0)

- [x] Replaced the missing 0.2.0 production run with a 0.3.0 run on a test account: 8 send/save/recall/show cycles over 3 sessions, edits, password lock and reload, with step-by-step evidence in `test-results/live-qa-0.3.0/report-session3.json`.

## Sources

- [Meta: Messenger End-to-End Encryption Overview](https://engineering.fb.com/wp-content/uploads/2023/12/MessengerEnd-to-EndEncryptionOverview_12-6-2023.pdf)
- [mautrix/meta: messages.go](https://github.com/mautrix/meta/blob/main/pkg/messagix/table/messages.go)
- [whatsmeow: WAArmadilloApplication.proto](https://github.com/tulir/whatsmeow/blob/main/proto/waArmadilloApplication/WAArmadilloApplication.proto)
- [binhake/fb-unsend-viewer](https://github.com/binhake/fb-unsend-viewer) (non-commercial licence: ideas only, no code copied)
- [Chatpane issue #370](https://github.com/kristofferR/Chatpane/issues/370)
