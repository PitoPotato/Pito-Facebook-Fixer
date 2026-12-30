import { accountId } from './shared.js';
import { cleanName, BUILTIN_NAMES, FOLDER_ICONS, MAX_NAME, threadIdFromHref, visibleFor } from './labels-core.js';
import { tr, registerLanguage } from './i18n.js';
import { LANGUAGE_CODES } from './shared.js';

// Chat labels and folders on Facebook.
// - Messenger's own tab row ("All / Unread / Groups / Communities") is replaced
//   by one row holding those tabs, the user's labels after "Unread", and
//   shortcuts to message requests and archived chats. The original tabs stay in
//   the page, collapsed, and do the actual work: our copies click them.
// - Chats in a folder are folded into one folder row, placed where the most
//   recent of them is. Opening the folder shows copies of those chats; a click
//   on a copy clicks the real (hidden) chat, so Messenger opens it as usual.
// - Each chat gets a tag button for labels and folders.
// Checked on facebook.com/messages and the Messenger popover (12/2026): each
// chat is a [role=row] inside a [role=grid], each in its own wrapper, in normal
// flow. Only roles, links and our own data-* attributes are used, never
// Facebook's generated class names. Chat text is never read or stored; the copy
// in an open folder is made from the page's own row.
(() => {
  if (window.__pffLabels) return;
  Object.defineProperty(window, '__pffLabels', { value: true });
  const UI = 'data-pff-cl-ui', ROW = 'data-pff-cl-thread', ITEM = 'data-pff-cl-item', HIDDEN = 'data-pff-cl-hidden', TABS = 'data-pff-cl-tabs';
  // Messenger's options menu is found by its wording in Facebook's common
  // languages (English and Vietnamese checked on Facebook, the rest from
  // published translations). When none matches, the menu is left open for
  // the user instead of being closed.
  const MENU_ITEMS = {
    requests: /^(message requests|tin nhắn đang chờ|invitations par message|demandes de messages|nachrichtenanfragen|solicitudes de mensajes|richieste di messaggi|solicitações de mensagem|メッセージリクエスト|คำขอส่งข้อความ)$/iu,
    archived: /^(archived chats|đoạn chat đã lưu trữ|cuộc trò chuyện đã lưu trữ|discussions archivées|archivierte chats|chats archivados|chat archiviate|conversas arquivadas|アーカイブ済みのチャット|แชทที่เก็บถาวร)$/iu,
  };
  const barInfo = new WeakMap(), expanded = new Set(), recognized = new WeakSet();
  let identity = 0, readSequence = 0, watchdog = null, routes = {}, unsavedRoutes = {}, roots = new Set();
  let enabled = false, language = 'en', categories = [], folders = [], threads = {}, folderOf = {}, names = {}, account = null, filter = 'all';
  let nameTimer = null, unsavedNames = {};
  let observer = null, detail = null, watched = new Set(), scanTimer = null, menu = null, menuFor = null, style = null, lastError = '';
  const t = (key, params) => tr(key, language, params);
  const errorText = code => /^err[A-Z]/.test(code) && tr(code, language) !== code ? tr(code, language) : code;
  const nameOf = category => category.name || (BUILTIN_NAMES[category.id] ? t(BUILTIN_NAMES[category.id]) : category.id);
  const categoryOf = thread => categories.find(item => item.id === threads[thread]);
  const folderFor = thread => folders.find(item => item.id === folderOf[thread]);
  async function rpc(message) {
    const result = await chrome.runtime.sendMessage(message);
    if (!result?.ok) throw Error(result?.error || 'errNoResponse');
    return result;
  }
  function acceptLabels(labels) {
    if (!labels) return;
    categories = Array.isArray(labels.categories) ? labels.categories : [];
    folders = Array.isArray(labels.folders) ? labels.folders : [];
    threads = labels.threads && typeof labels.threads === 'object' ? labels.threads : {};
    folderOf = labels.folderOf && typeof labels.folderOf === 'object' ? labels.folderOf : {};
    names = labels.names || {}; routes = labels.routes || {};
    if (filter !== 'all' && filter !== 'none' && !categories.some(item => item.id === filter)) setFilter('all', false);
    schedule(true);
  }
  function checkAccount() {
    const current = accountId();
    if (current === account) return true;
    account = current; identity++;
    clearTimeout(nameTimer); nameTimer = null;
    categories = []; folders = []; threads = {}; folderOf = {}; names = {}; routes = {};
    unsavedNames = {}; unsavedRoutes = {}; expanded.clear(); filter = 'all'; lastError = '';
    restoreList();
    if (account) loadLabels();
    return false;
  }
  const stillCurrent = epoch => enabled && checkAccount() && epoch === identity;
  async function loadLabels() {
    if (!checkAccount() || !account) return;
    const epoch = identity, request = ++readSequence;
    try {
      const result = await rpc({ type: 'labels', account });
      if (stillCurrent(epoch) && request === readSequence) { acceptLabels(result.labels); lastError = ''; }
    } catch (error) { if (stillCurrent(epoch) && request === readSequence) lastError = error.message; }
  }
  async function edit(change) {
    if (!checkAccount() || !account) return null;
    const epoch = identity;
    try {
      const result = await rpc({ type: 'labelEdit', account, ...change });
      if (!stillCurrent(epoch)) return null;
      readSequence++; acceptLabels(result.labels); lastError = ''; return result;
    } catch (error) { if (stillCurrent(epoch)) { lastError = error.message; schedule(true); } return null; }
  }
  async function loadConfig() {
    try {
      const { settings, strings } = await rpc({ type: 'config' });
      applySettings(settings, strings);
    } catch { /* The worker may be starting; configUpdate or the next load will follow. */ }
  }
  function applySettings(settings, strings) {
    if (!settings) return;
    if (strings) registerLanguage(settings.language, strings);
    const wasEnabled = enabled, oldLanguage = language;
    enabled = settings.chatLabels !== false; language = LANGUAGE_CODES.includes(settings.language) ? settings.language : 'en';
    if (enabled && !wasEnabled) { start(); checkAccount(); }
    else if (!enabled && wasEnabled) shutdown();
    else if (oldLanguage !== language) schedule(true);
  }

  // ---- finding Messenger's chat lists ------------------------------------
  function rowFor(anchor) {
    if (anchor.closest(`[${UI}],[role=log],[role=article]`)) return null;
    return anchor.closest('[role=row]');
  }
  // Each list's rows share one parent; the child of that parent holding a row
  // is what we hide, so no empty wrapper is left behind.
  function collect() {
    const lists = new Map();
    for (const anchor of document.querySelectorAll('a[href*="/t/"]')) {
      const thread = threadIdFromHref(anchor.getAttribute('href'), location.origin), row = thread && rowFor(anchor);
      if (!row) continue;
      const grid = row.closest('[role=grid]');
      if (!grid) continue;
      if (!lists.has(grid)) lists.set(grid, []);
      const list = lists.get(grid);
      if (!list.some(entry => entry.row === row)) list.push({ row, thread, anchor });
    }
    for (const [grid, rows] of lists) {
      let parent = rows[0].row.parentElement;
      while (parent && !rows.every(entry => parent.contains(entry.row))) parent = parent.parentElement;
      if (rows.length === 1) {
        while (parent && parent !== grid && parent.children.length === 1) parent = parent.parentElement;
      }
      for (const entry of rows) {
        let item = entry.row;
        if (parent) while (item.parentElement && item.parentElement !== parent) item = item.parentElement;
        entry.item = item;
      }
      lists.set(grid, rows);
    }
    return lists;
  }
  // Messenger's main tab rows: a [role=tablist] with at least three tabs, one
  // per chat list (the popover also keeps a hidden copy for measuring; the last
  // one is the live one). They are found on their own, so the row stays when a
  // tab such as "Unread" shows no chats at all.
  const FOLLOWS = Node.DOCUMENT_POSITION_FOLLOWING;
  // Their wording is only needed while a list shows no chats: a list with chats
  // in it is recognised in any language.
  const mainTabs = [
    'all|unread|groups', 'tất cả|chưa đọc|nhóm', 'todos|no leídos|grupos', 'todas|não lidas|grupos',
    'tout|non lus|groupes', 'toutes|non lues|groupes', 'alle|ungelesen|gruppen',
    'semua|belum dibaca|grup', 'ทั้งหมด|ยังไม่ได้อ่าน|กลุ่ม', '全部|未读|群组',
    'すべて|未読|グループ', '전체|읽지 않음|그룹', 'все|непрочитанные|группы',
  ];
  const tabSignature = list => [...list.querySelectorAll('[role=tab]')].slice(0, 3)
    .map(tab => tab.textContent.trim().toLowerCase()).join('|');
  function tabRows(lists) {
    const scopes = new Map();
    for (const tablist of document.querySelectorAll('[role=tablist]')) {
      if (tablist.closest(`[${UI}]`) || !tablist.querySelector('[role=tab]')) continue;
      const scope = tablist.closest('[role=navigation],[role=dialog]');
      if (!scope) continue;
      if (!scopes.has(scope)) scopes.set(scope, []);
      scopes.get(scope).push(tablist);
    }
    return [...scopes].map(([scope, tablists]) => {
      const main = tablists.filter(node => node.querySelectorAll('[role=tab]').length >= 3 || mainTabs.includes(tabSignature(node)));
      const tablist = main.at(-1);
      if (!tablist) return null;
      const grid = [...scope.querySelectorAll('[role=grid]')].find(node =>
        node.closest('[role=navigation],[role=dialog]') === scope && tablist.compareDocumentPosition(node) & FOLLOWS);
      if (!grid || !(recognized.has(grid) || lists.has(grid) || (mainTabs.includes(tabSignature(tablist)) &&
          (grid.getAttribute('aria-label') === 'Chats' || scope.getAttribute('aria-label') === 'Chats')))) return null;
      recognized.add(grid);
      if (!lists.has(grid)) lists.set(grid, []);
      const list = grid.closest('[role=tabpanel]') || grid;
      const blocks = main.filter(node => tabSignature(node) === tabSignature(tablist)).map(node => {
        let block = node;
        if (list) while (block.parentElement && !block.parentElement.contains(list)) block = block.parentElement;
        else block = node.parentElement;
        // Never collapse anything that also holds the search box or the header.
        return [...block.querySelectorAll('[role=combobox],input,h1,h2,button,[role=button]')].some(control => !control.closest('[role=tablist]')) ||
          [...block.querySelectorAll('[role=tablist]')].some(other => !tablists.includes(other)) ? node : block;
      });
      const triggers = [...scope.querySelectorAll('[role=button][aria-haspopup=menu],button[aria-haspopup=menu]')].filter(node =>
        !node.closest(`[role=tablist],[role=row],[${UI}]`) && (node.compareDocumentPosition(tablist) & FOLLOWS));
      const options = triggers.length === 1 ? triggers[0] : null;
      return { scope, grid, tablist, blocks: [...new Set(blocks)], block: blocks.at(-1), options };
    }).filter(Boolean);
  }
  // A chat list is filtered only under a main tab row: message requests have
  // their own two-tab row nearer to them, and stay unfiltered.
  function tabRowOf(grid, rows) {
    const nearest = [...rows.find(info => info.grid === grid)?.scope.querySelectorAll('[role=tablist]') || []]
      .filter(node => !node.closest(`[${UI}]`) && (node.compareDocumentPosition(grid) & FOLLOWS)).at(-1);
    return rows.find(info => info.grid === grid && info.tablist === nearest);
  }

  // ---- chats that are filed but not loaded --------------------------------
  // Messenger keeps only part of the list in the page. A filed chat's name, as
  // the list shows it, is remembered so it can be listed while it is not loaded.
  function noteName({thread, anchor}) {
    if (!Object.hasOwn(threads, thread) && !Object.hasOwn(folderOf, thread)) return;
    const titles = anchor.querySelectorAll('[role=heading],h2,h3,h4');
    const name = cleanName(titles.length === 1 ? titles[0].textContent : anchor.childElementCount ? '' : anchor.textContent);
    const route = new URL(anchor.href).pathname;
    if (name && name !== names[thread]) unsavedNames = {...unsavedNames, [thread]: name};
    if (route !== routes[thread]) unsavedRoutes = {...unsavedRoutes, [thread]: route};
    if (!nameTimer && (Object.keys(unsavedNames).length || Object.keys(unsavedRoutes).length)) nameTimer = setTimeout(saveNames, 300);
  }
  async function saveNames() {
    nameTimer = null;
    if (!checkAccount() || !account) return;
    const batch = unsavedNames, paths = unsavedRoutes;
    unsavedNames = {}; unsavedRoutes = {};
    try { await rpc({ type: 'labelNames', account, names: batch, routes: paths }); } catch { /* retried on the next pass */ }
  }
  const nameFor = thread => names[thread] || t('chatFallback', { id: thread.length > 12 ? thread.slice(-6) : thread });
  // Opens a chat that is not in the page: a link inside the list, clicked, lets
  // Messenger open it the way it opens its own links.
  function openThread(thread, near) {
    const prefix = /(^|\.)messenger\.com$/.test(location.hostname) ? '/t/' : '/messages/t/';
    const link = el('a', { href: routes[thread] || `${prefix}${encodeURIComponent(thread)}/`, [HIDDEN]: '' });
    (near?.isConnected ? near : document.body).append(link);
    link.click(); link.remove();
  }
  function missingButton(thread) {
    const name = nameFor(thread), button = el('button', { type: 'button', class: 'pff-cl-missing', 'data-open-thread': thread, title: t('chatNotLoaded') });
    button.append(el('span', { class: 'pff-cl-initial', 'aria-hidden': 'true' }, [...name][0]?.toUpperCase() || '?'),
      el('span', { class: 'pff-cl-missing-text' }));
    button.lastChild.append(el('strong', {}, name), el('small', {}, t('chatNotLoaded')));
    return button;
  }

  // ---- rendering ----------------------------------------------------------
  function el(tag, attributes = {}, text) {
    const node = document.createElement(tag);
    node.setAttribute(UI, '');
    for (const [key, value] of Object.entries(attributes)) if (value != null) node.setAttribute(key, value);
    if (text != null) node.textContent = text;
    return node;
  }
  const svg = (paths, extra) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    node.setAttribute('viewBox', '0 0 24 24'); node.setAttribute('aria-hidden', 'true');
    for (const d of paths) { const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', d); node.append(path); }
    if (extra) node.append(extra());
    return node;
  };
  const tagIcon = () => svg(['M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z'], () => {
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('cx', '7.5'); dot.setAttribute('cy', '7.5'); dot.setAttribute('r', '1.5'); return dot;
  });
  const chevronIcon = () => svg(['m6 9 6 6 6-6']);
  const moreIcon = () => svg(['M5 12h.01', 'M12 12h.01', 'M19 12h.01']);
  function keepFocus(container, fields) {
    const active = document.activeElement;
    const field = container.contains(active) && fields.find(name => active.hasAttribute(name));
    if (!field) return () => {};
    const value = active.getAttribute(field);
    return () => container.querySelector(`[${field}="${CSS.escape(value)}"]`)?.focus({preventScroll: true});
  }
  function renderBar(bar, info, visibleCount, unloaded = []) {
    const tabs = [...info.tablist.querySelectorAll('[role=tab]')].map(tab => ({ text: tab.textContent.trim(), selected: tab.getAttribute('aria-selected') === 'true' }));
    const key = JSON.stringify([language, filter, categories, tabs, !!info.options, visibleCount === 0, unloaded.map(nameFor)]);
    if (bar.dataset.key === key) return;
    bar.dataset.key = key;
    const refocus = keepFocus(bar, ['data-tab', 'data-filter', 'data-open', 'data-open-thread']);
    bar.replaceChildren();
    const row = el('div', { class: 'pff-cl-tabs', role: 'toolbar', 'aria-label': t('labelBar') });
    const add = (attributes, label, pressed, color) => {
      const button = el('button', { type: 'button', class: 'pff-cl-chip', 'aria-pressed': String(pressed), ...attributes });
      button.append(el('span', { class: 'pff-cl-chip-text' }, label));
      if (color) { button.style.setProperty('--pff-cl-color', color); button.prepend(el('span', { class: 'pff-cl-dot', 'aria-hidden': 'true' })); }
      row.append(button);
    };
    const addLabels = () => { for (const category of categories) add({ 'data-filter': category.id }, nameOf(category), filter === category.id, category.color); };
    tabs.forEach((tab, index) => { if (index === 2) addLabels(); add({ 'data-tab': String(index) }, tab.text, filter === 'all' && tab.selected); });
    if (tabs.length < 3) addLabels();
    add({ 'data-open': 'requests' }, t('labelRequests'), false);
    if (info.options) add({ 'data-open': 'archived' }, t('labelArchived'), false);
    bar.append(row);
    if (unloaded.length) {
      const more = el('div', { class: 'pff-cl-unloaded', role: 'group', 'aria-label': t('labelUnloaded', { count: unloaded.length }) });
      more.append(el('p', { class: 'pff-cl-empty' }, t('labelUnloaded', { count: unloaded.length })), ...unloaded.map(missingButton));
      bar.append(more);
    } else if (visibleCount === 0) bar.append(el('p', { class: 'pff-cl-empty', role: 'status' }, t('labelEmpty')));
    refocus();
  }
  // Marks one chat row and says whether it passes the label filter.
  function decorate({ row, item, thread }, filtered) {
    const category = categoryOf(thread);
    if (row.getAttribute(ROW) !== thread) row.setAttribute(ROW, thread);
    if (!item.hasAttribute(ITEM)) item.setAttribute(ITEM, '');
    if (category) { row.setAttribute('data-pff-cl-cat', category.id); row.style.setProperty('--pff-cl-color', category.color); }
    else if (row.hasAttribute('data-pff-cl-cat')) { row.removeAttribute('data-pff-cl-cat'); row.style.removeProperty('--pff-cl-color'); }
    // Reading a computed style forces a style pass, so each row is checked once.
    if (!row.querySelector(':scope > .pff-cl-tag') && getComputedStyle(row).position === 'static') row.setAttribute('data-pff-cl-rel', '');
    let button = row.querySelector(`:scope > .pff-cl-tag`);
    if (!button) {
      button = el('button', { type: 'button', class: 'pff-cl-tag', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
      button.append(tagIcon());
      row.append(button);
    }
    const label = category ? t('labelButtonCurrent', { name: nameOf(category) }) : t('labelButton');
    if (button.getAttribute('aria-label') !== label) { button.setAttribute('aria-label', label); button.title = label; }
    button.dataset.thread = thread;
    return !filtered || visibleFor(filter, category?.id);
  }
  // Facebook shows an unread chat in bold; a read one stays at 500 or less.
  function unread(row) {
    if (row.matches('[aria-label="Unread" i]') || row.querySelector('[aria-label="Unread" i]')) return true;
    if ([...row.querySelectorAll('span')].some(span => !span.children.length && span.textContent.trim() && Number(getComputedStyle(span).fontWeight) >= 600)) return true;
    return row.querySelector('[role=img][aria-label]') ? null : false;
  }
  function memberCopy(entry) {
    const copy = entry.row.cloneNode(true);
    for (const node of [copy, ...copy.querySelectorAll('*')]) {
      node.removeAttribute('id'); node.removeAttribute(ROW); node.removeAttribute(HIDDEN);
      if (node.matches('[aria-expanded]')) node.setAttribute('aria-expanded', 'false');
    }
    const wrap = el('div', { class: 'pff-cl-member', 'data-thread': entry.thread });
    wrap.append(copy);
    return wrap;
  }
  // One row per folder, before the most recent of its loaded chats.
  // A folder none of whose chats is loaded goes after the loaded chats.
  function renderFolder(folder, members, visible, missing, last, grid) {
    const first = members[0]?.item, parent = first?.parentElement || last?.parentElement || grid;
    let box = parent.querySelector(`:scope > .pff-cl-folder[data-folder="${CSS.escape(folder.id)}"]`);
    if (!box) box = el('div', { class: 'pff-cl-folder', 'data-folder': folder.id });
    if (first) { if (box.nextSibling !== first) parent.insertBefore(box, first); }
    else if (last && box.previousSibling !== last) last.after(box);
    else if (!last && !box.isConnected) grid.append(box);
    const open = expanded.has(folder.id), hasUnread = visible.some(entry => unread(entry.row)), count = visible.length + missing.length;
    const key = JSON.stringify([language, folder, count, hasUnread, open]);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      const refocus = keepFocus(box, ['data-toggle', 'data-folder-menu']);
      box.replaceChildren();
      const head = el('div', { class: 'pff-cl-folder-head' });
      const toggle = el('button', { type: 'button', class: 'pff-cl-folder-toggle', 'aria-expanded': String(open), 'data-toggle': folder.id });
      toggle.append(el('span', { class: 'pff-cl-folder-icon', 'aria-hidden': 'true' }, folder.icon),
        el('span', { class: 'pff-cl-folder-text' }), chevronIcon());
      toggle.querySelector('.pff-cl-folder-text').append(el('strong', {}, folder.name), el('small', {}, t('folderCount', { count })));
      if (hasUnread) toggle.classList.add('pff-cl-unread');
      const more = el('button', { type: 'button', class: 'pff-cl-folder-more', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-folder-menu': folder.id, 'aria-label': t('folderOptions', { name: folder.name }), title: t('folderOptions', { name: folder.name }) });
      more.append(moreIcon());
      head.append(toggle, more);
      box.append(head, el('div', { class: 'pff-cl-folder-members', role: 'group', 'aria-label': folder.name }));
      refocus();
    }
    // Copies follow the real rows: rebuilt only when a row changes.
    const list = box.querySelector('.pff-cl-folder-members');
    // Text and element count catch a new preview, time or status without
    // serialising the rows' markup on every pass.
    const signature = open ? [...visible.map(entry => entry.thread + ':' + entry.row.getElementsByTagName('*').length + ':' + entry.row.textContent),
      ...missing.map(thread => thread + ':' + nameFor(thread))].join('|') + language : '';
    if (list.dataset.signature !== signature) {
      list.dataset.signature = signature;
      if (menuFor && list.contains(menuFor)) closeMenu();
      list.replaceChildren(...(open ? [...visible.map(memberCopy), ...missing.map(missingButton)] : []));
    }
    return box;
  }
  function safeItem({row, item}) {
    if (item !== row && item.querySelectorAll('[role=row]').length !== 1) return false;
    for (let node = row; node; node = node.parentElement) {
      if (['absolute', 'fixed'].includes(getComputedStyle(node).position)) return false;
      if (node === item) return true;
    }
    return false;
  }
  function scan() {
    scanTimer = null;
    if (!enabled || !checkAccount() || !account) return;
    ensureStyle();
    const lists = collect(), rows = tabRows(lists), shown = new Map(), boxes = new Set(), unloadedOf = new Map(), liveRows = new Set(), liveItems = new Set();
    roots = new Set(rows.map(info => info.scope));
    for (const [grid, entries] of lists) {
      const info = tabRowOf(grid, rows), scope = grid.closest('[role=navigation],[role=dialog]');
      const requests = scope?.querySelector('[role=tablist]')?.textContent.trim().toLowerCase() === 'you may knowspam';
      if (!info && !requests) continue;
      roots.add(scope);
      let count = 0;
      const byFolder = new Map();
      const loaded = new Set();
      for (const entry of entries) {
        loaded.add(entry.thread); noteName(entry);
        const safe = info && safeItem(entry);
        liveRows.add(entry.row); liveItems.add(entry.item);
        const passes = decorate(entry, !!safe), folder = safe && unread(entry.row) !== null && folderFor(entry.thread);
        if (folder) {
          if (!byFolder.has(folder)) byFolder.set(folder, { members: [], visible: [] });
          byFolder.get(folder).members.push(entry);
          if (passes) byFolder.get(folder).visible.push(entry);
        }
        // A chat in a folder lives inside the folder row instead.
        if (passes && !folder) entry.item.removeAttribute(HIDDEN); else entry.item.setAttribute(HIDDEN, '');
        if (passes) count++;
      }
      if (info) {
        // Filed chats this list has not loaded: listed by name in their folder,
        // or under the tab row while their label is the filter.
        const missingIn = new Map(), unloaded = [];
        const all = info.tablist.querySelector('[role=tab]')?.getAttribute('aria-selected') === 'true';
        const remembered = (all || filter !== 'all') && entries.every(safeItem);
        for (const thread of remembered ? new Set([...Object.keys(folderOf), ...Object.keys(threads)]) : []) {
          if (loaded.has(thread) || !visibleFor(filter, threads[thread])) continue;
          const folder = folderFor(thread);
          if (folder) { if (!missingIn.has(folder)) missingIn.set(folder, []); missingIn.get(folder).push(thread); }
          else if (filter !== 'all' && filter !== 'none') unloaded.push(thread);
        }
        for (const folder of missingIn.keys()) if (!byFolder.has(folder)) byFolder.set(folder, { members: [], visible: [] });
        const last = entries.at(-1)?.item;
        for (const folder of folders) {
          const group = byFolder.get(folder);
          if (!group) continue;
          const missing = missingIn.get(folder) || [];
          const box = renderFolder(folder, group.members, group.visible, missing, last, grid);
          if (group.visible.length || missing.length) box.removeAttribute(HIDDEN); else box.setAttribute(HIDDEN, '');
          boxes.add(box);
        }
        shown.set(info, (shown.get(info) || 0) + count);
        unloadedOf.set(info, unloaded);
      }
    }
    for (const node of document.querySelectorAll(`[${ROW}]:not([${UI}])`)) if (!liveRows.has(node)) restoreRow(node);
    for (const node of document.querySelectorAll(`[${ITEM}]:not([${UI}])`)) if (!liveItems.has(node)) { node.removeAttribute(ITEM); node.removeAttribute(HIDDEN); }
    for (const box of document.querySelectorAll('.pff-cl-folder')) if (!boxes.has(box)) box.remove();
    const bars = new Set(), collapsed = new Set();
    for (const info of rows) {
      const { block } = info, parent = block.parentElement;
      if (!parent) continue;
      for (const node of info.blocks) { node.setAttribute(TABS, ''); collapsed.add(node); }
      let bar = parent.querySelector(':scope > .pff-cl-bar');
      if (!bar) bar = el('div', { class: 'pff-cl-bar' });
      if (bar.previousSibling !== block) block.after(bar);
      barInfo.set(bar, info);
      renderBar(bar, info, filter === 'all' ? null : shown.get(info) || 0, unloadedOf.get(info) || []);
      bars.add(bar);
    }
    for (const node of document.querySelectorAll(`[${TABS}]`)) if (!collapsed.has(node)) node.removeAttribute(TABS);
    for (const bar of document.querySelectorAll('.pff-cl-bar')) if (!bars.has(bar)) bar.remove();
    if (menu && menuFor && !menuFor.isConnected) closeMenu();
    // Our own insertions are not news. Anything that removes them later, such
    // as React re-rendering the list, is, and schedules the next pass.
    observer?.takeRecords(); watchRoots();
  }
  function watchRoots() {
    detail?.takeRecords();
    if (!detail || roots.size === watched.size && [...roots].every(root => watched.has(root))) return;
    detail.disconnect(); watched = new Set(roots);
    for (const root of roots) if (root) detail.observe(root, { subtree: true, attributes: true, characterData: true, attributeFilter: ['aria-selected', 'aria-label', 'href', 'class', 'style'] });
  }
  // Facebook rewrites the list often. A short debounce keeps the work to one
  // pass per burst of changes.
  function schedule(force) {
    if (!enabled) return;
    if (force) for (const node of document.querySelectorAll('.pff-cl-bar,.pff-cl-folder')) delete node.dataset.key;
    if (!scanTimer) scanTimer = setTimeout(scan, 120);
  }
  function setFilter(value, rescan = true) {
    filter = value;
    if (rescan) schedule(true);
  }

  // ---- menus --------------------------------------------------------------
  function closeMenu(focus) {
    if (!menu) return;
    menu.remove(); menu = null;
    const button = menuFor; menuFor = null;
    button?.setAttribute('aria-expanded', 'false');
    if (focus && button?.isConnected) button.focus();
  }
  function showMenu(button, focus, build) {
    closeMenu();
    menu = el('div', { class: 'pff-cl-menu', role: 'menu' });
    build(menu);
    if (lastError) menu.append(el('p', { class: 'pff-cl-error', role: 'alert' }, t('labelSaveFailed', { error: errorText(lastError) })));
    const theme = getComputedStyle(button);
    menu.dir = theme.direction;
    for (const property of STYLE_TEXT.matchAll(/var\((--[\w-]+)/g)) {
      const value = theme.getPropertyValue(property[1]);
      if (value) menu.style.setProperty(property[1], value);
    }
    document.body.append(menu);
    menuFor = button; button.setAttribute('aria-expanded', 'true');
    place();
    if (focus) (menu.querySelector('[aria-checked=true]') || menu.querySelector('button'))?.focus();
  }
  function place() {
    if (!menu || !menuFor) return;
    const box = menuFor.getBoundingClientRect(), width = menu.offsetWidth, height = menu.offsetHeight;
    menu.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, box.right - width))}px`;
    menu.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, box.bottom + 4 + height > innerHeight ? box.top - height - 4 : box.bottom + 4))}px`;
  }
  const caption = text => el('p', { class: 'pff-cl-caption', role: 'presentation' }, text);
  const separator = () => el('hr', { 'aria-hidden': 'true' });
  function radio(attributes, label, checked, color, glyph) {
    const item = el('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(checked), ...attributes }, label);
    if (color) { item.style.setProperty('--pff-cl-color', color); item.prepend(el('span', { class: 'pff-cl-dot', 'aria-hidden': 'true' })); }
    if (glyph) item.prepend(el('span', { class: 'pff-cl-glyph', 'aria-hidden': 'true' }, glyph));
    return item;
  }
  const action = (attributes, label) => el('button', { type: 'button', role: 'menuitem', ...attributes }, label);
  // The chat menu: its label, its folder, and making new ones on the spot.
  function openChatMenu(button, focus) {
    const thread = button.dataset.thread, label = threads[thread], folder = folderOf[thread];
    showMenu(button, focus, menu => {
      menu.setAttribute('aria-label', t('labelButton'));
      menu.dataset.thread = thread;
      menu.append(caption(t('labelsCaption')));
      for (const category of categories) menu.append(radio({ 'data-category': category.id }, nameOf(category), label === category.id, category.color));
      menu.append(action({ 'data-create': 'category', class: 'pff-cl-create' }, t('labelCreate')));
      menu.append(separator(), caption(t('foldersCaption')));
      for (const item of folders) menu.append(radio({ 'data-folder': item.id }, item.name, folder === item.id, null, item.icon));
      menu.append(action({ 'data-create': 'folder', class: 'pff-cl-create' }, t('folderCreate')));
      if (label || folder) {
        menu.append(separator());
        if (label) menu.append(action({ 'data-category': '' }, t('labelRemove')));
        if (folder) menu.append(action({ 'data-folder': '' }, t('folderLeave')));
      }
      menu.append(separator(), action({ 'data-manage': '' }, t('labelManage')));
    });
  }
  // The folder menu: rename, change the icon, delete.
  function openFolderMenu(button, focus) {
    const folder = folders.find(item => item.id === button.dataset.folderMenu);
    if (!folder) return;
    showMenu(button, focus, menu => {
      menu.setAttribute('aria-label', t('folderOptions', { name: folder.name }));
      menu.dataset.folder = folder.id;
      menu.append(action({ 'data-rename': folder.id }, t('folderRename')));
      menu.append(caption(t('folderIcon')));
      const grid = el('div', { class: 'pff-cl-icons', role: 'group', 'aria-label': t('folderIcon') });
      for (const icon of FOLDER_ICONS) grid.append(el('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(folder.icon === icon), 'data-icon': icon, 'aria-label': icon, title: icon }, icon));
      menu.append(grid);
      menu.append(action({ 'data-custom-icon': folder.id }, t('folderIconCustom')));
      menu.append(separator(), action({ 'data-delete-folder': folder.id, class: 'pff-cl-danger' }, t('folderDelete')));
      menu.append(separator(), action({ 'data-manage': '' }, t('labelManage')));
    });
  }
  // A small text field that takes the place of the menu item that asked for it.
  function askText(item, { placeholder, value = '', max = MAX_NAME, submit }) {
    const form = el('form', { class: 'pff-cl-ask' });
    const input = el('input', { type: 'text', maxlength: String(max), placeholder, 'aria-label': placeholder });
    input.value = value;
    const ok = el('button', { type: 'submit', class: 'pff-cl-ok' }, t('labelOk'));
    form.append(input, ok);
    form.addEventListener('submit', event => {
      event.preventDefault(); event.stopPropagation();
      const text = input.value.trim();
      if (!text) { input.focus(); return; }
      closeMenu(true); submit(text);
    });
    item.replaceWith(form);
    place();
    input.focus(); input.select();
  }
  async function assign(thread, field, id, trigger, focus) {
    if (!checkAccount() || !account) return;
    const epoch = identity;
    // Shown at once; the worker's answer (or a later update) is the truth.
    const map = field === 'folder' ? folderOf : threads, previous = map[thread], next = { ...map };
    if (id) next[thread] = id; else delete next[thread];
    if (field === 'folder') folderOf = next; else threads = next;
    schedule(true);
    try {
      const result = field === 'folder' ? await rpc({ type: 'labelEdit', op: 'assignFolder', account, thread, folder: id })
        : await rpc({ type: 'labelAssign', account, thread, category: id });
      if (stillCurrent(epoch)) { readSequence++; acceptLabels(result.labels); lastError = ''; }
    } catch (error) {
      if (!stillCurrent(epoch)) return;
      lastError = error.message;
      const back = { ...(field === 'folder' ? folderOf : threads) };
      if (previous) back[thread] = previous; else delete back[thread];
      if (field === 'folder') folderOf = back; else threads = back;
      schedule(true);
      if (trigger?.isConnected) openChatMenu(trigger, focus);
    }
  }
  // Our copies of Messenger's tabs press the real (collapsed) ones. A label
  // shows its chats out of "All", so "All" is selected under it first.
  function pressTab(chip, info) {
    if (!info) return;
    const tabs = [...info.tablist.querySelectorAll('[role=tab]')];
    if (chip.dataset.tab != null) { setFilter('all'); tabs[Number(chip.dataset.tab)]?.click(); return; }
    if (chip.dataset.filter) {
      if (tabs[0] && tabs[0].getAttribute('aria-selected') !== 'true') tabs[0].click();
      setFilter(chip.dataset.filter); return;
    }
    if (chip.dataset.open) openFromMenu(info, chip.dataset.open);
  }
  // Requests and archived chats have no tab of their own; Messenger opens them
  // from its options menu, which works in the popover too. Requests also have
  // an address to fall back on.
  async function openFromMenu(info, kind) {
    if (info.options?.isConnected) {
      const visibleMenus = () => [...document.querySelectorAll('[role=menu]:not([data-pff-cl-ui])')].filter(node => node.getClientRects().length);
      const alreadyOpen = new Set(visibleMenus()), epoch = identity;
      info.options.click();
      for (let tries = 0; tries < 30; tries++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        if (!stillCurrent(epoch) || !info.options.isConnected) return;
        const controlled = info.options.getAttribute('aria-controls') || info.options.getAttribute('aria-owns');
        const menus = visibleMenus().filter(node => controlled ? node.id === controlled : !alreadyOpen.has(node));
        if (menus.length > 1) return;
        const items = [...menus[0]?.querySelectorAll('[role=menuitem]') || []];
        if (!items.length) continue;
        const matches = items.filter(node => MENU_ITEMS[kind].test((node.getAttribute('aria-label') || node.textContent).trim()));
        if (matches.length === 1) matches[0].click();
        return;
      }
      // The menu opened but its wording is unknown: the user picks from it.
      return;
    }
    if (kind === 'requests') location.assign(/(^|\.)messenger\.com$/.test(location.hostname) ? '/requests/' : '/messages/requests/');
  }
  // A copy in an open folder clicks the real chat row, hidden in the list.
  function openMember(member) {
    const grid = member.closest('[role=grid]') || document;
    const real = [...grid.querySelectorAll(`[${ROW}="${CSS.escape(member.dataset.thread)}"]`)].find(row => !row.closest(`[${UI}]`));
    const anchor = [...real?.querySelectorAll('a[href]') || []].find(link => threadIdFromHref(link.href, location.origin) === member.dataset.thread);
    anchor?.click();
  }
  const stop = event => { event.preventDefault(); event.stopPropagation(); };
  const KEYS = ['keydown', 'keyup', 'keypress', 'beforeinput', 'input'];
  const OURS = '.pff-cl-tag,.pff-cl-bar,.pff-cl-menu,.pff-cl-folder';
  const QUIET = `[${UI}],[role=article],[role=log],[role=feed]`;
  // Capture phase, so Facebook's own row handlers never see these clicks.
  function onPointer(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const owned = target.closest(OURS);
    if (owned && !checkAccount()) return;
    if (owned) {
      event.stopPropagation();
      // Text fields in our menus need the default mouse behavior to focus.
      if (event.type !== 'pointerdown' && !target.closest('input, form')) event.preventDefault();
    }
    if (event.type !== 'click') return;
    if (!owned) { if (menu) closeMenu(); return; }
    const keyboard = event.detail === 0;
    const tag = target.closest('.pff-cl-tag');
    if (tag) { stop(event); if (menuFor === tag) closeMenu(); else openChatMenu(tag, keyboard); return; }
    const more = target.closest('[data-folder-menu]');
    if (more) { stop(event); if (menuFor === more) closeMenu(); else openFolderMenu(more, keyboard); return; }
    const toggle = target.closest('[data-toggle]');
    if (toggle) { stop(event); const id = toggle.dataset.toggle; if (expanded.has(id)) expanded.delete(id); else expanded.add(id); schedule(true); return; }
    const missing = target.closest('[data-open-thread]');
    if (missing) { stop(event); openThread(missing.dataset.openThread, missing.closest('[role=grid]') || missing.closest('.pff-cl-bar')?.parentElement); return; }
    const member = target.closest('.pff-cl-member');
    if (member) { stop(event); openMember(member); return; }
    const chip = target.closest('.pff-cl-chip');
    if (chip) { stop(event); pressTab(chip, barInfo.get(chip.closest('.pff-cl-bar'))); return; }
    if (!menu || !target.closest('.pff-cl-menu')) { if (menu) closeMenu(); return; }
    if (target.closest('form, input')) return;
    const item = target.closest('button');
    if (!item) return;
    stop(event);
    const thread = menu.dataset.thread, folderId = menu.dataset.folder, data = item.dataset;
    if (data.manage != null) { closeMenu(); rpc({ type: 'openLabels', account }).catch(() => {}); return; }
    if (data.create === 'category') {
      askText(item, { placeholder: t('labelNew'), submit: name => edit({ op: 'createCategory', name, thread }) }); return;
    }
    if (data.create === 'folder') {
      askText(item, { placeholder: t('folderNew'), submit: name => { edit({ op: 'createFolder', name, thread }); } }); return;
    }
    if (thread && data.category != null) { const trigger = menuFor; closeMenu(keyboard); assign(thread, 'category', data.category || null, trigger, keyboard); return; }
    if (thread && data.folder != null) { const trigger = menuFor; closeMenu(keyboard); assign(thread, 'folder', data.folder || null, trigger, keyboard); return; }
    if (data.rename) {
      const folder = folders.find(entry => entry.id === data.rename);
      askText(item, { placeholder: t('folderName'), value: folder?.name, submit: name => edit({ op: 'updateFolder', id: data.rename, name }) }); return;
    }
    if (data.icon && folderId) { closeMenu(keyboard); edit({ op: 'updateFolder', id: folderId, icon: data.icon }); return; }
    if (data.customIcon) {
      askText(item, { placeholder: t('folderIconPrompt'), max: 16, submit: icon => edit({ op: 'updateFolder', id: data.customIcon, icon }) }); return;
    }
    if (data.deleteFolder) { closeMenu(); expanded.delete(data.deleteFolder); edit({ op: 'deleteFolder', id: data.deleteFolder }); }
  }
  function onKey(event) {
    const inMenu = menu && event.target instanceof Node && menu.contains(event.target);
    // Typing in our fields must not reach Facebook's keyboard shortcuts.
    if (inMenu && event.target.matches?.('input')) {
      event.stopPropagation();
      if (event.type === 'keydown' && event.key === 'Escape') { event.preventDefault(); closeMenu(true); }
      return;
    }
    if (event.type !== 'keydown' || !menu || !inMenu && event.target !== menuFor) return;
    if (event.key === 'Escape') { stop(event); closeMenu(true); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const items = [...menu.querySelectorAll('button')], index = items.indexOf(document.activeElement);
      stop(event); items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    }
  }
  const onScroll = event => { if (menu && !(event.target instanceof Node && menu.contains(event.target))) closeMenu(); };

  // ---- styles -------------------------------------------------------------
  // Facebook's own color variables, so light and dark mode follow the page.
  const STYLE_TEXT = `
[${HIDDEN}]{display:none!important}
[data-pff-cl-rel]{position:relative!important}
[data-pff-cl-cat]::before{content:'';position:absolute;left:2px;top:22%;bottom:22%;width:3px;border-radius:3px;background:var(--pff-cl-color);pointer-events:none}
.pff-cl-tag{position:absolute;right:80px;top:50%;transform:translateY(-50%);z-index:2;display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;cursor:pointer;opacity:0;color:var(--secondary-icon,#65686c);background:var(--card-background,#fff);box-shadow:0 1px 3px rgba(0,0,0,.18)}
[role=row]:hover>.pff-cl-tag,.pff-cl-tag:focus-visible,.pff-cl-tag[aria-expanded=true]{opacity:1}
[data-pff-cl-cat]>.pff-cl-tag{color:var(--pff-cl-color)}
.pff-cl-tag:hover{background:var(--secondary-button-background,#e2e5e9)}
.pff-cl-tag svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.pff-cl-tag:focus-visible,.pff-cl-chip:focus-visible,.pff-cl-menu button:focus-visible{outline:2px solid var(--accent,#0866ff);outline-offset:2px}
[${TABS}]{height:0!important;min-height:0!important;margin:0!important;padding:0!important;border:0!important;overflow:hidden!important;visibility:hidden!important}
.pff-cl-bar{flex:none;padding:0 16px 8px;font-family:inherit}
.pff-cl-tabs{display:flex;flex-wrap:wrap;gap:2px 4px;align-items:center}
.pff-cl-chip{flex:none;display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 10px;border:0;border-radius:18px;background:transparent;color:var(--primary-text,#080809);font-family:inherit;font-size:15px;font-weight:600;line-height:1;cursor:pointer;white-space:nowrap;max-width:100%;box-sizing:border-box;overflow:hidden}
.pff-cl-chip-text{min-width:0;overflow:hidden;text-overflow:ellipsis}
.pff-cl-chip:hover{background:var(--hover-overlay,rgba(0,0,0,.05))}
.pff-cl-chip[aria-pressed=true]{background:var(--primary-deemphasized-button-background,#ddedfe);color:var(--primary-deemphasized-button-text,#0064d1)}
.pff-cl-dot{width:8px;height:8px;border-radius:50%;background:var(--pff-cl-color);flex:none}
.pff-cl-empty{margin:8px 2px 0;font-size:12px;line-height:1.4;color:var(--secondary-text,#65686c)}
.pff-cl-menu{position:fixed;z-index:2147483000;box-sizing:border-box;width:max-content;min-width:min(200px,calc(100vw - 16px));max-width:min(280px,calc(100vw - 16px));max-height:calc(100vh - 16px);overflow:auto;overscroll-behavior:contain;padding:6px;border-radius:10px;background:var(--card-background,#fff);color:var(--primary-text,#080809);box-shadow:0 12px 28px rgba(0,0,0,.2),0 2px 4px rgba(0,0,0,.1);font:14px/1.3 system-ui,-apple-system,'Segoe UI',sans-serif}
.pff-cl-menu button{display:flex;align-items:center;gap:10px;width:100%;min-height:36px;padding:6px 10px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:start;cursor:pointer}
.pff-cl-menu button:hover{background:var(--hover-overlay,rgba(0,0,0,.05))}
.pff-cl-menu [aria-checked=true]{font-weight:600}
.pff-cl-menu [aria-checked=true]::after{content:'✓';margin-left:auto;color:var(--accent,#0866ff)}
.pff-cl-menu hr{border:0;border-top:1px solid var(--divider,#d0d3d7);margin:4px 2px}
.pff-cl-error{margin:6px 10px;font-size:12px;color:var(--error-text,#d31f2a)}
.pff-cl-folder{position:relative;margin:0 8px;border-radius:8px}
.pff-cl-folder-head{position:relative;display:flex;align-items:center}
.pff-cl-folder-toggle{flex:1;display:flex;align-items:center;gap:12px;min-width:0;padding:8px;border:0;border-radius:8px;background:transparent;color:var(--primary-text,#080809);font-family:inherit;text-align:left;cursor:pointer}
.pff-cl-folder-toggle:hover{background:var(--hover-overlay,rgba(0,0,0,.05))}
.pff-cl-folder-icon{flex:none;display:grid;place-items:center;width:56px;height:56px;border-radius:50%;background:var(--secondary-button-background,#e2e5e9);font-size:28px;line-height:1}
.pff-cl-folder-text{flex:1;display:flex;flex-direction:column;gap:2px;min-width:0}
.pff-cl-folder-text strong{font-size:15px;font-weight:500;line-height:1.33;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pff-cl-folder-text small{font-size:13px;line-height:1.23;color:var(--secondary-text,#65686c)}
.pff-cl-unread .pff-cl-folder-text strong{font-weight:700}
.pff-cl-unread::after{content:'';flex:none;width:12px;height:12px;border-radius:50%;background:var(--accent,#0866ff);margin-right:40px}
.pff-cl-folder-toggle>svg{flex:none;width:20px;height:20px;margin-right:40px;fill:none;stroke:var(--secondary-icon,#65686c);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;transition:transform .15s}
.pff-cl-unread>svg{margin-right:0}
.pff-cl-folder-toggle[aria-expanded=true]>svg{transform:rotate(180deg)}
.pff-cl-folder-more{position:absolute;right:8px;top:50%;transform:translateY(-50%);display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;cursor:pointer;color:var(--secondary-icon,#65686c);background:var(--card-background,#fff);box-shadow:0 1px 3px rgba(0,0,0,.18);opacity:0}
.pff-cl-folder-head:hover .pff-cl-folder-more,.pff-cl-folder-more:focus-visible,.pff-cl-folder-more[aria-expanded=true]{opacity:1}
.pff-cl-folder-more svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:3;stroke-linecap:round}
.pff-cl-folder-members{margin-left:16px;border-left:2px solid var(--divider,#d0d3d7)}
.pff-cl-folder-members:empty{display:none}
.pff-cl-member{position:relative;cursor:pointer}
.pff-cl-folder-toggle:focus-visible,.pff-cl-folder-more:focus-visible{outline:2px solid var(--accent,#0866ff);outline-offset:-2px}
.pff-cl-missing{display:flex;align-items:center;gap:12px;width:100%;min-width:0;padding:6px 8px;border:0;border-radius:8px;background:transparent;color:var(--primary-text,#080809);font-family:inherit;text-align:left;cursor:pointer}
.pff-cl-missing:hover{background:var(--hover-overlay,rgba(0,0,0,.05))}
.pff-cl-missing:focus-visible{outline:2px solid var(--accent,#0866ff);outline-offset:-2px}
.pff-cl-initial{flex:none;display:grid;place-items:center;width:40px;height:40px;border-radius:50%;background:var(--secondary-button-background,#e2e5e9);font-size:16px;font-weight:600;color:var(--secondary-text,#65686c)}
.pff-cl-missing-text{display:flex;flex-direction:column;gap:2px;min-width:0}
.pff-cl-missing-text strong{font-size:15px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pff-cl-missing-text small{font-size:12px;color:var(--secondary-text,#65686c)}
.pff-cl-unloaded{margin-top:4px;max-height:280px;overflow:auto}
.pff-cl-caption{margin:4px 10px 2px;font-size:12px;font-weight:600;color:var(--secondary-text,#65686c)}
.pff-cl-glyph{width:20px;text-align:center;flex:none;font-size:16px}
.pff-cl-create{color:var(--accent,#0866ff)!important}
.pff-cl-danger{color:var(--error-text,#d31f2a)!important}
.pff-cl-icons{display:grid;grid-template-columns:repeat(6,1fr);gap:2px;padding:2px 4px}
.pff-cl-menu .pff-cl-icons button{justify-content:center;width:auto;min-height:34px;padding:0;font-size:18px}
.pff-cl-menu .pff-cl-icons [aria-checked=true]{background:var(--primary-deemphasized-button-background,#ddedfe)}
.pff-cl-menu .pff-cl-icons [aria-checked=true]::after{content:none}
.pff-cl-ask{display:flex;gap:6px;padding:4px}
.pff-cl-ask input{flex:1;min-width:0;height:32px;padding:0 10px;border:1px solid var(--divider,#d0d3d7);border-radius:6px;background:var(--comment-background,var(--card-background,#fff));color:inherit;font:inherit}
.pff-cl-ask input:focus{outline:2px solid var(--accent,#0866ff);outline-offset:-1px;border-color:transparent}
.pff-cl-menu .pff-cl-ok{width:auto;min-height:32px;padding:0 12px;justify-content:center;background:var(--primary-deemphasized-button-background,#ddedfe);color:var(--primary-deemphasized-button-text,#0064d1);font-weight:600}
`;
  function ensureStyle() {
    if (style?.isConnected) return;
    style = el('style', {}, STYLE_TEXT);
    (document.head || document.documentElement).append(style);
  }

  // ---- lifecycle ----------------------------------------------------------
  function start() {
    if (!observer) {
      // Across the page only added and removed nodes matter: a chat list may
      // appear anywhere. Text, class and style changes are followed inside the
      // known lists alone, so the busy rest of Facebook costs next to nothing.
      observer = new MutationObserver(records => {
        // A pass is already on its way and will see these changes too.
        if (scanTimer) return;
        for (const record of records) {
          const node = record.target;
          if (!(node instanceof Element) || node.closest(QUIET)) continue;
          if ([...roots].some(root => root.contains(node)) ||
              [...record.addedNodes, ...record.removedNodes].some(child => child instanceof Element &&
                (child.matches('[role=tablist],[role=grid]') || child.querySelector('[role=tablist],[role=grid]')))) {
            schedule(); return;
          }
        }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
      detail = new MutationObserver(records => {
        if (scanTimer) return;
        const checked = new Set();
        for (const record of records) {
          const node = record.target instanceof Element ? record.target : record.target.parentElement;
          if (!node || checked.has(node)) continue;
          checked.add(node);
          if (!node.closest(QUIET)) { schedule(); return; }
        }
      });
    }
    for (const type of ['pointerdown', 'mousedown', 'click']) addEventListener(type, onPointer, true);
    for (const type of KEYS) addEventListener(type, onKey, true);
    addEventListener('scroll', onScroll, true);
    addEventListener('resize', onResize);
    watchdog = setInterval(() => {
      if (!chrome.runtime?.id) { enabled = false; shutdown(); }
      else checkAccount();
    }, 500);
    schedule(true);
  }
  const onResize = () => closeMenu();
  function restoreRow(row) {
    for (const name of [ROW, 'data-pff-cl-cat', 'data-pff-cl-rel']) row.removeAttribute(name);
    row.style.removeProperty('--pff-cl-color');
    row.querySelector(':scope > .pff-cl-tag')?.remove();
  }
  function shutdown() {
    clearInterval(watchdog);
    clearTimeout(scanTimer); scanTimer = null;
    clearTimeout(nameTimer); nameTimer = null;
    identity++; account = null; unsavedNames = {}; unsavedRoutes = {}; roots = new Set();
    observer?.disconnect(); observer = null; detail?.disconnect(); detail = null; watched = new Set();
    for (const type of ['pointerdown', 'mousedown', 'click']) removeEventListener(type, onPointer, true);
    for (const type of KEYS) removeEventListener(type, onKey, true);
    removeEventListener('scroll', onScroll, true);
    removeEventListener('resize', onResize);
    restoreList();
  }
  function restoreList() {
    closeMenu();
    for (const node of document.querySelectorAll(`[${UI}]`)) node.remove();
    for (const node of document.querySelectorAll(`[${ROW}],[${ITEM}],[${HIDDEN}],[${TABS}],[data-pff-cl-cat],[data-pff-cl-rel]`)) {
      for (const name of [ROW, ITEM, HIDDEN, TABS, 'data-pff-cl-cat', 'data-pff-cl-rel']) node.removeAttribute(name);
      node.style?.removeProperty('--pff-cl-color');
    }
  }
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === 'configUpdate') applySettings(message.settings, message.strings);
    else if (message?.type === 'labelsUpdate' && enabled) loadLabels();
  });
  // A Facebook account switch keeps the tab; check the account on focus.
  addEventListener('focus', () => { if (enabled) checkAccount(); });
  loadConfig();
})();
