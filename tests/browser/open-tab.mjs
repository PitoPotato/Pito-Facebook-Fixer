/** Facebook is already open when the extension is installed, and stays open while it is updated. */
import {chromium} from 'playwright';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import path from 'node:path';
import {assert, sleep, until} from './capture-harness-fixture.mjs';
import {messenger} from './messenger-fixture.mjs';

const root = path.resolve('test-results/open-tab'); await mkdir(root, {recursive: true});
const profile = await mkdtemp(path.join(root, 'profile-')), dist = path.resolve('dist');
const context = await chromium.launchPersistentContext(profile, {executablePath: process.env.PFF_TEST_BROWSER, headless: true,
  ignoreDefaultArgs: ['--disable-extensions'], args: ['--enable-unsafe-extension-debugging', '--disable-background-networking']});
try {
  await context.route(/^https?:\/\//, route => route.request().url().startsWith('https://www.facebook.com/') ? route.fulfill({contentType: 'text/html', body: messenger}) : route.abort());
  await context.addCookies([{name: 'c_user', value: '10001', domain: '.facebook.com', path: '/', secure: true, sameSite: 'Lax'}]);
  const errors = [], page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto('https://www.facebook.com/messages/t/20002/');
  await page.evaluate(() => fb.db('20002@msgr.7900000000000000001', 'before install'));
  const cdp = await context.browser().newBrowserCDPSession();
  const load = async () => (await cdp.send('Extensions.loadUnpacked', {path: dist})).id;
  const texts = async id => { const ui = await context.newPage(); try { await ui.goto(`chrome-extension://${id}/options.html`); const reply = await ui.evaluate(() => chrome.runtime.sendMessage({type: 'list', state: 'all'})); return reply.rows.map(row => row.text).sort(); } finally { await ui.close(); } };
  const id = await load();
  await until(async () => (await texts(id)).includes('before install'), 'connected to the open tab', 15000);
  await page.evaluate(() => fb.events([fb.message('20002@msgr.7900000000000000002', 'after install')]));
  await until(async () => (await texts(id)).length === 2, 'saving after install', 8000);
  console.log('PASS installed while Facebook is open: saves without a page reload');
  await load(); await sleep(6000);
  await page.evaluate(() => { fb.events([fb.message('20002@msgr.7900000000000000003', 'after update')]); fb.store('mid.$cAAafterupdate', 'group after update'); });
  await until(async () => (await texts(id)).length === 4, 'saving after update', 10000);
  assert.deepEqual(await texts(id), ['after install', 'after update', 'before install', 'group after update']);
  assert.deepEqual(errors, []);
  console.log('PASS updated while Facebook is open: saves without a page reload, once per message');
} finally { await context.close(); await rm(profile, {recursive: true, force: true, maxRetries: 5}).catch(() => {}); }
