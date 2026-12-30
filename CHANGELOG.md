# Changelog

All notable changes to PitoFacebookFixer. Test evidence for each release is in [docs/test-results.md](docs/test-results.md).

To update: replace the files in the folder the extension is loaded from (`dist` after `npm run build`), press **Reload** on the extension card in `chrome://extensions` or `edge://extensions`, check the version number, then reload every Facebook and Messenger tab. Old scripts keep running in tabs that were not reloaded. Do not remove the extension if you want to keep the archive and settings.

## Unreleased: reliability and polish for a public release

**Messages that used to be missed**
- Messages Messenger has loaded but not drawn yet, such as older ones above the visible part of a chat, are now saved. The extension looks through Messenger's loaded messages every few seconds, less often in a background tab.
- A tab no longer gives up saving when the browser is slow to start; it keeps trying.
- Facebook tabs that are already open connect by themselves after the extension is installed or updated. This uses the new `scripting` permission on the Facebook and Messenger sites only.
- Default limits are now 512 MiB and 50,000 messages (were 32 MiB and 20,000). Limits you changed yourself stay as they are.

**New look**
- The popup and settings page are redesigned: large titles, pill navigation, a yellow bubble with the number of recalled messages, a colour for each feature that is on, and saved messages shown as chat bubbles. Text is larger throughout.

**Saving and recalls**
- A recalled message is restored only when the extension can prove which message it was. Reused rows, late replies and account switches no longer put text in the wrong bubble.
- Bursts of thousands of messages are queued instead of partly lost, and a slow background worker is retried.
- Photo and file downloads no longer hold up saving text.
- After the extension is reloaded or updated, an old tab takes its restored text down instead of keeping it without protection.

**Archive**
- Fixed: a locked archive showing the wrong state, messages returning after an import that followed "clear", album files lost during cleanup, and "storage full" shown while there was still room.
- An imported backup that knows about a recall marks the local copy as recalled.

**Chat popups and the unread line**
- Fixed: on Facebook's current pages, clicking into a chat popup that opened by itself did not mark it as read. Popups that open by themselves still stay unread and do not take the caret.
- The unread line survives reused rows, account switches and a background tab.

**Labels and folders**
- Labels are kept per Facebook account. Labels made before this version go to the first account that connects.
- Messenger's own tab row is recognised in any language, and its other controls are never hidden.

**Settings, popup and package**
- Clearer wording and dialogs, narrow windows and high contrast, faster progress display for large exports, and photos of ordinary messages are no longer described as recalled.
- New [PRIVACY.md](PRIVACY.md). The extension is not available in Incognito, so private chats are not saved.
- Packages are built from a clean folder and are the same for the same source.

Tests: `capture-matrix.mjs` (every way a message arrives, 25 kinds of text, recalls and edge cases), `open-tab.mjs`, `capture-regressions.mjs` and `ui-regressions.mjs` are new; `npm run verify` includes them.

## 0.8.1: twelve interface languages

- **English stays the default**, and the interface can now be switched to **Vietnamese, Spanish, Portuguese (Brazil), French, German, Indonesian, Thai, Simplified Chinese, Japanese, Korean or Russian**. The EN/VI button in the popup and Settings is now a language menu showing each language by its own name.
- The language covers Settings, the popup, the label and folder menus inside Messenger, the restored-message notes and the photo viewer.
- The **unread line** ("New messages", the jump bar) now follows the extension's language instead of Facebook's, so it is English until you choose another language.
- Facebook pages load only English, Vietnamese and the language you chose; the other languages are sent from the extension with your settings.
- Translations of the new languages were written for this release and have not been reviewed by native speakers yet. Corrections are welcome.

Tests: `tests/unit/i18n.test.js` checks that every language covers every English text with the same placeholders; `npm run test:i18n` switches through all twelve languages.

## 0.8.0: unread line, popups stay unread, keep tabs loaded

