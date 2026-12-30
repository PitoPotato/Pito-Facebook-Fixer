// Chat labels and folders: the user's own ways to sort Messenger conversations.
// Pure data helpers, shared by the background worker, the settings page and
// the Facebook content script. Everything is keyed by the conversation ID in
// the chat's link (/messages/t/<id>), never by its title, and stored per
// account. There are no built-in labels or folders: the user makes them all.
export const LABELS_KEY = 'chatLabels';
export const MAX_CATEGORIES = 12, MAX_FOLDERS = 20, MAX_NAME = 40, MAX_THREADS = 5000, MAX_ACCOUNTS = 8;
export const COLORS = ['#e5484d', '#f5a524', '#6c5ce7', '#0091ff', '#30a46c', '#d6409f', '#12a594', '#8d8d99'];
export const FOLDER_ICONS = ['📁', '⭐', '❤️', '💼', '🏠', '👪', '🎓', '🎮', '💬', '🔥', '📌', '🛒', '✈️', '🎵', '💡', '🐶', '⚽', '🍜', '💻', '📚', '🎉', '🔒', '💰', '🌙'];
export const DEFAULT_ICON = '📁';
// Labels made by 0.5.0–0.5.1 kept an empty name and were translated where
// shown. Kept only so that existing data still displays; new data never has them.
export const BUILTIN_NAMES = { important: 'labelImportant', main: 'labelMain', low: 'labelLow' };
const ID = /^[a-z0-9-]{1,24}$/;
const THREAD = /^[\w.-]{1,100}$/;
const ACCOUNT = /^\d{1,40}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const THREAD_PATH = /^\/(?:messages\/(?:e2ee\/)?)?t\/([^/?#]+)\/?$/;

export function threadIdFromHref(href, origin) {
  try {
    const url = new URL(href, origin);
    if (url.origin !== origin) return null;
    const id = url.pathname.match(THREAD_PATH)?.[1];
    return id && THREAD.test(id) ? id : null;
  } catch { return null; }
}
const graphemes = new Intl.Segmenter();
export function cleanName(value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\x00-\x1f\x7f]/g, '').trim();
  for (const {index, segment} of graphemes.segment(text)) if (index + segment.length > MAX_NAME) return text.slice(0, index);
  return text;
}
// An icon is a short piece of text, normally one emoji (which can be several
// code units long). Anything else falls back to the folder icon.
export function cleanIcon(value) {
  const text = typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f<>]/g, '').trim() : '';
  if (!text) return DEFAULT_ICON;
  const first = typeof Intl?.Segmenter === 'function' ? [...new Intl.Segmenter().segment(text)][0]?.segment : [...text][0];
  return (first || DEFAULT_ICON).slice(0, 16);
}

