import {MiB,normalizeSettings} from './shared.js';
import {archivedMedia,localizeArchivedMedia} from './media-render.js';
import staticMessages from './locales/static.json' with {type:'json'};
import {tr,localeFor,localizeError,translateEntry,registerLanguage,LANGUAGES} from './i18n.js';
import {EXTRA_LANGUAGES} from './locales/extra/index.js';
for(const [code,dictionary] of Object.entries(EXTRA_LANGUAGES))registerLanguage(code,dictionary);
const staticText=key=>translateEntry(key,staticMessages[key],language);
import {Archive as MessageArchive} from './archive.js';
import {createBackup,restoreBackup} from './backup.js';
import {sessionKeys} from './keys.js';
import {BUILTIN_NAMES,FOLDER_ICONS,MAX_CATEGORIES,MAX_FOLDERS,MAX_NAME} from './labels-core.js';
import {createIcons,Pin,MessagesSquare,LayoutGrid,HardDrive,Archive,Activity,ShieldCheck,SunMoon,TextCursorInput,RotateCw,MessageSquareDashed,EyeOff,ArrowUpRight,Info,SlidersHorizontal,ChevronDown,Check,AudioLines,BrushCleaning,Image,RefreshCw,Search,ArrowRight,MonitorCheck,Trash2,Inbox,Clock3,Languages,Sticker,Paperclip,Film,DatabaseBackup,Download,Upload,Lock,DatabaseZap,Tags,Plus,ArrowUp,Folder,X,MessageSquareDot} from 'lucide';

const icons={Pin,MessagesSquare,LayoutGrid,HardDrive,Archive,Activity,ShieldCheck,SunMoon,TextCursorInput,RotateCw,MessageSquareDashed,EyeOff,ArrowUpRight,Info,SlidersHorizontal,ChevronDown,Check,AudioLines,BrushCleaning,Image,RefreshCw,Search,ArrowRight,MonitorCheck,Trash2,Inbox,Clock3,Languages,Sticker,Paperclip,Film,DatabaseBackup,Download,Upload,Lock,DatabaseZap,Tags,Plus,ArrowUp,Folder,X,MessageSquareDot};
const paintIcons=()=>createIcons({icons,attrs:{'aria-hidden':'true','stroke-width':1.7}});
const $=id=>document.getElementById(id),form=$('settings'),popup=document.body.classList.contains('popup');
let archiveTimer=null,labelTimer=null;
let archiveRows=[],archiveViews=[],config=null,lastStats=null,lastTab=null,lastFeedback={key:"reading",state:"saving",params:{}},lastPurge=null,language="en",revision=-1,sequence=0,nextCursor=null,mediaDisposers=[],archiveGeneration=0,archiveLoaded=false,limitsDirty=false,archiveState='removed',archiveQuery='',archiveLocked=false,searchTimer=null,vaultStatus=null,persisted=null,usageBytes=null;
const pending=new Map(),drafts=new Map();
const numberKeys=['maxBytes','maxMessages','retentionDays','imageRetentionDays','voiceRetentionDays','videoRetentionDays','fileRetentionDays','maxVideoMiB'];
const purgeTitles={image:'purgeImages',voice:'purgeVoice',video:'purgeVideos',file:'purgeFiles'};
const fieldFor=key=>form.elements.namedItem(key==='maxBytes'?'budgetMiB':key);
const version=chrome.runtime.getManifest().version;
for(const node of document.querySelectorAll('[data-version]'))node.textContent=`v${version}`;
paintIcons();
const t=(key,params={})=>tr(key,language,params),locale=()=>localeFor(language);
function renderFeedback(){const {key,state,params}=lastFeedback;$('feedback').textContent=t(key,{...params,...(params.error?{error:localizeError(params.error,language)}:{})});$('feedback').dataset.state=state;}
function feedback(key,state='saved',params={}){lastFeedback={key,state,params};renderFeedback();}
// The full stop that ends a page title carries the accent colour.
function accentStop(title){
 const text=title.textContent,stop=text.match(/[.?!。？！]$/)?.[0];if(!stop)return;
 title.replaceChildren(text.slice(0,-1),Object.assign(document.createElement('em'),{textContent:stop}));
}
function applyLanguage(){
 language=config?.language||'en';document.documentElement.lang=language;
 for(const node of document.querySelectorAll('[data-i18n]')){if(staticMessages[node.dataset.i18n])node.textContent=staticText(node.dataset.i18n);}
 for(const attribute of ['aria-label','placeholder','title'])for(const node of document.querySelectorAll(`[data-i18n-${attribute}]`)){const entry=staticMessages[node.getAttribute(`data-i18n-${attribute}`)];if(entry)node.setAttribute(attribute,staticText(node.getAttribute(`data-i18n-${attribute}`)));}
 if($('languageButton')){$('languageCode').textContent=language.toUpperCase();$('languageButton').title=t('languageSwitch');$('languageSelect').setAttribute('aria-label',t('languageSwitch'));$('languageSelect').value=language;}
 for(const title of document.querySelectorAll('h1'))accentStop(title);
 renderFeedback();updatePageTitle();updateLimitsState();renderTab();
 if(archiveLoaded)localizeArchive();
 updateSearchScope();
 if(purgeKind&&$('purgeDescription'))$('purgeDescription').textContent=t(purgeTitles[purgeKind]);
 if(lastPurge)renderPurgeResult();
 renderProtection();
 renderLabels();
}