**Unread line in Messenger (new, on by default, experimental).** When you open a chat, on facebook.com/messages or in a chat popup, a red "New messages" line sits above the first message you have not read, Discord-style. If it is out of view, an "N unread · Jump" bar pinned to the top of the chat's message list jumps to it.
- The read position is Messenger's own (`lastReadWatermarkTimestampMs`), so chats read on your phone count as read. It is remembered before Messenger moves it on open.
- Your own messages and admin notices are skipped, as in Messenger's own unread count.
- The line uses Messenger's row colour, so it fits the default theme and picture themes. The jump bar lives inside the chat, so it moves, hides and is covered together with the chat.
- Switch: **Unread line** in the popup, **Mark where unread messages start** in Settings.

**Keep Facebook tabs loaded (new, off by default).** In Settings, asks Chrome's Memory Saver not to unload open Facebook and Messenger tabs; an unloaded tab captures nothing. Turning it off hands the tabs back to Chrome. No new permission.

### Chat popups that open by themselves stay unread

**Problem.** While you browse or leave facebook.com idle, a new message makes Facebook open its chat popup by itself. The caret jumped into that popup and the message was marked as seen although you had not read it. Messenger sends a read receipt for a popup only while it is the "focused" chat tab and you are active on the page; such a popup could become the focused tab without you touching it (it inherits the focus of a tab it pushes aside, or a focus event lands in it), and a focused tab also pulls the caret into its message box.

**Now** (part of the typing-focus switch):
- A popup you did not open or click gets neither the caret nor the "focused" state, so Messenger sends no read receipt for it. The message stays unread until you click the popup.
- Only your own click or key can focus a popup: clicking inside it, opening a chat from the chat list or a Message button (its popup may load for a few seconds), or Tab. Typing elsewhere, or Enter that sends a message, does not count.
- Messenger's chat state is guarded at its reducer (`MWChatStateV2.react`), so every route that marks a tab focused is covered, and focus events in an unchosen popup are kept from Messenger.

Tests: `npm run test:unread` and `npm run test:popup-guard` (new). Repository: documentation moved to English, tests reorganised into `tests/unit`, `tests/browser` and `tests/perf`.

## 0.7.1: firmer typing focus, safe archive when storage is full

**Typing focus.** Previously only a direct `focus()` on another chat composer was blocked, and only for 30 seconds after the last keystroke. Now:
- Every way a new chat popup takes the caret is blocked: focusing its composer, its window or its header button, moving the selection into it, or calling `blur()` on your field.
- It applies as soon as you click a field (no typing needed) and no longer expires after 30 seconds (held for up to 10 minutes idle).
- The caret is remembered by character offset, so it stays in place when Facebook's editor re-renders the text; it used to jump to the start, especially while typing Vietnamese with diacritics.
- Comment and search fields are held too. Clicking elsewhere, Tab or Esc releases them as before.

**Archive when storage is full.** Previously every quota error made the extension delete 25% of the archive (recalled messages included) and retry; Facebook pages retry repeatedly, so the archive was eroded. One large video could also push all older messages out of the 32 MiB budget. Now:
- Recalled messages are never deleted to make room. First only photos and files of the oldest ordinary messages are dropped (their text stays so a later recall can still be restored); only if that is not enough are a few old ordinary messages removed, just enough for the text of the current batch.
- A batch is tried in turn as full, text only, then recall markers only. Each attempt is one transaction, so nothing is half-written, and there is no deleting retry loop.
- When free space is low (under 64 MiB) or just ran out, new photo and file downloads pause; text and recalls are still saved.
- Settings and the popup show clear warnings: how many files were dropped, how many messages were removed and how many could not be saved.
- One message can take at most a fifth of the archive budget; oversized files are dropped and the text is kept.
- Added the `unlimitedStorage` permission (no install warning): Chrome no longer applies a per-extension quota or evicts its data when the disk is nearly full.

Tests: `npm run test:focus` (new) and `tests/unit/quota.test.js` (new).

## 0.7.0: unloaded chats in folders, labels in backups, lighter scans

