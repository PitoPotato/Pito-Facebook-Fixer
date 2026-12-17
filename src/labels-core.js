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
export const cleanName = value => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, MAX_NAME) : '';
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
export function normalizeLabels(value) {
  const categories = normalizeCategories(value?.categories), folders = normalizeFolders(value?.folders);
  return {
    version: 2, categories, folders,
    threads: normalizeMap(value?.threads, new Set(categories.map(item => item.id))),
    folderOf: normalizeMap(value?.folderOf, new Set(folders.map(item => item.id))),
  };
}
// What a Facebook tab needs: the lists, and one account's assignments.
export const labelsForAccount = (labels, account) => ({ categories: labels.categories, folders: labels.folders,
  threads: labels.threads[account] || {}, folderOf: labels.folderOf[account] || {} });

function assignIn(labels, field, list, account, thread, id) {
  if (!ACCOUNT.test(account || '') || !THREAD.test(thread || '')) throw Error('errInvalidRequest');
  const map = { ...(labels[field][account] || {}) };
  delete map[thread]; // re-adding moves it to the newest position
  if (id && list.some(item => item.id === id)) map[thread] = id;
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
export function newId(items, prefix = 'c') {
  for (let index = 1; ; index++) { const id = `${prefix}${index}`; if (!items.some(item => item.id === id)) return id; }
}
export const newCategoryId = categories => newId(categories, 'c');
export function createCategory(data, name, color) {
  const labels = normalizeLabels(data), clean = cleanName(name);
  if (!clean) throw Error('errInvalidRequest');
  if (labels.categories.length >= MAX_CATEGORIES) throw Error('errLabelLimit');
  const used = new Set(labels.categories.map(item => item.color));
  const id = newId(labels.categories, 'c');
  return { id, labels: replaceCategories(labels, [...labels.categories, { id, name: clean,
    color: COLOR.test(color || '') ? color : COLORS.find(item => !used.has(item)) || COLORS[labels.categories.length % COLORS.length] }]) };
}
export function createFolder(data, name, icon) {
  const labels = normalizeLabels(data), clean = cleanName(name);
  if (!clean) throw Error('errInvalidRequest');
  if (labels.folders.length >= MAX_FOLDERS) throw Error('errFolderLimit');
  const id = newId(labels.folders, 'f');
  return { id, labels: replaceFolders(labels, [...labels.folders, { id, name: clean, icon: cleanIcon(icon) }]) };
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
