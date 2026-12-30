import { CHANNEL, MAX_BATCH, MAX_TEXT, canonicalMessageId, accountId, messageMeta, validId } from "./shared.js";
import { validObservation } from "./archive.js";
import { nativeMessageId, tombstoneBubble } from "./adapter.js";
import {archivedMedia,sweepArchivedMedia,localizeArchivedMedia,clearArchivedMedia} from './media-render.js';
import {UPLOAD_CHUNK_BYTES,encodeBase64} from './media.js';
import {tr,localeFor,registerLanguage} from './i18n.js';

(() => {
  let settings = null, settingsRevision=-1, queue = [], busy = false, stopped = false, generation = 0, pageAccount = null;
  const session = crypto.randomUUID();
  const currentAccount = () => accountId() || pageAccount;
  let restoredCache = new Map(), missingCache = new WeakMap(), redrawTimer = null, redrawSweep = null, repeatRedrawSweep = false;
  const redrawRows = new Set();
  const status = { connected: false, configured: false, savedBatches: 0, restored: 0, dropped: 0,mediaSaved:0,mediaFailed:0,error: null, errorCode: null, sourceDiagnostics: null, counters: {} };
  const post = (type, data = {}) => window.postMessage({ channel: CHANNEL, direction: "extension", type, ...data }, location.origin);
  async function rpc(message) {
    let result;
    try {
      if (!chrome.runtime?.id) throw Error("Extension context invalidated");
      result = await chrome.runtime.sendMessage(message);
    } catch (error) {
      // A worker that is only slow to start is retried; a replaced extension is final.
      if (!chrome.runtime?.id || /context invalidated/i.test(error.message)) withdraw();
      throw error;
    }
    if (!result?.ok) {
      const error = Error(result?.error || "errNoResponse");
      error.code = result?.code; error.diagnostics = result?.diagnostics; throw error;
    }
    return result;
  }
  const connection = setInterval(() => { if (!chrome.runtime?.id) withdraw(); }, 1000);
  function withdraw() {
    if (stopped) return;
    stopped = true; generation++; queue = [];
    clearInterval(connection);
    removeOverlays();
    post("disconnect", { session });
  }
  // The page script has no catalog of its own: it gets the few texts it shows,
  // with {count} left in place for it to fill.
  const pageTexts = () => Object.fromEntries(["unreadLabel", "unreadTag", "unreadJumpOne", "unreadJumpMany", "unreadAbove"].map(key => [key, tr(key, settings.language, { count: "{count}" })]));
  function configure(rescan = false) { if (!stopped && settings) post("configure", { session, settings, settingsRevision,rescan,texts:pageTexts() }); }
  function acceptConfiguration(message){
    const revision=Number.isSafeInteger(message.settingsRevision)?message.settingsRevision:0;
    if(!message.settings||revision<settingsRevision)return;
    if(message.strings)registerLanguage(message.settings.language,message.strings);
    const previous=settings,wasEnabled=settings?.archive,oldLanguage=settings?.language;settings=message.settings;settingsRevision=revision;
    if(!settings.archive){generation++;queue=[];removeOverlays();}
    // Turning a capture type on must pick up what is already on screen.
    configure(!wasEnabled&&settings.archive||['autoVoice','saveStickers','saveFiles','saveVideo'].some(key=>!previous?.[key]&&settings[key]));
    if(settings.archive&&oldLanguage!==settings.language)for(const row of document.querySelectorAll('[data-pff-row]')){
      const saved=restoredCache.get(row);
      if(saved&&saved.nativeId===nativeMessageId(row)&&saved.item.account===currentAccount()&&patchApplied(saved))localizePatch(saved);
    }
  }
  function localizePatch(saved){
    const language=settings?.language||'en',note=tr('restorationNote',language)+(saved.item.truncated?tr('truncatedSuffix',language):'');
    const {target,attributes,nodes,media}=saved.patch;
    const values={title:`${note}\n${tr('savedAt',language,{date:new Date(saved.item.capturedAt).toLocaleString(localeFor(language))})}`,'aria-description':note};
    for(const [key,written] of Object.entries(values)){attributes[key].written=written;target.setAttribute(key,written);}
    if(saved.item.mediaPurged)for(let index=0;index<nodes.length;index++){nodes[index].written=index?'':tr('mediaPurged',language);nodes[index].node.data=nodes[index].written;}
    if(media)localizeArchivedMedia(media,language);
  }
  function patchApplied(saved) {
    return !!saved.patch && saved.patch.target.isConnected && saved.patch.nodes.every(({node, written}) =>
      saved.patch.target.contains(node) && node.data === written)&&(!saved.patch.media||saved.patch.media.parentElement===saved.patch.target);
  }
  function undoPatch(saved) {
    if (!saved?.patch) return;
    const {target, nodes, attributes} = saved.patch;
    saved.patch.dispose?.();saved.patch.media?.remove();saved.patch = null;
    for (const {node, original, written} of nodes) {
      if (target.contains(node) && node.data === written) node.data = original;
    }
    for (const [name, {original, written}] of Object.entries(attributes)) {
      if (target.getAttribute(name) !== written) continue;
      if (original === null) target.removeAttribute(name); else target.setAttribute(name, original);
    }
  }
  function removeOverlays() {
    redrawObserver.disconnect();
    clearTimeout(redrawTimer); redrawTimer = null;
    redrawRows.clear(); redrawSweep = null; repeatRedrawSweep = false;
    for (const saved of restoredCache.values()) undoPatch(saved);
    // Revoke every loaded file and close the photo viewer: nothing stays readable.
    clearArchivedMedia();
    restoredCache.clear(); missingCache = new WeakMap();
  }
  function liveRow(item, hint) {
    const row = hint?.row;
    return !stopped && settings?.archive && item.account === currentAccount() && row?.isConnected &&
      hint.nativeId === nativeMessageId(row) && row.getAttribute("data-pff-key") === JSON.stringify([item.account, item.thread, item.id]) ? row : null;
  }
  function restore(item, hint) {
    const row = liveRow(item, hint);
    if (!row) return;
    missingCache.delete(row);
    const previous = restoredCache.get(row);
    if (previous && previous.nativeId === nativeMessageId(row) && patchApplied(previous)&&previous.item.account===item.account&&
      previous.item.text===item.text&&JSON.stringify((previous.item.assets||[]).map(a=>a.digest))===JSON.stringify((item.assets||[]).map(a=>a.digest))){
      // Alias/token refreshes still identify the same native message. Rebind
      // the lookup key without replacing a playing audio element or its URL.
      previous.item=item;previous.hint=hint;return;
    }
    undoPatch(previous);
    const {nativeId, notice} = hint;
    // Keep the verified archive result even if Facebook hasn't mounted the
    // tombstone text yet. The DOM observer retries when its text arrives.
    restoredCache.set(row, {item, hint, nativeId, patch:null});
    watchRow(row);
    const target = tombstoneBubble(row, notice) || tombstoneBubble(row);
    if (!target || target.textContent.replace(/\s+/g, ' ').trim() === item.text?.replace(/\s+/g, ' ').trim()) return;
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT), nodes = [];
    while (walker.nextNode()) nodes.push({node:walker.currentNode, original:walker.currentNode.data, written:nodes.length ? "" : item.mediaPurged?tr('mediaPurged',settings.language):item.text});
    if (!nodes.length) return;
    const note = tr('restorationNote',settings.language) + (item.truncated ? tr('truncatedSuffix',settings.language) : "");
    const attributes = {};
    for (const [name, written] of Object.entries({
      "data-pff-restored": nativeId,
      "title": `${note}\n${tr('savedAt',settings.language,{date:new Date(item.capturedAt).toLocaleString(localeFor(settings.language))})}`,
      "aria-description": note,
    })) attributes[name] = {original:target.getAttribute(name), written};
    if(item.kind==='emoji')attributes.style={original:target.getAttribute('style'),written:`${target.getAttribute('style')||''};font-size:32px;line-height:1.25`};
    // Preserve Facebook's elements, classes, style and React-owned text nodes.
    // Only text data changes, so the native bubble remains the message bubble.
    const saved={item,hint,nativeId,patch:{target,nodes,attributes}};
    restoredCache.set(row,saved);
    for (const [name, value] of Object.entries(attributes)) target.setAttribute(name, value.written);
    for (const {node, written} of nodes) node.data = written;
    if(item.assets?.length){
      const media=document.createElement('span');media.setAttribute('data-pff-media','');media.style.cssText='display:block;font-style:normal';target.append(media);saved.patch.media=media;
      const key={account:item.account,thread:item.thread,id:item.id};
      saved.patch.dispose=archivedMedia(media,key,item.assets,rpc,()=>settings?.archive&&currentAccount()===saved.item.account&&
        liveRow(saved.item,saved.hint)&&restoredCache.get(row)===saved,settings.language);
    }
    status.restored++;
  }
  const redrawObserver = new MutationObserver(mutations => {
    if (stopped || !settings?.archive) return;
    if (mutations.some(mutation => mutation.removedNodes.length)) {
      for (const [row, saved] of restoredCache) if (!row.isConnected) {
        restoredCache.delete(row); undoPatch(saved);
      }
    }
    sweepArchivedMedia();
    const visited = new Set();
    for (const mutation of mutations) {
      const element = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
      if (!element || visited.has(element)) continue;
      visited.add(element);
      const row = element.closest('[data-pff-row]');
      if (!row || !restoredCache.has(row)) continue;
      const saved = restoredCache.get(row);
      if (saved.nativeId !== nativeMessageId(row)) {
        restoredCache.delete(row); undoPatch(saved); continue;
      }
      if (patchApplied(saved)) continue;
      if (redrawRows.size < 64) redrawRows.add(row);
      else if (!redrawSweep) redrawSweep = document.createTreeWalker(document, NodeFilter.SHOW_ELEMENT);
      else repeatRedrawSweep = true;
    }
    if (!restoredCache.size) redrawObserver.disconnect();
    if (!redrawRows.size || redrawTimer) return;
    redrawTimer = setTimeout(redraw, 0);
  });
  function redraw() {
      redrawTimer = null;
      const rows = [...redrawRows]; redrawRows.clear();
      for (const row of rows) {
        const saved = restoredCache.get(row);
        if (!row.isConnected || !saved || !settings?.archive) continue;
        if (nativeMessageId(row) !== saved.nativeId) {
          undoPatch(saved); restoredCache.delete(row); continue;
        }
        restore(saved.item, saved.hint);
      }
      while (redrawSweep && redrawRows.size < 64) {
        const row = redrawSweep.nextNode();
        if (!row) {
          redrawSweep = repeatRedrawSweep ? document.createTreeWalker(document, NodeFilter.SHOW_ELEMENT) : null;
          repeatRedrawSweep = false;
        } else if (restoredCache.has(row) && !patchApplied(restoredCache.get(row))) redrawRows.add(row);
      }
      if (redrawRows.size || redrawSweep) redrawTimer = setTimeout(redraw, 0);
  }
  // Only rows carrying a restored message are watched. A page with nothing
  // restored costs nothing here, however busy the rest of Facebook is.
  function watchRow(row) {
    if (restoredCache.size === 1) redrawObserver.observe(document.documentElement, {childList: true, subtree: true});
    redrawObserver.observe(row, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["data-message-id", "data-mid", "id"] });
  }
  // Sends page-decrypted media to the worker in small pieces. The Blob itself
  // is a handle, so no second full copy or base64 string of the file exists.
  async function uploadMedia(items) {
    const uploads = [];
    for (const item of items) {
      if (!item.media?.some(asset => asset.blob instanceof Blob)) continue;
      // A Blob's size is free to read; ask before copying bytes that are already saved.
      let policy = null;
      try { policy = await rpc({ type: "capturePolicy", account: item.account, thread: item.thread, id: item.id }); } catch {}
      for (const asset of item.media) {
        if (!(asset.blob instanceof Blob) || !policy) continue;
        const known = policy.assets?.find(entry => entry.kind === asset.kind && entry.position === (asset.position ?? 0));
        if (!policy.allowed || policy.media === false || policy.skipKinds.includes(asset.kind) || (known && (policy.appendOnly || known.size >= asset.blob.size))) { delete asset.blob; asset.skip = true; }
      }
    }
    for (const item of items) for (const asset of item.media || []) {
      if (!(asset.blob instanceof Blob)) continue;
      const blob = asset.blob; delete asset.blob;
      try {
        const uploadId = crypto.randomUUID();
        for (let offset = 0; offset < blob.size; offset += UPLOAD_CHUNK_BYTES) {
          const part = new Uint8Array(await blob.slice(offset, offset + UPLOAD_CHUNK_BYTES).arrayBuffer());
          if (stopped) return uploads;
          await rpc({ type: "assetUpload", uploadId, offset, total: blob.size, data: encodeBase64(part) });
        }
        asset.upload = uploadId; uploads.push(uploadId);
      } catch { asset.error = "unavailable"; }
    }
    return uploads;
  }
  function noteMissing(item, hint, locked) {
    const row = liveRow(item, hint);
    if (row) missingCache.set(row, { ...hint, key: row.getAttribute('data-pff-key'), locked });
  }
  async function drain() {
    if (busy || stopped || !settings?.archive) return;
    busy = true;
    try {
      while (queue.length && !stopped && settings.archive) {
        const job = queue.shift(), batch = job.items, epoch = job.generation;
        let response;
        const uploads = await uploadMedia(batch);
        if (stopped) break;
        for (let attempt = 0; attempt < 3; attempt++) {
          try { response = await rpc({ type: "observe", items: batch }); break; }
          catch (error) {
            status.error = error.message;
            status.errorCode = error.code || null; status.sourceDiagnostics = error.diagnostics || null;
            if (stopped) break;
            if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 750 * (attempt + 1)));
          }
        }
        if (stopped) break;
        // The page keeps a failed batch and retries it later; nothing is lost here.
        if (!response) {
          if (uploads.length) rpc({ type: "assetUploadDiscard", uploads }).catch(() => {});
          post("observationsAck", {batchId:job.batchId,failed:true}); continue;
        }
        status.savedBatches++; status.error = null; status.errorCode = null; status.sourceDiagnostics = null;
        status.mediaSaved+=response.mediaSaved||0;status.mediaFailed+=response.mediaFailed||0;
        if (epoch === generation) {
          for (const item of response.unmatched || []) noteMissing(item, job.hints.get(item.token), false);
          for (const item of response.restored || []) {
            const hint = job.hints.get(item.token);
            if (item.locked) noteMissing(item, hint, true); else restore(item, hint);
          }
        }
        post("observationsAck", {batchId:job.batchId});
      }
    } finally { busy = false; }
  }
  window.addEventListener("message", event => {
    const data = event.data;
    if (stopped || event.source !== window || event.origin !== location.origin || data?.channel !== CHANNEL || data.direction !== "page") return;
    if (["status", "observations"].includes(data.type) && typeof data.account === "string" && /^[1-9]\d{0,199}$/.test(data.account)) {
      if (pageAccount && pageAccount !== data.account) {
        generation++; for (const job of queue) post("observationsAck", { batchId: job.batchId });
        queue = []; removeOverlays();
      }
      pageAccount = data.account;
    }
    if (data.type === "bridgeProbe") {
      if (chrome.runtime?.id) post("bridgeAlive", {batchId: data.batchId}); else withdraw();
    }
    if (data.type === "ready") { status.connected = true; configure(); }
    if(data.type==='voicePolicy'&&settings?.archive&&data.account===currentAccount()&&Number.isSafeInteger(data.requestId)){
      const row=typeof data.token==='string'&&/^pff-\d+$/.test(data.token)?document.querySelector(`[data-pff-row="${data.token}"]`):null;
      if(row?.getAttribute('data-pff-key')!==JSON.stringify([data.account,data.thread,data.id]))return;
      rpc({type:'capturePolicy',account:data.account,thread:data.thread,id:data.id}).then(result=>post('voicePolicyResult',{requestId:data.requestId,allowed:result.allowed&&result.media!==false&&!result.skipKinds.includes('voice')&&!(result.appendOnly&&result.assets?.some(asset=>asset.kind==='voice'&&asset.position===0))})).catch(()=>post('voicePolicyResult',{requestId:data.requestId,allowed:false}));
    }
    if (data.type === "status") {
      status.connected = true; status.configured = data.configured === true;
      status.appliedSettingsRevision=Number.isSafeInteger(data.settingsRevision)?data.settingsRevision:-1;
      const clean = {};
      for (const key of ["messagesObserved", "tombstonesObserved", "unidentifiedRows", "storyBlocked", "focusBlocked", "reloadSignalsBlocked", "navigationsBlocked", "queueDropped", "missingAccount", "missingMessageId", "missingThread", "missingText", "adapterErrors", "voiceAutoLoaded", "voiceAutoFailed", "storeActive","storeUnreadable","bridgeActive", "bridgeMessages", "bridgeRescued", "bridgeRecalls", "bridgeErrors", "storeSwept"]) {
        clean[key] = Number.isSafeInteger(data.counters?.[key]) ? data.counters[key] : 0;
      }
      status.counters = clean;
    }
    if (data.type === "observations" && settings?.archive && Array.isArray(data.items)) {
      if (!Number.isSafeInteger(data.batchId) || data.batchId < 1) return;
      const account = currentAccount();
      const items = [], hints = new Map();
      for (const item of data.items.slice(0, MAX_BATCH)) {
        if (!validObservation(item) || item.account !== account || !validId(item.token) || !/^pff-\d+$/.test(item.token)) continue;
        if (item.removed && validId(item.nativeId)) {
          const nativeId = canonicalMessageId(item.nativeId);
          const row = document.querySelector(`[data-pff-row="${item.token}"]`);
          if (row && nativeMessageId(row) === nativeId) hints.set(item.token, {row, nativeId,
            notice: typeof item.notice === 'string' ? item.notice.slice(0, MAX_TEXT) : undefined});
        }
        items.push({ account: item.account, thread: item.thread, id: item.id, token: item.token,
          removed: item.removed === true, text: item.removed ? undefined : item.text, truncated: item.truncated === true,
          kind:item.kind==='emoji'?'emoji':undefined,media:item.removed?undefined:item.media,
          tombstoneId: validId(item.tombstoneId) ? item.tombstoneId : undefined, ...(item.removed ? {} : messageMeta(item)) });
      }
      // MAIN sends the next batch only after this one commits. An extra slot
      // permits an archive reset/reconfigure while an old request is finishing.
      if (queue.length >= 2) { post("observationsAck", { batchId: data.batchId, failed: true }); return; }
      queue.push({batchId:data.batchId, items, hints, generation});
      drain();
    }
  });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === "tabStatus") {
      const visible={restored:0,waitingForDom:0,unmatched:0,locked:0};
      for(const row of document.querySelectorAll('[data-pff-row]')){
        const saved=restoredCache.get(row),missing=missingCache.get(row);
        if(saved&&saved.nativeId===nativeMessageId(row)&&saved.item.account===currentAccount()){
          if(patchApplied(saved))visible.restored++;else visible.waitingForDom++;
        }else if(missing&&missing.nativeId===nativeMessageId(row)&&missing.key===row.getAttribute('data-pff-key')&&tombstoneBubble(row,missing.notice))visible[missing.locked?'locked':'unmatched']++;
      }
      respond({ ...status, visible, settingsRevision,settings:settings?{...settings}:null,accountDetected: !!currentAccount(), archiveEnabled: settings?.archive === true }); return;
    }
    if (message.type === "configUpdate") {
      acceptConfiguration(message);respond({ ok: true });
    }
    if (message.type === "archiveCleared") {
      generation++; queue = []; removeOverlays(); post("resetArchive"); respond({ ok: true });
    }
    if(message.type==='archiveChanged'){
      generation++;queue=[];removeOverlays();post('refreshArchive');respond({ok:true});
    }
  });
  async function loadConfiguration(){
    // A slow start (a restored window, a busy disk) must not leave this tab
    // without saving for good: keep asking, at most every 15 seconds.
    for(let attempt=0;!stopped&&!settings;attempt++){
      try{const result=await rpc({type:'config'});acceptConfiguration(result);status.error=null;post('ping');return;}
      catch(error){status.error=error.message;status.errorCode=error.code||null;status.sourceDiagnostics=error.diagnostics||null;if(stopped)return;await new Promise(resolve=>setTimeout(resolve,Math.min(15000,250*2**attempt)));}
    }
  }
  loadConfiguration();
})();