export function normalizeCategories(value) {
  if (!Array.isArray(value)) return [];
  const out = [], seen = new Set();
  for (const item of value) {
    if (out.length >= MAX_CATEGORIES) break;
    if (!item || typeof item !== 'object' || !ID.test(item.id) || seen.has(item.id)) continue;
    const name = cleanName(item.name);
    if (!name && !BUILTIN_NAMES[item.id]) continue;
    seen.add(item.id);
    out.push({ id: item.id, name, color: COLOR.test(item.color) ? item.color.toLowerCase() : COLORS[out.length % COLORS.length] });
  }
  return out;
}
export function normalizeFolders(value) {
  if (!Array.isArray(value)) return [];
  const out = [], seen = new Set();
  for (const item of value) {
    if (out.length >= MAX_FOLDERS) break;
    if (!item || typeof item !== 'object' || !ID.test(item.id) || seen.has(item.id)) continue;
    const name = cleanName(item.name);
    if (!name) continue;
    seen.add(item.id);
    out.push({ id: item.id, name, icon: cleanIcon(item.icon) });
  }
  return out;
}
function normalizeMap(value, known) {
  const out = {};
  const accounts = value && typeof value === 'object' ? Object.entries(value) : [];
  for (const [account, map] of accounts.slice(-MAX_ACCOUNTS)) {
    if (!ACCOUNT.test(account) || !map || typeof map !== 'object') continue;
    // Insertion order is assignment order; past the cap the oldest go first.
    const entries = Object.entries(map).filter(([thread, id]) => THREAD.test(thread) && known.has(id)).slice(-MAX_THREADS);
    if (entries.length) out[account] = Object.fromEntries(entries);
  }
  return out;
}
// A chat's display name is kept only while it has a label or a folder, so a
// filed chat that Messenger has not loaded yet can still be listed by name.
// It is the name shown in the chat list, never message text.
function normalizeNames(value, threads, folderOf, clean = cleanName) {
  const out = {};
  for (const account of new Set([...Object.keys(threads), ...Object.keys(folderOf)])) {
    const map = value?.[account];
    if (!map || typeof map !== 'object') continue;
    const names = {};
    for (const thread of Object.keys({ ...threads[account], ...folderOf[account] })) {
      const name = clean(map[thread], thread);
      if (name) Object.defineProperty(names, thread, {value: name, enumerable: true, writable: true, configurable: true});
    }
    if (Object.keys(names).length) out[account] = names;
  }
  return out;
}
function cleanRoute(value, thread) {
  return typeof value === 'string' && /^\/(?:messages\/(?:e2ee\/)?)?t\/[\w.-]+\/?$/.test(value) &&
    threadIdFromHref(value, 'https://www.facebook.com') === thread ? value : '';
}
export function normalizeLabels(value) {
  const categories = normalizeCategories(value?.categories), folders = normalizeFolders(value?.folders);
  const threads = normalizeMap(value?.threads, new Set(categories.map(item => item.id)));
  const folderOf = normalizeMap(value?.folderOf, new Set(folders.map(item => item.id)));
  return { version: 2, categories, folders, threads, folderOf,
    nextCategory: nextIndex(categories, 'c', value?.nextCategory), nextFolder: nextIndex(folders, 'f', value?.nextFolder),
    names: normalizeNames(value?.names, threads, folderOf),
    routes: normalizeNames(value?.routes, threads, folderOf, cleanRoute) };
}
// Remembers the names of filed chats as they appear in the list. Returns the
// object it was given when nothing changed, so the caller can skip a write.
export function rememberNames(data, account, names, routes) {
  const labels = normalizeLabels(data);
  if (!ACCOUNT.test(account || '') || !names || typeof names !== 'object') throw Error('errInvalidRequest');
  const update = (field, entries, clean) => {
    const mine = {...labels[field][account]};
    for (const [thread, value] of Object.entries(entries || {}).slice(0, 200)) {
      if (!Object.hasOwn(labels.threads[account] || {}, thread) && !Object.hasOwn(labels.folderOf[account] || {}, thread)) continue;
      const text = clean(value, thread);
      if (text) Object.defineProperty(mine, thread, {value: text, enumerable: true, writable: true, configurable: true});
    }
    return Object.keys(mine).length ? {...labels[field], [account]: mine} : labels[field];
  };
  const next = {...labels, names: update('names', names, cleanName), routes: update('routes', routes, cleanRoute)};
  return JSON.stringify(next.names) === JSON.stringify(labels.names) &&
    JSON.stringify(next.routes) === JSON.stringify(labels.routes) ? data : next;
}
// What a Facebook tab needs: the lists, and one account's assignments.
export const labelsForAccount = (labels, account) => ({ categories: labels.categories, folders: labels.folders,
  threads: labels.threads[account] || {}, folderOf: labels.folderOf[account] || {}, names: labels.names?.[account] || {}, routes: labels.routes?.[account] || {} });

