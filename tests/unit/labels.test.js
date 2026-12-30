import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLabels, assignThread, assignFolder, replaceCategories, replaceFolders, createCategory, createFolder, updateFolder, deleteFolder, labelsForAccount, cleanIcon, threadIdFromHref, visibleFor, mergeLabels, rememberNames, newCategoryId, cleanName, normalizeLabelStore, changeLabelAccount, mergeLabelStores, editLabelList, MAX_ACCOUNTS, MAX_CATEGORIES, MAX_FOLDERS, MAX_THREADS, DEFAULT_ICON } from '../../src/labels-core.js';
import { normalizeSettings } from '../../src/shared.js';

const FB = 'https://www.facebook.com';
test('thread IDs come from chat links only', () => {
  assert.equal(threadIdFromHref('/messages/t/100012345/', FB), '100012345');
  assert.equal(threadIdFromHref('/messages/e2ee/t/7654321/', FB), '7654321');
  assert.equal(threadIdFromHref('https://www.facebook.com/messages/t/123', FB), '123');
  assert.equal(threadIdFromHref('/t/abc.def', 'https://www.messenger.com'), 'abc.def');
  assert.equal(threadIdFromHref('/messages/t/', FB), null, 'the "Chats" home link has no thread');
  assert.equal(threadIdFromHref('/messages/new/', FB), null);
  assert.equal(threadIdFromHref('https://evil.example/messages/t/1/', FB), null, 'other origins are ignored');
  assert.equal(threadIdFromHref('/groups/1/t/2', FB), null);
});
test('there are no default labels or folders', () => {
  const labels = normalizeLabels(undefined);
  assert.deepEqual(labels.categories, []);
  assert.deepEqual(labels.folders, []);
  assert.deepEqual(labels.threads, {});
  assert.deepEqual(labels.folderOf, {});
});
const base = () => {
  let labels = createCategory(undefined, 'Work').labels;
  labels = createCategory(labels, 'Family').labels;
  return createCategory(labels, 'Later').labels;
};
test('labels are created by the user', () => {
  const { id, labels } = createCategory(undefined, '  Work\u0000 ');
  assert.equal(id, 'c1');
  assert.equal(labels.categories[0].name, 'Work');
  assert.match(labels.categories[0].color, /^#[0-9a-f]{6}$/);
  const next = createCategory(labels, 'Home');
  assert.equal(next.id, 'c2');
  assert.notEqual(next.labels.categories[1].color, labels.categories[0].color, 'a new label takes an unused color');
  assert.throws(() => createCategory(labels, '   '), /errInvalidRequest/);
  let full = undefined;
  for (let i = 0; i < MAX_CATEGORIES; i++) full = createCategory(full, `L${i}`).labels;
  assert.throws(() => createCategory(full, 'one more'), /errLabelLimit/);
});
test('assigning, changing and removing a label', () => {
  let labels = assignThread(base(), '10001', '555', 'c1');
  assert.deepEqual(labels.threads, { 10001: { 555: 'c1' } });
  labels = assignThread(labels, '10001', '555', 'c3');
  assert.equal(labels.threads['10001']['555'], 'c3');
  labels = assignThread(labels, '10002', '555', 'c2');
  assert.equal(labels.threads['10001']['555'], 'c3', 'accounts are kept apart');
  labels = assignThread(labels, '10001', '555', null);
  assert.equal(labels.threads['10001'], undefined);
  assert.equal(assignThread(labels, '10001', '9', 'nope').threads['10001'], undefined, 'unknown label removes');
  assert.throws(() => assignThread(labels, 'x', '9', 'c2'));
  assert.throws(() => assignThread(labels, '10001', '../9', 'c2'));
});
test('deleting a label drops its chats; names, colors and limits are checked', () => {
  let labels = assignThread(base(), '10001', '1', 'c3');
  labels = replaceCategories(labels, [{ id: 'important', name: '', color: '#E5484D' }, { id: 'c1', name: '  Work\u0000 ', color: 'red' }, { id: 'c2', name: '' }, { id: 'c1', name: 'dupe' }, { id: 'Bad Id', name: 'x' }]);
  assert.deepEqual(labels.categories.map(c => c.id), ['important', 'c1'], 'an unnamed label survives only as a 0.5 built-in');
  assert.equal(labels.categories[0].color, '#e5484d');
  assert.equal(labels.categories[1].name, 'Work');
  assert.match(labels.categories[1].color, /^#[0-9a-f]{6}$/);
  assert.deepEqual(labels.threads, {}, 'chats labelled "c3" lost the label');
  const many = Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, name: `L${i}` }));
  assert.equal(replaceCategories(labels, many).categories.length, MAX_CATEGORIES);
  assert.equal(newCategoryId([{ id: 'c1' }, { id: 'c2' }]), 'c3');
});
test('labels saved by 0.5 keep their chats', () => {
  const old = { categories: [{ id: 'important', name: '', color: '#e5484d' }, { id: 'main', name: 'Chính', color: '#3b82f6' }], threads: { 10001: { 5: 'important' } } };
  const labels = normalizeLabels(old);
  assert.deepEqual(labels.categories.map(c => c.id), ['important', 'main']);
  assert.equal(labels.threads['10001']['5'], 'important');
});
test('folders: create, rename, change icon, delete', () => {
  let { id, labels } = createFolder(undefined, ' Team ', '');
  assert.equal(id, 'f1');
  assert.deepEqual(labels.folders, [{ id: 'f1', name: 'Team', icon: DEFAULT_ICON }]);
  labels = updateFolder(labels, 'f1', { name: 'Dev team', icon: '🎮' });
  assert.deepEqual(labels.folders[0], { id: 'f1', name: 'Dev team', icon: '🎮' });
  labels = updateFolder(labels, 'f1', { name: '   ' });
  assert.equal(labels.folders[0].name, 'Dev team', 'an empty name is ignored');
  assert.throws(() => updateFolder(labels, 'f9', { name: 'x' }), /errInvalidRequest/);
  assert.throws(() => createFolder(labels, ''), /errInvalidRequest/);
  labels = assignFolder(labels, '10001', '7', 'f1');
  labels = assignFolder(labels, '10001', '8', 'f1');
  assert.deepEqual(labels.folderOf, { 10001: { 7: 'f1', 8: 'f1' } });
  labels = assignFolder(labels, '10001', '8', null);
  assert.deepEqual(labels.folderOf, { 10001: { 7: 'f1' } });
  labels = deleteFolder(labels, 'f1');
  assert.deepEqual(labels.folders, []);
  assert.deepEqual(labels.folderOf, {}, 'its chats go back to the list');
  let full = undefined;
  for (let i = 0; i < MAX_FOLDERS; i++) full = createFolder(full, `F${i}`).labels;
  assert.throws(() => createFolder(full, 'one more'), /errFolderLimit/);
  assert.equal(replaceFolders(full, [...full.folders, { id: 'f99', name: 'x' }]).folders.length, MAX_FOLDERS);
});
test('a chat can have a label and a folder; each account sees only its own', () => {
  let labels = createFolder(base(), 'Team', '💼').labels;
  labels = assignThread(labels, '10001', '7', 'c1');
  labels = assignFolder(labels, '10001', '7', 'f1');
  labels = assignFolder(labels, '10002', '9', 'f1');
  const mine = labelsForAccount(labels, '10001');
  assert.deepEqual(mine.threads, { 7: 'c1' });
  assert.deepEqual(mine.folderOf, { 7: 'f1' });
  assert.equal(mine.folders.length, 1);
  assert.deepEqual(labelsForAccount(labels, '10003').folderOf, {});
});
test('folder icons are one emoji', () => {
  assert.equal(cleanIcon('🎮🎉'), '🎮');
  assert.equal(cleanIcon('👨‍👩‍👧 family'), '👨‍👩‍👧', 'a joined emoji stays whole');
  assert.equal(cleanIcon(''), DEFAULT_ICON);
  assert.equal(cleanIcon(42), DEFAULT_ICON);
  assert.equal(cleanIcon('<b>'), 'b');
});
test('the oldest assignments go past the cap', () => {
  const map = Object.fromEntries(Array.from({ length: MAX_THREADS + 5 }, (_, i) => [`t${i}`, 'c1']));
  const labels = normalizeLabels({ categories: [{ id: 'c1', name: 'One' }], threads: { 10001: map } });
  assert.equal(Object.keys(labels.threads['10001']).length, MAX_THREADS);
  assert.equal(labels.threads['10001'].t0, undefined);
  assert.equal(labels.threads['10001'][`t${MAX_THREADS + 4}`], 'c1');
});
test('filters', () => {
  assert.equal(visibleFor('all', undefined), true);
  assert.equal(visibleFor('none', undefined), true);
  assert.equal(visibleFor('none', 'main'), false);
  assert.equal(visibleFor('main', 'main'), true);
  assert.equal(visibleFor('main', 'low'), false);
});
test('the chat labels switch is on by default and kept when off', () => {
  assert.equal(normalizeSettings({}).chatLabels, true);
  assert.equal(normalizeSettings({ chatLabels: false }).chatLabels, false);
});

