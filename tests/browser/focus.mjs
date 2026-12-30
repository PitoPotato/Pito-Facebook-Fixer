// Focus guard against a controlled page that behaves like Facebook's chat
// popups: a new chat window opens and takes focus in the ways Facebook does.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { build } from "esbuild";
import path from "node:path";
import { existsSync } from "node:fs";

const bundle = (await build({ stdin: { contents: `import { installFocusGuard } from "./src/guards.js";
  window.pffGuard = { config: { focusGuard: true }, blocked: 0 };
  installFocusGuard(() => window.pffGuard.config, () => window.pffGuard.blocked++);`, resolveDir: path.resolve("."), loader: "js" },
  bundle: true, format: "iife", write: false })).outputFiles[0].text;
const fixture = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
[contenteditable],textarea{display:block;border:1px solid #888;min-height:30px;margin:8px;width:300px}.chat{border:2px solid #36c;margin:8px;padding:4px}</style>
<script>${bundle}</script></head><body>
<div id="feed"><button id="like">Thích</button>
<div id="comment" role="textbox" contenteditable="true" data-lexical-editor="true" aria-label="Viết bình luận"></div>
<textarea id="search" aria-label="Tìm kiếm"></textarea></div>
<div id="dock"><div class="chat" id="chatA"><button id="headerA">A</button>
<div id="a" role="textbox" contenteditable="true" data-lexical-editor="true" aria-label="Tin nhắn"></div></div></div>
<script>
// Like Lexical: every keystroke rebuilds the text node, so a saved Range dies.
for (const id of ["a","comment"]) document.getElementById(id).addEventListener("input", event => {
  const box = event.currentTarget, s = getSelection(), r = s.rangeCount ? s.getRangeAt(0) : null;
  const range = document.createRange(); range.selectNodeContents(box); if (r) range.setEnd(r.startContainer, r.startOffset);
  const at = r ? range.toString().length : 0, text = box.textContent;
  box.replaceChildren(document.createTextNode(text));
  const n = box.firstChild; s.removeAllRanges(); const c = document.createRange(); c.setStart(n, Math.min(at, text.length)); s.addRange(c);
});
let serial = 0;
window.openPopup = (how) => {
  const chat = document.createElement("div"); chat.className = "chat"; chat.id = "chat" + (++serial); chat.tabIndex = -1;
  const header = document.createElement("button"); header.textContent = "Chat mới"; header.id = "header" + serial;
  const box = document.createElement("div"); box.id = "b" + serial; Object.assign(box, { contentEditable: "true" });
  box.setAttribute("role", "textbox"); box.setAttribute("data-lexical-editor", "true"); box.setAttribute("aria-label", "Tin nhắn");
  chat.append(header, box); document.getElementById("dock").append(chat);
  if (how === "composer") box.focus();
  if (how === "window") chat.focus();
  if (how === "header") header.focus();
  if (how === "selection") { const r = document.createRange(); r.setStart(box, 0); getSelection().removeAllRanges(); getSelection().addRange(r); box.focus(); }
  if (how === "blur") document.activeElement.blur();
  return box.id;
};
</script></body></html>`;
const executable = process.env.PFF_TEST_BROWSER;
const browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND"],
  ...(executable && existsSync(executable) ? { executablePath: executable } : {}) });
const errors = [];
async function freshPage() {
  const page = await browser.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.route(/^https?:\/\//, route => route.request().url() === "https://www.facebook.com/"
    ? route.fulfill({ contentType: "text/html", body: fixture }) : route.abort());
  await page.goto("https://www.facebook.com/");
  return page;
}
const active = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
const text = (page, id) => page.evaluate(id => document.getElementById(id).textContent, id);
try {
  const page = await freshPage();
  // Typing, caret moved back into the middle, then every kind of steal.
  await page.click("#a"); await page.keyboard.type("xin bạn");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  for (const how of ["composer", "window", "header", "selection", "blur"]) {
    await page.evaluate(how => openPopup(how), how);
    await page.waitForTimeout(20);
    assert.equal(await active(page), "a", `a new chat (${how}) took the caret`);
  }
  await page.keyboard.type("chào ");
  assert.equal(await text(page, "a"), "xin chào bạn", "the caret stayed where the person left it, through editor re-renders");
  assert.ok(await page.evaluate(() => pffGuard.blocked) >= 5);
  console.log("PASS steals by composer, window, header, selection and blur keep the caret in place");

  // A script blurring the box directly is refused too.
  await page.evaluate(() => document.getElementById("a").blur());
  assert.equal(await active(page), "a");
  // Clicking into another chat is the person's choice; that chat is then protected.
  const other = await page.evaluate(() => openPopup("none"));
  await page.click(`#${other}`); assert.equal(await active(page), other);
  await page.keyboard.type("ok");
  await page.evaluate(() => document.getElementById("a").focus());
  assert.equal(await active(page), other, "the chat the person moved to is now the protected one");
  // Tab and Escape let go.
  await page.keyboard.press("Tab"); await page.evaluate(() => openPopup("composer"));
  assert.notEqual(await active(page), other, "after Tab the page may move focus freely");
  console.log("PASS script blur refused; click into another chat moves the lock; Tab releases it");

  // Clicked into the box but not typed yet: still protected.
  const fresh = await freshPage();
  await fresh.click("#a"); await fresh.evaluate(() => openPopup("composer"));
  assert.equal(await active(fresh), "a", "a focused, still empty box lost the caret");
  // A pause in typing longer than the old 30 s limit keeps protection.
  await fresh.keyboard.type("đang nghĩ");
  await fresh.evaluate(() => {
    const now = Date.now, monotonic = performance.now.bind(performance);
    Date.now = () => now() + 5 * 60000;
    performance.now = () => monotonic() + 5 * 60000;
  });
  await fresh.evaluate(() => openPopup("composer")); assert.equal(await active(fresh), "a", "protection ended during a 5 minute pause");
  console.log("PASS protected before the first keystroke and through a 5 minute pause");

  // Comment and search boxes are protected from chat popups as well.
  const feed = await freshPage();
  await feed.click("#comment"); await feed.keyboard.type("bình luận");
  await feed.evaluate(() => openPopup("composer")); assert.equal(await active(feed), "comment");
  await feed.keyboard.type(" tiếp"); assert.equal(await text(feed, "comment"), "bình luận tiếp");
  await feed.click("#search"); await feed.keyboard.type("tim ban"); await feed.keyboard.press("ArrowLeft"); await feed.keyboard.press("ArrowLeft");
  await feed.evaluate(() => openPopup("window")); assert.equal(await active(feed), "search");
  assert.equal(await feed.evaluate(() => document.getElementById("search").selectionStart), 5, "textarea caret kept");
  // Clicking a feed button is a normal move away.
  await feed.click("#like"); await feed.evaluate(() => openPopup("composer"));
  assert.notEqual(await active(feed), "search");
  console.log("PASS comment and search boxes keep their caret; clicking elsewhere releases");

  const editing = await freshPage();
  await editing.click("#a"); await editing.keyboard.type("abcde");
  await editing.keyboard.press("Home");
  await editing.keyboard.press("ArrowRight"); await editing.keyboard.press("ArrowRight");
  const thief = await editing.evaluate(() => {
    const draft = document.getElementById("a");
    draft.replaceChildren(document.createTextNode(draft.textContent));
    return openPopup("none");
  });
  await editing.evaluate(id => getSelection().collapse(document.getElementById(id), 0), thief);
  await editing.keyboard.type("X");
  assert.equal(await text(editing, "a"), "abXcde", "a replaced node reset the saved caret to the start");

  const ime = await editing.context().newCDPSession(editing);
  await editing.click("#search");
  await ime.send("Input.imeSetComposition", { text: "かな", selectionStart: 2, selectionEnd: 2 });
  await editing.evaluate(() => openPopup("composer"));
  await editing.evaluate(() => document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    window.composingEscape = event.isTrusted && event.isComposing;
    openPopup("composer");
    window.focusDuringEscape = document.activeElement.id;
  }));
  await editing.keyboard.press("Escape");
  assert.equal(await editing.evaluate(() => window.composingEscape), true);
  assert.equal(await editing.evaluate(() => window.focusDuringEscape), "search");
  await editing.evaluate(() => openPopup("composer"));
  assert.equal(await active(editing), "search", "IME Escape released the draft");
  await ime.detach();

  const dialog = await freshPage();
  await dialog.evaluate(() => {
    document.querySelector("#search").onkeydown = event => {
      if (event.key !== "F2") return;
      setTimeout(() => {
        const modal = document.createElement("section");
        modal.setAttribute("role", "dialog");
        modal.setAttribute("aria-modal", "true");
        modal.innerHTML = '<input id="dialog-input">';
        document.body.append(modal); modal.firstElementChild.focus();
      }, 1200);
    };
  });
  await dialog.click("#search");
  await dialog.keyboard.press("F2");
  await dialog.waitForSelector("#dialog-input");
  await dialog.keyboard.type("x");
  assert.equal(await dialog.locator("#dialog-input").inputValue(), "x");
  console.log("PASS replaced text, IME Escape and a delayed keyboard dialog");

  // Turned off: Facebook's own behaviour.
  const off = await freshPage();
  await off.evaluate(() => { pffGuard.config.focusGuard = false; });
  await off.click("#a"); await off.keyboard.type("x");
  const id = await off.evaluate(() => openPopup("composer")); assert.equal(await active(off), id);
  console.log("PASS switch off restores Facebook's behaviour");
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
