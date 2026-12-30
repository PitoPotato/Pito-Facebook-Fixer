# Testing process and release criteria

How PitoFacebookFixer is tested, which accounts may be used, and when a feature can be called verified. Results for each release: [test-results.md](test-results.md).

## Account boundaries

- Never use the user's main Facebook account, not even to send one test message or to borrow its login cookies. Never read or copy the user's personal Chrome profile, not even to check which account is signed in.
- Live QA runs in a separate Chromium with a fresh profile under `test-results/facebook-live-qa/`, starting with no Facebook cookies. The user signs in to a dedicated test account themselves and confirms before any signed-in check runs.
- Only use the test account's chat with itself. Never message the main account, friends or groups. Messages **received from someone else** need a second dedicated test account named by the user; a self-chat test never counts as a two-account test.
- Never keep HAR files, traces with cookies, passwords, one-time codes, tokens or full chat history. Reports keep only counts, pass/fail, versions and, where needed, screenshots of the test account.
- If Messenger asks for the PIN that restores encrypted history, do not enter it; new messages can still be tested.

## Tier 1: logic and regressions

```powershell
npm test
```

Unit tests in `tests/unit/` run on Node's test runner with fake IndexedDB. They cover, among others:

- Writing through the worker's own handler when `MessageSender.frameId` is missing; telling apart source URL, origin, tab metadata and extension pages.
- Rejecting other extensions, unlisted or opaque origins, mismatched origins and archive administration from content scripts.
- Real IndexedDB writes and lookups on recall; observation counters never stand in for this.
- Compression, dedupe, edits, account separation, expiry, size and count limits, and schema upgrades that keep data.
- Temporary numeric IDs and confirmed encrypted IDs normalised to one key; bounded, reload-safe aliases for changed recall IDs, never created when the row's metadata now belongs to another message.
- Cleanup order, retention counted from the recall, bounded edit history, quota handling, backups, the password lock and its race conditions (`vault-*.test.js` hold regressions found by independent reviews of 0.3.0).

## Tier 2: the real extension in a browser, synthetic data

```powershell
npm run verify
```

Suites in `tests/browser/` load the built extension into a fresh Chromium profile and replace Facebook with fixtures through HTTP routing and synthetic cookies. `verify` runs the unit tests, the build, 5 integration rounds (alternating Chromium 141 and Chrome for Testing 156 when the latter exists at `test-results/browser-current/chrome-win64/chrome.exe`) and the browser suites listed in the verification script. `PFF_TEST_BROWSER` selects a binary for a single suite. Results go to `test-results/verification.json`, always kept apart from live QA.

Each integration round (`integration.mjs`) checks that:

1. Manifest, worker and UI load without errors.
2. Message rows are observed from DOM/React with real fixture IDs.
3. Writes go through the bridge and worker, and the record count is read back from IndexedDB.
4. The right message turns into a recall notice and its text is replaced inside the original bubble, keeping elements, text nodes, classes, styles and action buttons, with no extra markup, plus the source tooltip.
5. After a reload the copy is still there and still inserted.
6. Popup DOM (`role=log`, sender heading, encrypted message IDs, no thread ID, viewer not taken from cookies) works.
7. Message HTML is shown only as text.
8. Archive counters update on write; restored text is not saved again as a new message. Turning the feature off or clearing the archive restores the original notice.
9. Focus, deliberate chat switching, composition input, story requests passing through native fetch/XHR, automatic reloads and deliberate navigation behave; guards are checked only after the page has confirmed its settings.
10. No unhandled JavaScript errors.

Other suites: `stress.mjs` (512 messages through the real extension with bounded DOM, 16 checkpoints under a 100-message / 2 MiB test budget, browser restart), `bulk.mjs` (384 messages and 192 simultaneous recalls with a slow worker, duplicate text and timestamps, late recall text, ambiguous group replacements that must not be guessed, and remote multi-step recalls like those made from the phone app), and the feature suites described per release below.

Tier 2 is **not** evidence of compatibility with production Facebook.

## Tier 3: real Facebook, dedicated test account

Start only after the user confirms the test account is signed in in the separate profile.