- **Chats that are sorted but not yet loaded by Messenger still show.** When you label a chat or put it in a folder, the extension remembers the chat's name as the list shows it (name only, no messages). Folders count every chat and list unloaded ones by name; the label filter adds a **Not loaded in the list** section. Click one to open it.
- **Labels and folders are included in `.pffbak` backups.** On import, labels and folders with the same name are reused, and chats already sorted elsewhere stay where they are. Old backups still import; new backups still open in older versions (without labels).
- **Settings:** click the chat count of a label or folder to see its chats, open one or remove it. The **popup** has a **Chat labels & folders** switch.
- **Lighter:** the labels code no longer rescans when the feed or a conversation changes, measures each row's style only once, and folder copies of chats no longer re-read HTML. Message capture no longer reads chat-list rows as messages (the "missing message ID" counter in Diagnostics is much less noisy).
- Opening **Message requests / Archived chats** recognises more of Facebook's languages; if it can't, Messenger's menu is left open for you to choose. The right paths are used on messenger.com.
- Diagnostics show the correct version; saving settings no longer notifies Facebook tabs twice; `npm run check` runs the labels tests; added a labels performance check.

Chat names are only remembered after the chat has appeared in the list at least once with 0.7.0.

## 0.6.0: user-managed labels and chat folders

- **No more built-in labels.** You create, rename, recolour, reorder and delete labels yourself. Create one right in Messenger: hover over a chat, press the tag button, choose **＋ New label…**, type a name and press Enter; the chat gets the new label straight away. Labels created in 0.5.x are kept with their chats.
- **Folders collapse several chats into one row.** From the same tag menu: pick an existing folder, **＋ New folder…** or **Remove from folder**. A folder row (icon, name, chat count, blue dot for unread chats) sits where its newest chat would be. Click it to expand or collapse; clicking a chat inside opens it as usual.
- **Managing folders:** the **⋯** button on a folder row renames it, picks one of 24 emoji or **Other emoji…** as its icon, or deletes it (its chats return to the list; nothing is lost).
- The **Labels & folders** settings page lists labels (colour, name, order, delete) and folders (icon, name, order, delete) with chat counts.
- Label filters also apply inside folders; a folder with no matching chats is hidden while filtering. Typing in a name field no longer triggers Facebook shortcuts.
- Limits: 12 labels and 20 folders. Applies only to chats Facebook has loaded; data stays in this browser, per Facebook account.

## 0.5.1: labels in Messenger's own tab row

Labels no longer have a row of their own. Messenger's tab row is replaced by a single row in this order: **All · Unread · Important · Main · Less important · Groups · Communities · Message requests · Archived chats** (your own labels sit with the built-in ones). The row wraps when the panel is narrow.

- Facebook's original tabs stay in the page but collapsed; the extension's buttons click them for you, so Facebook still filters *Unread / Groups / Communities* itself. Choosing a label first switches Messenger to *All*, then filters by label.
- *Message requests* and *Archived chats* open through Messenger's own options menu (also inside the chat popover). If the menu can't be found, *Message requests* opens `/messages/requests/`.
- The *Uncategorised* and gear buttons were removed from the row; *Manage labels* is still in the tag button's menu.
- The row stays even when a tab has no chats (for example an empty *Unread*). The Message requests list has its own Facebook tab row and is neither replaced nor filtered. The label filter is no longer remembered across page reloads, like Facebook's tabs.

## 0.5.0: label and filter chats

New **Label and filter chats** feature (on by default, can be turned off in Overview), with three built-in labels **Important**, **Main** and **Less important** and up to 12 labels of your own.

- A row of label filters appears under Messenger's *All / Unread / Groups / Communities* tabs, on `facebook.com/messages` and in the Messenger popover from the top bar.
- Hovering over a chat shows a tag button next to Facebook's "…" button; press it to add or remove labels. Labelled chats get a coloured bar on the left.
- Labels are keyed by the conversation ID in `/messages/t/<id>` links (including encrypted `/e2ee/t/` chats), kept per account in `chrome.storage.local` through the service worker. Chat names and content are not read.
- Limits: filters only cover chats Facebook has loaded; when nothing matches, the filter bar suggests scrolling to load more. Labels do not sync to the Messenger app or other devices.