async function rpc(message){const result=await chrome.runtime.sendMessage(message);if(!result?.ok)throw Error(result?.error||t('connectionError'));return result;}
function applyTheme(){
 const selected=config?.theme||'system',dark=selected==='dark'||selected==='system'&&matchMedia('(prefers-color-scheme: dark)').matches;
 document.documentElement.dataset.theme=dark?'dark':'light';
 if($('themeButton')){const name=t({system:'themeSystem',light:'themeLight',dark:'themeDark'}[selected]);$('themeButton').title=t('themeTitle',{theme:name});$('themeButton').setAttribute('aria-label',t('themeAria',{theme:name}));}
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',applyTheme);
function displaySettings(message){
 const incoming=Number.isSafeInteger(message.settingsRevision)?message.settingsRevision:0;
 if(!message.settings||incoming<revision)return;
 revision=incoming;const previousLanguage=language;config=normalizeSettings(message.settings);if(previousLanguage!==config.language)applyLanguage();
 for(const [key,value] of Object.entries(config)){
  const field=fieldFor(key);if(!field)continue;
  if(field.type==='checkbox')field.checked=pending.get(key)?.value??value;
  else if(!drafts.has(key))field.value=String(key==='maxBytes'?Math.round(value/MiB):value);
 }
 $('settingsFields').disabled=false;applyTheme();if(lastStats)displayStats(lastStats);
}
function displayStats(stats){
 if(!config||!stats)return;
 lastStats=stats;
 $('storageUsed').textContent=`${(stats.bytes/MiB).toLocaleString(locale(),{maximumFractionDigits:2,minimumFractionDigits:2})} MiB`;
 $('storageLimit').textContent=`/ ${(config.maxBytes/MiB).toLocaleString(locale())} MiB`;
 $('storageMeter').value=Math.min(1,stats.bytes/config.maxBytes);
 for(const [id,value] of [['messageCount',stats.count],['removedCount',stats.removed],['evictedCount',stats.evicted],['navRemovedCount',stats.removed]])if($(id))$(id).textContent=value.toLocaleString(locale());
 // A full browser storage matters more than the archive's own budget: it is
 // what makes saving fail, so it is shown first.
 const notice=$('capacityNotice'),quota=stats.quotaFull,lowDisk=stats.disk?.low;
 const countFull=stats.removed>=config.maxMessages,bytesFull=stats.removedBytes+4096>config.maxBytes;
 notice.hidden=!stats.capacityBlocked&&!quota&&!lowDisk;
 notice.textContent=quota?t('quotaFull',{files:(quota.totalFreedFiles||0).toLocaleString(locale()),freed:(quota.totalFreedMessages||0).toLocaleString(locale()),skipped:(quota.dropped||0).toLocaleString(locale())})
  :lowDisk?t('diskLow',{free:(Math.max(0,stats.disk.quota-stats.disk.usage)/MiB).toLocaleString(locale(),{maximumFractionDigits:0})})
  :t(countFull?bytesFull?'capacityBoth':'capacityCount':'capacityStorage',{count:stats.removed.toLocaleString(locale())});
 if(stats.capacityBlocked&&!quota&&!lowDisk)for(const [reached,label,field] of [[countFull,'messageLimit','maxMessages'],[bytesFull,'budget','maxBytes']]){
  if(!reached)continue;
  const link=document.createElement('a');link.href=popup?`options.html?limit=${field}#storage`:'#storage';if(popup)link.target='_blank';
  link.textContent=staticText(label);link.addEventListener('click',()=>requestAnimationFrame(()=>fieldFor(field)?.focus()));notice.append(' ',link);
 }
}
function updateLimitsState(){
 const node=$('limitsState');if(!node)return;
 limitsDirty=drafts.size>0;node.textContent=t(limitsDirty?'limitsPending':'limitsSaved');node.parentElement.dataset.dirty=String(limitsDirty);
}
async function savePatch(patch,{numeric=false}={}){
 const request=++sequence;for(const [key,value] of Object.entries(patch))pending.set(key,{request,value});
 feedback('saving','saving');
 try{
  // Dispatch immediately, including from a popup about to close. The worker
  // owns serialization and merges this patch with the current stored state.
  const result=await rpc({type:'save',settings:patch});
  for(const [key,value] of Object.entries(patch)){
   if(pending.get(key)?.request===request)pending.delete(key);
   if(numeric&&drafts.get(key)===String(key==='maxBytes'?value/MiB:value))drafts.delete(key);
  }
  displaySettings(result);displayStats(result.stats);updateLimitsState();
  if(!pending.size)feedback(result.maintenanceError?'maintenancePending':limitsDirty?'limitsDirty':'saved',result.maintenanceError?'error':limitsDirty?'dirty':'saved');
  return result;
 }catch(error){
  for(const key of Object.keys(patch))if(pending.get(key)?.request===request)pending.delete(key);
  if(config)displaySettings({settings:config,settingsRevision:revision});feedback('saveFailed','error',{error:error.message});throw error;
 }
}
form.addEventListener('change',event=>{
 const field=event.target;
 if(!(field instanceof HTMLInputElement)||field.type!=='checkbox'||!config)return;
 if(field.name==='cleanupRemoved'&&field.checked&&!config.cleanupRemoved){
  field.checked=false;$('cleanupFeedback').textContent='';openDialog('cleanupPanel',field);return;
 }
 savePatch({[field.name]:field.checked}).catch(()=>{});
});
form.addEventListener('input',event=>{
 const field=event.target;if(!(field instanceof HTMLInputElement)||field.type!=='number')return;
 const key=field.name==='budgetMiB'?'maxBytes':field.name;if(!numberKeys.includes(key))return;
 const original=String(key==='maxBytes'?Math.round(config.maxBytes/MiB):config[key]);
 if(field.value===original)drafts.delete(key);else drafts.set(key,field.value);
 updateLimitsState();if(limitsDirty)feedback('limitsDirty','dirty');
});
form.addEventListener('submit',async event=>{
 event.preventDefault();if(!config||!form.reportValidity())return;
 const patch={};for(const key of numberKeys){const field=fieldFor(key);if(field)patch[key]=Number(field.value)*(key==='maxBytes'?MiB:1);}
 const button=$('save');if(button)button.disabled=true;
 try{await savePatch(patch,{numeric:true});}catch{}finally{if(button)button.disabled=false;}
});
chrome.storage.onChanged.addListener((changes,area)=>{
 if(area!=='local'||!changes.settings)return;
 chrome.storage.local.get(['settings','settingsRevision']).then(displaySettings).catch(error=>feedback('operationError','error',{error:error.message}));
});
chrome.runtime.onMessage.addListener((message,sender)=>{
 if(sender.id!==chrome.runtime.id)return;
 if(message.type==='archiveStats')displayStats(message.stats);
 if(message.type==='archiveChanged'&&!popup){
  discardArchive();
  clearTimeout(archiveTimer);
  archiveTimer=setTimeout(()=>{
   if(pageKey()==='archive')loadArchive();
   refreshProtection().catch(()=>{});
  },100);
 }
 if(message.type==='labelsUpdate'&&!popup){
  clearTimeout(labelTimer);labelTimer=setTimeout(loadLabels,100);
 }
});
if($('languageSelect')){$('languageSelect').replaceChildren(...LANGUAGES.map(({code,name})=>Object.assign(document.createElement('option'),{value:code,textContent:name,lang:code})));
 $('languageSelect').addEventListener('change',event=>{if(config&&event.target.value!==config.language)savePatch({language:event.target.value}).catch(()=>{});});}
$('themeButton')?.addEventListener('click',()=>{if(!config)return;const theme=['system','light','dark'][(['system','light','dark'].indexOf(config.theme)+1)%3];savePatch({theme}).catch(()=>{});});
$('openOptions')?.addEventListener('click',()=>chrome.runtime.openOptionsPage());

function connection(key,state='waiting'){
 if($('connectionText'))$('connectionText').textContent=t(key);
 if($('connectionPill'))$('connectionPill').dataset.state=state;
}
function renderTab(){
 if(!lastTab)return;
 $('tabStats')?.replaceChildren();
 if(lastTab.noTab){connection('noFacebook');if($('tabSummary'))$('tabSummary').textContent=t('openFacebook');return;}
 if(lastTab.error){connection('reloadTab','error');if($('tabSummary'))$('tabSummary').textContent=/receiving end does not exist|could not establish connection/i.test(lastTab.error)?t('missingScript'):t('statusError',{error:localizeError(lastTab.error,language)});return;}
 const status=lastTab.status,counts=status.counters||{};
 const summary=status.error?t('notReady',{error:localizeError(status.error,language)}):!status.connected||!status.configured?t('waitingConfig'):!status.archiveEnabled?t('archiveDisabled'):!status.accountDetected?t('waitingAccount'):t('tabConnected');
 connection(status.error?'needsAttention':status.configured?'connected':'loadingConfig',status.error?'error':status.configured?'ready':'waiting');
 if($('tabSummary'))$('tabSummary').textContent=summary;
 const metrics=[['metricObserved',counts.messagesObserved],['metricBatches',status.savedBatches],['metricRecalls',counts.tombstonesObserved],['metricRestored',status.visible?.restored],['metricWaiting',status.visible?.waitingForDom],['metricUnmatched',status.visible?.unmatched],['metricLocked',status.visible?.locked],['metricMediaSaved',status.mediaSaved],['metricMediaFailed',status.mediaFailed],['metricVoiceSaved',counts.voiceAutoLoaded],['metricVoiceFailed',counts.voiceAutoFailed],['metricBridgeActive',counts.bridgeActive],['metricStoreActive',counts.storeActive],['metricStoreUnreadable',counts.storeUnreadable],['metricBridgeMessages',counts.bridgeMessages],['metricBridgeRescued',counts.bridgeRescued],['metricBridgeRecalls',counts.bridgeRecalls],['metricBridgeErrors',counts.bridgeErrors],['metricAccount',counts.missingAccount],['metricId',counts.missingMessageId],['metricThread',counts.missingThread],['metricText',counts.missingText],['metricErrors',counts.adapterErrors],['metricFocus',counts.focusBlocked],['metricReload',counts.reloadSignalsBlocked],['metricNavigation',counts.navigationsBlocked],['metricDropped',(counts.queueDropped||0)+(status.dropped||0)]];
 for(const [key,value] of metrics){if(!$('tabStats'))break;const div=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=t(key);dd.textContent=Number(value||0).toLocaleString(locale());div.append(dt,dd);$('tabStats').append(div);}
 if(status.sourceDiagnostics&&$('tabStats')){const p=document.createElement('p');p.className='help-text';p.textContent=t('sourceDiagnostic',{source:status.sourceDiagnostics.documentOrigin||status.sourceDiagnostics.senderOrigin||t('missing'),reason:status.sourceDiagnostics.reason});$('tabStats').append(p);}
}
async function refreshTab(){
 const button=$('refreshStatus');if(button)button.disabled=true;
 try{
  const tabs=await chrome.tabs.query({url:['https://www.facebook.com/*','https://web.facebook.com/*','https://www.messenger.com/*','https://messenger.com/*']});
  const focused=await chrome.tabs.query({active:true,lastFocusedWindow:true}),focusedIds=new Set(focused.map(tab=>tab.id));
  const tab=tabs.find(tab=>focusedIds.has(tab.id))||tabs.sort((a,b)=>(b.lastAccessed||0)-(a.lastAccessed||0))[0];
  lastTab=tab?{status:await chrome.tabs.sendMessage(tab.id,{type:'tabStatus'})}:{noTab:true};
 }catch(error){lastTab={error:error.message};}
 finally{renderTab();if(button)button.disabled=false;}
}
$('refreshStatus')?.addEventListener('click',refreshTab);

// Progress for a large archive arrives per message; the page shows it a few times a second.
const paced=show=>{let at=-Infinity;return (...args)=>{if(performance.now()-at<200)return;at=performance.now();show(...args);};};
const emptyCopy=()=>archiveQuery&&!archiveLocked||nextCursor&&!archiveRows.length&&!archiveLocked?(nextCursor?['emptySearch','emptySearchHelp']:['emptySearchDone','emptySearchDoneHelp']):archiveState==='removed'?['emptyTitle','emptyHelp']:['emptyStateNormal','emptyStateNormalHelp'];
const searchScope=()=>staticText({removed:'stateRemoved',normal:'stateNormal',all:'stateAll'}[archiveState]);
const emptyTitle=key=>archiveQuery&&!archiveLocked?t(key)+' · '+searchScope():t(key);
function emptyArchive(){
 const wrapper=document.createElement('div');wrapper.className='empty-state';const icon=document.createElement('i');icon.dataset.lucide='inbox';const h=document.createElement('h2'),p=document.createElement('p'),[title,description]=emptyCopy();h.textContent=emptyTitle(title);p.textContent=t(description);wrapper.append(icon,h,p);$('archiveRows').append(wrapper);paintIcons();
}
const stamp=row=>t(row.removedAt?(row.removal==='vanished'?'vanishedDetected':'recallDetected'):'capturedOn',{date:new Date(row.removedAt||row.capturedAt).toLocaleString(locale())});
const bodyText=row=>row.locked?t('archiveLockedRow'):row.damaged?t('archiveDamagedRow'):row.mediaPurged?t('mediaPurged'):row.text;
function senderLine(row){
 const date=row.sentAt?new Date(row.sentAt).toLocaleString(locale()):null;
 // Messenger heads your own messages with "You sent" in the page's language, not with a name.
 // A message saved straight from Messenger's data has no name; another one from the same person does.
 const sender=row.senderId&&row.senderId===row.account?'':row.senderName||archiveRows.find(other=>row.senderId&&other.senderId===row.senderId&&other.senderName)?.senderName;
 return sender&&date?t('sentLine',{sender,date}):date?t('sentOnly',{date}):sender||'';
}
const metadataText=row=>t('archiveMetadata',{account:row.account,thread:row.thread,truncated:row.truncated?t('truncatedSuffix'):''});
function renderHistory(row,container){
 const summary=document.createElement('summary'),list=document.createElement('ol'),times=[];summary.textContent=t('editHistory',{count:row.history.length});
 for(const entry of [...row.history].reverse()){
  const item=document.createElement('li'),time=document.createElement('time'),text=document.createElement('span');time.textContent=t('editEntry',{date:new Date(entry.at).toLocaleString(locale())});text.textContent=entry.text;item.append(time,text);list.append(item);times.push({time,at:entry.at});
 }
 container.append(summary,list);return {summary,times};
}
function renderArchive(){
 if(!$('archiveRows'))return;
 for(const dispose of mediaDisposers)dispose();mediaDisposers=[];archiveViews=[];$('archiveRows').replaceChildren();
 if(!archiveRows.length)emptyArchive();
 for(const row of archiveRows){
  const article=document.createElement('article');article.className='archive-row';article.dataset.recalled=String(!!row.removedAt);
  const header=document.createElement('header'),icon=document.createElement('i'),time=document.createElement('time');icon.dataset.lucide='clock-3';time.dateTime=new Date(row.removedAt||row.capturedAt).toISOString();time.textContent=stamp(row);header.append(icon,time);article.append(header);
  const sender=document.createElement('p');sender.className='archive-meta';sender.textContent=senderLine(row);sender.hidden=!sender.textContent;article.append(sender);
  const reply=document.createElement('p');reply.className='archive-reply';reply.textContent=row.replyText?t('replyLine',{text:row.replyText}):'';reply.hidden=!row.replyText;article.append(reply);
  const p=document.createElement('p');p.className='message-body';p.textContent=bodyText(row);article.append(p);$('archiveRows').append(article);
  if(row.assets?.length)mediaDisposers.push(archivedMedia(article,{account:row.account,thread:row.thread,id:row.id},row.assets,rpc,()=>article.isConnected,language,{recalled:!!row.removedAt}));
  let history=null;
  if(row.history?.length){const box=document.createElement('details');box.className='archive-history';history=renderHistory(row,box);article.append(box);}
  const details=document.createElement('details'),summary=document.createElement('summary'),code=document.createElement('code');summary.textContent=t('archiveInfo');code.textContent=metadataText(row);details.append(summary,code);article.append(details);
  archiveViews.push({article,row,time,p,sender,reply,history,summary,code});
 }
 $('nextPage').hidden=!nextCursor;
 updateSearchScope();
 paintIcons();
}
function localizeArchive(){
 for(const {article,row,time,p,sender,reply,history,summary,code} of archiveViews){
  time.textContent=stamp(row);
  if(row.mediaPurged||row.locked||row.damaged)p.textContent=bodyText(row);
  sender.textContent=senderLine(row);if(row.replyText)reply.textContent=t('replyLine',{text:row.replyText});
  if(history){history.summary.textContent=t('editHistory',{count:row.history.length});for(const {time:node,at} of history.times)node.textContent=t('editEntry',{date:new Date(at).toLocaleString(locale())});}
  summary.textContent=t('archiveInfo');code.textContent=metadataText(row);
  localizeArchivedMedia(article,language);
 }
 const empty=$('archiveRows')?.querySelector('.empty-state');if(empty){const [title,description]=emptyCopy();empty.querySelector('h2').textContent=emptyTitle(title);empty.querySelector('p').textContent=t(description);}
 updateSearchScope();
}
function updateSearchScope(){
 const search=$('archiveSearch');if(!search)return;
 search.placeholder=t('searchScope',{scope:searchScope()});search.setAttribute('aria-label',search.placeholder);search.disabled=archiveLocked;
 $('archiveLockNotice').hidden=!archiveLocked;
}
function discardArchive(){
 archiveGeneration++;archiveLoaded=false;archiveRows=[];archiveViews=[];nextCursor=null;
 for(const dispose of mediaDisposers)dispose();mediaDisposers=[];
 $('archiveRows')?.replaceChildren();$('nextPage').hidden=true;
}
async function loadArchive(before=null){
 if(!$('archiveRows'))return;const request=++archiveGeneration;
 try{
  const result=await rpc({type:'list',before,state:archiveState,query:archiveQuery});
  if(request!==archiveGeneration)return;
  if(result.locked&&archiveQuery&&result.rows.length===0){
   const locked=await rpc({type:'list',before,state:archiveState});
   if(request!==archiveGeneration)return;
   if(locked.locked){archiveRows=locked.rows;archiveLoaded=true;nextCursor=locked.next;archiveLocked=true;renderArchive();return;}
   return loadArchive(before);
  }
  archiveRows=result.rows;archiveLoaded=true;nextCursor=result.next;archiveLocked=result.locked===true;renderArchive();
  if(before){$('archiveResults').hidden=false;$('archiveResults').focus();$('archiveResults').scrollIntoView({block:'start'});}
 }catch{
  if(request!==archiveGeneration)return;
  discardArchive();
  const text=document.createElement('p'),retry=document.createElement('button');
  text.textContent=t('archiveLoadError');text.setAttribute('role','status');
  retry.type='button';retry.className='button secondary';retry.textContent=t('archiveRetry');
  retry.addEventListener('click',()=>loadArchive(before));$('archiveRows').append(text,retry);
 }
}
const safely=fn=>async()=>{try{await fn();}catch(error){feedback('operationError','error',{error:error.message});}};
$('refreshArchive')?.addEventListener('click',safely(()=>loadArchive()));$('nextPage')?.addEventListener('click',safely(()=>loadArchive(nextCursor)));
$('archiveState')?.addEventListener('change',safely(()=>{archiveState=$('archiveState').value;updateSearchScope();return loadArchive();}));
$('archiveSearch')?.addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(safely(()=>{archiveQuery=$('archiveSearch').value.trim();return loadArchive();}),250);});
function pageKey(){return ['overview','labels','storage','archive','backup','diagnostics'].includes(location.hash.slice(1))?location.hash.slice(1):'overview';}
function updatePageTitle(){if(popup)return;const name=staticText(pageKey());document.title=`${name} · PitoFacebookFixer`;}
function navigate(){
 if(popup)return;const key=pageKey();
 for(const page of document.querySelectorAll('[data-page]'))page.hidden=page.dataset.page!==key;
 for(const link of document.querySelectorAll('[data-nav]')){if(link.dataset.nav===key)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');}
 updatePageTitle();
 if(key==='archive'&&!archiveLoaded)loadArchive().catch(error=>feedback('operationError','error',{error:error.message}));
 if(key==='diagnostics')refreshTab();
 if(key==='labels')loadLabels();
}
addEventListener('hashchange',()=>{navigate();$('mainContent')?.focus({preventScroll:true});});
$('skipContent')?.addEventListener('click',event=>{event.preventDefault();$('mainContent').focus();});
let purgeKind,lastTrigger;
function openDialog(id,trigger){lastTrigger=trigger;$(id).showModal();}
function closeDialog(id){$(id).close();lastTrigger?.focus();}
$('requestClear')?.addEventListener('click',event=>{$('clearFeedback').textContent='';openDialog('clearPanel',event.currentTarget);});
$('cancelClear')?.addEventListener('click',()=>closeDialog('clearPanel'));
$('confirmClear')?.addEventListener('click',async()=>{
 setDeleting('Clear',true);
 try{
  const result=await rpc({type:'clear'});discardArchive();displayStats(result.stats);
  closeDialog('clearPanel');feedback('cleared');refreshProtection().catch(()=>{});if(pageKey()==='archive')loadArchive();
 }catch(error){$('clearFeedback').textContent=localizeError(error.message,language);}finally{setDeleting('Clear',false);}
});
for(const [id,kind] of [['requestImages','image'],['requestVoice','voice'],['requestVideo','video'],['requestFiles','file']])$(id)?.addEventListener('click',event=>{
 purgeKind=kind;$('purgeDescription').textContent=t(purgeTitles[kind]);lastPurge=null;$('purgeRemoved').checked=false;$('purgeDays').value='0';$('purgeFeedback').textContent='';openDialog('purgePanel',event.currentTarget);
});
$('cancelPurge')?.addEventListener('click',()=>closeDialog('purgePanel'));
$('confirmPurge')?.addEventListener('click',async()=>{
 try{
  const days=Number($('purgeDays').value);if(!$('purgeDays').value||!Number.isInteger(days)||days<0||days>3650)throw Error(t('invalidDays'));
  setDeleting('Purge',true);
  const result=await rpc({type:'purgeMedia',kind:purgeKind,days,includeRemoved:$('purgeRemoved').checked});displayStats(result.stats);lastPurge=result;renderPurgeResult();
 }catch(error){$('purgeFeedback').textContent=localizeError(error.message,language);}finally{setDeleting('Purge',false);}
});
function renderPurgeResult(){if(lastPurge&&$('purgeFeedback'))$('purgeFeedback').textContent=t('purgeDone',{count:lastPurge.files.toLocaleString(locale()),files:t(lastPurge.files===1?'file':'files'),size:(lastPurge.bytes/MiB).toLocaleString(locale(),{minimumFractionDigits:2,maximumFractionDigits:2})});}
function setDeleting(kind,active){
 const lower=kind.toLowerCase(),panel=$(lower+'Panel');
 panel.dataset.busy=String(active);
 for(const field of panel.querySelectorAll('button,input'))field.disabled=active;
 if(active){lastPurge=null;$(lower+'Feedback').textContent=t('deleting');panel.focus();}
}
for(const id of ['clearPanel','purgePanel','cleanupPanel'])$(id)?.addEventListener('cancel',event=>{
 if($(id).dataset.busy==='true')event.preventDefault();else lastTrigger?.focus();
});
$('cancelCleanup')?.addEventListener('click',()=>closeDialog('cleanupPanel'));
$('confirmCleanup')?.addEventListener('click',async()=>{
 setDeleting('Cleanup',true);
 try{
  const previous=lastStats?.evicted;
  const result=await savePatch({cleanupRemoved:true});
  if(result.maintenanceError){$('cleanupFeedback').textContent=t('maintenancePending');return;}
  closeDialog('cleanupPanel');
  if(previous!=null&&result.stats.evicted>previous)feedback('cleanupDone','saved',{count:(result.stats.evicted-previous).toLocaleString(locale())});
 }catch(error){$('cleanupFeedback').textContent=localizeError(error.message,language);}finally{setDeleting('Cleanup',false);}
});

// Backup, browser storage protection and the password lock. Backups run here
// rather than in the worker so a large archive is streamed instead of messaged.
const pageArchive=popup?null:new MessageArchive(undefined,sessionKeys);
// Status lines keep their message key so a language switch re-renders them.
const statusLines=new Map();
function renderLine(id){const node=$(id),line=statusLines.get(id);if(!node||!line)return;node.textContent=line.error?localizeError(line.error,language):t(line.key,line.params);node.dataset.state=line.state||'';}
function setLine(id,key,params={},state=''){statusLines.set(id,{key,params,state});renderLine(id);}
const showError=(id,error)=>{statusLines.set(id,{error:error.message,state:'error'});renderLine(id);};
function renderProtection(){
 if(!$('persistState'))return;
 $('persistState').textContent=persisted===null?'':t(persisted?'persistOn':'persistOff');
 $('persistButton').hidden=persisted===true;
 for(const id of ['storageUsage','storageUsageInline'])if($(id))$(id).textContent=usageBytes===null?'':t('storageUsage',{used:(usageBytes/MiB).toLocaleString(locale(),{maximumFractionDigits:1})});
 for(const id of statusLines.keys())if(id!=='vaultState')renderLine(id);
 if(!vaultStatus)return;
 const {enabled,unlocked,disabling,sealing}=vaultStatus;
 if(!vaultBusy&&!statusLines.get('vaultState')?.error)setLine('vaultState',disabling?'vaultDisabling':!enabled?'vaultOff':sealing&&vaultStatus.unsealed?'vaultSealingStuck':sealing?'vaultSealingState':unlocked?'vaultUnlocked':'vaultLocked',{count:(vaultStatus.unsealed||0).toLocaleString(locale())});
 else renderLine('vaultState');
 $('vaultEnableForm').hidden=enabled;$('vaultUnlockForm').hidden=!enabled||(unlocked&&!disabling);$('vaultOpenActions').hidden=!enabled||!unlocked;
}
async function refreshProtection(){
 if(popup)return;
 [persisted,vaultStatus]=await Promise.all([navigator.storage.persisted(),rpc({type:'vaultStatus'})]);
 usageBytes=(await navigator.storage.estimate()).usage??null;
 renderProtection();
 // Finish an interrupted enable or disable as soon as the page can.
 if(vaultStatus.enabled&&(vaultStatus.sealing&&!vaultStatus.unsealed&&!vaultStatus.disabling||vaultStatus.disabling&&vaultStatus.unlocked)){await migrateVault().catch(error=>showError('vaultState',error));renderProtection();}
}
let vaultBusy=false;
async function migrateVault(){
 let after=null,checked=0,slice;vaultBusy=true;
 try{do{slice=await rpc({type:'vaultMigrate',after});after=slice.next;checked+=slice.processed;setLine('vaultState','vaultWorking',{count:checked.toLocaleString(locale())});}while(after);}
 finally{vaultBusy=false;}
 vaultStatus=slice.vault;statusLines.delete('vaultState');
 // Only a failed removal is an error; unsealed leftovers are shown as a state.
 if(slice.failed&&slice.vault.disabling)throw Error('errVaultDamaged');
}
const clearFields=(...ids)=>{for(const id of ids)$(id).value='';};
// Only one backup or lock operation at a time: an import racing a lock change
// would otherwise have to be redone.
const backupButtons=['exportBackup','importBackup','persistButton','vaultEnable','vaultUnlock','vaultLock','vaultDisable'];
const protect=(button,statusId,work)=>$(button)?.addEventListener('click',async()=>{
 if(backupButtons.some(id=>$(id)?.dataset.busy==='true'))return;
 for(const id of backupButtons)if($(id)){$(id).disabled=true;$(id).dataset.busy=String(id===button);}
 if(statusLines.get(statusId)?.error)statusLines.delete(statusId);
 try{await work();}catch(error){showError(statusId,error);}finally{for(const id of backupButtons)if($(id)){$(id).disabled=false;delete $(id).dataset.busy;}}
});
for(const [input,button] of [['exportPassword','exportBackup'],['exportConfirm','exportBackup'],['importPassword','importBackup'],['vaultNewPassword','vaultEnable'],['vaultConfirmPassword','vaultEnable'],['vaultPassword','vaultUnlock'],['vaultDisablePassword','vaultDisable']])
 $(input)?.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();$(button).click();}});