- Record the extension and browser versions and check the worker accepts the page as a source.
- Open the self chat, send text with a unique test code and wait for the **IndexedDB record count** to rise, not just "messages observed".
- Recall that message through Facebook. The text must appear inside the original recalled bubble with no extra markup and the tooltip "Saved by PitoFacebookFixer". Check that the row's native ID belongs to the stored record or its aliases, not just that the text matches.
- Reload and reopen the chat; the copy must still be in place.
- Repeat at least 3 cycles with different IDs and text; try the chat popup and the messages page where available.
- Check clicks, Tab and Vietnamese typing while another chat pops up.
- Story "seen" checks need **two dedicated test accounts** and a look from the poster's side; a self chat cannot verify story views.

### Live QA controller

The controller only opens a QA profile under `test-results/facebook-live-qa/` and refuses any other:

```powershell
node scripts/live-qa.mjs test-results/facebook-live-qa/<id>/profile
node scripts/qa-command.mjs status
node scripts/qa-command.mjs cycle            # send, recall, check the bubble
node scripts/qa-command.mjs send
node scripts/qa-command.mjs edit             # edit the current QA message with Messenger's Edit
node scripts/qa-command.mjs details          # stored fields of the current QA message
node scripts/qa-command.mjs vault enable     # enable | lock | unlock | disable | status
node scripts/qa-command.mjs bubble           # is the bubble showing the saved copy / locked
node scripts/qa-command.mjs reload
node scripts/qa-command.mjs verify
node scripts/qa-command.mjs proof
node scripts/qa-command.mjs close
```

- Only the test account's self chat and only messages prefixed `PFF-QA-`; `edit` and `probe` only touch the current QA message. `probe` reads React prop names and types, never values.
- Every step is recorded in `test-results/live-qa-<version>/report.json` (`steps`). The QA lock password is random and never written to reports. Delete `control.json` (controller port and key) after each session.
- Recall patterns in a language are only marked verified when tested with Facebook in that language.

## Release criteria

A build may be called verified for saving and showing recalled messages on real Facebook only when tier 3 passes. Anything that could not be tested for lack of accounts or data is written down as "not verified"; it never becomes a pass because unit tests or fixtures pass. Fixes made during testing require a rebuild, the regression suites, and a re-test of the affected flow.

## Regression notes by release

### 0.7.1: typing focus and full storage

`npm run test:focus` simulates a chat popup taking the caret by focusing its composer, its window frame or header button, moving the selection, or calling `blur()`, while the editor re-renders text on every key. The caret must stay mid-sentence; holding must start on click and survive 5 idle minutes; comment and search fields keep their caret; clicking another chat moves the hold there; Tab, another button or turning the switch off releases it. 0.7.0 fails at the "focus the window frame" case. `tests/unit/quota.test.js` simulates Chrome's `QuotaExceededError`.

### 0.4.2: deletion notice inside the row label

`npm run test:recall` uses the real extension and IndexedDB in a separate profile with fixture HTTP, and turns the data-layer source off to isolate the on-screen reader:

- The original text is committed before the row turns into a recall notice.
- The row `aria-label` contains the notice: "Bạn đã xóa một tin nhắn", "An đã thu hồi một tin nhắn" and "You unsent a message", each with a kept ID and with an ID changed by node replacement.
- After the recall, the stored original stays, `removedAt` is set and the text appears in the right bubble. The old code failed all 6 cases even though the original had been saved.
- An ordinary message whose model or content field really contains the notice text stays ordinary.
- A recall with no saved copy keeps its notice and increments `visible.unmatched`, separate from `visible.waitingForDom` (copy read, bubble not yet found).
- Reports: `test-results/recall-browser/report.json`, `restored.png`; old-code comparison: `before-fix.json`.

`tests/browser/bridge.mjs` also uses labels containing recall notices for encrypted and group chats, with the stored copy arriving before and after the DOM row.

### 0.4.1: read signals for chat popups

`npm run test:browser` on the feed URL `/` with `antiReload=true`:

- The simulated read-confirmation `focus` callback must run and clear the unread state, and `visibilitychange` callbacks must all arrive. The pre-fix code ran 0 callbacks and stayed unread.
- `document.hidden` and `visibilityState` are not faked; object listeners, `once`, `removeEventListener` and `AbortSignal` work normally.
- Automatic `navigation.reload()` is still blocked; deliberate click navigation still works.
- Fetch/XHR read requests and WebSocket behave as before; an old `blockSeen=true` setting does not come back.

