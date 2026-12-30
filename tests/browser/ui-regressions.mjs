import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp} from 'node:fs/promises';
import path from 'node:path';

const extension=path.resolve('dist'),profile=await mkdtemp(path.resolve('audit-tmp/ui-regression-'));
const context=await chromium.launchPersistentContext(profile,{
 executablePath:process.env.PFF_TEST_BROWSER,headless:true,ignoreDefaultArgs:['--disable-extensions'],
 args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--disable-background-networking',
 '--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=<-loopback>'],
});
context.setDefaultTimeout(5000);
await context.route(/^https?:\/\//,route=>route.abort());
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
try{
 const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
 const base='chrome-extension://'+new URL(worker.url()).hostname+'/';
 const open=async file=>{const page=await context.newPage();await page.goto(base+file);await page.waitForFunction(()=>!document.querySelector('#settingsFields').disabled);return page;};
 const go=async(page,route)=>{await page.evaluate(route=>location.hash=route,route);await page.locator(`[data-page=${route}]`).waitFor();};
 const rpc=(page,message)=>page.evaluate(async message=>{
  const result=await chrome.runtime.sendMessage(message);if(!result?.ok)throw Error(result?.error);return result;
 },message);
 const controls=await open('options.html#storage');
 await rpc(controls,{type:'save',settings:{cleanupRemoved:false,retentionDays:1}});
 const old={account:'10001',thread:'20002',id:'old-recall',token:'old',text:'Protected test message'};
 await worker.evaluate(()=>{globalThis.realNow=Date.now;Date.now=()=>realNow()-3*86400000;});
 try{
  await rpc(controls,{type:'observe',items:[old]});
  await rpc(controls,{type:'observe',items:[{...old,removed:true}]});
 }finally{await worker.evaluate(()=>{Date.now=realNow;delete globalThis.realNow;});}
 const cleanup=controls.locator('[name=cleanupRemoved]');
 await cleanup.press('Space');await controls.locator('#cleanupPanel').waitFor();
 await controls.locator('#cancelCleanup').click();
 assert.equal((await rpc(controls,{type:'config'})).settings.cleanupRemoved,false);
 assert.equal((await rpc(controls,{type:'list'})).rows[0].text,old.text);
 await cleanup.press('Space');await controls.locator('#confirmCleanup').click();
 await controls.locator('#cleanupPanel').waitFor({state:'hidden'});
 assert.equal((await rpc(controls,{type:'list'})).rows.length,0);
 assert.match(await controls.locator('#feedback').textContent(),/Messages deleted: 1/);

 const records=Array.from({length:61},(_,i)=>({account:'10001',thread:'20002',id:'normal-'+i,token:'row-'+i,
  text:i===0?'needle ordinary message':'Ordinary fixture '+i}));
 await rpc(controls,{type:'observe',items:records});
 const archive=await open('options.html#archive');
 const search=archive.locator('#archiveSearch');
 assert.equal(await search.getAttribute('aria-label'),'Search: Recalled');
 await search.fill('needle');
 await archive.locator('.empty-state h2').filter({hasText:/No matches.*Recalled/}).waitFor();
 await archive.locator('#archiveState').selectOption('normal');
 await archive.getByText(records[0].text,{exact:true}).waitFor();
 await archive.locator('#archiveState').selectOption('all');
 await archive.getByText(records[0].text,{exact:true}).waitFor();
 await search.fill('');
 await archive.locator('#nextPage').waitFor();
 for(let i=0;i<2;i++){
  const body=await archive.locator('.message-body').first().textContent();
  await archive.locator('#nextPage').press('Enter');
  await archive.waitForFunction(text=>document.querySelector('.message-body')?.textContent!==text,body);
  assert.ok(await archive.locator('#archiveResults').evaluate(node=>node===document.activeElement));
  assert.ok(await archive.locator('.archive-row').first().evaluate(node=>node.getBoundingClientRect().top<innerHeight));
 }
 for(const route of ['overview','labels','storage','archive','backup','diagnostics']){
  await go(controls,route);await controls.locator('#skipContent').focus();await controls.keyboard.press('Enter');
  assert.deepEqual(await controls.evaluate(()=>[location.hash,document.activeElement.id]),['#'+route,'mainContent']);
 }
 await archive.emulateMedia({forcedColors:'active'});
 await search.focus();
 assert.notEqual(await search.evaluate(node=>getComputedStyle(node).outlineStyle),'none');
 await go(controls,'storage');
 await controls.emulateMedia({forcedColors:'active'});
 assert.ok(await cleanup.evaluate(node=>getComputedStyle(node,'::before').backgroundColor!==getComputedStyle(node).backgroundColor));
 const off=controls.locator('[name=keepTab]');
 await go(controls,'overview');
 assert.ok(await off.evaluate(node=>getComputedStyle(node,'::before').backgroundColor!==getComputedStyle(node).backgroundColor));
 const popup=await open('popup.html');await popup.setViewportSize({width:320,height:600});
 assert.ok(await popup.locator('#openOptions').evaluate(node=>node.getBoundingClientRect().bottom<=600));
 assert.ok(await popup.locator('[role=switch]').evaluateAll(nodes=>nodes.every(node=>node.getBoundingClientRect().right<=320)));

 // Keep a decrypted response in flight across the lock, then release it.
 await go(controls,'backup');
 await controls.locator('#vaultNewPassword').fill('offline-password-1');
 await controls.locator('#vaultConfirmPassword').fill('offline-password-1');
 await controls.locator('#vaultEnable').click();await controls.locator('#vaultLock').waitFor();
 await archive.evaluate(()=>{
  const send=chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage=async message=>{
   if(message.type==='list'&&window.failNextList){window.failNextList=false;throw Error('Injected list failure');}
   const result=await send(message);
   if(message.type==='list'&&window.holdNextList){
    window.holdNextList=false;
    await new Promise(resolve=>{window.releaseList=resolve;});
   }
   return result;
  };
  window.holdNextList=true;
 });
 await search.fill('needle');
 await archive.waitForFunction(()=>typeof window.releaseList==='function');
 await controls.locator('#vaultLock').click();
 await archive.locator('#archiveLockNotice').waitFor();
 assert.equal(await search.isDisabled(),true);
 assert.equal(await search.inputValue(),'needle');
 await archive.evaluate(()=>window.releaseList());
 assert.equal(await archive.getByText(records[0].text,{exact:true}).count(),0);
 await controls.locator('#vaultPassword').fill('offline-password-1');await controls.locator('#vaultUnlock').click();
 await archive.getByText(records[0].text,{exact:true}).waitFor();
 await archive.evaluate(()=>{window.failNextList=true;});
 await archive.locator('#refreshArchive').click();
 await archive.getByText('Couldn’t load the archive.').waitFor();
 await archive.getByRole('button',{name:'Retry',exact:true}).click();
 await archive.getByText(records[0].text,{exact:true}).waitFor();

 // Failed and delayed destructive operations stay inside the dialog.
 await go(controls,'storage');
 await controls.evaluate(()=>{
  const send=chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage=async message=>{
   if(message.type==='clear'&&window.rejectClear){window.rejectClear=false;return {ok:false,error:'errBusy'};}
   if(message.type==='purgeMedia')await new Promise(resolve=>{window.finishPurge=resolve;});
   return send(message);
  };
  window.rejectClear=true;
 });
 await controls.locator('#requestClear').click();await controls.locator('#confirmClear').click();
 await controls.locator('#clearPanel').getByText(/archive is busy/).waitFor();
 await controls.locator('#cancelClear').click();
 assert.equal(await controls.locator('#requestClear').evaluate(node=>node===document.activeElement),true);
 await controls.locator('#requestImages').click();await controls.locator('#confirmPurge').click();
 await controls.waitForFunction(()=>typeof window.finishPurge==='function');
 assert.equal(await controls.locator('#cancelPurge').isDisabled(),true);
 await controls.keyboard.press('Escape');
 assert.equal(await controls.locator('#purgePanel').isVisible(),true);
 await controls.evaluate(()=>window.finishPurge());
 await controls.waitForFunction(()=>!document.querySelector('#cancelPurge').disabled);
 await controls.locator('#cancelPurge').click();
 await controls.locator('#requestClear').click();await controls.locator('#confirmClear').click();
 await archive.locator('.message-body').first().waitFor({state:'detached'});
 assert.equal(await archive.getByText(records[0].text,{exact:true}).count(),0);
 assert.equal(await search.inputValue(),'needle');

 // Verify the warning names whichever limit the protected records reach.
 for(const [count,bytes,match,links] of [[100,64,/message limit/,1],[2,2*1048576,/storage budget/,1],[100,2*1048576,/message limit and storage budget/,2]]){
  await rpc(controls,{type:'save',settings:{maxMessages:100,maxBytes:2*1048576}});
  await worker.evaluate(async stats=>{await chrome.runtime.sendMessage({type:'archiveStats',stats});},
   {capacityBlocked:true,bytes,count,removed:count,removedBytes:bytes,evicted:0});
  const warning=controls.locator('#capacityNotice');
  assert.match(await warning.textContent(),match);
  assert.equal(await warning.locator('a').count(),links);
 }
 console.log('PASS confirmation, scoped search, keyboard paging and skip, compact popup, lock and clear invalidation, retry, modal feedback and capacity warnings');
}finally{await context.close();}