test('a backup merges labels by name and never moves a chat already filed', () => {
  let mine = createCategory({}, 'Work').labels;
  mine = assignThread(mine, '1', 'kept', 'c1');
  let theirs = createCategory({}, 'Family').labels;
  theirs = createCategory(theirs, 'work').labels; // same name, other case
  theirs = createFolder(theirs, 'Trips', '✈️').labels;
  theirs = assignThread(theirs, '1', 'kept', 'c1');
  theirs = assignThread(theirs, '1', 'new', 'c2');
  theirs = assignFolder(theirs, '2', 'other', 'f1');
  const { labels, chats } = mergeLabels(mine, theirs);
  assert.deepEqual(labels.categories.map(item => item.name), ['Work', 'Family']);
  assert.equal(labels.threads['1'].kept, 'c1');
  assert.equal(labels.threads['1'].new, 'c1');
  assert.equal(labels.folders[0].name, 'Trips');
  assert.equal(labels.folderOf['2'].other, labels.folders[0].id);
  assert.equal(chats, 2);
  assert.deepEqual(mergeLabels(labels, theirs).labels, labels);
});

test('chat names are kept only for filed chats and an unchanged name writes nothing', () => {
  let labels = createCategory({}, 'Work').labels;
  labels = assignThread(labels, '1', 'a', 'c1');
  const named = rememberNames(labels, '1', { a: ' Ann ', b: 'Bob', 'bad id!': 'x' });
  assert.deepEqual(named.names, { '1': { a: 'Ann' } });
  assert.equal(rememberNames(named, '1', { a: 'Ann' }), named);
  assert.deepEqual(labelsForAccount(named, '1').names, { a: 'Ann' });
  assert.deepEqual(assignThread(named, '1', 'a', null).names, {}, 'unfiling a chat forgets its name');
  assert.throws(() => rememberNames(named, 'x', {}), /errInvalidRequest/);
});