The read callback is a test model, not a copy of Facebook's internals. Verifying on real Facebook needs a dedicated test account receiving from another account, comparing the same conversation with **Fewer automatic refreshes** on and off, then with the whole extension on and off, reloading between runs.

### 0.4.0: Messenger's data layer

`npm run test:bridge` uses a fixture that reproduces what was measured on a test account: modules defined late, `exports` replaced before `handleEvents` is assigned, text in "vault" form, Messenger deleting the row from memory inside the handler, and the DOM row arriving afterwards. Store procedures take positional arguments with the context last.

Rules for changes to `src/bridge.js`:

- Messenger receives the same argument array, the same `this` and the same return value; extension errors never propagate.
- No guessing: a recall is paired with an "unsent" bubble only when the pair is unique; procedure field positions are read from the procedure's own code, and a procedure missing a required field is skipped.
- A deletion without an accompanying "Revoked" message is not a recall.
- With the switch off, this source saves nothing.

On real Facebook, Diagnostics must show both sources "connected" (encrypted chats; group and regular chats) with zero source errors and zero unreadable procedures.

### 0.3.1: recalled photos in place, zoom and switching

`npm run test:viewer` uses a fresh profile with HTTP blocked, a message received from "Pito" with a 7-photo 1600×1200 JPEG album (numbers printed on each photo), one portrait photo and a text message:

- The worker returns `errBusy` for the first 2 reads and the bubble's recall text is replaced 10 times while photos load. All 6 tiles and the portrait must load; total reads never exceed the chunks needed plus the errors (no restart from the first chunk); no alt text appears.
- Grid: 6 tiles with "+1" on the last; a single photo keeps its portrait ratio, at most 320 px tall.
- Clicking a photo does not reach the message row.
- Viewer: each photo is checked by SHA-256 after switching with buttons, ← →, Home/End, the thumbnail strip and a horizontal swipe; buttons are disabled at the ends while keys still work; 60 rapid key presses.
- Zoom: button (125%), wheel at the cursor, drag to pan (dragging while zoomed never switches), click (250%, click again for 100%), `+` `-` `0`; switching resets to fit.
- Download: `pitofacebookfixer-photo-N.jpg`, byte-identical.
- Switching to Vietnamese with the viewer open updates button labels, hints and tile labels.
- Esc closes and returns focus to the tile; a single photo has no switch buttons or strip; clicking the dark area closes.
- Turning capture off with the viewer open closes it and revokes every photo URL; turning it on shows them again.

`tests/unit/background.test.js` adds: with 3 captures holding the write queue while waiting for the CDN, 26 concurrent chunk reads must return within 2 s, complete and error-free. This fails on 0.3.0's `background.js`.

Not yet tested: real Facebook, messages received from another account, real phone photos.

### 0.3.0: archive, backups, lock, new media and performance

Unit tests cover cleanup order, retention from the recall, bounded edit history, sender details never being removed, multi-page budgeted search, batched cleanup that only writes changes, content-sniffed video/file/sticker/GIF, chunked uploads per tab, sealed records with no readable text, names or files, records never half-sealed (also during edits while sealing, imports racing the lock, or two simultaneous lock removals), damaged records being marked without breaking lists or backups, and backups that are truncated, modified, wrongly passworded, malformed or carry unknown fields importing nothing.

Browser suites:

- `features.mjs`: stickers, GIFs, files, a 15 MiB video only when enabled; sender, reply, edit history, filters and search on the archive page; three failed writes then a retry, including a recall during the wait and a newer edit (the newest must be current, older ones in history); byte-exact restore; export, clear, wrong password and re-import through the UI; enabling, locking (bubbles fall back to the original notice), unlocking and disabling the lock.
- `adapter.mjs`: the optimisations miss nothing: recall ID changes after scrolling, reused rows not taking the wrong copy, in-place text edits in chats and late popups, late images, rows that get their ID later, React nodes reused for another message, observer area limits.
- `tests/perf/capture.mjs` (run separately): no extension vs 0.2.0 vs current; script CPU via CDP while scrolling a 600-message chat, while the list adds/removes rows, and while the feed changes; tab and worker memory including ArrayBuffers (`usedSize + backingStorageSize`); peak memory saving four 7.5 MiB photos; photo re-downloads after 2 reloads; cleanup time for ~20,000 messages; how long a new message waits during cleanup. Compare within one run and record ranges, because absolute numbers vary with machine load.

