# Test results

Evidence for each release, newest first. "Synthetic" means fixtures in a separate Chromium profile with HTTP blocked; "real Facebook" means a dedicated test account in a separate profile, following [testing.md](testing.md). Test file names below use the current layout (`tests/unit/`, `tests/browser/`, `tests/perf/`); reports and screenshots are under `test-results/`, which is not in git.

## 0.9.0: no more missed messages, a new look

30 December 2026. Synthetic and **real Facebook** (two test accounts, marked test messages only).

- `npm test`: **147/147 passed**. All 21 browser suites passed, including `capture-matrix.mjs` (**218 checks**: 25 kinds of text over 4 delivery paths, saved and restored, plus 18 edge cases) and `open-tab.mjs`.
- Real Facebook, comparing Messenger's loaded messages with the archive: before, 5 of 20 texts in the test chat were not saved because Messenger had loaded but not drawn them; now none are missing after opening and scrolling both test chats.
- Real Facebook after the redesign: two messages from the second account were saved with the popup still unread, and the one its sender recalled was restored in place.
- Update from 0.8.1 in the same folder with **Reload**, synthetic: saved and recalled messages, label, folder, language, theme and retention were kept, the old default limits were raised, and new messages were saved.
- Cost, synthetic (`tests/perf/labels.mjs`, page changing without pause for 3 s): main thread 777 ms on the feed and 800 ms on the chat list, against 772 ms and 834 ms for 0.8.1, and 596 ms and 677 ms without the extension. That is about the same as 0.8.1, not faster.
- Real Facebook, chat with oneself: messages with text and with a link were saved, unsent, restored in place and restored again after a reload; nothing dropped, 0 page errors.
- Real Facebook, message from a second account while the feed was open: the popup opened by itself, stayed unread and did not take the caret; the unread bar was placed inside the popup; a message the sender recalled was restored.
- This run caught a bug the fixtures had hidden: clicking such a popup did not mark it as read, because Facebook's production pages expose no React keys on their elements and send the focus update with a `SetBroadcast`. Fixed, added to `popup.mjs` and checked again on real Facebook: the click marks the chat as read. Replying and opening the chat from the list also work.
- Not tried on real Facebook this time: photos, videos, voice messages, group chats, messenger.com, labels with many chats, Edge, and a browser session of many hours.

## 0.8.1: twelve interface languages

20 December 2026. Synthetic only.

- `npm test`: **121/121 passed**. New: every added language has exactly the English keys and the same `{placeholders}`; settings keep only listed language codes; an unregistered language falls back to English. `npm run build`: passed.
- `test:i18n`: the language menu lists 12 languages; English and Vietnamese pass the full check on every page, theme and width as before; then Japanese is chosen from the menu and Spanish, Portuguese, French, German, Indonesian, Thai, Chinese, Korean and Russian are applied in turn, each filling the overview text with no horizontal overflow (screenshots in `test-results/i18n-brand/overview-*.png`).
- `test:unread`: all checks true, plus the line switching to German ("Neue Nachrichten") and back to English when the setting changes. This run caught a bug before release: the jump bar lost its number when its text came from the catalog; fixed.
- Passed: `integration`, `focus`, `popup-guard`, `labels`, `settings`, `storage`, `recall`, `media`, `bridge`, `features`, `adapter`, `viewer`.
- The new translations were checked for completeness and placeholders, not by native speakers.

## 0.8.0: unread line, popups stay unread, keep tabs loaded

20 December 2026. Synthetic only. **Not yet tried on real Facebook** (an auto-opened popup and real unread messages need a second account).

- `npm test`: **119/119 passed**. `npm run build`: passed.
- `test:unread` (new): all 15 checks true, 0 page errors: the line sits at the first unread message; own messages and notices are skipped; the read position is taken from before Messenger moves it on open; the jump bar is inside the chat and hides with it; theme background; new messages while the chat is open do not add a line; survives re-render; read or reopened chats have no line; replying clears it; the switch removes it.
- `test:popup-guard` (new) **4/4**: a popup arriving after a click elsewhere, or beside an open chat, is not focused; typing elsewhere does not let a popup in; opening a chat from the list and Tab into a popup work as before; switch off restores Facebook's behaviour.
- Passed: `integration`, `focus`, `labels`, `settings` 4, `storage`, `recall`, `media` 4, `bridge`, `features` 4, `i18n`, `adapter` 4, `viewer` 4.
- Keep tabs loaded: checked manually in the QA browser when the option was built (discarding turned off, kept across navigation, restored when switched off); no automated suite.

