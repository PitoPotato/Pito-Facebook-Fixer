import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
export { assert, sleep };

export async function until(fn, note, limit = 4500) {
  const end = Date.now() + limit;
  do {
    const result = await fn();
    if (result) return result;
    await sleep(70);
  } while (Date.now() < end);
  throw Error('Timed out: ' + note);
}

const dist = fileURLToPath(new URL('../../dist', import.meta.url));
const profileRoot = fileURLToPath(new URL('../../audit-tmp/runs/', import.meta.url));
const user = '10001';
export const routeURL = 'https://www.facebook.com/messages/t/20002/';
export const html = body => '<!doctype html><meta charset="utf-8"><body>' + body + '</body>';

export async function fixture(label, run, options = {}) {
  await mkdir(profileRoot, {recursive:true});
  const profile = await mkdtemp(path.join(profileRoot, label + '-'));
  let context;
  async function launch() {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: process.env.PFF_TEST_BROWSER, headless: true,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--disable-extensions-except=' + dist, '--load-extension=' + dist, '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking', '--proxy-server=0.0.0.0:0', '--proxy-bypass-list=<-loopback>'],
      viewport: { width: 1100, height: 820 }
    });
    context.setDefaultTimeout(4500);
    await context.route(/^https?:\/\//, route => route.request().isNavigationRequest() &&
      route.request().url().startsWith('https://www.facebook.com/') ?
      route.fulfill({contentType:'text/html', body: options.fixture ?? html('<main id="chat" role="log" data-thread-id="20002"></main>')}) : route.abort());
    await context.addCookies([{ name:'c_user', value:user, domain:'.facebook.com', path:'/', secure:true, sameSite:'Lax' }]);
  }
  try {
    await launch();
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    let ui = await context.newPage();
    const extId = new URL(worker.url()).hostname;
    await ui.goto('chrome-extension://' + extId + '/options.html');
    const rpc = async message => {
      if (ui.isClosed()) { ui = await context.newPage(); await ui.goto('chrome-extension://' + extId + '/options.html'); }
      const answer = await ui.evaluate(message => chrome.runtime.sendMessage(message), message);
      assert.ok(answer?.ok, JSON.stringify(answer));
      return answer;
    };
    await rpc({type:'save', settings:{bridgeCapture:false, chatLabels:false, unreadDivider:false, ...options.settings}});
    const page = await context.newPage();
    await page.goto(routeURL);
    const state = async () => (await rpc({type:'list',state:'all'})).rows;
    const archived = async id => (await state()).find(row => row.id === id);
    const waitSaved = (id, expected) => until(async () => {
      const saved = await archived(id);
      return saved?.text === expected && saved;
    }, 'committed ' + id + ' with ' + expected);
    const restart = async () => {
      await context.close();
      await launch();
      const fresh = await context.newPage();
      await fresh.goto(routeURL);
      return fresh;
    };
    return await run({context, page, ui, worker, extId, rpc, state, archived, waitSaved, restart});
  } finally {
    if (context) await context.close();
    if (path.dirname(profile) + path.sep === profileRoot) {
      await rm(profile, {recursive:true, force:true, maxRetries:5, retryDelay:200}).catch(() => {});
    }
  }
}

export async function verify(cases) {
  let failures = 0;
  for (const [name, test] of Object.entries(cases)) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(name)) continue;
    try { await fixture(name, test, {settings: {bridgeCapture: true}}); console.log('PASS ' + name); }
    catch (error) { failures++; console.error('FAIL ' + name, error); }
  }
  process.exitCode = failures ? 1 : 0;
}
async function isolatedWorld(context, page, extId) {
  const cdp = await context.newCDPSession(page);
  const worlds = [];
  cdp.on('Runtime.executionContextCreated', ({context}) => worlds.push(context));
  await cdp.send('Runtime.enable');
  const world = await until(() => worlds.find(c => c.origin === 'chrome-extension://' + extId), 'extension isolated world');
  return {cdp, async evaluate(expression) {
    const response = await cdp.send('Runtime.evaluate', {contextId:world.id, expression, returnByValue:true});
    assert.ok(!response.exceptionDetails, JSON.stringify(response.exceptionDetails));
    return response.result.value;
  }};
}

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