Each major change was checked by a separate reviewer agent on a frozen copy of the code (`test-results/review-round*`) using its own evidence (fake IndexedDB, real Chrome with HTTP blocked) rather than the author's results. Every defect found needs a regression test before it is closed. 0.3.0 took 5 rounds; the last passed.

### 0.2.0: languages and branding

`tests/unit/i18n.test.js` checks English as default, the en/vi whitelist, complete catalogs and matching placeholders. `tests/browser/i18n.mjs` uses a fresh signed-out profile with HTTP blocked and checks 117 static strings and attributes, four pages and dialogs in both languages, locale dates and numbers, EN/VI sync between popup and settings and across reloads, and that drafts and other settings are kept. Synthetic messages that match UI strings or contain HTML stay untouched text; switching language keeps photo and voice elements. `tests/browser/media.mjs` switches EN→VI→EN while a saved voice note plays without replacing the node or stopping audio. `tests/browser/popup-action.mjs` opens the real popup in EN/VI × system/light/dark and checks the logo loads and stays at least 32 px and the language button sits within 8 px of the theme button. Logos are re-exported with `node scripts/brand-assets.mjs` in an isolated temporary browser.

### 0.1.9: the real toolbar popup

`npm run test:popup` opens a windowed Chromium with a fresh profile under `test-results/popup-action/profiles/`, blocks all HTTP and calls `chrome.action.openPopup()` so Chrome sizes the real bubble, instead of loading popup.html in a tab with a forced viewport. It checks a 400 px width, a text column of at least 200 px, a wide enough settings button and no overflow or scrolling, in system/light/dark, toggling a switch, closing the popup window and checking the stored value. It fails on the 0.1.8 CSS (174 px). Matrix: Chromium 156 with `PFF_TEST_SCALE` 1 / 1.25 / 1.5 and Chromium 141 at 1.5.

### 0.1.8: settings persistence

`tests/browser/settings.mjs` failed when the popup closed right after a switch changed; the fix must pass without pressing Save. It then checks two windows changing different fields at once, synced UIs, number limits through Apply, five reloads with storage reads delayed by 900 ms, a browser restart with the same profile and MAIN-world settings from an old revision. Values are checked on disk, in the isolated bridge and through MAIN's actual focus behaviour. It also screenshots the four pages in light and dark, checks 375/768/1440 px without horizontal overflow, Space on switches, Escape in dialogs, that stories can't be enabled and that no UI resource loads from a CDN.

### 0.1.7: storage policy

`tests/browser/storage.mjs` sets a 256 MiB / 0 days / protected-recalls policy through the form; saves a voice note while Audio stays paused at 0; doesn't download it again after reload; saves a two-photo album; recalls it and checks each SHA-256 through the switch button, with 30 rapid switches; decodes and plays the voice note; reloads; then cleans photos and voice separately through the confirmation UI. By default this skips recalled messages; text always stays.

### 0.1.6: emoji and media

`npm run test:media` checks 5 emoji forms from alt text, 2 photos with and without captions and a voice Blob played through an off-DOM Audio; video, sticker, file and status are not saved. On recall: decoded photos, voice metadata and each binary's SHA-256; alias changes after a rescan; reload with the original photo URLs disabled; disabling, re-enabling and clearing must detach media and revoke blob URLs. The synthetic CDN is stubbed at the worker's fetch boundary because Playwright cannot route fetches started by an extension worker; streams, limits, MIME checks, IndexedDB, chunked transport and the renderer are real code. Live media QA only uses generated pattern images and a tone from Chromium's fake microphone.

### 0.1.5: phone-app recall logs

The bulk suite must include separate `removeChild` and `insertBefore` calls under the same parent in one observer pass, duplicate metadata and interleaved selection; each sibling link must be matched exactly and ambiguous group replacements must not be paired. 0.1.4 fails this; 0.1.5 passes. With the real phone app: send `PFF-QA-MOBILE` codes to the test account's self chat, wait for each commit, let the user recall them on the phone, capture the state before reload, then reload and check again, reporting saved, marked-recalled and correctly-shown counts separately.