## 0.7.1: typing focus, archive when storage is full

17 December 2026. Synthetic only. **Not yet tried on real Facebook** (a real popup needs another account to send a message).

- `npm test`: **119/119 passed**. New: `quota.test.js`, 4 cases simulating a full disk with Chrome's `QuotaExceededError` (recalled messages are never deleted, a recall in the same batch is still restored, photos are dropped before text, a batch that doesn't fit is not half-written, the warning clears after 15 minutes); `media.test.js` adds a large video/photo that must not push older messages out. `npm run build`: passed.
- `test:focus` (new) **5/5**: a fake chat popup takes the caret by focusing its composer, its window frame or header button, setting the selection, or calling `blur()`, while the editor re-renders text on every key. The caret stays mid-sentence. Held right after a click with no typing and through 5 idle minutes; comment and search (textarea) fields keep their caret; clicking another chat moves the hold there; Tab, another button or turning the switch off releases it. 0.7.0 fails at "focus the window frame".
- Passed: `integration` 18, `labels` 9, `settings` 4, `storage`, `recall`, `media` 4, `bridge`, `features` 6.
- Capture's DOM observer did not change; `perf/capture` could not finish within this environment's time limit.

## 0.7.0: unloaded chats, labels in backups, performance

17 December 2026. Synthetic only. **Not yet tried on real Facebook.**

- `npm test`: **114/114 passed** (new: merging labels from a backup, remembering chat names, labels in the last frame of `.pffbak`, backups without labels). `npm run build`: passed.
- `test:labels` **9/9**, including: folders count and list unloaded chats by name and open them on click; the label filter lists unloaded chats; chat-list rows are not read as messages (the `missingMessageId` counter on the fixture: 9 on 0.6.0, 1 on 0.7.0, exactly the one real message row without an ID).
- Passed: `integration` 18, `adapter` 4, `bridge`, `recall`, `media` 4, `viewer` 4, `features` 6, `storage`, `settings` 4, `i18n`.
- `popup-action` cannot run in this environment (needs a real display); the same was true for 0.6.0.

**Performance** (`npm run perf:labels`, 3 s of a constantly changing page, median): messages page with 80 chats, 3 labels, 1 open folder, feed changing at the same time. Extra script time compared with no extension: 0.6.0 114–147 ms, 0.7.0 62–78 ms (two runs). CPU profile: labels functions dropped from about 20 ms to about 7 ms per 3 s; the rest is mostly capture's DOM observer (`handle`, about 25 ms). On the feed without chats open: no significant difference. Total main-thread time varied too much between runs to conclude anything.

## 0.4.2: original saved but recall not shown

15 November 2026. Source build `0.4.2-archive-v1`.

**Diagnosis.** The user's screenshot showed "Bạn đã xóa một tin nhắn" and a time tooltip; that alone could not prove the original had been captured (the tooltip may be Facebook's). Reading the code found a definite bug in `describeRow` (`src/adapter.js`): text taken from the row's `aria-label` counted as content from a known source, so a recall notice in the label prevented the `removed` branch.

**Reproduced before the fix.** `tests/browser/recall.mjs` against the 0.4.1 build (real extension and IndexedDB, fixture HTTP, separate profile, data-layer source off). Each case waits until the original is readable from the archive before turning the DOM into a recall notice. All 6 cases failed (3 EN/VI phrases × kept or replaced ID): no `removedAt`, nothing restored, `tombstonesObserved=0`. With a kept ID the archive's current version became the notice; with a replaced ID the original stayed but was never paired. Report: `test-results/recall-browser/before-fix.json`.

**Fix.** Only the message model or a known content field outranks the recall patterns. Interface labels are still used to pick content and identity but no longer prove a message is ordinary. Bridge, archive and renderer unchanged; DOM observation unchanged (`childList`, `characterData`, `subtree`, checked against [MDN MutationObserver.observe](https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver/observe)).