await verify({
async 'same-minute-recycle'({page, archived, waitSaved}) {
    const row = page.locator('#message');
    await page.locator('#chat').evaluate(chat => {
      chat.innerHTML = '<div id="message" role="row" data-message-id="mid.a" aria-label="At 01:00, An: PRIVATE A"><span dir="auto">PRIVATE A</span></div>';
    });
    await waitSaved('mid.a', 'PRIVATE A');
    // Same React host slot, same sender/minute, no scroll event (e.g. a data refresh).
    // B is an already-unsent message we have never seen.
    await row.evaluate(row => {
      row.setAttribute('data-message-id','mid.b');
      row.setAttribute('aria-label','At 01:00, An');
      row.firstElementChild.textContent = 'An unsent a message';
    });
    await sleep(800);
    const a = await archived('mid.a');
    const immediate = await row.innerText();
    await page.reload();
    await page.locator('#chat').evaluate(chat => {
      chat.innerHTML = '<div id="message" role="row" data-message-id="mid.b" aria-label="At 01:00, An"><span dir="auto">An unsent a message</span></div>';
    });
    await sleep(800);
    assert.deepEqual({ immediate, afterReload: await row.innerText(), markedA: !!a?.removedAt },
      { immediate:'An unsent a message', afterReload:'An unsent a message', markedA:false });
  },
  async 'same-minute-single-node-replacement'({page, archived, waitSaved}) {
    const row = page.locator('#message');
    await page.locator('#chat').evaluate(chat => {
      chat.innerHTML = '<div id="message" data-message-id="mid.a" aria-label="At 01:00, An: PRIVATE A"><span dir="auto">PRIVATE A</span></div>';
    });
    await waitSaved('mid.a', 'PRIVATE A');
    await row.evaluate(row => {
      const replacement = row.cloneNode(true);
      replacement.dataset.messageId = 'mid.b';
      replacement.setAttribute('aria-label', 'At 01:00, An');
      replacement.firstElementChild.textContent = 'An unsent a message';
      row.replaceWith(replacement);
    });
    await sleep(400);
    assert.equal(await row.innerText(), 'An unsent a message');
    assert.equal((await archived('mid.a')).removedAt, 0);
  },
  async 'neighbour-fallback-does-not-save-an-alias'({page, waitSaved}) {
    const chat = page.locator('#chat');
    const recalled = '<div id="message" data-message-id="mid.b" data-is-unsent="true" aria-label="At 01:00, An"><span dir="auto">An unsent a message</span></div>';
    await chat.evaluate(chat => {
      chat.innerHTML = '<div id="message" data-message-id="mid.a" aria-label="At 01:00, An: Original"><span dir="auto">Original</span></div>' +
        '<div data-message-id="mid.neighbour"><span dir="auto">Neighbour</span></div>';
    });
    await waitSaved('mid.a', 'Original');
    await waitSaved('mid.neighbour', 'Neighbour');
    await page.locator('#message').evaluate((row, recalled) => {row.outerHTML = recalled;}, recalled);
    const row = page.locator('#message');
    await until(() => row.locator('[data-pff-restored]').count(), 'unchanged neighbour supports a transient restore');
    assert.equal(await row.innerText(), 'Original');
    await page.reload();
    await chat.evaluate((chat, recalled) => {chat.innerHTML = recalled;}, recalled);
    await sleep(400);
    assert.equal(await row.innerText(), 'An unsent a message');
  },
  async 'stale-react-different-id'({page, archived, waitSaved}) {
    const row = page.locator('#message');
    await page.locator('#chat').evaluate(chat => {
      chat.innerHTML = '<div id="message" role="row" data-message-id="mid.old" aria-label="At 01:00, An: PRIVATE A"><span dir="auto" data-message-text>PRIVATE A</span></div>';
      chat.firstElementChild.__reactFiber$fixture = {memoizedProps:{message:{messageId:'mid.old',text:'PRIVATE A',senderId:'30003'}},return:null};
    });
    await waitSaved('mid.old', 'PRIVATE A');
    // Host metadata is from B's commit; the retained fiber pointer still points to A.
    await row.evaluate(row => {
      row.setAttribute('data-message-id','mid.new');
      row.setAttribute('aria-label','At 02:00, Bea: Correct B');
      row.firstElementChild.textContent = 'Correct B';
      row.__reactProps$fixture = { 'data-message-id':'mid.new', 'aria-label':'At 02:00, Bea: Correct B' };
    });
    const b = await until(() => archived('mid.new'), 'B committed');
    await row.evaluate(row => {
      row.__reactFiber$fixture = {memoizedProps:{message:{messageId:'mid.new',isUnsent:true}},return:null};
      row.firstElementChild.removeAttribute('data-message-text');
      row.firstElementChild.textContent = 'Bea unsent a message';
    });
    await until(() => row.locator('[data-pff-restored]').count(), 'B restored');
    assert.equal(b.text, 'Correct B');
    assert.notEqual(b.senderId, '30003');
    assert.equal(await row.innerText(), 'Correct B');
  },
  async 'react-only-stale-restore'({page, archived, waitSaved}) {
    await page.locator('#chat').evaluate(chat => {
      chat.innerHTML = '<div id="message" role="row"><span dir="auto">PRIVATE A</span></div>';
      chat.firstElementChild.__reactFiber$fixture = {memoizedProps:{message:{messageId:'mid.react.a',text:'PRIVATE A'}},return:null};
    });
    await waitSaved('mid.react.a', 'PRIVATE A');
    const row = page.locator('#message');
    await row.evaluate(row => {
      row.__reactFiber$fixture = {memoizedProps:{message:{messageId:'mid.react.a',isUnsent:true}},return:null};
      row.firstElementChild.firstChild.data = 'An unsent a message';
    });
    await until(async () => (await archived('mid.react.a'))?.removedAt, 'React-only recall archived');
    await row.evaluate(row => {
      row.__reactFiber$fixture = {memoizedProps:{message:{messageId:'mid.react.b',isUnsent:true}},return:null};
      row.__reactProps$fixture = { children:'React commit for B' };
      // Both virtual rows render the same notice, so React keeps the text node.
      row.parentElement.dispatchEvent(new Event('scroll'));
      row.setAttribute('aria-label', 'At 02:00, An');
    });
    await sleep(650);
    assert.equal(await row.innerText(), 'An unsent a message');
    assert.equal(await row.locator('[data-pff-restored]').count(), 0);
  },
  async 'localized-structured-recall'({page, archived, waitSaved}) {
    const labels = ['メッセージの送信を取り消しました', '你撤回了一条消息', '메시지 보내기를 취소했습니다', 'Вы отменили отправку сообщения', 'คุณยกเลิกการส่งข้อความแล้ว'];
    await page.locator('#chat').evaluate((chat, labels) => {
      chat.innerHTML = labels.map((_,i) => '<div role="row" data-message-id="mid.locale.'+i+'"><span data-message-text dir="auto">Saved '+i+'</span></div>').join('');
    }, labels);
    for (const i of labels.keys()) await waitSaved('mid.locale.'+i, 'Saved '+i);
    await page.locator('#chat').evaluate((chat, labels) => {
      [...chat.children].forEach((row,i) => {
        row.setAttribute('data-is-unsent','true');
        row.firstElementChild.removeAttribute('data-message-text');
        row.firstElementChild.firstChild.data = labels[i];
      });
    }, labels);
    await until(() => page.locator('#chat [data-pff-restored]').count().then(count => count === labels.length), 'localized recalls restored');
    const actual = await page.locator('#chat [role=row]').allTextContents();
    assert.deepEqual(actual, labels.map((_,i) => 'Saved '+i));
  },
  async 'ls-classifies-localized-and-literal-notices'({page, archived, waitSaved}) {
    const label = 'At 11 November 2026, 21:03, You: ';
    await page.evaluate(label => {
      const table = [{messageId:'mid.ls', text:'Original from LS', isUnsent:false, senderId:'30003', timestampMs:'1794427380000'}];
      window.fixtureTable = table;
      window.require = name => ({
        LSDatabaseSingleton: {LSDatabaseSingleton: Promise.resolve({tables:{messages:table}})},
        ReQL: {fromTableAscending: table => ({filter: predicate => table.filter(predicate)}), firstAsync: async rows => rows[0]}
      })[name];
      document.querySelector('#chat').innerHTML = '<div id="row" data-message-id="mid.ls" aria-label="' + label +
        'Original from LS"><h4 dir="auto">You</h4><span dir="auto">Original from LS</span><span dir="auto">Sent</span></div>';
    }, label);
    const saved = await waitSaved('mid.ls', 'Original from LS');
    assert.equal(saved.senderId, '30003');
    assert.equal(saved.sentAt, 1794427380000);
    const row = page.locator('#row');
    const update = (row, {label, text}) => {
      row.setAttribute('aria-label', label + text);
      row.querySelector('span').textContent = text;
    };
    const literal = 'An unsent a message';
    await page.evaluate(literal => {fixtureTable[0].text = literal;}, literal);
    await row.evaluate(update, {label, text: literal});
    await waitSaved('mid.ls', literal);
    assert.equal((await archived('mid.ls')).removedAt, 0);

    const notice = 'メッセージの送信を取り消しました';
    await page.evaluate(() => {window.lsMessage = fixtureTable[0];});
    await row.evaluate(update, {label, text: notice});
    await sleep(400);
    assert.equal((await archived('mid.ls')).text, literal);
    assert.equal(await row.locator('[data-pff-restored]').count(), 0);
    await page.evaluate(() => {fixtureTable[0] = {...lsMessage, text:'', isUnsent:true};});
    await until(() => row.locator('[data-pff-restored]').count(), 'LS recall restores an unsupported language with no React or DOM flag');
    assert.equal(await row.locator('[data-pff-restored]').textContent(), literal);
    assert.equal(await row.locator('span').last().textContent(), 'Sent');
  },
  async 'literal-en-message-falsely-recalled'({page, archived, waitSaved}) {
    await page.locator('#chat').evaluate(chat => {
      chat.innerHTML = '<div id="message" role="row" data-message-id="mid.literal" aria-label="At 01:00, An: PRIVATE earlier text"><span dir="auto">PRIVATE earlier text</span></div>';
    });
    await waitSaved('mid.literal', 'PRIVATE earlier text');
    const row = page.locator('#message');
    await row.evaluate(row => {
      row.setAttribute('aria-label','At 01:00, An: An unsent a message');
      row.firstElementChild.firstChild.data = 'An unsent a message';
    });
    await waitSaved('mid.literal', 'An unsent a message');
    assert.equal((await archived('mid.literal')).removedAt, 0);
    assert.equal(await row.innerText(), 'An unsent a message');
    assert.equal((await archived('mid.literal')).text, 'An unsent a message');
  },
  async 'link-only-payload'({page,archived,waitSaved}) {
    await page.locator('#chat').evaluate(chat => {
      chat.innerHTML = '<div role="row" data-message-id="mid.link" aria-label="At 01:00, An: https://example.invalid/post"><a href="https://example.invalid/post"><span dir="auto">https://example.invalid/post</span></a><span dir="auto">Sent</span><a href="https://example.invalid/preview">Preview</a></div><div role="row" data-message-id="mid.control"><span dir="auto">Control</span></div>';
    });
    await waitSaved('mid.control', 'Control');
    const record = await archived('mid.link');
    assert.equal(record?.text, 'https://example.invalid/post');
    const row = page.locator('[data-message-id="mid.link"]');
    await row.evaluate(row => {
      row.querySelector('a').remove();
      row.firstElementChild.textContent = 'You unsent a message';
      row.setAttribute('aria-label', 'At 01:00, An');
    });
    await until(() => row.locator('[data-pff-restored]').count(), 'saved link restored as text');
    assert.equal(await row.locator('[data-pff-restored]').textContent(), 'https://example.invalid/post');
    assert.deepEqual(await row.locator('a').evaluateAll(links => links.map(link => link.href)), ['https://example.invalid/preview']);
  },
  async 'stale-worker-response'({page, worker, waitSaved}) {
    const row = page.locator('#row');
    await page.locator('#chat').evaluate(chat => {
      chat.innerHTML = '<div id="row" data-message-id="mid.a" aria-label="At 01:00, An: PRIVATE A"><span dir="auto">PRIVATE A</span></div>';
    });
    await waitSaved('mid.a', 'PRIVATE A');
    await worker.evaluate(() => {
      const original = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = function(message, ...args) {
        // Block completion after the real archive transaction commits.
        if (message?.type === 'archiveStats' && !globalThis.auditRelease) {
          return new Promise(resolve => {
            globalThis.auditRelease = () => resolve(original(message, ...args));
          });
        }
        return original(message, ...args);
      };
    });
    await row.evaluate(row => {
      row.setAttribute('aria-label','At 01:00, An');
      row.firstElementChild.firstChild.data = 'An unsent a message';
    });
    await until(() => worker.evaluate(() => typeof globalThis.auditRelease === 'function'), 'A recall committed; response held');
    const oldToken = await row.getAttribute('data-pff-row');
    await row.evaluate(row => {
      row.setAttribute('data-message-id','mid.b');
      row.setAttribute('aria-label','At 02:00, Bea');
      row.firstElementChild.firstChild.data = 'Bea unsent a message';
      const node = row.firstElementChild;
      window.auditInsertions = [];
      new MutationObserver(() => {
        if (node.hasAttribute('data-pff-restored')) auditInsertions.push({
          text:node.textContent, id:row.dataset.messageId, marker:node.dataset.pffRestored, token:row.dataset.pffRow
        });
      }).observe(node, {attributes:true,attributeFilter:['data-pff-restored']});
    });
    await worker.evaluate(() => { globalThis.auditRelease(); });
    await sleep(650);
    const actual = await page.evaluate(() => ({
      text:document.querySelector('#row').innerText, insertions:auditInsertions
    }));
    assert.ok(oldToken);
    assert.equal(actual.text, 'Bea unsent a message');
    assert.deepEqual(actual.insertions, []);
  },
  async 'orphaned-update'({page, ui, waitSaved, restart}) {
    await page.locator('#chat').evaluate(chat => {
      chat.innerHTML = '<div id="row" data-message-id="mid.update"><span dir="auto">Saved through update</span></div>';
      window.fixtureDisconnects = 0;
      window.addEventListener('message', event => {
        if (event.data?.type === 'disconnect' && event.data.direction === 'extension') window.fixtureDisconnects++;
      });
    });
    await waitSaved('mid.update', 'Saved through update');
    const row = page.locator('#row');
    await row.evaluate(row => row.firstElementChild.textContent = 'You unsent a message');
    await until(() => row.locator('[data-pff-restored]').count(), 'row restored before update');
    await ui.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); });
    await sleep(500);
    // A fresh observation is the first time the old ISOLATED script can see the dead context.
    await page.locator('#chat').evaluate(chat => {
      chat.insertAdjacentHTML('beforeend', '<div data-message-id="mid.new1"><span dir="auto">First after update</span></div>');
    });
    await until(() => page.evaluate(() => fixtureDisconnects === 1), 'stale bridge withdrew');
    await page.locator('#chat').evaluate(chat => {
      chat.insertAdjacentHTML('beforeend', '<div data-message-id="mid.new2"><span dir="auto">Second after update</span></div>');
    });
    await sleep(600);
    const evidence = await page.evaluate(() => ({
      notice: document.querySelector('#row').innerText,
      marker: document.querySelector('#row [data-pff-restored]') !== null,
      disconnects: fixtureDisconnects,
      secondHasToken: document.querySelector('[data-message-id="mid.new2"]').hasAttribute('data-pff-row')
    }));
    assert.deepEqual(evidence, {notice:'You unsent a message', marker:false, disconnects:1, secondHasToken:false});
    const fresh = await restart();
    await fresh.locator('#chat').evaluate(chat => {
      chat.innerHTML = '<div data-message-id="mid.fresh"><span dir="auto">Fresh bridge</span></div>';
    });
    await waitSaved('mid.fresh', 'Fresh bridge');
  },
    async 'viewer-survives-source-removal'({page, archived, waitSaved}) {
    await page.locator('#chat').evaluate((chat,png) => {
      chat.innerHTML = '<div id="row" data-message-id="mid.photo"><span dir="auto">Private photo</span><img alt="Open photo" src="'+png+'"></div>';
    },png);
    await waitSaved('mid.photo', 'Private photo');
    await until(async () => (await archived('mid.photo'))?.assets?.length === 1, 'photo archived');
    const row = page.locator('#row');
    await row.evaluate(row => row.innerHTML = '<span dir="auto">You unsent a message</span>');
    const tile = row.locator('[data-pff-image-tile]');
    await until(() => tile.getAttribute('data-state').then(x=>x==='ready'), 'tile decoded');
    await tile.click();
    const dialog = page.locator('[data-pff-viewer] dialog');
    const photo = dialog.locator('[data-pff-viewer-photo]');
    await until(() => photo.evaluate(n=>n.complete&&n.naturalWidth===1), 'viewer decoded');
    const url = await photo.getAttribute('src');
    await row.evaluate(row => row.parentElement.replaceChildren());
    await sleep(600);
    const evidence = { viewerOpen: await dialog.count(), urlStillReadable: await page.evaluate(async url => (await fetch(url)).ok, url).catch(() => false) };
    assert.deepEqual(evidence, {viewerOpen:0, urlStillReadable:false});
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
  },