function assignIn(labels, field, list, account, thread, id) {
  if (!ACCOUNT.test(account || '') || !THREAD.test(thread || '')) throw Error('errInvalidRequest');
  const map = { ...(labels[field][account] || {}) };
  delete map[thread]; // re-adding moves it to the newest position
  if (id && list.some(item => item.id === id)) {
    if (!Object.hasOwn(labels[field], account) && Object.keys(labels[field]).length >= MAX_ACCOUNTS ||
        !Object.hasOwn(labels[field][account] || {}, thread) && Object.keys(map).length >= MAX_THREADS) throw Error('errAssignmentLimit');
    Object.defineProperty(map, thread, {value: id, enumerable: true, writable: true, configurable: true});
  }
  const all = { ...labels[field] };
  if (Object.keys(map).length) all[account] = map; else delete all[account];
  return normalizeLabels({ ...labels, [field]: all });
}
// Return new data; an id of null (or unknown) takes the chat out.
export function assignThread(data, account, thread, category) {
  const labels = normalizeLabels(data);
  return assignIn(labels, 'threads', labels.categories, account, thread, category);
}
export function assignFolder(data, account, thread, folder) {
  const labels = normalizeLabels(data);
  return assignIn(labels, 'folderOf', labels.folders, account, thread, folder);
}
export function replaceCategories(data, categories) {
  return normalizeLabels({ ...normalizeLabels(data), categories: normalizeCategories(categories) });
}
export function replaceFolders(data, folders) {
  return normalizeLabels({ ...normalizeLabels(data), folders: normalizeFolders(folders) });
}
function nextIndex(items, prefix, saved) {
  const indices = items.map(item => item.id.match(new RegExp('^' + prefix + '([1-9]\\d{0,9})$'))?.[1] || 0);
  return Math.max(Number.isSafeInteger(saved) && saved > 0 ? saved : 1, ...indices.map(index => Number(index) + 1));
}
export function newId(items, prefix = 'c') {
  for (let index = 1; ; index++) { const id = `${prefix}${index}`; if (!items.some(item => item.id === id)) return id; }
}
export const newCategoryId = categories => newId(categories, 'c');
export function createCategory(data, name, color) {
  const labels = normalizeLabels(data), clean = cleanName(name);
  if (!clean) throw Error('errInvalidRequest');
  if (labels.categories.length >= MAX_CATEGORIES) throw Error('errLabelLimit');
  const used = new Set(labels.categories.map(item => item.color));
  const id = 'c' + labels.nextCategory;
  return { id, labels: replaceCategories({...labels, nextCategory: labels.nextCategory + 1}, [...labels.categories, { id, name: clean,
    color: COLOR.test(color || '') ? color : COLORS.find(item => !used.has(item)) || COLORS[labels.categories.length % COLORS.length] }]) };
}
export function createFolder(data, name, icon) {
  const labels = normalizeLabels(data), clean = cleanName(name);
  if (!clean) throw Error('errInvalidRequest');
  if (labels.folders.length >= MAX_FOLDERS) throw Error('errFolderLimit');
  const id = 'f' + labels.nextFolder;
  return { id, labels: replaceFolders({...labels, nextFolder: labels.nextFolder + 1}, [...labels.folders, { id, name: clean, icon: cleanIcon(icon) }]) };
}
export function updateFolder(data, id, change = {}) {
  const labels = normalizeLabels(data);
  if (!labels.folders.some(item => item.id === id)) throw Error('errInvalidRequest');
  return replaceFolders(labels, labels.folders.map(item => item.id !== id ? item : {
    ...item, ...(change.name != null && cleanName(change.name) ? { name: change.name } : {}), ...(change.icon != null ? { icon: change.icon } : {}) }));
}
export function deleteFolder(data, id) {
  const labels = normalizeLabels(data);
  return replaceFolders(labels, labels.folders.filter(item => item.id !== id));
}

// filter: 'all', 'none' (no label) or a category ID.
export function visibleFor(filter, category) {
  if (!filter || filter === 'all') return true;
  if (filter === 'none') return !category;
  return category === filter;
}

// Brings labels from a backup into the current data without losing anything:
// a label or folder with the same name (any case) is reused, a new one is added
// while there is room, and a chat already filed here keeps its current place.
export function mergeLabels(data, incoming) {
  let labels = normalizeLabels(data);
  const from = normalizeLabels(incoming), key = name => name.toLocaleLowerCase();
  const categoryIds = new Map(), folderIds = new Map();
  for (const item of from.categories) {
    const name = item.name || '';
    let found = name && labels.categories.find(entry => key(entry.name) === key(name));
    if (!found && !name) found = labels.categories.find(entry => entry.id === item.id && !entry.name);
    if (found) { categoryIds.set(item.id, found.id); continue; }
    if (labels.categories.length >= MAX_CATEGORIES) continue;
    if (!name) {
      if (!labels.categories.some(entry => entry.id === item.id)) {
        labels = replaceCategories(labels, [...labels.categories, item]); categoryIds.set(item.id, item.id);
      }
      continue;
    }
    const out = createCategory(labels, name, item.color); labels = out.labels; categoryIds.set(item.id, out.id);
  }
  for (const item of from.folders) {
    const found = labels.folders.find(entry => key(entry.name) === key(item.name));
    if (found) { folderIds.set(item.id, found.id); continue; }
    if (labels.folders.length >= MAX_FOLDERS) continue;
    const out = createFolder(labels, item.name, item.icon); labels = out.labels; folderIds.set(item.id, out.id);
  }
  let chats = 0;
  const fill = (field, ids) => {
    const all = { ...labels[field] };
    for (const [account, map] of Object.entries(from[field])) {
      const mine = { ...(all[account] || {}) };
      if (!Object.hasOwn(all, account) && Object.keys(all).length >= MAX_ACCOUNTS) continue;
      let count = Object.keys(mine).length;
      for (const [thread, id] of Object.entries(map)) {
        if (count >= MAX_THREADS) break;
        if (!Object.hasOwn(mine, thread) && ids.has(id)) {
          Object.defineProperty(mine, thread, {value: ids.get(id), enumerable: true, writable: true, configurable: true});
          count++; chats++;
        }
      }
      if (Object.keys(mine).length) all[account] = mine;
    }
    labels = normalizeLabels({ ...labels, [field]: all });
  };
  fill('threads', categoryIds); fill('folderOf', folderIds);
  const names = { ...labels.names };
  for (const [account, map] of Object.entries(from.names)) names[account] = { ...map, ...(names[account] || {}) };
  const routes = { ...labels.routes };
  for (const [account, map] of Object.entries(from.routes)) routes[account] = { ...map, ...(routes[account] || {}) };
  labels = normalizeLabels({ ...labels, names, routes });
  return { labels, chats };
}