Insertion points were measured on real Facebook (test account, 16 December 2026): the chat list is a `[role=grid]` of `[role=row]` elements after a `[role=tablist]`. Only roles, links and the extension's own `data-pff-cl-*` attributes are used, never Facebook's generated class names.

## 0.4.2: recall detected when the row label contains the deletion notice

Fixed messages that were captured but not shown again: when a row's `aria-label` also contained the notice "You unsent a message" (or the Vietnamese "Bạn đã xóa một tin nhắn"), the on-screen reader treated the notice as the text of an ordinary message. It therefore never asked for the saved copy, and when the message ID stayed the same the notice even became the current version in the archive (with the real text moved to edit history).

Interface labels are no longer taken as proof that a row is an ordinary message; text from the message model or a known content field still wins, even if someone really sends the words "You unsent a message". No schema, permission or archive data changes.

The fix prevents new misreads only. It does not rewrite records that 0.4.1 already stored as the notice, and it does not guess links for old message IDs. The original text may still be in the edit history.

## 0.4.1: read signals kept for chat popups

**Fewer automatic refreshes** used to block every `visibilitychange`, `focus` and `blur` listener on the feed and pretend the page was always visible. Chat popups live on that page, so their read and notification callbacks could be blocked even though the mark-as-read requests themselves passed.

The listener blocking and visibility spoofing are gone. The feature now only cancels suitable automatic reload/reset-to-home navigations; user clicks, messages pages and the login flow are untouched. Some feed rebuilds done in JavaScript are no longer prevented.

To compare with the old behaviour, turn off **Fewer automatic refreshes** alone, reload the tab and read the same conversation; if the problem remains, turn off the whole extension and reload to narrow it down.

## 0.4.0: reading messages from Messenger's data, alongside the old way

From this release two sources write into the same archive, keyed by message ID so nothing is duplicated:

- **Reading the page (always on).** Reads the message rows Messenger draws. Still the only source of photos, voice notes, videos and files.
- **Reading Messenger's data (new, `src/bridge.js`).** Receives messages as soon as Messenger hands them to the page, before they are drawn:
  - End-to-end encrypted chats through `MAWBridgeUIEventHandler.handleEvents`.
  - Group and unencrypted chats through the `LSInsertMessage`, `LSUpsertMessage` and `LSDeleteThenInsertMessage` procedures. Field positions are read from each procedure's own code, not hard-coded.

What the new source adds:
- Text messages are saved **without opening the chat** (any open Facebook tab is enough, even the home page), including message requests from strangers.
- Exact **sender and send time** for text, also added to photos and voice notes found on screen.
- Edits are detected and the previous version is kept (encrypted chats).
- Recalls are recorded even if the row was never drawn; several messages recalled at once are paired with the right "unsent" bubble by send time.
- Text loaded from history is rescued from Messenger's memory right before the recall deletes it.

Limits:
- Photos, voice notes and files in chats that are **not open** still cannot be saved.
- Group messages edited while the chat is closed are not captured yet.
- Depends on Facebook's internal module names. When they change, the new source goes quiet (see the counters in Diagnostics) and the old one keeps working.
- At least one Facebook or Messenger tab must be open.

**Safety.** The new source only reads: arguments, `this` and return values reach Messenger unchanged; every error is swallowed and counted. Turn it off with *Read messages from Messenger's data (experimental)* in settings (on by default); with it off, the extension behaves like 0.3.1.

## 0.3.1: recalled photos shown in place, with zoom and switching

**Fixed.** A recalled message's saved photo could show only the alt text *"Recalled photo — saved on this device"*. Two causes were reproduced with synthetic data:
- One temporary read error (worker busy or restarting) marked the photo as permanently broken. Each 192 KiB chunk is now retried 3 times (0.3 s, 1 s, 3 s). Real errors (file cleaned up, archive locked) show a *Tap to retry* tile instead of alt text.
- When Facebook redrew the recalled bubble, the photo was dropped and read again from its first chunk, so large photos could never finish. A file is now read once for every place that shows it; a redrawn bubble reuses the read in progress or the finished image.
- Reading saved files no longer waits behind writes, which could each spend seconds downloading media from the CDN.

