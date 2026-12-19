// Popup guard against a controlled page that behaves like Facebook's chat dock:
// a popup opens by itself when a message arrives and tries to take focus, and
// a chat state reducer (read from the module registry on every dispatch, as
// Messenger does) decides which tab is "focused" and so may send read receipts.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { build } from "esbuild";
import path from "node:path";
import { existsSync } from "node:fs";

const bundle = (await build({ stdin: { contents: `import { installFocusGuard, installPopupGuard } from "./src/guards.js";
  window.pffGuard = { config: { focusGuard: true }, blocked: 0 };
  const count = () => window.pffGuard.blocked++;
  installFocusGuard(() => window.pffGuard.config, count);
  installPopupGuard(() => window.pffGuard.config, count);`, resolveDir: path.resolve("."), loader: "js" },
  bundle: true, format: "iife", write: false })).outputFiles[0].text;
const fixture = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
[contenteditable]{display:block;border:1px solid #888;min-height:30px;margin:8px;width:300px}[role=log]{height:60px;border:1px dashed #aaa}
.tab{border:2px solid #36c;margin:8px;padding:4px}</style>
<script>
// Messenger's module registry and chat state, as the guard finds them.
const exportsObject = { reducer: (state, action) => action.type === "focus" ? { ...state, focusedTabId: action.id }
  : action.type === "blur" ? { ...state, focusedTabId: undefined } : state };
window.require = name => name === "__debug" ? { modulesMap: { "MWChatStateV2.react": { exports: exportsObject } } } : null;
window.__d = () => {};
window.chatState = { focusedTabId: undefined, tabs: new Map() };
window.dispatch = action => { chatState = window.require("__debug").modulesMap["MWChatStateV2.react"].exports.reducer(chatState, action); };
</script>
<script>${bundle}</script></head><body>
<div id="feed"><button id="like">Thích</button>
<div id="comment" role="textbox" contenteditable="true" data-lexical-editor="true" aria-label="Viết bình luận"></div></div>
<div role="dialog"><div role="grid"><div role="row" id="row"><a href="/messages/t/42/" id="rowlink">Bạn A</a></div></div></div>
<div id="dock"></div>
<script>
// Like Messenger: focus inside a tab marks it focused (FocusWithinHandler).
document.addEventListener("focusin", event => {
  const tab = event.target.closest?.(".tab"); if (tab) { window.seen = (window.seen || 0) + 1; dispatch({ type: "focus", id: Number(tab.dataset.id) }); }
});
// Facebook routes in the page; the chat list opens a popup instead.
document.getElementById("rowlink").addEventListener("click", event => event.preventDefault());
let serial = 0;
window.openPopup = how => {
  const id = ++serial, tab = document.createElement("div");
  Object.assign(tab, { className: "tab", tabIndex: -1, id: "tab" + id }); tab.setAttribute("role", "none"); tab.dataset.id = id;
  const inner = document.createElement("div"), header = document.createElement("button"), log = document.createElement("div"), box = document.createElement("div");
  header.textContent = "Chat " + id; header.id = "header" + id; log.setAttribute("role", "log"); log.id = "log" + id;
  box.id = "box" + id; box.contentEditable = "true"; box.setAttribute("role", "textbox"); box.setAttribute("data-lexical-editor", "true"); box.setAttribute("aria-label", "Tin nhắn");
  inner.append(header, log, box); tab.append(inner); document.getElementById("dock").append(tab);
  chatState.tabs.set(id, {});
  if (how === "state") dispatch({ type: "focus", id });
  if (how === "composer") box.focus();
  if (how === "selection") { const r = document.createRange(); r.setStart(box, 0); getSelection().removeAllRanges(); getSelection().addRange(r); box.focus(); }
  return id;
};
</script></body></html>`;
const executable = process.env.PFF_TEST_BROWSER;
const browser = await chromium.launch({ headless: true, ...(executable && existsSync(executable) ? { executablePath: executable } : {}) });
const errors = [];
async function freshPage() {
  const page = await browser.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.route("https://www.facebook.com/**", route => route.fulfill({ contentType: "text/html", body: fixture }));
  await page.goto("https://www.facebook.com/");
  return page;
}
const active = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
const focused = page => page.evaluate(() => chatState.focusedTabId ?? null);
try {
  // A popup that opens by itself gets neither the caret nor the "focused" state.
  const page = await freshPage();
  await page.mouse.wheel(0, 200); await page.waitForTimeout(1000);
  for (const how of ["composer", "selection", "state"]) {
    const id = await page.evaluate(how => openPopup(how), how);
    await page.waitForTimeout(30);
    assert.equal(await active(page), "BODY", `an auto-opened popup (${how}) took the caret`);
    assert.equal(await focused(page), null, `an auto-opened popup (${how}) became the focused tab`);
    assert.equal(await page.evaluate(id => !!getSelection().rangeCount && document.getElementById("tab" + id).contains(getSelection().anchorNode), id), false);
  }
  assert.equal(await page.evaluate(() => window.seen || 0), 0, "Messenger saw a focusin in a popup nobody opened");
  console.log("PASS auto-opened popups: no caret, no focusin for Messenger, not the focused tab");

  // Clicking into the popup is reading it: Facebook's normal behaviour.
  await page.click("#log1");
  await page.evaluate(() => document.getElementById("box1").focus());
  assert.equal(await active(page), "box1");
  assert.equal(await focused(page), 1, "a popup the person clicked became the focused tab");
  await page.keyboard.type("chào");
  assert.equal(await page.evaluate(() => document.getElementById("box1").textContent), "chào");
  console.log("PASS clicking into a popup focuses it as before");

  // Leaving it and letting another chat arrive: that one stays unread.
  await page.click("#like"); await page.evaluate(() => dispatch({ type: "blur" }));
  await page.waitForTimeout(900);
  await page.evaluate(() => openPopup("state")); await page.evaluate(() => document.getElementById("box4").focus());
  assert.equal(await focused(page), null); assert.notEqual(await active(page), "box4");
  // A message to the chat the person is in still reaches them as before.
  await page.click("#box1"); await page.waitForTimeout(900);
  await page.evaluate(() => openPopup("none"));
  await page.evaluate(() => dispatch({ type: "focus", id: 5 }));
  assert.equal(await focused(page), 1, "a tab pushed aside handed its focused state to a new popup");
  console.log("PASS a popup arriving after a click elsewhere, or beside an open chat, is not focused");

  // Typing a comment or pressing Enter in a chat is not a request to open one.
  const typing = await freshPage();
  await typing.click("#comment"); await typing.waitForTimeout(900); await typing.keyboard.type("đang viết");
  await typing.keyboard.press("Enter");
  await typing.evaluate(() => openPopup("state")); await typing.evaluate(() => openPopup("composer"));
  assert.equal(await focused(typing), null); assert.equal(await active(typing), "comment");
  console.log("PASS typing elsewhere does not let a popup in");

  // Opening a chat from the list: its popup may load seconds later and is focused.
  const open = await freshPage();
  await open.click("#rowlink");
  await open.waitForTimeout(2500);
  const id = await open.evaluate(() => openPopup("state"));
  await open.evaluate(id => document.getElementById("box" + id).focus(), id);
  assert.equal(await focused(open), id); assert.equal(await active(open), "box" + id);
  // Keyboard: Tab into a popup.
  await open.click("#like"); await open.evaluate(() => dispatch({ type: "blur" }));
  await open.waitForTimeout(900);
  await open.focus("#rowlink"); await open.keyboard.press("Tab");
  assert.equal(await active(open), "header" + id, "Tab could not move into a popup");
  console.log("PASS opening a chat from the list, and Tab into a popup, work as before");

  // Turned off: Facebook's own behaviour.
  const off = await freshPage();
  await off.evaluate(() => { pffGuard.config.focusGuard = false; });
  const offId = await off.evaluate(() => openPopup("composer"));
  assert.equal(await active(off), "box" + offId); assert.equal(await focused(off), offId);
  console.log("PASS switch off restores Facebook's behaviour");
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