**After the fix:**
- `npm test` **99/99**; build passed.
- `recall`: **6/6** on both available Chromium builds. Originals kept, `removedAt` set, shown in the bubble. Two ordinary messages that really contain the notice stay ordinary. A never-captured case keeps the notice with `visible.unmatched=1`; six captured cases give `visible.restored=6`, `visible.waitingForDom=0`.
- `bridge`, `integration`, `adapter`, `bulk`, `media` and `viewer`: passed.
- `git diff --check` passed. The full `npm run verify` was not re-run; the new suite was added to it.

**Limits.** Before/after evidence of a bug in the extension's pipeline, not proof that it was the only cause in the user's real conversation. Records already misread by 0.4.1 are not rewritten; the original may still be in the edit history. A message that was never saved cannot be restored from a recall notice alone.

## 0.4.1: unread marks in chat popups

14 November 2026. Source build `0.4.1-archive-v1`.

**Finding.** With `antiReload=true` on the feed, `installReloadGuard` blocked every `visibilitychange`/`webkitvisibilitychange` listener on document/window and `focus`/`blur` on window, and pretended the document was always visible. Chat popups and the Messenger list live in that page. Read-request filtering had already been removed: fetch/XHR and WebSocket passed, and account read-receipt settings were never touched.

**Reproduced.** Real extension, fresh profile, fixture HTTP. The popup model's focus callback marks messages read while the page is visible. On 0.4.0 the new assertion in `integration.mjs` failed with `visibility: 0, reads: 0, unread: true` instead of `1, 1, false`. This proves the extension blocked the callback; it is not a copy of Facebook's internal logic.

**Fix.** The page's visibility API and listeners are left alone; the guard only observes events and cancels suitable automatic navigations ([HTML Standard: page visibility](https://html.spec.whatwg.org/multipage/interaction.html#page-visibility)).

**After the fix:** `npm run check` passed (99/99 unit tests, build, all of `integration.mjs`); `integration.mjs` also passed on Chrome for Testing 156; `test:bridge` passed.

**Limits.** Not yet compared on real Facebook for the reported problem; not proven to be the only cause.

## 0.4.0: reading messages from Messenger's data

11–12 November 2026. Source build `0.4.0-archive-v1`.

**Automated.** `npm run verify` passed: 99/99 unit tests and 17/17 build and browser items (new `bridge.mjs`): saving before drawing, sender and send time, recall → "unsent" bubble, two recalls in one batch, rescue before deletion, edits, "remove for me" not treated as a recall, group chats through store procedures, unreadable procedures skipped, a batch through two wrappers counted once, the switch, and Messenger receiving the same arguments, `this` and return value.

**Real Facebook.** Separate QA profile (test account "Pito Mon") on the branch build; messages sent from two other test accounts. Only `PFF-QA-…` messages.

| Case | Result |
|---|---|
| Text received on the home page, chat not open, then recalled | Pass: text, sender, send time, recall time |
| Three messages in a row, recalled after 9–14 s, chat not open | Pass, all three |
| Message request from a stranger, chat not open | Pass |
| 8 messages in a burst, chat not open | Pass, all 8 |
| Message edited while the chat is closed | Pass, previous version kept |
| Text and photo received with the chat open, then recalled | Pass, shown in place |
| Self chat: fast recall (~12 s), normal recall, edit then recall, reload then recall, reply then recall | Pass |
| Self chat: one photo and a two-photo album recalled | Pass, with sender and send time |
| Final build connects both data paths on real Facebook | Pass, 0 unreadable procedures |
| **Group chat** (unencrypted, 12 November): 5 received, 3 recalled for everyone | Pass: all 5 have sender and send time from the data source; the 3 recalls shown in the right bubbles, the 2 controls unchanged |
| Errors from the new source across all runs | 0 |

Performance (Node only, not on Facebook): under 1 µs per ordinary event batch, about 4 µs per message.

**Not passed or not tried**
- Group chats with **no chat window open**: could not be isolated, because on the home page Facebook pops up a small chat for incoming group messages so the on-screen reader also sees them. Evidence that the data source captured them itself: its counters rose per message and per recall, and the copies carry sender and send time, which the on-screen reader doesn't have.
- Group edits (`LSEditMessage` is not read yet).
- Photos in unopened chats: not saved. Received photos were not created through `URL.createObjectURL` during the test.
- "Remove for me" from another account: automated test only.
- Offline then online, account switching, full archive, disappearing messages expiring (24-hour timer): not tried.
- RAM/CPU against 0.2.0 on real Facebook: not measured.