**New display.**
- All photos of a message appear **inside the recalled bubble** as a grid like Messenger's: one photo keeps its aspect ratio; 2 and 4 photos use 2 columns; otherwise 3. Up to 6 tiles, the last showing *+N* when there are more. Tiles show a placeholder while loading.
- Clicking a photo opens a **full-screen viewer**: zoom with +/−, the mouse wheel (keeping the point under the cursor), pinch, `+` `-` `0`, or a click on the photo (2.5×, click again to reset); drag to pan when zoomed. Switch with ‹ ›, ← → Home End, the thumbnail strip, or a horizontal swipe when not zoomed. Download button. Close with Esc, ×, or a click on the dark area; focus returns to the photo you opened.
- The viewer sits on the top layer in a shadow DOM, so Facebook's CSS and shortcuts don't affect it, and clicks don't reach Facebook's message row.
- Turning off capture, locking or clearing the archive, or switching accounts closes the viewer and revokes every photo URL. The extension's *Archive* page uses the same grid and viewer.
- Memory: off-screen photos are cached up to 24 MiB, visible photos up to 64 MiB, with at most 2 reads at a time.

## 0.3.0: safer archive, backups, password lock and lighter on the page

**Keeping data**
- When the archive is full, **ordinary messages are removed first**; recalled messages only when nothing else is left (and the policy allows it).
- Recalled messages are kept for the full retention period **counted from the recall**, not from the first capture.
- A failed write is no longer dropped: the page keeps it and retries up to 3 times (5 s, 20 s, 60 s), capped at 128 messages and 64 MiB of media. Later observations of the same message (a newer edit, a recall) queue behind it and are written in order.
- **Encrypted backups** (*Backup & lock* page): export an AES-256-GCM `.pffbak` file protected by a password (PBKDF2, 600,000 iterations). Import only adds messages that are missing, never overwrites and never deletes to make room. Truncated, modified, wrongly-passworded or foreign files import nothing; unknown fields are dropped. Unreadable attachments are left out and reported; the messages are still exported.
- A button asks the browser to **protect the archive from cleanup** (`navigator.storage.persist()`); the browser's reported usage is shown on the Storage and Backup pages.

**What a saved message contains**
- **Edit history:** up to 5 earlier versions, counted in the budget.
- **Sender name** (from the row heading) and **reply quote**; later details are merged, never removed. Sender ID and send time are stored when available (they were not yet available on real Facebook until 0.4.0).
- The archive page filters *Recalled / Not recalled / All* and **searches the whole archive** (including old edits and sender names) in steps that don't hold the worker for long. *Disappeared* is shown but locked as **In development**.
- New media: **stickers, GIFs and attachments** with a direct link (up to 8 MiB each; files are download-only as `application/octet-stream`) and **videos** (off by default, separate 1–64 MiB limit, downloaded on click). Media decoded in the page is sent to the worker in 1 MiB chunks instead of one base64 string.

**Password lock (optional, off by default)**
- Encrypts text, files, sender names, replies and edit history. Each message has its own AES key wrapped by an RSA key pair; the private key is wrapped by your password and only unlocked into `chrome.storage.session` (gone when the browser closes).
- While locked, **new messages are still saved and sealed**. Edits and files added to earlier messages are skipped until you unlock. Bubbles keep Facebook's recall notice until you unlock.
- Still readable: account, thread and message IDs, times, file types and sizes. About 0.5 KiB extra per message.
- Existing messages are sealed in the background after you turn it on, resuming after a browser restart.
- **A forgotten password cannot be recovered.** The only way out is *Clear the entire archive*, which also removes the lock.
- A message that can't be opened (damaged data) shows as such without breaking the list, search or backups. While any remain, turning the lock off stops and keeps the lock.

