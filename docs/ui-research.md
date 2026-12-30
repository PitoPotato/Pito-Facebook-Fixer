# UI/UX research and decisions

Research done on 3 November 2026 for 0.1.8, before the settings page and popup were rebuilt, with an addendum for 0.2.0.

## Addendum for 0.2.0: English/Vietnamese and the logo

English is the default regardless of the browser's language; the EN/VI button sits right next to the theme button in both headers. Translations are kept apart from the DOM and from message content; static strings, dynamic states, aria labels and tooltips, numbers and dates all have a catalog or locale. Switching language keeps unsaved limit drafts and any playing media element. The popup was re-measured through the real Chrome Action in both languages, three themes and several scales.

The logo takes the PitoNote image supplied by the user as its reference: a cream rounded square, a yellow inset and a dark P. PitoFacebookFixer uses a chat bubble instead of the note-paper detail, staying in the Pito family while being distinct. It is drawn in SVG and exported as 16–512 px PNGs for the toolbar and UI; the reference image is not bundled. Details: [brand-guidelines.md](brand-guidelines.md).

## Sources

| Source | Observation | Applied to PitoFacebookFixer |
|---|---|---|
| [Linear: personalized sidebar and new settings pages](https://linear.app/changelog/2024-12-18-personalized-sidebar) | Settings split by purpose; a summary first, details on demand | Fixed navigation: Overview, Storage, Archive, Diagnostics. Technical numbers kept apart from everyday controls |
| [Bitwarden: intuitive workflows and visual updates](https://bitwarden.com/en-gb/blog/bringing-intuitive-workflows-and-visual-updates-to-the-bitwarden-browser/) | Content grouped by meaning; the popup serves quick tasks; moderate density, light/dark, room to read | A dedicated popup rather than a shrunken settings page: quick switches, archive summary and a link to settings. Clear rows and consistent spacing on the full page |
| [Fluent 2: Switch usage](https://fluent2.microsoft.design/components/web/react/core/switch/usage) | A switch takes effect immediately with a clear label; actions that need submitting must look like it | Switches save immediately and show saving/saved/error. Numeric limits get an explicit Apply button because they can trigger cleanup |
| [Chrome: add a popup](https://developer.chrome.com/docs/extensions/develop/ui/add-popup) | The popup closes when the user clicks outside | No Save button to remember after toggling; the save request is sent in the change event |
| [Chrome: Storage API](https://developer.chrome.com/docs/extensions/reference/api/storage) | Storage is asynchronous; `onChanged` syncs contexts; wait for data before using it | One settings source in `storage.local`, patches saved in order, no defaults switched on while waiting. Popup, settings and tabs synced, with a revision to reject stale replies |
| [WAI: Switch pattern](https://www.w3.org/WAI/ARIA/apg/patterns/switch/) | Stable control names, on/off semantics, keyboard support | Native inputs with `role=switch`, label and description; visible focus; state not shown by colour alone |

## Problems in the old version

- Switches looked applied but only changed the form; Save had to be pressed, and changes were easily lost when the popup closed.
- The MAIN-world script used enabled-by-default values before settings had loaded, with no retry if reading failed.
- Worker start-up read and rewrote settings outside the write queue, so an old read could overwrite newer settings.
- The settings page used many equally prominent blocks, a large intro and all diagnostics at once. The popup reused the same HTML, making simple actions long.

## Chosen direction

Neutral light or near-black surfaces with the logo's yellow and graphite as the only accents, large serif titles, pill-shaped navigation, one yellow speech bubble for what was kept, and a colour for each switched-on feature. The direction follows [Fragma UI](https://github.com/minh-kendo25/Fragma-UI) (MIT) as a visual reference; no code was copied. The dark theme uses the same tokens and structure.

- Overview: status, frequently used switches, archive size and key numbers.
- Storage: budget, message age, recall protection and media options; cleanup lives in its own area and opens a confirmation dialog.
- Archive: content first, time second; technical IDs in an expandable section.
- Diagnostics: connection and counters for troubleshooting.
- Stories: cannot be enabled, labelled In development; the request-blocking path is paused even for old settings that had it on.
- Popup: the three main switches with immediate save state, an archive summary and a link to settings.

## Acceptance criteria

1. Toggle a switch in the popup and close it immediately, reload Facebook several times, reopen popup and settings: the same saved value everywhere.
2. Two settings windows changing different fields don't overwrite each other; stale replies don't revert newer settings.
3. After a worker restart, settings are read correctly; nothing is enabled by default before settings are ready.
4. Light/dark, 375/768/1440 px and the popup have no horizontal overflow; Tab/Space/Enter/Escape, focus and status announcements work.
5. Recall, album, voice, storage limit and sender permission tests still pass. Fixtures stay separate from real-Facebook checks and never use the main account.

Skills used: ui-ux-pro-max, design-system (three-layer tokens), ui-styling (components, states and accessibility). The extension stays vanilla JavaScript with local bundles; no UI resources are loaded from a CDN at runtime.
