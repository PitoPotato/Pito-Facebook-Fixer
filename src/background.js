import { Archive, retentionPolicy } from "./archive.js";
import { DEFAULTS, MAX_BATCH, messageMeta, normalizeSettings, upgradeSettings, validId } from "./shared.js";
import { classifySender, senderDiagnostics } from "./sender.js";
import {MAX_ASSETS,MAX_MESSAGE_MEDIA_BYTES,MAX_VIDEO_BYTES,UPLOAD_CHUNK_BYTES,assetLimit,validMediaDescriptor,decodeBase64,readMedia,detectedMime,mediaUrlKey} from './media.js';
import { sessionKeys } from "./keys.js";
import { EXTRA_LANGUAGES } from "./locales/extra/index.js";
import { LABELS_KEY, normalizeLabels, normalizeLabelStore, changeLabelAccount, mergeLabelStores, editLabelList, MAX_ACCOUNTS, labelsForAccount, assignThread, assignFolder, replaceCategories, replaceFolders, rememberNames, createCategory, createFolder, updateFolder, deleteFolder } from "./labels-core.js";

const archive = new Archive(undefined, sessionKeys);
// Shown in diagnostics; follows the manifest so a bug report names the real build.
const SOURCE_BUILD = `${chrome.runtime.getManifest?.().version || "dev"}-archive-v1`;
const UPLOAD_TTL = 60000, MAX_UPLOAD_BUFFER = 96 * 1024 * 1024;
const FACEBOOK_TABS = ["https://www.facebook.com/*", "https://web.facebook.com/*", "https://www.messenger.com/*", "https://messenger.com/*"];
let chain = Promise.resolve(), pending = 0;
const uploads = new Map();
const settings = async () => normalizeSettings((await chrome.storage.local.get("settings")).settings);
// Content scripts carry only English and Vietnamese; any other language's
// texts travel with the settings so Facebook pages don't load every language.
const configuration=async()=>{const stored=await chrome.storage.local.get(['settings','settingsRevision']);const current=normalizeSettings(stored.settings),strings=EXTRA_LANGUAGES[current.language];return {settings:current,settingsRevision:stored.settingsRevision||0,...(strings?{strings}:{})};};
// What the browser itself reports for this extension's storage. Read at most
// once every 30 seconds; a full disk turns off new files before they are fetched.
const LOW_SPACE_BYTES = 64 * 1024 * 1024;
let estimateCache = null;
async function storageEstimate(fresh = false) {
  if (!fresh && estimateCache && Date.now() - estimateCache.at < 30000) return estimateCache.value;
  let value = null;
  try {
    const { usage, quota } = await navigator.storage.estimate();
    if (Number.isFinite(usage) && Number.isFinite(quota) && quota > 0) value = { usage, quota, low: quota - usage < LOW_SPACE_BYTES || usage / quota > 0.98 };
  } catch {}
  estimateCache = { at: Date.now(), value };
  return value;
}
async function withDisk(stats) {
  const disk = await storageEstimate();
  return disk ? { ...stats, disk } : stats;
}
async function notifyStats() {
  await chrome.runtime.sendMessage({ type: "archiveStats", stats: await withDisk(await archive.stats()) }).catch(() => {});
}
async function broadcast(message) {
  const tabs = await chrome.tabs.query({ url: FACEBOOK_TABS });
  await Promise.allSettled(tabs.map(tab => chrome.tabs.sendMessage(tab.id, message)));
}
// Facebook tabs and any open settings page both show what is saved.
function announce(message) {
  chrome.runtime.sendMessage({ type: message.type === "labelsUpdate" ? "labelsUpdate" : "archiveChanged" }).catch(() => {});
  return broadcast(message);
}
// Chat labels live apart from settings and the archive. Their own short queue
// keeps two tabs labelling at once from overwriting each other, without
// waiting behind a long media transaction.
let labelChain = Promise.resolve();
const readLabels = async () => normalizeLabelStore((await chrome.storage.local.get(LABELS_KEY))[LABELS_KEY]);
// `changed` lets a caller skip the write and the tab broadcast when nothing
// moved, so a tab saving chat names does not wake every tab for nothing.
function writeLabels(change, changed = () => true) {
  const result = labelChain.then(async () => {
    const current = await readLabels(), next = change(current);
    if (next === current || !changed()) return next;
    await chrome.storage.local.set({ [LABELS_KEY]: next });
    announce({ type: "labelsUpdate" }).catch(() => {});
    return next;
  });
  labelChain = result.catch(() => {});
  return result;
}
const labelView = (store, account) => {
  const accounts = Object.keys(store.accounts);
  const selected = account ?? accounts[0] ?? null;
  const labels = selected == null ? store.unclaimed : store.accounts[selected] || normalizeLabels();
  return {labels, accounts, account: selected};
};
const labelAccount = value => { if (typeof value !== "string" || !/^\d{1,40}$/.test(value)) throw Error("errInvalidRequest"); return value; };
const exclusive = operation => {
  if (pending >= 16) return Promise.reject(new Error("errBusy"));
  pending++;
  const result = chain.then(operation); chain = result.catch(() => {}).finally(() => pending--); return result;
};
// Waits its turn instead of failing when the queue is momentarily full.
async function patient(operation) {
  for (;;) {
    try { return await exclusive(operation); }
    catch (error) { if (error.message !== "errBusy") throw error; await new Promise(resolve => setTimeout(resolve, 100)); }
  }
}
// A long cleanup must not go on applying rules the person has since changed.
// Settings are written through the same queue, so checking here is exact.
const SUPERSEDED = "superseded";
let cleanup = null;
function maintain(config, force = false) {
  const policy = retentionPolicy(config);
  // Several pages asking at once share one pass over the archive.
  if (cleanup && cleanup.policy === policy && !force) return cleanup.done;
  const done = archive.maintain(config, Date.now(), force, work => patient(async () => {
    if (retentionPolicy(await settings()) !== policy) throw Error(SUPERSEDED);
    return work();
  })).catch(error => { if (error.message !== SUPERSEDED) throw error; return archive.stats(); })
    .finally(() => { if (cleanup === current) cleanup = null; });
  const current = cleanup = { policy, done };
  return done;
}
// Files are downloaded outside the write queue, one message batch at a time, so
// a slow download does not hold up text, recalls or the settings page.
let mediaChain = Promise.resolve();
const mediaPending = new Map();
const messageKey = (account, id) => `${account}|${id}`;
// A recall must find the message it recalls, so it waits for that message's files.
const awaitMedia = items => Promise.all(items.filter(item => item?.removed)
  .flatMap(item => [item.id, item.tombstoneId].map(id => mediaPending.get(messageKey(item.account, id)))));