**Lighter on the Facebook tab** (numbers in the test results)
- Unchanged rows are not re-read while scrolling; scanning waits until scrolling settles (at most 400 ms).
- Text and image changes are only watched around chat areas; the page structure is still watched everywhere so popups are not missed.
- No more `innerText` (which forces layout) when reading messages.
- Saved CDN photos are not downloaded again, even if Facebook changes the URL signature.
- Cleanup runs in batches of 256 and only rewrites records that actually change.

**Languages**
- Error messages use stable codes and are translated where shown.
- Recall notices are also recognised in Spanish, French, German, Italian, Portuguese and Indonesian. **These patterns have not been checked against real Facebook**; only English and Vietnamese have.

Archive schema 4 → 5 (new indexes); existing data is kept. No new permissions.

## 0.2.0: English / Vietnamese and the Pito logo

- **English by default** for new installs and for older settings without a language. An **EN/VI** button sits next to the system/light/dark theme button in both settings and popup; the choice is saved and synced between windows.
- Pages, dialogs, save/error messages, diagnostics, counters, dates and screen-reader labels are translated. Message content is never translated. Switching language does not overwrite unsaved limit drafts or interrupt a playing voice note.
- New logo based on the PitoNote identity: a cream rounded square, a yellow chat bubble and a graphite P. SVG master and 16–512 px PNGs for the toolbar, extensions page, favicon, popup and settings. See [docs/brand-guidelines.md](docs/brand-guidelines.md).
- All language and logo assets are bundled locally. No new permissions, no schema change. Story blocking stays disabled and marked **In development**.

## 0.1.9: toolbar popup squeezed

- Removed `max-width:100vw`, which created a circular dependency while Chrome sized the popup. Width and minimum width are now 400 px on the root element; a 584 px minimum height avoids stray scrollbars from rounding at some scales.
- Reproduced with a **real popup opened through Chrome Action**: the old popup was 174 px wide with a text column of about 9.7 px. Fixed: 400 px wide, text column at least 250 px, no scrolling in the normal state.
- Added `npm run test:popup`.

## 0.1.8: settings that stick and a new interface

- **Switches save immediately**; no Save button. Reproduced the old bug (closing the popup right after a change lost it) and confirmed the fix.
- Settings live in `chrome.storage.local`. The worker applies patches one at a time on top of the latest state, so another window's stale copy can't overwrite other fields; a revision number stops stale replies from replacing newer settings.
- Facebook pages wait for saved settings before enabling anything, retry if reading fails, and never fall back to defaults while waiting. Popup, settings and open tabs stay in sync.
- **Budget, message count and days** have their own **Apply limits** button, because lowering a limit can delete data.
- Rebuilt popup and settings: Overview, Storage, Archive, Diagnostics; system/light/dark themes, real switches, cleanup confirmation, keyboard navigation and small-screen layouts.
- **Block "seen" on stories: in development.** The switch is disabled and an old `blockStory=true` no longer activates it. The page's fetch/XHR stay native.
- Research behind the design: [docs/ui-research.md](docs/ui-research.md). Lucide icons are bundled locally with their licence; nothing is loaded from a CDN at runtime.

## 0.1.7: archive management, unplayed voice notes and photo albums

- Set your own budget (**2–8192 MiB**), message count and retention (**0–3650 days**; 0 turns off age-based cleanup).
- Turn off **Allow cleanup of recalled messages** to protect all recalled records, photos and voice included. If protected content fills the budget, it is kept, new captures stop and the archive reports it is full.
- Separate ages for photos and voice notes. **Clean up photos / voice notes** with a day filter and confirmation; files of recalled messages are skipped unless you explicitly include them. Text and other files are kept, and cleaned files are not downloaded again for the same message.
- **Save voice notes without playing them**: for visible voice notes the extension calls Facebook's own loader, takes the decoded audio and prevents playback. Queue of 16, one at a time, two attempts per row. Never records the microphone. Can be turned off.
- Recalled albums show one photo per bubble with previous/next buttons. Up to **20 files per message**, **8 MiB per file**, **16 MiB per message**.
- No schema change, no new permissions.