**Failed experiments (no code shipped):** storing media decryption keys instead of files (the keys live only in Facebook's encrypted store); capturing through page notifications (the page shows none, it only changes the tab title).

**Process deviation, recorded for transparency.** At the user's direct request, a test account ("Potatoo Pito") was operated in the user's personal Chrome to send messages, contrary to the "no personal Chrome" rule. Only one Messenger tab to the chat with the test account was opened, no PIN was created, and the tab was closed afterwards. The user also sent one real photo during a test; it stays in the local QA profile under `test-results` and is not in git.

Also fixed: `vault.test.js` failed about 1 in 12 runs because it searched for the three letters "PNG" in 600 KB of ciphertext; it now checks the full 8-byte PNG signature.

## 0.3.1: recalled photos in place, zoom and switching

11 November 2026. Source build `0.3.1-archive-v1`. Synthetic only. **Not tried on real Facebook.**

**Reproduced on 0.3.0.** A 3-photo PNG album (about 1.9 MB each) received from "Pito", then recalled:

| Case | 0.3.0 | Fixed |
|---|---|---|
| No errors | Photos load | 3/3 load |
| Worker returns `errBusy` once | Only the alt text *"Recalled photo — saved on this device"*, no retry | 3/3 |
| Bubble redrawn every 150 ms | Only alt text, never finishes | 3/3 |

**Automated.** `npm run verify` on the fix: **99/99 unit tests** (1 new) and **16/16 build and browser items** (new `viewer.mjs`). After 5 small self-review changes, rebuilt and re-ran unit tests, `viewer`, `media`, `storage` and `features`: all passed.

| Check | Result |
|---|---|
| 7-photo 1600×1200 JPEG album (360–420 KB) and 1 portrait photo; worker returns `errBusy` twice; bubble redrawn 10 times while loading | All 6 tiles and "+1" load; portrait keeps its ratio; 18 archive reads (2 failed) for the 6 grid photos and the portrait, no restart from the first chunk |
| Clicking a photo | Opens the viewer; the click doesn't reach the message row |
| Switching: buttons, ← →, Home/End, thumbnail strip, swipe, 60 rapid key presses | Correct SHA-256 for every photo; keys still work when end buttons are disabled |
| Zoom: button, wheel at cursor, click, `+` `-` `0`; drag while zoomed | Pass; dragging while zoomed doesn't switch; switching resets to fit |
| Download | `pitofacebookfixer-photo-6.jpg`, byte-identical |
| EN → VI with the viewer open | Button labels, hints and tile labels update |
| Esc / dark area / single photo | Closes; focus returns to the tile; single photo has no switch buttons |
| Extension *Archive* page | Same 6+1 grid; viewer opens and closes |
| Turning capture off with the viewer open | Viewer closes; all photo URLs revoked; turning it on shows them again |
| Worker: 26 chunk reads while 3 captures hold the queue waiting for the CDN | Returned within 2 s, complete. Fails on 0.3.0's `background.js` |
| No unhandled JavaScript errors | Pass |

Not tested: real Facebook; messages from another account; real phone photos; chat popups on Facebook pages.

## 0.3.0: safer archive, backups, password lock and performance

10 November 2026 (Vietnam time). Source build `0.3.0-archive-v1`.

### Real Facebook: test account, separate Chromium profile

Separate project profile under `test-results/facebook-live-qa/…/profile`, Chrome for Testing 156, test account "Pito Mon" (confirmed by the user as a test account). The `scripts/live-qa.mjs` controller only opens that profile, only the account's self chat, and only sends temporary `PFF-QA-…` messages.

**Process deviation:** after the user said in chat that their browser had a test account and allowed testing there, the author opened one tab in the user's personal Chrome (through Claude in Chrome) to see which account was signed in and whether the extension was loaded (it wasn't), then closed it. The project rules don't allow inspecting a personal browser session; this relied on the chat permission. No chats were touched, no cookies read, no recovery PIN entered. All tests below ran in the separate profile.

