# PitoFacebookFixer

A Manifest V3 extension for desktop Chrome and Edge that fixes a few everyday annoyances on Facebook and Messenger. Version **0.9.0**. The interface is in English by default; pick another language from the language menu in the popup or Settings: Tiếng Việt, Español, Português (Brasil), Français, Deutsch, Bahasa Indonesia, ไทย, 简体中文, 日本語, 한국어 or Русский.

- **Keep typing focus.** New chat popups can no longer steal the caret while you type.
- **Fewer automatic refreshes.** Facebook's automatic reloads and redirects to the home page are cancelled where possible, so you keep your place.
- **Save messages on this device.** The extension archives messages it sees, including ordinary messages before they are recalled. If someone unsends a saved message, its copy can appear inside Facebook’s original bubble.
- **Unread line.** A red line marks where the unread messages of a chat begin, with a bar that jumps to it.
- **Chat labels and folders.** Your own labels to filter chats right in Messenger's tab row, and folders that fold several chats into one row.

The archive stays in your browser profile. The extension has no backend, analytics, or cloud sync. See the [privacy policy](PRIVACY.md).

What changed in each version: [CHANGELOG.md](CHANGELOG.md).

## Install

1. Build the extension (see [Development](#development)) or unzip a release ZIP into a folder you will keep.
2. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and select the `dist` folder (or the unzipped folder that contains `manifest.json`).
4. Reload any open Facebook tabs. Click the toolbar icon for quick switches and status, or open **Settings & archive** for everything else.

**Updating:** replace the files in the *same* folder, press **Reload** on the extension card, check the version number, then reload your Facebook and Messenger tabs. Do not remove the extension or load it from a different folder: an unpacked extension's ID, and with it the local archive and settings, belongs to its folder.

## Features

| Feature | What it does | Limits |
|---|---|---|
| Keep typing focus | Blocks every way a newly opened chat takes the caret (focusing its composer, window or header, moving the selection, or blurring your field). Works for chat composers, comments and search, from the moment you click a field, for up to 10 minutes idle. The caret is remembered by character offset, so it stays put when Facebook's editor re-renders text (including Vietnamese input with diacritics). | Clicking elsewhere, Tab or Esc releases it as usual. |
| Keep auto-opened popups unread | A chat popup Facebook opens by itself (new message while you browse) gets neither the caret nor Messenger's "focused" state, so no read receipt is sent until you click it. Part of the typing-focus switch. | Opening a chat yourself, clicking in it or Tab still marks it read as usual. |
| Fewer automatic refreshes | Cancels automatic reload/reset navigations on the feed. Visibility and focus events are left untouched so chat popups still mark messages as read. | Messages pages and the login flow are never touched. Facebook can still rebuild the feed in JavaScript, and the browser can still discard the tab. |
| Save messages on this device | Saves observed messages, including ordinary messages. Copies can contain text, emoji, photos, voice notes, stickers, GIFs, files and (optionally) videos with sender, reply and up to 5 earlier edits. Recalled messages are restored inside Facebook's own bubble, with a tooltip naming the source. Photos show as a grid with a full-screen viewer (zoom, pan, swipe, download). | Only captures what reaches an open Facebook or Messenger tab. Photos may be previews. Media in chats that were never opened cannot be saved. |
| Read from Messenger's data (experimental) | Captures messages as Messenger receives them, before they are drawn and in chats that are not open, with exact sender and send time. Read-only. | Depends on Facebook's internal module names; when they change it goes quiet and the on-screen capture keeps working. |
| Backup and password lock | Export/import an encrypted `.pffbak` file (messages, labels and folders). Optional password lock encrypts the archive at rest. | A forgotten password cannot be recovered; the only way out is to clear the archive. |
| Unread line (experimental) | Opening a chat shows a red "New messages" line above the first unread message and a jump bar when it is out of view, on facebook.com/messages and in popups. Uses Messenger's own read position. | Depends on Messenger's internal store; if it changes, the line simply does not appear. |
| Keep tabs loaded (off by default) | Asks Chrome not to unload open Facebook and Messenger tabs, so capture keeps running. | Uses more memory. |
| Chat labels and folders | Up to 12 labels and 20 folders, created from a tag button on each chat or in Settings. Filters live in supported Messenger tab rows, and folders collapse their chats into one row. The native list remains available on unfamiliar layouts. | Covers chats Facebook has loaded (plus chats remembered by name). Stored per Facebook account in this browser only. |
| Block "seen" on stories | **In development, disabled.** Facebook records story views as usual. | — |

Message saving and chat labels are on by default. Story blocking is disabled. The extension is unavailable in private browsing. When a page loads, nothing is switched on until the saved settings have been read.

## The archive

Messages are stored in the extension's own **IndexedDB**, never in Facebook's storage. `chrome.storage.local` holds only settings and labels.

- One record per `[account, thread, messageId]`, so nothing is duplicated or mixed between accounts and chats. Text over 1 KiB is gzip-compressed when that makes it smaller.
- Default limits: **512 MiB** budget, **50,000 messages**, **30 days** (counted from capture, or from the moment of recall for recalled messages), 16,000 UTF-16 units per message. You can set 2–8192 MiB and 0–3650 days (0 = no age limit), and separate ages for photos and voice notes.
- When the archive is full, ordinary messages are removed first. When **Allow cleanup of recalled messages** is on, recalled messages can expire or be removed after ordinary messages to satisfy archive limits. Turn it off to protect recalled messages. If protected messages fill the storage or message limit, new captures pause.
- If the browser runs out of disk space, the extension first drops photos and files of the oldest ordinary messages (keeping their text), then a few old ordinary messages, then saves the batch as text only, then as recall markers only. Each attempt is one transaction. Below 64 MiB free, new media downloads pause. Settings and the popup show exactly what was dropped.
- The `unlimitedStorage` permission lets Chrome exempt the archive from the per-extension quota and from automatic eviction. Use **Protect from browser cleanup** (`navigator.storage.persist()`) for extra safety.
- Cleanup runs on write, when settings open, on browser start and every 30 minutes, in batches of 256 records so new messages are not held up.

**The archive cannot keep everything forever in a fixed space.** The limits control logical data; the real IndexedDB files also contain journals and allocator overhead and may not shrink immediately. Memory use is bounded too: pending observations, batches and tracked DOM rows all have fixed caps.

## Data and permissions

- Runs only on `www.facebook.com`, `web.facebook.com`, `www.messenger.com` and `messenger.com` over HTTPS.
- Permissions: `storage`, `unlimitedStorage`, `alarms`, `scripting` (only to connect Facebook tabs that were already open when the extension was installed or updated), the Facebook/Messenger hosts and the media CDNs `*.fbcdn.net` and `*.fbsbx.com`. No cookies, debugger, webRequest, microphone or all-sites access.
- The account ID is read from the `c_user` cookie value exposed to the page or from Facebook's viewer module, only to keep accounts apart. No tokens or full cookies are stored, and no history is downloaded through private APIs.
- Without the password lock, anyone who can use your browser profile can read the archive. With it, IDs, times, file types and sizes stay readable.
- Saved text is written into existing text nodes; HTML from messages is never parsed or executed.
- **Known limitation:** Facebook's own scripts run in the same page world as the capture code, so in principle the page could forge an observation for a message ID it already knows. The extension still checks the account, message ID and row key before showing anything, and archive administration (list, delete, backup, lock) is only available to extension pages.
- Removing the extension deletes the archive. Export a backup first if you want to keep it.

This is newly written code. It takes the feature scope of the J2TEAM Security extension as a reference but includes none of its code or assets. It never changes Meta account settings such as read receipts.

## Development

Requires Node.js 20+ and npm. Python 3 is only needed by `npm run package` to write the ZIP.

```powershell
npm ci
npx playwright install chromium
npm run build      # bundles src/ and copies extension/ into dist/
npm test           # unit tests (Node test runner, fake IndexedDB)
npm run check      # unit tests, build, main browser test, focus and labels
npm run verify     # everything: unit tests, build, 5 integration rounds and the browser suites listed in the verification script
npm run package    # build and write release/PitoFacebookFixer-<version>.zip
```

Each browser suite can also be run on its own, for example `npm run test:recall` or `npm run test:labels` (see `package.json`). Performance comparisons on synthetic pages: `npm run perf:capture` and `npm run perf:labels`.

Browser tests load the real extension into a fresh Chromium profile under `test-results/` and replace every Facebook request with a fixture; they never sign in or touch a real account. **Passing fixtures does not prove compatibility with the Facebook your account is served today**, because the integration relies on internal markup, React props and modules that Meta changes. How releases are tested on real Facebook, with dedicated test accounts only: [docs/testing.md](docs/testing.md).

Set `PFF_TEST_BROWSER` to choose a Chromium binary. `npm run verify` alternates with Chrome for Testing when it is present at `test-results/browser-current/chrome-win64/chrome.exe`.

## Project layout

```
extension/          Static extension files copied into dist/: manifest, popup and settings HTML, CSS, icons
src/                Extension source, bundled by esbuild
  main.js           MAIN-world hooks injected at document_start
  content.js        Isolated-world bridge: talks to the worker and restores saved messages
  background.js     Service worker: checks senders, serialises writes, alarms
  adapter.js        Reads message rows from the DOM and React props
  bridge.js         Reads messages from Messenger's own data layer
  archive.js        IndexedDB archive: compression, dedupe, edit history, retention, cleanup, search, sealing
  vault.js, keys.js Password lock and the session key store
  backup.js         Encrypted backup format, export and import
  media*.js         File type and size checks, voice capture, photo grid and viewer
  guards.js         Typing focus and refresh guards
  labels*.js        Chat labels and folders
  ui.js, i18n.js    Popup and settings pages, translations
  locales/          English and Vietnamese strings; extra/ holds the other languages
tests/
  unit/             Node unit and regression tests
  browser/          Playwright suites that load the built extension against fixtures
  perf/             Synthetic performance comparisons
scripts/            Build, package, verify, brand asset export and live QA tooling
docs/               Testing process, test results, roadmap, research and brand guidelines
dist/, release/     Build output (not in git)
test-results/       Test profiles, reports and screenshots (not in git)
```

## Documentation

- [CHANGELOG.md](CHANGELOG.md): release notes.
- [docs/testing.md](docs/testing.md): test tiers, account rules and release criteria.
- [docs/test-results.md](docs/test-results.md): evidence for each release.
- [docs/roadmap.md](docs/roadmap.md): open work and decisions.
- [docs/message-recovery-research.md](docs/message-recovery-research.md): research on capturing and recovering recalled messages.
- [docs/ui-research.md](docs/ui-research.md): UI/UX research behind the settings and popup.
- [docs/brand-guidelines.md](docs/brand-guidelines.md): logo and language guidelines.

## References

- [J2TEAM Security on the Chrome Web Store](https://chromewebstore.google.com/detail/j2team-security/hmlcjjclebjnfohgmgikjfnbmfkigocc) and its [archived public repository](https://github.com/J2TEAM/J2TEAM-Security) (which differs from the published package).
- Chrome: [storage and cookies](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies), [Storage API](https://developer.chrome.com/docs/extensions/reference/api/storage), [cross-origin requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests), [message passing](https://developer.chrome.com/docs/extensions/develop/concepts/messaging).
- [MDN: Navigation `navigate` event](https://developer.mozilla.org/en-US/docs/Web/API/Navigation/navigate_event).
- [Meta: Messenger end-to-end encryption explained](https://about.fb.com/news/2024/03/end-to-end-encryption-on-messenger-explained/).
- [Playwright: testing Chrome extensions](https://playwright.dev/docs/chrome-extensions).

Downloaded research material lives in `.research/`, which is ignored by git and never packaged.