function queueMedia(items, work) {
  const result = mediaChain.then(work), settled = result.catch(() => {});
  mediaChain = settled;
  const keys = items.map(item => messageKey(item.account, item.id));
  for (const key of keys) mediaPending.set(key, settled);
  settled.then(() => { for (const key of keys) if (mediaPending.get(key) === settled) mediaPending.delete(key); });
  return result;
}
const uploadOwner = sender => sender.tab?.id ?? "extension";
function pruneUploads(now = Date.now()) { for (const [id, upload] of uploads) if (now - upload.at > UPLOAD_TTL) uploads.delete(id); }
const uploadedBytes = () => [...uploads.values()].reduce((sum, upload) => sum + upload.bytes.byteLength, 0);
function receiveUpload(message, sender) {
  const { uploadId, offset, total, data } = message;
  if (typeof uploadId !== "string" || !/^[0-9a-f-]{36}$/.test(uploadId) || !Number.isSafeInteger(total) || total <= 0 || total > MAX_VIDEO_BYTES || !Number.isSafeInteger(offset) || offset < 0) throw Error("errInvalidMedia");
  pruneUploads();
  let upload = uploads.get(uploadId);
  if (!upload) {
    if (offset !== 0) throw Error("errInvalidMedia");
    if (uploadedBytes() + total > MAX_UPLOAD_BUFFER) throw Error("errBusy");
    upload = { owner: uploadOwner(sender), bytes: new Uint8Array(total), received: 0, at: Date.now() };
    uploads.set(uploadId, upload);
  }
  if (upload.owner !== uploadOwner(sender) || upload.bytes.byteLength !== total || offset !== upload.received) throw Error("errInvalidMedia");
  const part = decodeBase64(data);
  if (!part.length || part.length > UPLOAD_CHUNK_BYTES || offset + part.length > total) throw Error("errInvalidMedia");
  upload.bytes.set(part, offset); upload.received += part.length; upload.at = Date.now();
  return { received: upload.received };
}
const wantedMedia = (descriptor, config) => descriptor.kind === "file" ? config.saveFiles :
  descriptor.kind === "video" ? (descriptor.subtype === "gif" ? config.saveStickers : config.saveVideo) :
  descriptor.subtype === "gif" || descriptor.subtype === "sticker" ? config.saveStickers : true;