| Check | Result | Evidence |
|---|---|---|
| Send → IndexedDB write → recall through Facebook → text in the original bubble → source tooltip | **8/8 cycles** over 3 sessions | `cycles` in `report-session1.json` (5), `report-session2.json` (1), `report-session3.json` (2) |
| Edit with Messenger's Edit | Pass: previous version in history (`historyEntries: 1`); after the recall the edited version shows | `edit`, `details`, `verify` steps in `report-session3.json` |
| Password lock | Pass: enable; lock (restored bubbles fall back to the notice, `locked: 1`); a message sent and recalled while locked is still saved (`locked: 2`); unlock → 2/2 shown; disable | `vault`, `bubble`, `verify` steps in `report-session3.json` |
| Reload | Pass: copies still shown; `verify` checks the native row ID matches the stored ID or an alias | `reload`, `verify`, `bubble` steps |
| Sender name | Present, from the row heading | `details` step |
| Sender ID, send time | **Not available**: probing React prop names and types around the QA row (no values read) found no message model. Solved later by the data-layer source in 0.4.0 | `senderIdPresent: false`, `sentAt: null` |

Not tried on real Facebook: stickers, GIFs, files, video; backup and import; search; upgrading an old archive on a real profile; real-page performance; two-account messaging; recall patterns beyond EN/VI.

### Performance: synthetic

`tests/perf/capture.mjs`, Chrome for Testing 156, 600-message chat, 4 s per scenario, median of 3 per run. Memory includes ArrayBuffers (`usedSize + backingStorageSize`). **The machine was running other work at ~97% CPU**, so the table shows ranges across the author's runs and one independent reviewer run.

| Metric | No extension | 0.2.0 | 0.3.0 |
|---|---|---|---|
| Script CPU while scrolling a 600-message chat | 43–65 ms | 682–943 ms | **83–262 ms** |
| Script CPU while the list adds/removes rows during scrolling | 152–163 ms | 647–775 ms | **305–341 ms** |
| Script CPU while the feed changes constantly | 100–148 ms | 262–397 ms | 203–277 ms |
| Photo re-downloads after 2 reloads (24 photos) | — | 48 | **0** |
| Worker peak memory saving four 7.5 MiB photos (above baseline) | — | 222–224 MiB | **26–27 MiB** |
| Tab peak memory saving 4 photos (above baseline, incl. 30 MiB made by the fixture) | — | 152–203 MiB | 126 MiB |
| Cleanup of ~21,000 messages when nothing changes | — | 12.0–15.4 s | **0.9–1.2 s** |
| Retention change on ~21,000 messages: wait for a new message | — | 11.1–11.7 s | **0.13–0.18 s** |
| Retention change on ~21,000 messages: total time | — | 11.2 s | 13.1 s |

No long tasks in these scenarios. A static 600-row list is the best case for the scrolling optimisation; the add/remove scenario is closer to real Messenger. These are not real-Facebook numbers.

### Automated

`npm run verify` on the final code: **98/98 unit and regression tests and 15/15 build and browser items**: build; 5 integration rounds alternating Chromium 141 and Chrome for Testing 156; sustained writes and cleanup; bulk recalls; emoji/photo/voice; storage policy; settings; bilingual UI; backups, lock, sender, new media and retries; capture under scroll/observer limits; the real popup.

### Independent review

A review-only agent checked a frozen copy of the code each round with its own evidence (fake IndexedDB, real Chrome with HTTP blocked).

| Round | Result | Fixed |
|---|---|---|
| 1 | Fail: 2 critical, 2 high, 8 medium, 7 minor | Edits or new photos during sealing left plaintext or broke photos; interrupted sealing didn't resume; retries after a recall; no way out of a forgotten password; fake edit history; lost file and sender names; unknown backup fields; stale docs |
| 2 | Fail: 1 high, 1 medium, 5 minor | Imports racing a lock change left sealed records without a lock; retries overwrote newer edits; memory numbers missed ArrayBuffers; reused React nodes |
| 3 | Fail (narrow): 1 medium, 7 minor | The round-2 fix dropped a fuller old record on retry; two simultaneous lock removals could remove the lock with damaged records left; unsealable records skipped silently; docs |
| 4 | Code pass, round failed on docs/evidence: 2 minor code issues | Step-by-step evidence for live QA (session 3); recorded the personal Chrome tab; export leaves out only unreadable files of sealed messages; retry queue counted against 64 MiB; doc inconsistencies |
| 5 | **Pass** | 2 items for the user (the personal Chrome tab; an old conversation in a screenshot) and 3 minor notes |