test('legacy definitions migrate into independent accounts and backups use those definitions', () => {
  const legacy = {categories: [{id: 'c1', name: 'Work'}], folders: [{id: 'f1', name: 'Team'}],
    threads: {1: {11: 'c1'}}, folderOf: {1: {11: 'f1'}, 2: {22: 'f1'}}};
  let store = normalizeLabelStore(legacy);
  store = changeLabelAccount(store, '2', data => deleteFolder(data, 'f1'));
  store = changeLabelAccount(store, '3', data => data);
  assert.equal(store.accounts[1].folders[0].name, 'Team');
  assert.equal(store.accounts[1].folderOf[1][11], 'f1');
  assert.equal(store.accounts[1].threads[1][11], 'c1');
  assert.deepEqual(store.accounts[2].folderOf, {});
  assert.deepEqual(store.accounts[3].categories, []);
  assert.deepEqual(normalizeLabelStore(store), store);
  const {labels, chats} = mergeLabelStores(normalizeLabelStore(), legacy);
  assert.equal(chats, 3);
  assert.equal(labels.accounts[2].folderOf[2][22], labels.accounts[2].folders[0].id);
  const definitionsOnly = normalizeLabelStore({folders: legacy.folders});
  const claimed = changeLabelAccount(definitionsOnly, '9', data => data);
  assert.deepEqual(claimed.accounts[9].folders, definitionsOnly.unclaimed.folders);
  assert.deepEqual(claimed.unclaimed.folders, []);
});

test('updates by ID apply to the current list and preserve independent changes', () => {
  let labels = base();
  labels = editLabelList(labels, 'categories', {id: 'c1', op: 'field', field: 'name', value: 'Office'});
  labels = editLabelList(labels, 'categories', {id: 'c2', op: 'field', field: 'color', value: '#111111'});
  labels = editLabelList(labels, 'categories', {id: 'c3', op: 'up'});
  assert.deepEqual(labels.categories.map(item => item.id), ['c1', 'c3', 'c2']);
  assert.equal(labels.categories[0].name, 'Office');
  assert.equal(labels.categories[2].color, '#111111');
  labels = editLabelList(labels, 'categories', {id: 'c3', op: 'delete'});
  assert.notEqual(createCategory(labels, 'New').id, 'c3', 'stale tab edits cannot target a reused ID');
});

test('numeric IDs at either end of the caps do not evict assignments or inflate import counts', () => {
  const full = replaceCategories({threads: {}}, [{id: 'c1', name: 'Work'}]);
  full.threads = {200: Object.fromEntries(Array.from({length: MAX_THREADS}, (_, i) => [i + 10, 'c1']))};
  for (const thread of ['1', '99999']) {
    assert.throws(() => assignThread(full, '200', thread, 'c1'), /errAssignmentLimit/);
    const incoming = assignThread(base(), '200', thread, 'c1');
    assert.equal(mergeLabels(full, incoming).chats, 0);
  }
  assert.equal(assignThread(full, '200', '10', 'c1').threads[200][10], 'c1');
  const accounts = normalizeLabelStore({categories: full.categories,
    threads: Object.fromEntries(Array.from({length: MAX_ACCOUNTS}, (_, i) => [i + 20, {99: 'c1'}]))});
  for (const id of ['1', '99999']) assert.throws(() => changeLabelAccount(accounts, id, data => data), /errAssignmentLimit/);
  assert.equal(Object.keys(accounts.accounts).length, MAX_ACCOUNTS);
});

test('names are truncated only between graphemes and encrypted routes retain only the filed thread', () => {
  assert.equal(cleanName('א'.repeat(38) + '👩‍💻'), 'א'.repeat(38));
  assert.equal(cleanName('x'.repeat(39) + '😀'), 'x'.repeat(39));
  const labels = assignThread(base(), '1', 'abc', 'c1');
  const kept = rememberNames(labels, '1', {}, {abc: '/messages/e2ee/t/abc/', other: '/t/other/'});
  assert.deepEqual(labelsForAccount(kept, '1').routes, {abc: '/messages/e2ee/t/abc/'});
  assert.deepEqual(labelsForAccount(assignThread(kept, '1', 'abc', null), '1').routes, {});
});
