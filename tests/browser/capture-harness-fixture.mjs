// Shared by the capture suites: a synthetic Facebook page with the real extension.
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
const profileRoot = fileURLToPath(new URL('../../test-results/capture-runs/', import.meta.url));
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