async function dispatch(message, sender) {
  if (!message) throw new Error("errInvalidRequest");
  const authorization = classifySender(sender, chrome.runtime.id);
  if (!authorization.kind) {
    const error = new Error(`errSource:${authorization.reason}`);
    error.code = "PFF_SOURCE_REJECTED";
    error.diagnostics = senderDiagnostics(sender, chrome.runtime.id, authorization.reason);
    throw error;
  }
  const ownPage = authorization.kind === "extension";
  const admin = () => { if (!ownPage) throw new Error("errExtensionOnly"); };
  switch (message.type) {
    case "config": { const current = await configuration(); if (sender.tab?.id != null && current.settings.keepTab) keepTab(sender.tab.id, true); return current; }
    case "labels": {
      const current = await readLabels();
      if (ownPage) return message.backup ? {labels: current} : labelView(current, message.account == null ? null : labelAccount(message.account));
      const account = labelAccount(message.account);
      const store = current.accounts[account] || Object.keys(current.accounts).length >= MAX_ACCOUNTS ? current :
        await writeLabels(store => store.accounts[account] || Object.keys(store.accounts).length >= MAX_ACCOUNTS ? store :
          changeLabelAccount(store, account, labels => labels));
      return {labels: labelsForAccount(labelView(store, account).labels, account)};
    }
    case "labelAssign": {
      const account = labelAccount(message.account);
      if (message.category != null && typeof message.category !== "string") throw Error("errInvalidRequest");
      const next = await writeLabels(store => changeLabelAccount(store, account, labels => assignThread(labels, account, message.thread, message.category)));
      return {labels: labelsForAccount(next.accounts[account], account)};
    }
    case "labelNames": {
      const account = labelAccount(message.account);
      const next = await writeLabels(store => changeLabelAccount(store, account, labels => rememberNames(labels, account, message.names, message.routes)));
      return {labels: labelsForAccount(next.accounts[account], account)};
    }
    case "labelEdit": {
      const account = message.account == null && ownPage ? null : labelAccount(message.account);
      const text = value => value == null || typeof value === "string" ? value : (() => { throw Error("errInvalidRequest"); })();
      let created = null;
      const next = await writeLabels(store => changeLabelAccount(store, account, labels => {
        switch (message.op) {
          case "createCategory": { const out = createCategory(labels, text(message.name)); created = out.id;
            return account && message.thread ? assignThread(out.labels, account, message.thread, out.id) : out.labels; }
          case "createFolder": { const out = createFolder(labels, text(message.name), text(message.icon)); created = out.id;
            return account && message.thread ? assignFolder(out.labels, account, message.thread, out.id) : out.labels; }
          case "updateFolder": return updateFolder(labels, text(message.id), { name: text(message.name), icon: text(message.icon) });
          case "deleteFolder": return deleteFolder(labels, text(message.id));
          case "assignFolder": if (!account) throw Error("errInvalidRequest"); return assignFolder(labels, account, message.thread, text(message.folder));
          default: throw Error("errInvalidRequest");
        }
      }));
      return {created, ...(ownPage ? labelView(next, account) : {labels: labelsForAccount(next.accounts[account], account)})};
    }
    case "labelCategories":
    case "labelFolders": {
      admin();
      const account = message.account == null ? null : labelAccount(message.account);
      const kind = message.type === "labelCategories" ? "categories" : "folders";
      const next = await writeLabels(store => changeLabelAccount(store, account, labels =>
        message.op ? editLabelList(labels, kind, message) :
          kind === "categories" ? replaceCategories(labels, message.categories) : replaceFolders(labels, message.folders)));
      return labelView(next, account);
    }
    case "labelImport": {
      admin();
      let chats = 0;
      const store = await writeLabels(current => { const out = mergeLabelStores(current, message.labels); chats = out.chats; return out.labels; });
      return {...labelView(store, null), chats};
    }
    case "openLabels": {
      const account = labelAccount(message.account);
      await chrome.tabs.create({url: chrome.runtime.getURL("options.html?account=" + account + "#labels")}); return {};
    }
    case "assetUpload": return receiveUpload(message, sender);
    case "assetUploadDiscard": {
      for (const id of Array.isArray(message.uploads) ? message.uploads.slice(0, 64) : []) if (uploads.get(id)?.owner === uploadOwner(sender)) uploads.delete(id);
      return {};
    }
    case "observe": {
      const config = await settings();
      const items = Array.isArray(message.items) ? message.items.slice(0, MAX_BATCH).map(item => item && ({
        account: item.account, thread: item.thread, id: item.id, token: typeof item.token === "string" ? item.token.slice(0, 80) : undefined,
        removed: item.removed === true, text: item.removed ? undefined : item.text, truncated: item.truncated === true,
        kind:item.kind==='emoji'?'emoji':undefined,media:!item.removed&&Array.isArray(item.media)?item.media.slice(0,MAX_ASSETS):undefined,
        tombstoneId: validId(item.tombstoneId) ? item.tombstoneId : undefined, ...(item.removed ? {} : messageMeta(item)),
      })) : [];
      let mediaSaved=0,mediaFailed=0,totalBytes=0;const consumed=[],restored=[],quotas=[];
      // A full disk is handled inside: room is made only from ordinary
      // messages, and what still cannot be written is reported, not retried.
      const write=(batch,queue=exclusive)=>queue(async()=>{
        const result=await archive.ingestSafely(batch, await settings());
        restored.push(...result.restored);if(result.quota)quotas.push(result.quota);
      });
      const withFiles=items.filter(item=>item?.media?.length&&!item.removed);
      // A recall in this same batch is written together with the message it recalls.
      const own=new Set(withFiles.map(item=>messageKey(item.account,item.id)));
      const later=items.filter(item=>item?.removed&&[item.id,item.tombstoneId].some(id=>own.has(messageKey(item.account,id))));
      await awaitMedia(items);
      if(!withFiles.length)await write(items);
      else{
        const epoch=await archive.clearedEpoch(),files=queueMedia(withFiles,async()=>{
          for(const item of withFiles){
            const policy=await archive.capturePolicy(item,config),lowSpace=!!archive.quota||!!(await storageEstimate())?.low;
            item.assets=[];
            for(const descriptor of item.media){
              // An upload that will not be used is released now rather than at its timeout.
              const release=()=>{if(descriptor.upload&&uploads.get(descriptor.upload)?.owner===uploadOwner(sender))uploads.delete(descriptor.upload);};
              if(descriptor.skip||!policy.allowed||lowSpace||policy.skipKinds.includes(descriptor.kind)||!wantedMedia(descriptor,config)||(policy.appendOnly&&policy.assets.some(entry=>entry.kind===descriptor.kind&&entry.position===(descriptor.position??0)))){release();continue;}
              try{
                if(!validMediaDescriptor(descriptor,sender.origin||new URL(sender.url).origin)||descriptor.error)throw Error('errInvalidMedia');
                const limit=assetLimit(descriptor.kind,config,descriptor.subtype);
                let asset,urlKey=null;
                if(descriptor.upload){
                  const upload=uploads.get(descriptor.upload);
                  if(!upload||upload.owner!==uploadOwner(sender)||upload.received!==upload.bytes.byteLength||upload.bytes.byteLength>limit)throw Error('errInvalidMedia');
                  const mime=detectedMime(upload.bytes,null,descriptor.kind);
                  if(!mime)throw Error('errMediaType');
                  asset={kind:descriptor.kind,mime,data:upload.bytes};consumed.push(descriptor.upload);
                }
                else{
                  if(descriptor.url.startsWith('blob:'))throw Error('errInvalidMedia');
                  // The same CDN file is never fetched twice for one message.
                  urlKey=await mediaUrlKey(descriptor.url);
                  if(urlKey&&policy.assets.some(entry=>entry.kind===descriptor.kind&&entry.position===(descriptor.position??0)&&entry.urlKey===urlKey))continue;
                  asset=await readMedia(await fetch(descriptor.url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(descriptor.kind==='video'?30000:10000)}),descriptor.kind,limit);
                }
                if(asset.kind!=='video'){totalBytes+=asset.data.byteLength;if(totalBytes>MAX_MESSAGE_MEDIA_BYTES)throw Error('errMediaLarge');}
                item.assets.push({...asset,position:descriptor.position,subtype:descriptor.subtype,name:descriptor.name,urlKey});mediaSaved++;
              }catch{release();mediaFailed++;}
            }
          }
          // Everything may have been deleted while the files were downloading.
          if(await archive.clearedEpoch()===epoch)await write([...withFiles,...later],patient);
          for (const id of consumed) uploads.delete(id);
        });
        // Text and recalls do not wait for the files.
        try{await write(items.filter(item=>!later.includes(item)).map(item=>withFiles.includes(item)?{...item,assets:[]}:item));}finally{await files;}
      }
      await notifyStats();
      const quota=quotas.length?{skippedMessages:quotas.at(-1).skippedMessages,skippedFiles:quotas.reduce((sum,entry)=>sum+entry.skippedFiles,0)}:null;
      if(quota)storageEstimate(true).catch(()=>{});
      const matched=new Set(restored.map(item=>item.token));
      return { restored,mediaSaved:Math.max(0,mediaSaved-(quota?.skippedFiles||0)),mediaFailed:mediaFailed+(quota?.skippedFiles||0),quota,
        unmatched:items.filter(item=>item?.removed&&!matched.has(item.token)).map(({account,thread,id,token})=>({account,thread,id,token})) };
    }
    case "status": {
      admin();
      // Reading through the queue keeps a startup migration ordered before this;
      // the cleanup itself yields between slices so captures are not held up.
      const current=await patient(configuration);
      return { ...current, stats: await withDisk(await Promise.race([maintain(current.settings), new Promise(resolve => setTimeout(resolve, 400)).then(() => archive.stats())])), sourceBuild: SOURCE_BUILD };
    }
    case 'capturePolicy': {
      const policy=await archive.capturePolicy(message,await settings());
      // Low on space: keep saving text, which is small, and skip new files.
      return (await storageEstimate())?.low||archive.quota?{...policy,media:false}:policy;
    }
    case 'purgeMedia': {
      admin();
      const result=await archive.purgeMedia(message.kind,message.days,message.includeRemoved,await settings());
      await announce({type:'archiveChanged'});await notifyStats();return result;
    }
    case "save": {
      admin();
      if(!message.settings||typeof message.settings!=='object'||Array.isArray(message.settings))throw Error('errInvalidSettings');
      const {config,settingsRevision,policyChanged}=await patient(async()=>{
        const previous=await configuration(),config=normalizeSettings({...previous.settings,...message.settings});
        const settingsRevision=Math.max(Date.now(),previous.settingsRevision+1);
        // storage.onChanged below tells every Facebook tab, once.
        await chrome.storage.local.set({ settings: config,settingsRevision });
        return {config,settingsRevision,policyChanged:retentionPolicy(config)!==retentionPolicy(previous.settings)};
      });
      let maintenanceError=null;
      if(policyChanged){
        try{await maintain(config,true);}catch(error){maintenanceError=error.message;}
        await announce({type:'archiveChanged'});
      }
      await notifyStats();
      return { settings: config,settingsRevision,maintenanceError, stats: await withDisk(await archive.stats()) };
    }
    case "list": {
      admin();
      const before = Array.isArray(message.before) && message.before.length === 4 && typeof message.before[0] === "number"
        && message.before.slice(1).every(v => typeof v === "string" && v.length <= 200) ? message.before : null;
      const query = typeof message.query === "string" ? message.query.slice(0, 200) : "";
      return archive.list({ state: message.state || "removed", before, query });
    }
    case 'asset':return archive.assetChunk({account:message.account,thread:message.thread,id:message.id,index:message.index,offset:message.offset},{any:ownPage});
    case "clear": {
      admin();
      await archive.clear();
      await chrome.storage.local.set({ archiveEpoch: Date.now() });
      await announce({ type: "archiveCleared" });
      await notifyStats();
      return { stats: await withDisk(await archive.stats()) };
    }
    case "vaultStatus": admin(); return archive.vaultStatus();
    case "vaultEnable": {
      admin();
      const status = await archive.vaultEnable(message.password);
      // Older records are sealed in the background even if the page closes now.
      setTimeout(() => sealRemaining().catch(console.error), 0);
      await announce({ type: "archiveChanged" });
      return status;
    }
    case "vaultUnlock": {
      admin();
      const status = await archive.vaultUnlock(message.password);
      await announce({ type: "archiveChanged" });
      return status;
    }
    case "vaultLock": {
      admin();
      const status = await archive.vaultLock();
      await announce({ type: "archiveChanged" });
      return status;
    }
    case "vaultDisable": {
      admin();
      const status = await archive.vaultBeginDisable(message.password);
      await announce({ type: "archiveChanged" });
      return status;
    }
    case "vaultMigrate": {
      admin();
      const after = Array.isArray(message.after) && message.after.length === 3 && message.after.every(validId) ? message.after : null;
      const slice = await archive.vaultSlice(after);
      if (slice.done) { await notifyStats(); await announce({ type: "archiveChanged" }); }
      return { ...slice, vault: await archive.vaultStatus() };
    }
    case "archiveImported": {
      admin();
      await announce({ type: "archiveChanged" });
      await notifyStats();
      return { stats: await withDisk(await archive.stats()) };
    }
    default: throw new Error("errUnsupported");
  }
}
// These only read, or take the queue themselves around the part that needs it.
// Reading a saved file must not wait behind captures (each can fetch media for
// seconds) or fail because the queue is full: a photo being shown is read in
// many pieces, and IndexedDB keeps each piece consistent on its own.
const OWN_QUEUEING = new Set(["labels", "labelAssign", "labelEdit", "labelCategories", "labelFolders", "labelImport", "labelNames", "openLabels", "config", "assetUpload", "assetUploadDiscard", "capturePolicy", "status", "save", "asset", "observe"]);
const RPC_TYPES = ["labels", "labelAssign", "labelEdit", "labelCategories", "labelFolders", "labelImport", "labelNames", "openLabels", "config", "observe", "status", "save", "list", "clear", "asset", "capturePolicy", "purgeMedia", "assetUpload", "assetUploadDiscard", "vaultStatus", "vaultEnable", "vaultUnlock", "vaultLock", "vaultDisable", "vaultMigrate", "archiveImported"];
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Notifications sent to other extension views are not RPC requests. Ignoring
  // them avoids an unrelated listener racing the intended response on Chrome.
  if (!RPC_TYPES.includes(message?.type)) return;
  // Reading preferences must not wait behind a large media transaction. The
  // document-start bridge must receive persisted settings even when busy.
  (OWN_QUEUEING.has(message.type)?dispatch(message,sender):exclusive(() => dispatch(message, sender))).then(value => respond({ ok: true, ...value }),
    error => respond({ ok: false, error: error.message, code: error.code, diagnostics: error.diagnostics }));
  return true;
});
async function initialize() {
  const existing = await chrome.storage.local.get(['settings','settingsRevision','limitsRaised']);
  const normalized=normalizeSettings(existing.limitsRaised?existing.settings||DEFAULTS:upgradeSettings(existing.settings||DEFAULTS));
  if(!existing.limitsRaised)await chrome.storage.local.set({limitsRaised:true});
  if(JSON.stringify(existing.settings)!==JSON.stringify(normalized))await chrome.storage.local.set({settings:normalized,settingsRevision:Math.max(Date.now(),(existing.settingsRevision||0)+1)});
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  await chrome.alarms.create("archive-cleanup", { periodInMinutes: 30 });
}
const startUp = () => exclusive(initialize).then(async () => { await maintain(await settings()); await sealRemaining(); }).catch(console.error);
// Tabs that were already open run no script, or a replaced one that can no longer
// save. Give them the current one, so nothing is missed until they are reloaded.
async function connectOpenTabs() {
  if (!chrome.scripting?.executeScript) return;
  for (const tab of await chrome.tabs.query({ url: FACEBOOK_TABS })) {
    if (tab.discarded) continue;
    const alive = await chrome.tabs.sendMessage(tab.id, { type: "tabStatus" }).then(Boolean, () => false);
    if (alive) continue;
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", files: ["main.js"] });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js", "labels.js"] });
    } catch (error) { console.warn(error.message); }
  }
}
chrome.runtime.onInstalled.addListener(startUp);
// Session storage starts empty when the extension is installed, updated, reloaded
// or switched back on, and survives the worker going to sleep. The wait lets a
// loading page start by itself and a replaced script take its changes back.
async function connectOnce() {
  if (!chrome.storage.session || (await chrome.storage.session.get("connected")).connected) return;
  await chrome.storage.session.set({ connected: true });
  await new Promise(resolve => setTimeout(resolve, 2500));
  await connectOpenTabs();
}
connectOnce().catch(console.error);
chrome.runtime.onStartup.addListener(startUp);
// Optional: ask Chrome's Memory Saver not to unload Facebook tabs, because a
// discarded tab captures nothing. Applied when a tab asks for its settings and
// whenever the setting changes; turning it off hands the tabs back to Chrome.
function keepTab(id, keep) { try { chrome.tabs?.update?.(id, { autoDiscardable: !keep })?.catch(() => {}); } catch {} }
async function keepTabs(keep) { for (const tab of await chrome.tabs.query({ url: FACEBOOK_TABS })) if (tab.autoDiscardable === keep) keepTab(tab.id, keep); }
chrome.storage.onChanged?.addListener((changes,area)=>{
  if(area==='local'&&changes.settings?.newValue&&!!changes.settings.newValue.keepTab!==!!changes.settings.oldValue?.keepTab)keepTabs(!!changes.settings.newValue.keepTab).catch(console.error);
  if(area==='local'&&changes.settings?.newValue)configuration().then(current=>broadcast({type:'configUpdate',...current})).catch(console.error);
});
// Finishes sealing after the options page closed, or for anything written just
// before a password was set. Only ever moves records toward the sealed state.
async function sealRemaining() {
  // New captures are sealed as they are written, so a full pass is only needed
  // while an enable has not finished.
  let after = null;
  do { after = (await patient(() => archive.vaultStatus().then(status => status.enabled && !status.disabling && status.sealing ? archive.vaultSlice(after) : { next: null }))).next; } while (after);
}
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === "archive-cleanup") (async () => {const before=await archive.stats();const after=await maintain(await settings());if(after.mediaPurged!==before.mediaPurged||after.evicted!==before.evicted)await announce({type:'archiveChanged'});await notifyStats();await sealRemaining();})().catch(console.error);
});
