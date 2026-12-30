// Popup guard against a controlled page that behaves like Facebook's chat dock:
// a popup opens by itself when a message arrives and tries to take focus, and
// a chat state reducer (read from the module registry on every dispatch, as
// Messenger does) decides which tab is "focused" and so may send read receipts.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { build } from "esbuild";
import path from "node:path";
import { existsSync } from "node:fs";

const bundle = (await build({ stdin: { contents: `import { installFocusGuard, installPopupGuard, installReloadGuard } from "./src/guards.js";
  window.pffGuard = { config: { focusGuard: true }, blocked: 0 };
  const count = () => window.pffGuard.blocked++;
  installFocusGuard(() => window.pffGuard.config, count);
  installPopupGuard(() => window.pffGuard.config, count);
  installReloadGuard(() => window.pffGuard.config, count);`, resolveDir: path.resolve("."), loader: "js" },
  bundle: true, format: "iife", write: false })).outputFiles[0].text;
const fixture = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
[contenteditable]{display:block;border:1px solid #888;min-height:30px;margin:8px;width:300px}[role=log]{height:60px;border:1px dashed #aaa}
.tab{border:2px solid #36c;margin:8px;padding:4px}</style>
<script>
// Messenger's module registry and chat state, as the guard finds them.
window.nativeReducer = (state, actions) => actions.reduce((current, action) => {
  if (action.type === "UpdateState") return action.state(current);
  if (action.type === "UpdateTab") return { ...current, focusedTabId: action.tabId };
  if (action.type === "UpsertTab") {
    const id = current.nextTabId;
    return { ...current, nextTabId: id + 1, focusedTabId: id,
      tabs: new Map(current.tabs).set(id, { tabType: action.tabType }) };
  }
  return current;
}, state);
window.registry = { exports: { reducer: nativeReducer } };
window.nativeFocus = HTMLElement.prototype.focus;
window.nativeBlur = HTMLElement.prototype.blur;
window.require = name => name === "__debug" ? { modulesMap: { "MWChatStateV2.react": registry } } : null;
window.chatState = { focusedTabId: undefined, nextTabId: 1, tabs: new Map() };
window.dispatch = (...actions) => { chatState = registry.exports.reducer(chatState, actions); };
window.setFocus = id => dispatch({ type: "UpdateState", state: state => ({ ...state, focusedTabId: id }) }, ...(window.noKeys ? [{ type: "SetBroadcast", shouldBroadcast: true }] : []));
dispatch({ type: "SetBroadcast" });
</script>
<script>${bundle}</script></head><body>
<div id="feed"><button id="like">Thích</button>
<div id="comment" role="textbox" contenteditable="true" data-lexical-editor="true" aria-label="Viết bình luận"></div></div>
<div role="dialog"><div role="grid"><div role="row" id="row"><a href="/messages/t/42/" id="rowlink">Bạn A</a></div></div></div>
<input id="search" type="search"><button id="head">Bạn A</button><div id="dock"></div><button id="end">End</button>
<script>
dispatch({ type: "SetBroadcast" });
// Like Messenger: focus inside a tab marks it focused (FocusWithinHandler).
document.addEventListener("focusin", event => {
  const tab = event.target.closest?.(".tab"); if (tab) { window.seen = (window.seen || 0) + 1; const mark = () => setFocus(Number(tab.dataset.id)); if (window.noKeys) setTimeout(mark, 60); else mark(); }
});
// Facebook routes in the page; the chat list opens a popup instead.
document.getElementById("rowlink").addEventListener("click", event => event.preventDefault());
let serial = 0;
window.openPopup = (how, shouldFocus = false) => {
  const id = ++serial, tab = document.createElement("div");
  Object.assign(tab, { className: "tab", tabIndex: -1, id: "tab" + id }); tab.setAttribute("role", "none"); tab.dataset.id = id;
  const tabType = { type: "ChatTab", threadKeyDescriptor: { threadKey: String(id + 41) } };
  if (!window.noKeys) tab.__reactFiber$fixture = { memoizedProps: { tabId: id, tabType } };
  const inner = document.createElement("div"), header = document.createElement("button"), log = document.createElement("div"), box = document.createElement("div");
  header.textContent = "Chat " + id; header.id = "header" + id; log.setAttribute("role", "log"); log.id = "log" + id;
  box.id = "box" + id; box.contentEditable = "true"; box.setAttribute("role", "textbox"); box.setAttribute("data-lexical-editor", "true"); box.setAttribute("aria-label", "Tin nhắn");
  inner.append(header, log, box); tab.append(inner); document.getElementById("dock").append(tab);
  chatState.tabs.set(id, { tabType });
  if (how === "state") dispatch({ type: "UpdateTab", tabId: id, tabConfig: { shouldFocus } });
  if (how === "composer") box.focus();
  if (how === "selection") { const r = document.createRange(); r.setStart(box, 0); getSelection().removeAllRanges(); getSelection().addRange(r); box.focus(); }
  return id;
};
</script></body></html>`;
const executable = process.env.PFF_TEST_BROWSER;
const browser = await chromium.launch({ headless: true, args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"], ...(executable && existsSync(executable) ? { executablePath: executable } : {}) });
const errors = [];
async function freshPage() {
  const page = await browser.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.route(/^https?:\/\//, route => route.request().url() === "https://www.facebook.com/" ? route.fulfill({ contentType: "text/html", body: fixture }) : route.abort());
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
  await page.click("#like"); await page.evaluate(() => setFocus(undefined));
  await page.evaluate(() => openPopup("state")); await page.evaluate(() => document.getElementById("box4").focus());
  assert.equal(await focused(page), null); assert.notEqual(await active(page), "box4");
  // A message to the chat the person is in still reaches them as before.
  await page.click("#box1");
  await page.evaluate(() => openPopup("none"));
  await page.evaluate(() => setFocus(5));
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
  const id = await open.evaluate(() => openPopup("state", true));
  await open.evaluate(id => document.getElementById("box" + id).focus(), id);
  assert.equal(await focused(open), id); assert.equal(await active(open), "box" + id);
  // Keyboard: Tab into a popup.
  await open.click("#like"); await open.evaluate(() => setFocus(undefined));
  await open.waitForTimeout(900);
  await open.focus("#head"); await open.keyboard.press("Tab");
  assert.equal(await active(open), "header" + id, "Tab could not move into a popup");
  console.log("PASS opening a chat from the list, and Tab into a popup, work as before");

  await open.evaluate(() => openPopup("none"));
  await open.focus("#box1");
  await open.keyboard.press("Tab");
  assert.equal(await active(open), "header2");
  assert.equal(await focused(open), 2);
  await open.keyboard.press("Shift+Tab");
  assert.equal(await active(open), "box1");
  assert.equal(await focused(open), 1);
  await open.evaluate(() => document.querySelector("#box2").focus());
  assert.equal(await active(open), "box1");
  await open.keyboard.press("Tab");
  await open.keyboard.press("Tab");
  await open.keyboard.press("Tab");
  assert.equal(await active(open), "end");

  const search = await freshPage();
  await search.evaluate(() => {
    document.querySelector("#search").onkeydown = event => {
      if (event.key !== "Enter") return;
      openPopup("state", true);
      openPopup("state");
      document.querySelector("#box2").focus();
      document.querySelector("#box1").focus();
    };
    document.querySelector("#head").onclick = () => setTimeout(() => {
      openPopup("state", true);
      document.querySelector("#box3").focus();
    }, 950);
  });
  await search.click("#search");
  await search.keyboard.type("A");
  await search.keyboard.press("Enter");
  assert.equal(await focused(search), 1);
  assert.equal(await active(search), "box1");
  await search.keyboard.type("hello");
  assert.equal(await search.locator("#box1").textContent(), "hello");
  await search.click("#head");
  await search.waitForFunction(() => document.activeElement.id === "box3");
  assert.equal(await focused(search), 3);
  await search.evaluate(() => { registry.exports = { reducer: nativeReducer }; });
  await search.waitForFunction(() => !!Object.getOwnPropertyDescriptor(registry.exports, "reducer").get);
  await search.evaluate(() => {
    const realNow = Date.now;
    Date.now = () => realNow() - 60000;
    openPopup("state");
    Date.now = realNow;
  });
  assert.equal(await focused(search), 3, "the replaced reducer let an auto-open focus a different chat");

  const unknown = await freshPage();
  await unknown.evaluate(() => {
    registry.exports.reducer = (state, action) => ({ ...state, focusedTabId: action.id });
    window.setFocus = id => { chatState = registry.exports.reducer(chatState, { id }); };
    setFocus(17);
    openPopup("composer");
  });
  assert.equal(await active(unknown), "box1");
  assert.equal(await focused(unknown), 1, "unknown reducer shapes must keep native focus");

  const route = await freshPage();
  assert.equal(await route.evaluate(() => {
    history.pushState({}, "", "/messages/t/42/");
    return openPopup("state") === chatState.focusedTabId;
  }), true, "the popup reducer guard changed full-page Messages");
  assert.equal(await route.evaluate(async () => {
    history.replaceState({}, "", "/marketplace/create/item");
    pffGuard.config.antiReload = true;
    return new Promise(resolve => {
      navigation.addEventListener("navigate", event => {
        resolve(event.defaultPrevented);
        event.preventDefault();
      }, { once: true });
      const result = navigation.reload();
      result.committed.catch(() => {}); result.finished.catch(() => {});
    });
  }), false, "the reload guard canceled a Marketplace form refresh");
  assert.equal(await route.evaluate(() => {
    history.replaceState({}, "", "/profile.php");
    const hidden = Object.getOwnPropertyDescriptor(Document.prototype, "hidden");
    let inactive = true;
    Object.defineProperty(Document.prototype, "hidden", { ...hidden, get: () => inactive });
    document.dispatchEvent(new Event("visibilitychange"));
    inactive = false;
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(Document.prototype, "hidden", hidden);
    let blocked;
    navigation.addEventListener("navigate", event => { blocked = event.defaultPrevented; event.preventDefault(); }, { once: true });
    const result = navigation.navigate("/", { history: "replace" });
    result.committed.catch(() => {}); result.finished.catch(() => {});
    return blocked;
  }), false, "the reload guard canceled a return to Home from another route");
  assert.deepEqual(await route.evaluate(() => {
    history.replaceState({}, "", "/");
    const attempt = away => {
      const hidden = Object.getOwnPropertyDescriptor(Document.prototype, "hidden");
      let inactive = away;
      Object.defineProperty(Document.prototype, "hidden", { ...hidden, get: () => inactive });
      document.dispatchEvent(new Event("visibilitychange"));
      let blocked;
      navigation.addEventListener("navigate", event => { blocked = event.defaultPrevented; event.preventDefault(); }, { once: true });
      const result = navigation.navigate("/?sk=h_chr", { history: "replace" });
      result.committed.catch(() => {}); result.finished.catch(() => {});
      Object.defineProperty(Document.prototype, "hidden", hidden);
      return blocked;
    };
    return attempt(true);
  }), true, "a background reset of the feed was not canceled");

  // Turned off: Facebook's own behaviour.
  const off = await freshPage();
  // Facebook's production pages: no React keys on elements, and the focused
  // tab is updated a moment after the focus event.
  const bare = await freshPage();
  await bare.evaluate(() => { window.noKeys = true; });
  await bare.evaluate(() => { openPopup("state"); openPopup("composer"); }); await bare.waitForTimeout(120);
  assert.equal(await focused(bare), null, "a popup without React keys opened itself as read");
  await bare.click("#box1"); await bare.keyboard.type("chào"); await bare.waitForTimeout(120);
  assert.equal(await active(bare), "box1"); assert.equal(await focused(bare), 1, "clicking a popup without React keys left it unread");
  await bare.evaluate(() => openPopup("composer")); await bare.evaluate(() => setFocus(3)); await bare.waitForTimeout(120);
  assert.equal(await focused(bare), 1, "another popup took over from the clicked one"); assert.equal(await active(bare), "box1");
  await bare.waitForTimeout(1000);
  await bare.click("#box2"); await bare.waitForTimeout(120);
  assert.equal(await focused(bare), 2, "clicking a second popup did not focus it");
  await bare.click("#like"); await bare.evaluate(() => setFocus(undefined)); await bare.click("#rowlink");
  const bareOpen = await bare.evaluate(() => openPopup("state", true));
  await bare.evaluate(id => document.getElementById("box" + id).focus(), bareOpen); await bare.waitForTimeout(120);
  assert.equal(await active(bare), "box" + bareOpen); assert.equal(await focused(bare), bareOpen);
  const bareLate = await bare.evaluate(() => openPopup("composer")); await bare.waitForTimeout(120);
  assert.equal(await active(bare), "box" + bareOpen, "a later popup took the caret from the chat just opened");
  assert.equal(await focused(bare), bareOpen); assert.ok(bareLate > bareOpen);
  console.log("PASS clicks, opened chats and other popups are told apart without React keys");
  await off.evaluate(() => { pffGuard.config.focusGuard = false; });
  const offId = await off.evaluate(() => openPopup("composer"));
  assert.equal(await active(off), "box" + offId); assert.equal(await focused(off), offId);
  assert.equal(await off.evaluate(() => new Promise(resolve => {
    const channel = "pito-facebook-fixer:v1";
    addEventListener("message", () => resolve(HTMLElement.prototype.focus === nativeFocus &&
      HTMLElement.prototype.blur === nativeBlur), { once: true });
    postMessage({ channel, direction: "extension", type: "configure" }, location.origin);
  })), true, "turning off the typing guard left native methods replaced");
  console.log("PASS switch off restores Facebook's behaviour");
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