// v3 stores one independent label list per account. A v2 list without any
// assignments has no account ID, so the first account to connect claims it.
function isolate(labels, account) {
  return normalizeLabels({categories: labels.categories, folders: labels.folders,
    nextCategory: labels.nextCategory, nextFolder: labels.nextFolder,
    ...Object.fromEntries(['threads', 'folderOf', 'names', 'routes'].map(field => [field, {[account]: labels[field]?.[account]}]))});
}
export function normalizeLabelStore(value) {
  const accounts = {};
  if (value?.version === 3) {
    for (const [id, data] of Object.entries(value.accounts || {})) if (ACCOUNT.test(id)) accounts[id] = isolate(data, id);
    return {version: 3, accounts, unclaimed: normalizeLabels(value.unclaimed)};
  }
  const legacy = normalizeLabels(value);
  for (const id of new Set([...Object.keys(legacy.threads), ...Object.keys(legacy.folderOf)])) accounts[id] = isolate(legacy, id);
  return {version: 3, accounts, unclaimed: Object.keys(accounts).length ? normalizeLabels() : legacy};
}
export function changeLabelAccount(store, account, change) {
  if (account == null) {
    const ids = Object.keys(store.accounts);
    if (ids.length > 1) throw Error('errInvalidRequest');
    if (!ids.length) return {...store, unclaimed: change(store.unclaimed)};
    account = ids[0];
  }
  const existing = store.accounts[account];
  if (!existing && Object.keys(store.accounts).length >= MAX_ACCOUNTS) throw Error('errAssignmentLimit');
  const next = change(existing || store.unclaimed);
  if (existing && next === existing) return store;
  return {...store, accounts: {...store.accounts, [account]: next}, unclaimed: existing ? store.unclaimed : normalizeLabels()};
}
export function mergeLabelStores(store, incoming) {
  const from = normalizeLabelStore(incoming);
  let chats = 0;
  for (const [account, data] of Object.entries(from.accounts)) {
    if (!store.accounts[account] && Object.keys(store.accounts).length >= MAX_ACCOUNTS) continue;
    store = changeLabelAccount(store, account, current => {
      const result = mergeLabels(current, data); chats += result.chats; return result.labels;
    });
  }
  return {labels: {...store, unclaimed: mergeLabels(store.unclaimed, from.unclaimed).labels}, chats};
}
export function editLabelList(data, kind, {op, id, field, value}) {
  const list = data[kind], index = list.findIndex(item => item.id === id);
  if (index < 0) throw Error('errInvalidRequest');
  const items = [...list];
  if (op === 'delete') items.splice(index, 1);
  else if (op === 'up') {
    if (index) [items[index - 1], items[index]] = [items[index], items[index - 1]];
  } else if (op === 'field' && (field === 'name' || field === (kind === 'folders' ? 'icon' : 'color')) && typeof value === 'string') {
    const item = {...items[index], [field]: value};
    const normalized = (kind === 'folders' ? normalizeFolders : normalizeCategories)([item])[0];
    if (!normalized) throw Error('errInvalidRequest');
    items[index] = normalized;
  } else throw Error('errInvalidRequest');
  return (kind === 'folders' ? replaceFolders : replaceCategories)(data, items);
}