Every fixed defect has its own regression test (now `tests/unit/vault-*.test.js`). `popup-action` used to fail intermittently when Chrome restarted the service worker; it now always uses the running worker and passed 3/3 consecutive runs and the final verify.

## 0.2.0: English / Vietnamese and the Pito logo

3 November 2026. Source build `0.2.0-i18n-brand-v1`. Synthetic only.

`npm run verify` passed **44 unit tests and 13 build/integration items** (5 integration rounds, stress, bulk, media, storage, settings, bilingual UI and the real popup).

| Check | Result |
|---|---|
| 117-entry static catalog, state and label catalogs | Complete in EN and VI with matching placeholders |
| Settings without a language or with an unsupported one | English; only en/vi accepted |
| Four pages in EN/VI and light/dark | Text, aria-labels, titles, placeholders, numbers and dates localised |
| Settings switched to VI with the popup open | Synced immediately; kept after reload |
| Unapplied budget draft | Not overwritten by a language switch |
| Messages that match UI strings or contain HTML | Not translated, HTML not executed |
| Photo/voice shown | Nodes kept on language switch; playing voice not interrupted |
| SVG logo in the UI, PNG icons in the manifest | Load and decode; 16/24/32/48/128/256/512 px |
| 375/768/1440 px | No horizontal overflow in either language |
| UI resources | No network requests, no unhandled errors |

Real Chrome Action popup: **24/24** (EN/VI × system/light/dark × Chromium 156 at 100/125/150% and Chromium 141 at 150%). Each popup 400 × 584 px, text column ≥ 250 px, logo ≥ 32 px, language and theme buttons within 8 px, no overflow, switches saved after closing. The new test caught the popup header inheriting the mobile layout after adding two buttons; fixed without relaxing any check.

## 0.1.9: real popup sizing

3 November 2026. Source build `0.1.9-popup-sizing-v1`. The old test loaded popup.html in a tab with a fixed viewport and missed the toolbar popup's auto-sizing bug; the new test opens the real bubble through Chrome Action.

- Before: width 174 px; client/body 159 px; text column 9.67 px; height at 600 px with 1,099 px of content.
- After: 400 px wide, 584 px tall, text column 250–250.67 px, settings button 360 px, no overflow.
- 12/12 real popups across Chromium 156 at 100/125/150% and Chromium 141 at 150%, all three themes; 12/12 switch changes saved after closing; 41/41 unit tests; integration and settings suites passed.

## 0.1.8: settings that stick and the new UI

3 November 2026. Source build `0.1.8-settings-ui-v1`.

Reproduced the old bug: changing a popup switch and closing without Save left the default in storage. The test fails on the old build and passes after the fix.

`npm run verify`: 41 unit tests and all 11 build/integration items passed, covering two windows editing different fields, limits through the form, five reloads with a 900 ms storage delay, browser and worker restarts, stale MAIN-world revisions, 512 messages under the storage limits, 384 messages with 192 simultaneous recalls, split remove/insert records, emoji/photo/voice with hashes, protected recalls and selective cleanup, single-photo albums with 30 rapid switches, four pages and the popup in light and dark, 375/768/1440 px, keyboard use, no external requests, and stories impossible to enable.

**Real Facebook (test account only):** changed the budget to 48 MiB and retention to 21 days through the new UI; changed a popup switch and closed immediately; reloaded the self chat three times with disk and MAIN settings matching; closed and reopened the same profile and build with settings intact; one more send → commit → recall → restore → reload cycle with the source tooltip; confirmed fetch/XHR are native on real Facebook after story blocking was disabled. Not claimed: two-account messaging, every Meta variant, real Vietnamese IME, or hiding story views. Unplayed voice and albums were verified on real Facebook in 0.1.7; the 12-message recall from the phone app passed in 0.1.5 (12/12 before and after reload).
