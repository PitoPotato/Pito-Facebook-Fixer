import { CHANNEL, DEFAULTS, MAX_BATCH, accountId } from "./shared.js";
import { installFocusGuard, installPopupGuard, installReloadGuard } from "./guards.js";
import { installMessageAdapter } from "./adapter.js";
import { installBridgeAdapter } from "./bridge.js";
import { installUnreadDivider } from "./unread.js";
import {installVoiceCapture,releaseVoicePayloads,readPageMedia} from './media-dom.js';
import {assetLimit,MAX_MESSAGE_MEDIA_BYTES} from './media.js';

// A failed commit keeps its messages. Retries are few, spaced out and capped so
// that a broken archive cannot grow memory or keep the page busy.
const RETRY_DELAYS = [5000, 20000, 60000], MAX_RETRY_ITEMS = 128, MAX_RETRY_BYTES = 64 * 1024 * 1024;
// Messenger delivers each decrypted message once, so a burst waits here for the queue.
const MAX_OVERFLOW = 4000;
const retryKey = item => `${item.account}|${item.id}`;

(() => {
  // Installed twice only after an extension update or install on an open tab:
  // the earlier copy lets go first, so the page is never captured twice.
  const INSTALLED = "__pffInstalled", earlier = window[INSTALLED];
  if (earlier && typeof earlier.stop !== "function") return;
  try { earlier?.stop(); } catch {}
  let session = null;
  Object.defineProperty(window, INSTALLED, { configurable: true, value: Object.freeze({ stop: () => disconnect() }) });
  // Hooks may be installed early, but no feature activates before hydration.
  let config = Object.fromEntries(Object.entries(DEFAULTS).map(([key,value])=>[key,typeof value==='boolean'?false:value])), configured = false, queue = [], flushTimer = null, inFlight = null, batchSerial = 0, captureController = null;
  const counters = { messagesObserved: 0, tombstonesObserved: 0, unidentifiedRows: 0,
    storyBlocked: 0, focusBlocked: 0, reloadSignalsBlocked: 0, navigationsBlocked: 0, queueDropped: 0,
    missingAccount: 0, missingMessageId: 0, missingThread: 0, missingText: 0, adapterErrors: 0, voiceAutoLoaded:0,voiceAutoFailed:0,
    bridgeActive: 0, bridgeMessages: 0, bridgeRescued: 0, bridgeRecalls: 0, bridgeErrors: 0, storeSwept: 0, storeActive: 0, storeUnreadable: 0, unreadSessions: 0, unreadErrors: 0 };
  let statusTimer, ackTimer, stopped = false;
  let sentItems=[],policySerial=0,retryGroups=[],retryGeneration=0;const policyRequests=new Map();
  const send = (type, data) => window.postMessage({ channel: CHANNEL, direction: "page", type, ...data }, location.origin);
  const count = name => {
    if (!(name in counters)) return;
    counters[name] = Math.min(Number.MAX_SAFE_INTEGER, counters[name] + 1);
    if (!statusTimer) statusTimer = setTimeout(() => { statusTimer = null; sendStatus(); }, 1000);
  };
  const sendStatus = () => send("status", { counters, configured, account: accountId(),settingsRevision });
  let settingsRevision=-1;
  function cancelRetries(){retryGeneration++;for(const group of retryGroups){clearTimeout(group.timer);releaseVoicePayloads(group.items);}retryGroups=[];}
  const retained=()=>retryGroups.reduce((sum,group)=>sum+group.items.length,0);
  const retainedBytes=()=>retryGroups.reduce((sum,group)=>sum+group.items.reduce((total,item)=>total+(item.media||[]).reduce((size,asset)=>size+(asset.blob?.size||0),0),0),0);
  function scheduleRetry(items){
    const keep=[],dropped=[];let bytes=retainedBytes();
    for(const item of items){
      item.retries=(item.retries||0)+1;
      if(item.retries>RETRY_DELAYS.length||retained()+keep.length>=MAX_RETRY_ITEMS){count('queueDropped');dropped.push(item);continue;}
      for(const asset of item.media||[]){
        delete asset.error; // the next attempt reads the media again
        if(asset.blob){if(bytes+asset.blob.size>MAX_RETRY_BYTES){delete asset.blob;asset.error='unavailable';}else bytes+=asset.blob.size;}
      }
      keep.push(item);
    }
    releaseVoicePayloads(dropped);
    // A dropped row is read again on its next change or scroll.
    for(const item of dropped){adapter.forget(item.token);bridge?.forget(item.id);}
    if(!keep.length)return;
    const group={items:keep,keys:new Set(keep.map(retryKey))};
    // Anything later about the same message, a newer capture or a recall, waits
    // behind it and is committed after it, in order. Committed first, a recall
    // would find nothing, and an older capture replayed last would overwrite a
    // newer one. The archive's normal merge then keeps the fuller version.
    queue=queue.filter(item=>!(group.keys.has(retryKey(item))&&(group.items.push(item),true)));
    retryGroups.push(group);
    const generation=retryGeneration;
    group.timer=setTimeout(()=>{
      if(generation!==retryGeneration)return;
      retryGroups=retryGroups.filter(other=>other!==group);
      if(!config.archive)return;
      queue.unshift(...group.items);if(!flushTimer&&!inFlight)flushTimer=setTimeout(flush,0);
    },RETRY_DELAYS[Math.max(...keep.map(item=>item.retries||1))-1]);
  }
  let overflow = [], overflowKeys = new Set();
  function refill() {
    let moved = 0;
    while (moved < overflow.length && queue.length < 128 && enqueue(overflow[moved])) moved++;
    if (moved) { overflow = overflow.slice(moved); overflowKeys = new Set(overflow.map(retryKey)); }
  }
  async function flush() {
    flushTimer = null;
    refill();
    if (!configured || inFlight || !config.archive || !queue.length) return;
    inFlight = ++batchSerial;
    const controller=new AbortController();captureController=controller;
    const batchId=inFlight,firstMedia=queue.findIndex(item=>item.media?.length);
    const items=queue.splice(0,firstMedia===0?1:firstMedia>0?Math.min(firstMedia,MAX_BATCH):MAX_BATCH);
    for(const item of items){
      let total=0;
      for(const asset of item.media||[]){
        if(controller.signal.aborted)break;
        if(asset.blob||asset.stored||asset.error||!asset.url.startsWith('blob:'))continue;
        try{
          const blob=await readPageMedia(await fetch(asset.url,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])}),asset.kind,assetLimit(asset.kind,config,asset.subtype));
          if(asset.kind!=='video'){total+=blob.size;if(total>MAX_MESSAGE_MEDIA_BYTES)throw Error('errMediaLarge');}
          asset.blob=blob;
        }catch{asset.error='unavailable';}
      }
    }
    if(inFlight===batchId&&config.archive){
      sentItems=items;send("observations", { batchId, items, account:accountId() });
      ackTimer=setTimeout(()=>{send("bridgeProbe", {batchId});ackTimer=setTimeout(disconnect, 5000);},45000);
    } else releaseVoicePayloads(items);
  }
  const enqueue = item => {
    const group = retryGroups.find(candidate => candidate.keys.has(retryKey(item)));
    if (group) {
      if (group.items.length >= MAX_RETRY_ITEMS) return false;
      // Joining items share the retry byte budget; media over it is not held.
      let bytes = retainedBytes();
      for (const asset of item.media || []) if (asset.blob) { if (bytes + asset.blob.size > MAX_RETRY_BYTES) { delete asset.blob; asset.error = 'unavailable'; } else bytes += asset.blob.size; }
      group.items.push(item); return true;
    }
    // Backpressure: leave an unaccepted row dirty in the adapter. Never drop
    // earlier captures/removals to make room for a burst of new observations.
    if (queue.length >= 128) return false;
    queue.push(item); if (!flushTimer && !inFlight) flushTimer = setTimeout(flush, 0);
    return true;
  };
  function hold(item) {
    if (overflow.length >= MAX_OVERFLOW) { count('queueDropped'); return false; }
    overflow.push(item); overflowKeys.add(retryKey(item)); return true;
  }
  // Anything about a waiting message, such as its recall, stays behind it.
  const accept = item => overflowKeys.has(retryKey(item)) ? hold(item) : enqueue(item);
  const acceptBridge = item => !overflow.length && accept(item) || hold(item);
  // A row read from the page gains the sender and send time the data source saw.
  let bridge = null;
  const enrich = item => {
    const known = !item.removed && bridge?.details(item.id);
    if (known) { if (!item.senderId && known.senderId) item.senderId = known.senderId; if (!item.sentAt && known.sentAt) item.sentAt = known.sentAt; }
    return item;
  };
  const adapter = installMessageAdapter(() => config, item => {
    const accepted = accept(enrich(item));
    if (accepted && !item.removed && item.text) bridge?.note(item.id, item.text);
    return accepted;
  }, count, id => bridge?.inspect(id));
  // Messenger can deliver decrypted messages before the settings arrive; hold a
  // bounded number until then instead of dropping them.
  let early = [];
  const bridgeOn = () => config.archive && config.bridgeCapture !== false;
  bridge = installBridgeAdapter(() => configured ? config : { archive: true, bridgeCapture: true }, item => {
    if (!configured) { if (early.length >= 256) return false; early.push(item); return true; }
    return bridgeOn() ? acceptBridge(item) : false;
  }, count);
  // A recall committed by the data source names the tombstone that replaces the
  // message; a row already showing it is read again so the saved copy appears.
  function recheck(batch) {
    for (const item of batch) {
      if (!item.recheck) continue;
      const escaped = CSS.escape(item.recheck);
      const row = document.querySelector(`[data-message-id="${escaped}"],[data-mid="${escaped}"],#${escaped}`);
      if (row) adapter.mediaChanged(row, true);
    }
  }
  function resetCapture() {
    clearTimeout(ackTimer); clearTimeout(flushTimer); flushTimer = null;
    releaseVoicePayloads([...queue, ...sentItems]); sentItems = []; queue = []; overflow = []; overflowKeys.clear(); inFlight = null;
    captureController?.abort(); cancelRetries(); adapter.reset();
  }
  function disconnect() {
    if (stopped) return;
    stopped = true;
    for (const key of Object.keys(config)) if (typeof config[key] === "boolean") config[key] = false;
    resetCapture(); adapter.stop(); bridge?.stop(); stopVoice(); unread.scan(); early = [];
    for (const resolve of policyRequests.values()) resolve(false);
    policyRequests.clear();
    for (const row of document.querySelectorAll('[data-pff-row]')) {
      row.removeAttribute('data-pff-row'); row.removeAttribute('data-pff-key');
    }
    clearTimeout(statusTimer);
  }
  window.addEventListener("message", event => {
    const data = event.data;
    if (stopped || event.source !== window || event.origin !== location.origin || data?.channel !== CHANNEL || data.direction !== "extension") return;
    // A replaced copy of the extension may still say goodbye after the new one connected.
    if (data.type === "disconnect") { if (!session || data.session === session) disconnect(); return; }
    if (data.type === "bridgeAlive" && data.batchId === inFlight) { clearTimeout(ackTimer); return; }
    if (data.type === "observationsAck" && data.batchId === inFlight) {
      clearTimeout(ackTimer);
      const batch=sentItems;sentItems=[];inFlight=null;
      if(data.failed===true)scheduleRetry(batch);else {releaseVoicePayloads(batch);recheck(batch);}
      if ((queue.length || overflow.length) && !flushTimer) flushTimer = setTimeout(flush, 0);
      return;
    }
    if(data.type==='voicePolicyResult'){const resolve=policyRequests.get(data.requestId);if(resolve){policyRequests.delete(data.requestId);resolve(data.allowed===true);}return;}
    if (data.type === "configure" && data.settings) {
      const revision=Number.isSafeInteger(data.settingsRevision)?data.settingsRevision:0;
      if(revision<settingsRevision)return;
      settingsRevision=revision;
      if (typeof data.session === "string") session = data.session;
      const firstConfiguration = !configured;
      const previousArchive = config.archive;
      for (const key of Object.keys(DEFAULTS)) if (typeof data.settings[key] === typeof DEFAULTS[key]) config[key] = data.settings[key];
      if (data.texts && typeof data.texts === "object") config.texts = Object.fromEntries(Object.entries(data.texts).filter(([, value]) => typeof value === "string").map(([key, value]) => [key, value.slice(0, 200)]));
      configured = true;
      const held = early; early = [];
      if (bridgeOn()) for (const item of held) acceptBridge(item);
      if (!config.archive) resetCapture();
      else if (firstConfiguration || !previousArchive || data.rescan) { adapter.rescan(); bridge.rescan(); }
      if (queue.length && !flushTimer) flushTimer = setTimeout(flush, 0);
      sendStatus();
    } else if (data.type === "resetArchive"||data.type==='refreshArchive') { resetCapture();if(data.type==='refreshArchive'){adapter.rescan();bridge.rescan();} }
    else if (data.type === "ping") send("ready", {});
  });
  // Module-based account identity can appear after the document-start scan.
  // Retry briefly, with a fixed upper bound rather than a permanent poller.
  let identityRetries = 0;
  const retryIdentity = () => {
    if (!config.archive) return;
    if (accountId()) { adapter.rescan(); sendStatus(); return; }
    if (++identityRetries < 10) setTimeout(retryIdentity, 1000);
  };
  document.addEventListener("DOMContentLoaded", retryIdentity, { once: true });
  // Reads read positions from the start, so a chat opened before the settings
  // arrive still has the position from before it was opened.
  const unread = installUnreadDivider(() => config, count);
  installFocusGuard(() => config, count);
  installPopupGuard(() => config, count);
  installReloadGuard(() => config, count);
  const stopVoice = installVoiceCapture(()=>config,row=>adapter.mediaChanged(row),item=>new Promise(resolve=>{
    const requestId=++policySerial;policyRequests.set(requestId,resolve);send('voicePolicy',{account:item.account,thread:item.thread,id:item.id,token:item.token,requestId});
    setTimeout(()=>{if(policyRequests.delete(requestId))resolve(false);},4000);
  }),count);

  // Story privacy is under development. Leave fetch/XHR completely native.
  send("ready", {});
})();