## 0.1.6: emoji, photos and voice notes

- Emoji are read from the `alt` text of emoji images (single, family sequences, flags, skin tones, keycaps) and shown larger in the restored bubble.
- **Photo data** the browser has loaded is saved, not just the URL. Chat photos may be previews.
- **Voice notes** are saved from Messenger's player when played or loaded on the web. Notes never loaded before the recall may have no data to save.
- Video, video thumbnails, stickers, avatars and other attachments are not saved yet. "Sent" labels and durations are not mistaken for messages.
- Files are stored as Blobs in the same IndexedDB record, within the default 32 MiB / 20,000 messages / 30 days. Up to **8 MiB per file**, **4 files per message**, **16 MiB per message**.
- Restored photos and voice players appear in Facebook's own recalled bubble, read from the archive in 192 KiB chunks.
- Added host permissions for `*.fbcdn.net` and `*.fbsbx.com` so the worker can fetch media. No cookies, debugger, webRequest or microphone permission.

## 0.1.5: separate remove and insert records paired correctly

- Logs from recalls made in the Messenger phone app showed Facebook emitting `removeChild` and `insertBefore` as two separate mutation records, sometimes interleaved with changes to neighbouring rows. Rows are now paired by the same parent and the exact previous/next siblings, only when exactly one old and one new row match. Account, metadata and scroll changes are still checked; nothing is guessed from row order or matching text.
- New diagnostics: **Saved copies shown**, **Saved, waiting for the bubble**, **No saved copy for this message ID**.

## 0.1.4: many recalls at once; only story "seen" blocking remains

- Each pair of rows Facebook replaces in one DOM update is matched separately, even with identical text and times.
- The page bridge sends the next batch only after the worker has handled the previous one. When the queue is full, work is kept and scanning continues with a DOM cursor; old messages are never dropped for new ones.
- A saved copy that arrives before Facebook finishes drawing the recall notice is held and inserted when the bubble is ready.
- Removed **message** "seen" blocking entirely (switch, old settings, MQTT/WebSocket filtering and read-request detection). WebSocket is no longer wrapped. Only story blocking remained.

## 0.1.3: use Facebook's own recalled bubble

- The recall notice text is replaced with the saved text inside Facebook's original bubble. No extra cards, shadow roots, borders or badges; Facebook's elements, text nodes, classes and styles are kept.
- Hovering shows the tooltip "Recalled · Saved by PitoFacebookFixer", with a screen-reader description.
- When Facebook rewrites the content, the saved copy is applied again for the same message ID. Turning the feature off or clearing the archive restores the original notice.

## 0.1.2: writes and encrypted message IDs

- `MessageSender` is checked by extension ID and the browser-provided URL/origin; the optional `frameId` no longer has to be 0. Unknown sources are still rejected, and content scripts cannot call archive administration.
- Message text is separated from "Sent", "Delivered" and other status labels in the same row.
- Messenger's temporary numeric IDs and the prefixed IDs assigned after server confirmation are normalised to one key.
- When an observed row turns into a recall notice with a new ID, the new ID is mapped to the saved record (at most 4 aliases per message, stored with the record) only when the link is unambiguous.
- IndexedDB schema 4, upgraded in place.

## 0.1.1: messages in Facebook chat popups were not saved

- Popups use `role="log"` with rows carrying `data-message-id` and `data-scope="messages_table"`; 0.1.0 required a thread ID in a structure popups don't have and counted the sender heading as content. Fixed both.
- The conversation is taken from the encrypted message ID prefix; messages with a global ID but no thread ID are still saved by their real ID.
- Recognises "deleted a message", "unsent a message" and their Vietnamese variants.
- Falls back to Facebook's `CurrentUser` modules for the account ID when `c_user` can't be read.
- Schema 1 → 2.

## 0.1.0

First release: typing focus guard, fewer automatic refreshes, "seen" blocking for messages and stories, and a local archive of recalled messages.