protect('exportBackup','exportStatus',async()=>{
 const password=$('exportPassword').value;
 if(password!==$('exportConfirm').value)throw Error('errPasswordMismatch');
 let labels=null;try{labels=(await rpc({type:'labels',backup:true})).labels;}catch{}
 const {blob,count,skipped,missingFiles}=await createBackup(pageArchive,password,{labels,onProgress:paced(done=>setLine('exportStatus','backupWorking',{count:done.toLocaleString(locale())}))});
 const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`pito-archive-${new Date().toISOString().slice(0,10)}.pffbak`;link.click();setTimeout(()=>URL.revokeObjectURL(url),120000);
 clearFields('exportPassword','exportConfirm');setLine('exportStatus',skipped?'backupDoneSkipped':missingFiles?'backupDoneMissing':'backupDone',{count:count.toLocaleString(locale()),skipped:skipped.toLocaleString(locale()),files:missingFiles.toLocaleString(locale())},skipped||missingFiles?'error':'saved');
});
protect('importBackup','importStatus',async()=>{
 const file=$('importFile').files[0];if(!file)throw Error('errFileRequired');
 setLine('importStatus','importVerifying');
 const result=await restoreBackup(pageArchive,file,$('importPassword').value,config,{onProgress:paced((done,total)=>setLine('importStatus','importWorking',{done:done.toLocaleString(locale()),total:total.toLocaleString(locale())}))});
 const {stats}=await rpc({type:'archiveImported'});displayStats(stats);clearFields('importPassword','importFile');
 let labelChats=null;
 if(result.labels){try{labelChats=(await rpc({type:'labelImport',labels:result.labels})).chats;await loadLabels();}catch{}}
 setLine('importStatus',labelChats==null?'importDone':'importDoneLabels',{...result,chats:labelChats},'saved');if(archiveLoaded)await loadArchive();
});
protect('persistButton','persistState',async()=>{
 persisted=await navigator.storage.persist();renderProtection();
 if(!persisted)setLine('persistNote','persistDenied',{},'error');
});
protect('vaultEnable','vaultState',async()=>{
 statusLines.delete('vaultState');
 const password=$('vaultNewPassword').value;
 if(password!==$('vaultConfirmPassword').value)throw Error('errPasswordMismatch');
 vaultStatus=await rpc({type:'vaultEnable',password});clearFields('vaultNewPassword','vaultConfirmPassword');
 await migrateVault();renderProtection();
});
protect('vaultUnlock','vaultState',async()=>{
 statusLines.delete('vaultState');
 vaultStatus=await rpc({type:'vaultUnlock',password:$('vaultPassword').value});clearFields('vaultPassword');
 if(vaultStatus.disabling)await migrateVault();
 renderProtection();if(archiveLoaded)await loadArchive();
});
protect('vaultLock','vaultState',async()=>{statusLines.delete('vaultState');vaultStatus=await rpc({type:'vaultLock'});discardArchive();renderProtection();if(pageKey()==='archive')await loadArchive();});
protect('vaultDisable','vaultState',async()=>{
 statusLines.delete('vaultState');
 vaultStatus=await rpc({type:'vaultDisable',password:$('vaultDisablePassword').value});clearFields('vaultDisablePassword');
 await migrateVault();renderProtection();if(archiveLoaded)await loadArchive();
});
async function initialize(){
 try{
  displaySettings(await rpc({type:'config'}));feedback('saved');
  const result=await rpc({type:'status'});displaySettings(result);displayStats(result.stats);
  const limit=new URLSearchParams(location.search).get('limit');
  if(!popup&&pageKey()==='storage'&&['maxMessages','maxBytes'].includes(limit))fieldFor(limit)?.focus();
 }
 catch(error){feedback('operationError','error',{error:error.message});}
 refreshProtection().catch(error=>feedback('operationError','error',{error:error.message}));
}
// Chat labels and folders. The worker owns the data and its write queue; this
// page edits the two lists. Text saves on change (blur or Enter), not per key.
let labelData=null,labelAccount=new URLSearchParams(location.search).get('account'),labelRequest=0,labelDraft=null;
const labelName=category=>category.name||(BUILTIN_NAMES[category.id]?t(BUILTIN_NAMES[category.id]):category.id);
const LISTS={
 categories:{list:'labelList',status:'labelStatus',add:'addLabel',limit:'labelLimit',max:MAX_CATEGORIES,limitKey:'labelLimit',none:'labelsNone',map:'threads',rpc:'labelCategories'},
 folders:{list:'folderList',status:'folderStatus',add:'addFolder',limit:'folderLimit',max:MAX_FOLDERS,limitKey:'folderLimit',none:'foldersNone',map:'folderOf',rpc:'labelFolders'},
};
function labelCounts(kind){const counts={};for(const map of Object.values(labelData?.[LISTS[kind].map]||{}))for(const id of Object.values(map))counts[id]=(counts[id]||0)+1;return counts;}
function labelButton(iconName,label,action){const button=document.createElement('button');button.type='button';button.className='icon-button';button.dataset.action=action;button.setAttribute('aria-label',label);button.title=label;const icon=document.createElement('i');icon.dataset.lucide=iconName;button.append(icon);return button;}
function iconChoices(){
 if($('folderIcons'))return;
 const list=document.createElement('datalist');list.id='folderIcons';
 for(const icon of FOLDER_ICONS){const option=document.createElement('option');option.value=icon;list.append(option);}
 document.body.append(list);
}
function renderList(kind){
 const spec=LISTS[kind],list=$(spec.list);if(!list||!labelData||labelDraft&&list.contains(labelDraft))return;
 const active=document.activeElement,focusId=active?.closest?.('.label-row')?.dataset.id,focusField=active?.dataset?.field||active?.dataset?.action;
 const counts=labelCounts(kind),items=labelData[kind]||[];
 // Names typed but not saved yet survive any redraw.
 const typed=new Map([...list.querySelectorAll('[data-field=name]')].filter(input=>input.value!==input.defaultValue).map(input=>[input.closest('.label-row').dataset.id,input.value]));
 list.replaceChildren();
 if(!items.length){const empty=document.createElement('p');empty.className='label-empty';empty.textContent=t(spec.none);list.append(empty);}
 items.forEach((item,index)=>{
  const row=document.createElement('div');row.className='label-row';row.dataset.id=item.id;
  const name=document.createElement('input');name.type='text';name.maxLength=MAX_NAME;name.defaultValue=item.name;if(typed.has(item.id))name.value=typed.get(item.id);name.dataset.field='name';
  const box=document.createElement('div');box.className='input-unit';box.append(name);
  // The count opens the list of chats filed here, each with a link and a way out.
  const count=document.createElement('button');count.type='button';count.className='label-count';count.dataset.action='chats';
  count.textContent=t('labelCount',{count:(counts[item.id]||0).toLocaleString(locale())});count.disabled=!counts[item.id];
  count.setAttribute('aria-expanded',String(openChats.has(item.id)&&!!counts[item.id]));
  const shown=kind==='categories'?labelName(item):item.name;
  const up=labelButton('arrow-up',t('labelUpAria',{name:shown}),'up');up.disabled=index===0;
  const remove=labelButton('trash-2',t(kind==='categories'?'labelDeleteAria':'folderDeleteAria',{name:shown}),'delete');remove.classList.add('danger');
  let first;
  if(kind==='categories'){
   row.style.setProperty('--label-color',item.color);
   first=document.createElement('input');first.type='color';first.value=item.color;first.dataset.field='color';first.setAttribute('aria-label',t('labelColorAria'));
   name.setAttribute('aria-label',t('labelNameAria'));name.placeholder=BUILTIN_NAMES[item.id]?t(BUILTIN_NAMES[item.id]):t('labelNew');
  }else{
   iconChoices();row.classList.add('folder-row');
   first=document.createElement('input');first.type='text';first.className='folder-icon';first.value=item.icon;first.maxLength=16;first.dataset.field='icon';first.setAttribute('list','folderIcons');first.setAttribute('aria-label',t('folderIconAria'));first.title=t('folderIconAria');
   name.setAttribute('aria-label',t('folderNameAria'));name.placeholder=t('folderName');
  }
  row.append(first,box,count,up,remove);list.append(row);
  if(openChats.has(item.id)&&counts[item.id])list.append(chatList(kind,item.id));
 });
 paintIcons();
 $(spec.limit).textContent=t(spec.limitKey,{count:spec.max});$(spec.add).disabled=items.length>=spec.max;
 if(focusId&&focusField)list.querySelector(`.label-row[data-id="${focusId}"] [data-field="${focusField}"],.label-row[data-id="${focusId}"] [data-action="${focusField}"]`)?.focus();
}
const openChats=new Set();
function chatList(kind,id){
 const box=document.createElement('ul');box.className='label-chats';box.dataset.owner=id;
 for(const [account,map] of Object.entries(labelData[LISTS[kind].map]||{}))for(const [thread,owner] of Object.entries(map)){
  if(owner!==id)continue;
  const item=document.createElement('li'),name=labelData.names?.[account]?.[thread]||t('chatFallback',{id:thread.length>12?thread.slice(-6):thread});
  const route=labelData.routes?.[account]?.[thread];
  const link=document.createElement('a');link.href=route?new URL(route,route.startsWith('/t/')?'https://www.messenger.com':'https://www.facebook.com').href:`https://www.facebook.com/messages/t/${encodeURIComponent(thread)}/`;link.target='_blank';link.rel='noopener';link.textContent=name;
  const out=labelButton('x',t(kind==='categories'?'labelChatRemove':'folderChatRemove',{name}),'unfile');out.dataset.account=account;out.dataset.thread=thread;
  item.append(link,out);box.append(item);
 }
 return box;
}
function renderLabels(){renderList('categories');renderList('folders');}
async function loadLabels(){
 if(!$('labelList'))return;
 const request=++labelRequest;
 try{
  const result=await rpc({type:'labels',account:labelAccount});
  if(request!==labelRequest)return;
  labelData=result.labels;labelAccount=result.account;
  const select=$('labelAccount');select.parentElement.hidden=result.accounts.length<2;
  if(result.accounts.join()!==[...select.options].map(option=>option.value).join())
   select.replaceChildren(...result.accounts.map(account=>new Option(account,account)));
  if(labelAccount)select.value=labelAccount;
  renderLabels();
 }catch(error){$('labelStatus').textContent=t('operationError',{error:localizeError(error.message,language)});}
}
$('labelAccount')?.addEventListener('change',event=>{
 labelAccount=event.target.value;labelData=null;labelDraft=null;for(const spec of Object.values(LISTS))$(spec.list)?.replaceChildren();openChats.clear();loadLabels();
});
async function saveList(kind,change){
 const spec=LISTS[kind];$(spec.status).textContent=t('saving');
 try{await rpc({type:spec.rpc,account:labelAccount,...change});await loadLabels();$(spec.status).textContent=t('labelsSaved');}
 catch(error){$(spec.status).textContent=t('saveFailed',{error:localizeError(error.message,language)});await loadLabels();}
}
for(const kind of Object.keys(LISTS)){
 const list=$(LISTS[kind].list);if(!list)continue;
 list.addEventListener('input',event=>{if(['name','icon','color'].includes(event.target.dataset?.field))labelDraft=event.target;});
 // Switching window or tab also sends focusout, but the field stays active and unsaved.
 list.addEventListener('focusout',event=>{if(labelDraft===event.target&&document.activeElement!==event.target){labelDraft=null;setTimeout(renderLabels,0);}});
 list.addEventListener('change',event=>{
  const field=event.target,row=field.closest?.('.label-row');if(!row||!labelData)return;
  const key=field.dataset.field,value=key==='color'?field.value:field.value.trim();
  if(labelDraft===field)labelDraft=null;
  if(key==='name')field.defaultValue=field.value;
  saveList(kind,{op:'field',id:row.dataset.id,field:key,value});
 });
 list.addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target.dataset?.field){event.preventDefault();event.target.blur();event.target.focus();}});
 list.addEventListener('click',event=>{
  const button=event.target.closest?.('button[data-action]');
  if(button?.dataset.action==='unfile'&&labelData){
   const {account,thread}=button.dataset;$(LISTS[kind].status).textContent=t('saving');
   rpc(kind==='categories'?{type:'labelAssign',account,thread,category:null}:{type:'labelEdit',op:'assignFolder',account,thread,folder:null})
    .then(()=>loadLabels()).then(()=>{$(LISTS[kind].status).textContent=t('labelsSaved');})
    .catch(error=>{$(LISTS[kind].status).textContent=t('saveFailed',{error:localizeError(error.message,language)});});
   return;
  }
  const row=button?.closest('.label-row');if(!row||!labelData)return;
  if(button.dataset.action==='chats'){const id=row.dataset.id;if(openChats.has(id))openChats.delete(id);else openChats.add(id);renderLabels();list.querySelector(`.label-row[data-id="${id}"] [data-action=chats]`)?.focus();return;}
  const items=[...labelData[kind]],index=items.findIndex(item=>item.id===row.dataset.id);if(index<0)return;
  if(button.dataset.action==='up'&&index>0)saveList(kind,{op:'up',id:row.dataset.id});
  if(button.dataset.action==='delete'){
   const count=labelCounts(kind)[row.dataset.id]||0,name=kind==='categories'?labelName(items[index]):items[index].name;
   if(count&&!confirm(t(kind==='categories'?'labelDeleteConfirm':'folderDeleteConfirm',{name,count:count.toLocaleString(locale())})))return;
   saveList(kind,{op:'delete',id:row.dataset.id});
  }
 });
}
async function addItem(kind){
 const spec=LISTS[kind];if(!labelData||labelData[kind].length>=spec.max)return;
 try{
  const result=await rpc({type:'labelEdit',account:labelAccount,op:kind==='categories'?'createCategory':'createFolder',name:t(kind==='categories'?'labelNew':'folderNew')});
  await loadLabels();
  const input=$(spec.list).querySelector(`.label-row[data-id="${result.created}"] [data-field="name"]`);input?.focus();input?.select();
 }catch(error){$(spec.status).textContent=t('saveFailed',{error:localizeError(error.message,language)});}
}
$('addLabel')?.addEventListener('click',()=>addItem('categories'));
$('addFolder')?.addEventListener('click',()=>addItem('folders'));
navigate();applyLanguage();applyTheme();initialize();refreshTab();
