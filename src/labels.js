import { accountId } from './shared.js';
import { BUILTIN_NAMES, FOLDER_ICONS, MAX_NAME, threadIdFromHref, visibleFor } from './labels-core.js';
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
    requests: /đang chờ|request|solicitud|demande|anfrage|richiest|solicitaç|permintaan|คำขอ|istek|prośb|запрос|リクエスト|요청|請求|请求/i,
    archived: /lưu trữ|archiv|arquivad|arsip|เก็บถาวร|arşiv|архив|アーカイブ|보관|封存|归档/i,
  };
  const barInfo = new WeakMap(), expanded = new Set(), placed = new WeakSet();
  let enabled = false, language = 'en', categories = [], folders = [], threads = {}, folderOf = {}, names = {}, account = null, filter = 'all';
  let nameTimer = null, unsavedNames = {};
  let observer = null, scanTimer = null, menu = null, menuFor = null, style = null, lastError = '';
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
    names = labels.names && typeof labels.names === 'object' ? labels.names : {};
    if (filter !== 'all' && filter !== 'none' && !categories.some(item => item.id === filter)) setFilter('all', false);
    schedule(true);
  }
  async function loadLabels() {
    account = accountId();
    if (!account) return;
    try { acceptLabels((await rpc({ type: 'labels', account })).labels); lastError = ''; }
    catch (error) { lastError = error.message; }
  }
  async function edit(change) {
    try { const result = await rpc({ type: 'labelEdit', account, ...change }); acceptLabels(result.labels); lastError = ''; return result; }
    catch (error) { lastError = error.message; schedule(true); return null; }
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
    if (enabled && !wasEnabled) { start(); loadLabels(); }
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
      if (!list.some(entry => entry.row === row)) list.push({ row, thread });
    }
    for (const [grid, rows] of lists) {
      let parent = rows.length > 1 ? rows[0].row.parentElement : null;
      while (parent && !rows.every(entry => parent.contains(entry.row))) parent = parent.parentElement;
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
  function tabRows() {
    const scopes = new Map();
    for (const tablist of document.querySelectorAll('[role=tablist]')) {
      if (tablist.closest(`[${UI}]`) || tablist.querySelectorAll('[role=tab]').length < 3) continue;
      const scope = tablist.closest('[role=navigation],[role=dialog]');
      if (!scope) continue;
      if (!scopes.has(scope)) scopes.set(scope, []);
      scopes.get(scope).push(tablist);
    }
    return [...scopes].map(([scope, tablists]) => {
      const tablist = tablists.at(-1);
      const list = [...scope.querySelectorAll('[role=tabpanel],[role=grid]')].find(node => tablist.compareDocumentPosition(node) & FOLLOWS);
      const blocks = tablists.map(node => {
        let block = node;
        if (list) while (block.parentElement && !block.parentElement.contains(list)) block = block.parentElement;
        else block = node.parentElement;
        // Never collapse anything that also holds the search box or the header.
        return block.querySelector('[role=combobox],input,h1,h2') ? node.parentElement : block;
      });
      const options = [...scope.querySelectorAll('[role=button][aria-haspopup]')].find(node => !node.closest(`[role=tablist],[role=row],[${UI}]`) &&
        (node.compareDocumentPosition(tablist) & FOLLOWS));
      return { scope, tablist, blocks: [...new Set(blocks)], block: blocks.at(-1), options };
    });
  }
  // A chat list is filtered only under a main tab row: message requests have
  // their own two-tab row nearer to them, and stay unfiltered.
  function tabRowOf(grid, rows) {
    const nearest = [...rows.find(info => info.scope.contains(grid))?.scope.querySelectorAll('[role=tablist]') || []]
      .filter(node => !node.closest(`[${UI}]`) && (node.compareDocumentPosition(grid) & FOLLOWS)).at(-1);
    return nearest && nearest.querySelectorAll('[role=tab]').length >= 3 ? rows.find(info => info.scope.contains(grid)) : null;
  }

  // ---- chats that are filed but not loaded --------------------------------
  // Messenger keeps only part of the list in the page. A filed chat's name, as
  // the list shows it, is remembered so it can be listed while it is not loaded.
  function rowName(row) {
    const link = row.querySelector('a[href*="/t/"]');
    if (!link) return '';
    const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.data.trim();
      if (text && !walker.currentNode.parentElement?.closest(`[${UI}]`)) return text.slice(0, MAX_NAME);
    }
    return '';
  }
  function noteName(thread, row) {
    if (!threads[thread] && !folderOf[thread]) return;
    const name = rowName(row);
    if (!name || names[thread] === name || unsavedNames[thread] === name) return;
    unsavedNames[thread] = name;
    if (!nameTimer) nameTimer = setTimeout(saveNames, 1500);
  }
  async function saveNames() {
    nameTimer = null;
    const batch = unsavedNames; unsavedNames = {};
    if (!account || !Object.keys(batch).length) return;
    names = { ...names, ...batch };
    try { await rpc({ type: 'labelNames', account, names: batch }); } catch { /* shown again on the next pass */ }
  }
  const nameFor = thread => names[thread] || t('chatFallback', { id: thread.length > 12 ? thread.slice(-6) : thread });
  // Opens a chat that is not in the page: a link inside the list, clicked, lets
  // Messenger open it the way it opens its own links.
  function openThread(thread, near) {
    const prefix = /(^|\.)messenger\.com$/.test(location.hostname) ? '/t/' : '/messages/t/';
    const link = el('a', { href: `${prefix}${encodeURIComponent(thread)}/`, [HIDDEN]: '' });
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
  function renderBar(bar, info, visibleCount, unloaded = []) {
    const tabs = [...info.tablist.querySelectorAll('[role=tab]')].map(tab => ({ text: tab.textContent.trim(), selected: tab.getAttribute('aria-selected') === 'true' }));
    const key = JSON.stringify([language, filter, categories, tabs, !!info.options, visibleCount === 0, unloaded.map(nameFor)]);
    if (bar.dataset.key === key) return;
    bar.dataset.key = key;
    bar.replaceChildren();
    const row = el('div', { class: 'pff-cl-tabs', role: 'toolbar', 'aria-label': t('labelBar') });
    const add = (attributes, label, pressed, color) => {
      const button = el('button', { type: 'button', class: 'pff-cl-chip', 'aria-pressed': String(pressed), ...attributes }, label);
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
      more.append(el('p', { class: 'pff-cl-empty' }, t('labelUnloaded', { count: unloaded.length })), ...unloaded.slice(0, 30).map(missingButton));
      bar.append(more);
    } else if (visibleCount === 0) bar.append(el('p', { class: 'pff-cl-empty', role: 'status' }, t('labelEmpty')));
  }
  // Marks one chat row and says whether it passes the label filter.
  function decorate({ row, item, thread }, filtered) {
    const category = categoryOf(thread);
    if (row.getAttribute(ROW) !== thread) row.setAttribute(ROW, thread);
    item.setAttribute(ITEM, '');
    if (category) { row.setAttribute('data-pff-cl-cat', category.id); row.style.setProperty('--pff-cl-color', category.color); }
    else if (row.hasAttribute('data-pff-cl-cat')) { row.removeAttribute('data-pff-cl-cat'); row.style.removeProperty('--pff-cl-color'); }
    // Reading a computed style forces a style pass, so each row is checked once.
    if (!placed.has(row)) { placed.add(row); if (getComputedStyle(row).position === 'static') row.setAttribute('data-pff-cl-rel', ''); }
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
  const unread = row => [...row.querySelectorAll('span')].some(span => !span.children.length && span.textContent.trim() && Number(getComputedStyle(span).fontWeight) >= 600);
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
  function renderFolder(folder, members, visible, missing, last) {
    const first = members[0]?.item, parent = (first || last).parentElement;
    let box = parent.querySelector(`:scope > .pff-cl-folder[data-folder="${CSS.escape(folder.id)}"]`);
    if (!box) box = el('div', { class: 'pff-cl-folder', 'data-folder': folder.id });
    if (first) { if (box.nextSibling !== first) parent.insertBefore(box, first); }
    else if (box.previousSibling !== last) last.after(box);
    const open = expanded.has(folder.id), hasUnread = visible.some(entry => unread(entry.row)), count = visible.length + missing.length;
    const key = JSON.stringify([language, folder, count, hasUnread, open]);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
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
  function scan() {
    scanTimer = null;
    if (!enabled || !account) return;
    ensureStyle();
    const lists = collect(), rows = tabRows(), shown = new Map(), boxes = new Set(), unloadedOf = new Map();
    for (const [grid, entries] of lists) {
      const info = tabRowOf(grid, rows);
      let count = 0;
      const byFolder = new Map();
      const loaded = new Set();
      for (const entry of entries) {
        loaded.add(entry.thread); noteName(entry.thread, entry.row);
        const passes = decorate(entry, !!info), folder = info && folderFor(entry.thread);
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
        for (const thread of new Set([...Object.keys(folderOf), ...Object.keys(threads)])) {
          if (loaded.has(thread) || !visibleFor(filter, threads[thread])) continue;
          const folder = folderFor(thread);
          if (folder) { if (!missingIn.has(folder)) missingIn.set(folder, []); missingIn.get(folder).push(thread); }
          else if (filter !== 'all' && filter !== 'none') unloaded.push(thread);
        }
        for (const folder of missingIn.keys()) if (!byFolder.has(folder)) byFolder.set(folder, { members: [], visible: [] });
        const last = entries.at(-1)?.item;
        for (const folder of folders) {
          const group = byFolder.get(folder);
          if (!group || !last) continue;
          const missing = missingIn.get(folder) || [];
          const box = renderFolder(folder, group.members, group.visible, missing, last);
          if (group.visible.length || missing.length) box.removeAttribute(HIDDEN); else box.setAttribute(HIDDEN, '');
          boxes.add(box);
        }
        shown.set(info, (shown.get(info) || 0) + count);
        unloadedOf.set(info, unloaded);
      }
    }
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
    observer?.takeRecords();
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
    document.body.append(menu);
    menuFor = button; button.setAttribute('aria-expanded', 'true');
    place();
    if (focus) (menu.querySelector('[aria-checked=true]') || menu.querySelector('button'))?.focus();
  }
  function place() {
    if (!menu || !menuFor) return;
    const box = menuFor.getBoundingClientRect(), width = menu.offsetWidth, height = menu.offsetHeight;
    menu.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, box.right - width))}px`;
    menu.style.top = `${box.bottom + 4 + height > innerHeight ? Math.max(8, box.top - height - 4) : box.bottom + 4}px`;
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
  async function assign(thread, field, id) {
    // Shown at once; the worker's answer (or a later update) is the truth.
    const map = field === 'folder' ? folderOf : threads, previous = map[thread], next = { ...map };
    if (id) next[thread] = id; else delete next[thread];
    if (field === 'folder') folderOf = next; else threads = next;
    schedule(true);
    try {
      const result = field === 'folder' ? await rpc({ type: 'labelEdit', op: 'assignFolder', account, thread, folder: id })
        : await rpc({ type: 'labelAssign', account, thread, category: id });
      acceptLabels(result.labels); lastError = '';
    } catch (error) {
      lastError = error.message;
      const back = { ...(field === 'folder' ? folderOf : threads) };
      if (previous) back[thread] = previous; else delete back[thread];
      if (field === 'folder') folderOf = back; else threads = back;
      schedule(true);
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
      info.options.click();
      for (let tries = 0; tries < 30; tries++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        const item = [...document.querySelectorAll('[role=menu] [role=menuitem]')].find(node => MENU_ITEMS[kind].test(node.textContent));
        if (item) { item.click(); return; }
      }
      // The menu opened but its wording is unknown: the user picks from it.
      if (document.querySelector('[role=menu] [role=menuitem]')) return;
    }
    if (kind === 'requests') location.assign(/(^|\.)messenger\.com$/.test(location.hostname) ? '/requests/' : '/messages/requests/');
  }
  // A copy in an open folder clicks the real chat row, hidden in the list.
  function openMember(member) {
    const grid = member.closest('[role=grid]') || document;
    const real = [...grid.querySelectorAll(`[${ROW}="${CSS.escape(member.dataset.thread)}"]`)].find(row => !row.closest(`[${UI}]`));
    real?.querySelector('a[href]')?.click();
  }
  const stop = event => { event.preventDefault(); event.stopPropagation(); };
  const KEYS = ['keydown', 'keyup', 'keypress', 'beforeinput', 'input'];
  const OURS = '.pff-cl-tag,.pff-cl-bar,.pff-cl-menu,.pff-cl-folder';
  const QUIET = `[${UI}],[role=article],[role=log],[role=feed]`;
  // Capture phase, so Facebook's own row handlers never see these clicks.
  function onPointer(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest(OURS)) {
      event.stopPropagation();
      // Text fields in our menus need the default mouse behavior to focus.
      if (event.type !== 'pointerdown' && !target.closest('input, form')) event.preventDefault();
    }
    if (event.type !== 'click') return;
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
    if (data.manage != null) { closeMenu(); rpc({ type: 'openLabels' }).catch(() => {}); return; }
    if (data.create === 'category') {
      askText(item, { placeholder: t('labelNew'), submit: name => edit({ op: 'createCategory', name, thread }) }); return;
    }
    if (data.create === 'folder') {
      askText(item, { placeholder: t('folderNew'), submit: name => { edit({ op: 'createFolder', name, thread }); } }); return;
    }
    if (thread && data.category != null) { closeMenu(keyboard); assign(thread, 'category', data.category || null); return; }
    if (thread && data.folder != null) { closeMenu(keyboard); assign(thread, 'folder', data.folder || null); return; }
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
    if (event.type !== 'keydown' || !menu) return;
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
[data-pff-cl-rel]{position:relative}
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
.pff-cl-chip{flex:none;display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 10px;border:0;border-radius:18px;background:transparent;color:var(--primary-text,#080809);font-family:inherit;font-size:15px;font-weight:600;line-height:1;cursor:pointer;white-space:nowrap}
.pff-cl-chip:hover{background:var(--hover-overlay,rgba(0,0,0,.05))}
.pff-cl-chip[aria-pressed=true]{background:var(--primary-deemphasized-button-background,#ddedfe);color:var(--primary-deemphasized-button-text,#0064d1)}
.pff-cl-dot{width:8px;height:8px;border-radius:50%;background:var(--pff-cl-color);flex:none}
.pff-cl-empty{margin:8px 2px 0;font-size:12px;line-height:1.4;color:var(--secondary-text,#65686c)}
.pff-cl-menu{position:fixed;z-index:2147483000;min-width:200px;max-width:280px;padding:6px;border-radius:10px;background:var(--card-background,#fff);color:var(--primary-text,#080809);box-shadow:0 12px 28px rgba(0,0,0,.2),0 2px 4px rgba(0,0,0,.1);font:14px/1.3 system-ui,-apple-system,'Segoe UI',sans-serif}
.pff-cl-menu button{display:flex;align-items:center;gap:10px;width:100%;min-height:36px;padding:6px 10px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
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
.pff-cl-unloaded{margin-top:4px}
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
      observer = new MutationObserver(records => {
        for (const record of records) {
          const node = record.target instanceof Element ? record.target : record.target.parentElement;
          // Our own nodes, feed posts and open conversations never hold a
          // chat list; the busy rest of Facebook does not start a pass.
          if (!node || node.closest(QUIET)) continue;
          schedule(); return;
        }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
    }
    for (const type of ['pointerdown', 'mousedown', 'click']) addEventListener(type, onPointer, true);
    for (const type of KEYS) addEventListener(type, onKey, true);
    addEventListener('scroll', onScroll, true);
    addEventListener('resize', () => closeMenu());
    schedule(true);
  }
  function shutdown() {
    observer?.disconnect(); observer = null;
    for (const type of ['pointerdown', 'mousedown', 'click']) removeEventListener(type, onPointer, true);
    for (const type of KEYS) removeEventListener(type, onKey, true);
    removeEventListener('scroll', onScroll, true);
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
  addEventListener('focus', () => { if (enabled && accountId() !== account) loadLabels(); });
  loadConfig();
})();