async 'automatic-voice-allows-unrelated-play'({page, archived}) {
    await page.locator('#chat').evaluate(chat => {
      function wav(seconds) {
        const frames = 8000 * seconds;
        const raw = new ArrayBuffer(44 + frames * 2), bytes = new Uint8Array(raw), view = new DataView(raw);
        for (const [offset, value] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) bytes.set(new TextEncoder().encode(value), offset);
        for (const [offset,value] of [[4,raw.byteLength-8],[16,16],[24,8000],[28,16000],[40,frames*2]]) view.setUint32(offset,value,true);
        for (const [offset,value] of [[20,1],[22,1],[32,2],[34,16]]) view.setUint16(offset,value,true);
        return URL.createObjectURL(new Blob([raw], {type:'audio/wav'}));
      }
      chat.innerHTML = '<div data-message-id="mid.voice"><button aria-label="Play" aria-controls="voice">Play</button>' +
        '<div role="slider" aria-label="Audio scrubber"></div></div>';
      const audio = document.body.appendChild(document.createElement('audio'));
      audio.id = 'voice'; audio.src = wav(2);
      window.nativeAudio = new Audio(wav(1)); nativeAudio.loop = true;
      chat.querySelector('button').addEventListener('click', () => {
        setTimeout(() => nativeAudio.play(), 10);
        setTimeout(() => audio.play(), 60);
      });
    });
    await until(async () => (await archived('mid.voice'))?.assets?.length, 'intended voice was archived');
    assert.equal((await archived('mid.voice')).assets[0].size, 32044);
    assert.deepEqual(await page.evaluate(() => [nativeAudio.paused, document.getElementById('voice').paused]), [false, true]);
  },
    async 'locked-capture-skips-known-slot-before-upload'({context, page, extId, waitSaved, archived}) {
    const {evaluate} = await isolatedWorld(context, page, extId);
    await evaluate(`(() => {
      const send = chrome.runtime.sendMessage.bind(chrome.runtime);
      window.fixtureUploads = [];
      chrome.runtime.sendMessage = (message, ...args) => {
        if (message.type === 'capturePolicy' && message.id === 'mid.slots') return Promise.resolve({
          ok:true, allowed:true, appendOnly:true, assets:[{kind:'image', position:0, size:1}], skipKinds:[]
        });
        if (message.type === 'assetUpload') fixtureUploads.push(message.uploadId);
        return send(message, ...args);
      };
    })()`);
    await page.locator('#chat').evaluate((chat, png) => {
      const data = Uint8Array.from(atob(png.split(',')[1]), letter => letter.charCodeAt(0));
      const first = URL.createObjectURL(new Blob([data], {type:'image/png'}));
      const second = URL.createObjectURL(new Blob([data, Uint8Array.of(1)], {type:'image/png'}));
      chat.innerHTML = '<div data-message-id="mid.slots"><span dir="auto">Album</span>' +
        '<img alt="Open photo" src="' + first + '"><img alt="Open photo" src="' + second + '"></div>';
    }, png);
    await waitSaved('mid.slots', 'Album');
    const {assets} = await archived('mid.slots');
    assert.equal(await evaluate('new Set(fixtureUploads).size'), 1);
    assert.deepEqual(assets.map(asset => asset.size), [69]);
  },
  async 'detached-media-retained-after-clear'({context, page, worker, extId, rpc, archived, waitSaved}) {
    await page.locator('#chat').evaluate((chat,png) => {
      chat.innerHTML = '<div id="row" data-message-id="mid.photo"><span dir="auto">Private photo</span><img alt="Open photo" src="'+png+'"></div>';
    },png);
    await waitSaved('mid.photo', 'Private photo');
    await until(async () => (await archived('mid.photo'))?.assets?.length === 1, 'photo archived');
    const row = page.locator('#row');
    await row.evaluate(row => row.innerHTML = '<span dir="auto">You unsent a message</span>');
    const tile = row.locator('[data-pff-image-tile]');
    await until(() => tile.getAttribute('data-state').then(x=>x==='ready'), 'tile decoded');
    const objectURL = await row.locator('[data-pff-image-tile] img').getAttribute('src');
    const {cdp, evaluate: isolated} = await isolatedWorld(context, page, extId);
    assert.equal(await isolated('(()=>{ const host = document.querySelector("[data-pff-media-view]"); window.auditMediaWeak = new WeakRef(host); window.auditControlWeak = new WeakRef(document.createElement("span")); return host.isConnected; })()'), true);
    await row.evaluate(row => row.remove());
    await rpc({type:'clear'});
    await until(() => page.evaluate(async url => { try { await fetch(url); return false; } catch { return true; } }, objectURL), 'object URL revoked on clear');
    let result;
    for (let i=0;i<4;i++) {
      await sleep(200);
      await cdp.send('HeapProfiler.collectGarbage');
      result = await isolated('({media:!!auditMediaWeak.deref(), control:!!auditControlWeak.deref()})');
      if (!result.media && !result.control) break;
    }
    assert.deepEqual(result, {media:false,control:false});
  }
});
