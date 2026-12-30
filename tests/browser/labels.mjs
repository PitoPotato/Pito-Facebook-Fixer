import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';

// Synthetic Facebook only. The markup copies the roles and nesting measured on
// facebook.com/messages and the Messenger popover (12/2026): a [role=tablist]
// block, then a [role=tabpanel] holding a [role=grid] whose [role=row]s each
// sit in their own wrapper, plus an absolutely placed 1px sentinel.
const root=path.resolve('test-results/labels-browser'),profile=path.join(root,'profiles',crypto.randomUUID());await mkdir(profile,{recursive:true});
const extension=path.resolve(process.env.PFF_TEST_EXTENSION||'dist');
const row=(id,e2ee=false)=>`<div class="wrap"><div><div role="row" style="position:relative;height:60px"><div role="gridcell"><div><a role="link" href="/messages/${e2ee?'e2ee/':''}t/${id}/">Chat ${id}</a></div></div><div></div></div></div></div>`;
const tabs=['All','Unread','Groups','Communities'].map((name,i)=>`<div style="float:left"><div role="tab" aria-selected="${i===0}">${name}</div></div>`).join('');
// The popover keeps a hidden copy of its tab row for measuring, before the live one.
const tabBlock=measure=>`<div class="tabblock"><div style="position:relative">${measure?`<div role="tablist" style="visibility:hidden">${tabs}</div>`:''}<div role="tablist" class="live">${tabs}</div></div></div>`;
const list=(label,ids,measure)=>`<div><div style="height:40px"><h2>${label}</h2><div role="button" aria-haspopup="menu" class="options" aria-label="Options">⋯</div><input role="combobox"></div>${tabBlock(measure)}<div role="tabpanel"><div><div role="grid" aria-label="Chats"><div class="rows" style="position:relative">${ids.map((id,i)=>row(id,i===2)).join('')}<div style="position:absolute;height:1px"></div></div></div></div></div></div>`;
const requests=`<div><div role="tablist"><div role="tab" aria-selected="true">You may know</div><div role="tab">Spam</div></div><div role="grid">${row('777')}${row('778')}</div></div>`;
const fixture=`<!doctype html><meta charset="utf-8"><body style="font:15px system-ui;display:flex;gap:20px">
<div role="navigation" aria-label="Chats list" id="page" style="width:360px">${list('Chats',['111','222','333'],false)}</div>
<div role="main" style="width:300px"><div role="log"><div role="row"><a href="/messages/t/999/">a link inside a message</a></div></div></div>
<div role="dialog" id="popover" style="width:360px">${list('Popover',['111','222','444'],true)}</div>
<div role="dialog" id="requests" style="width:300px">${requests}</div>
<script>window.opened=[];
document.addEventListener('click',e=>{
  const tab=e.target.closest('.live [role=tab]');
  if(tab){for(const other of tab.closest('[role=tablist]').querySelectorAll('[role=tab]'))other.setAttribute('aria-selected',String(other===tab));}
  const options=e.target.closest('.options');
  if(options){document.querySelector('[role=menu]')?.remove();const menu=document.createElement('div');menu.setAttribute('role','menu');
    menu.innerHTML='<div role="menuitem">Privacy</div><div role="menuitem">Message requests</div><div role="menuitem">Archived chats</div>';
    setTimeout(()=>document.body.append(menu),30);}
  const item=e.target.closest('[role=menuitem]');if(item){window.opened.push(item.textContent);item.closest('[role=menu]').remove();}
});
window.rowClicks=0;window.opens=[];window.keys=0;document.addEventListener('click',e=>{const a=e.target.closest('a[href]');if(a){e.preventDefault();window.rowClicks++;window.opens.push(a.getAttribute('href'));}});document.addEventListener('keydown',()=>window.keys++);</script></body>`;
const context=await chromium.launchPersistentContext(profile,{executablePath:process.env.PFF_TEST_BROWSER||path.resolve('test-results/browser-current/chrome-win64/chrome.exe'),headless:true,ignoreDefaultArgs:['--disable-extensions'],args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`],viewport:{width:1200,height:700}});
context.setDefaultTimeout(10000);
const errors=[];context.on('weberror',e=>errors.push(e.error().message));
await context.route(/^https?:\/\//,route=>route.request().url().startsWith('https://www.facebook.com/')?route.fulfill({contentType:'text/html',body:fixture}):route.abort());
await context.addCookies([{name:'c_user',value:'10001',domain:'.facebook.com',path:'/',secure:true,sameSite:'Lax'}]);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(check,message,timeout=8000){const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await sleep(80);}throw Error(`Timed out: ${message}`);}
try{
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker'),base=`chrome-extension://${new URL(worker.url()).hostname}/`;
  const ui=await context.newPage();await ui.goto(base+'options.html#labels');await ui.waitForFunction(()=>document.querySelectorAll('.label-empty').length===2&&!document.querySelector('.label-row'));
  const rpc=m=>ui.evaluate(async m=>{const r=await chrome.runtime.sendMessage(m);if(!r?.ok)throw Error(r?.error);return r;},m);
  const page=await context.newPage();await page.goto('https://www.facebook.com/messages/t/111/');
  await until(()=>page.evaluate(()=>document.querySelectorAll('.pff-cl-bar').length===2),'one tab row in the page list and one in the popover, none for requests');
  const placement=await page.evaluate(()=>[...document.querySelectorAll('.pff-cl-bar')].map(bar=>({replaces:bar.previousElementSibling?.classList.contains('tabblock')&&bar.previousElementSibling.hasAttribute('data-pff-cl-tabs'),collapsed:getComputedStyle(bar.previousElementSibling.querySelector('.live [role=tab]')).visibility,beforePanel:bar.nextElementSibling?.getAttribute('role')})));
  assert.deepEqual(placement,[{replaces:true,collapsed:'hidden',beforePanel:'tabpanel'},{replaces:true,collapsed:'hidden',beforePanel:'tabpanel'}]);
  assert.equal(await page.locator('.pff-cl-tag').count(),8,'one tag button per chat, none inside a conversation');
  assert.equal(await page.locator('[role=log] .pff-cl-tag').count(),0);
  assert.deepEqual(await page.locator('#page .pff-cl-chip').allInnerTexts(),['All','Unread','Groups','Communities','Message requests','Archived chats'],'no labels until the user makes some');
  assert.equal(await page.locator('#page .pff-cl-chip[aria-pressed=true]').innerText(),'All','mirrors Messenger\'s selected tab');
  const tabStatus=()=>ui.evaluate(async()=>{const [tab]=await chrome.tabs.query({url:'https://www.facebook.com/*'});return chrome.tabs.sendMessage(tab.id,{type:'tabStatus'});});
  await sleep(1500);
  assert.ok(((await tabStatus()).counters.missingMessageId||0)<=1,'chat list rows are not read as messages (only the one message row without an ID is)');
  console.log('PASS one tab row in Messenger\'s order with no default labels; original tabs collapsed');

  await page.locator('#page .pff-cl-chip',{hasText:'Groups'}).click();
  await until(()=>page.evaluate(()=>document.querySelector('#page .live [role=tab][aria-selected=true]')?.textContent==='Groups'),'our Groups presses Messenger\'s Groups tab');
  await until(async()=>await page.locator('#page .pff-cl-chip[aria-pressed=true]').innerText()==='Groups','selection follows Messenger');
  const saved=await page.evaluate(()=>{const rows=document.querySelector('#page .rows');const html=rows.innerHTML;rows.innerHTML='';return html;});
  await sleep(400);
  assert.equal(await page.locator('#page .pff-cl-bar').count(),1,'the row stays when a tab shows no chats');
  await page.evaluate(html=>{document.querySelector('#page .rows').innerHTML=html;},saved);
  await page.locator('#popover .pff-cl-chip',{hasText:'Archived chats'}).click();
  await until(()=>page.evaluate(()=>window.opened.includes('Archived chats')),'archived opens from Messenger\'s own menu');
  await page.locator('#page .pff-cl-chip',{hasText:'Message requests'}).click();
  await until(()=>page.evaluate(()=>window.opened.includes('Message requests')),'requests open from Messenger\'s own menu');
  assert.equal(await page.evaluate(()=>document.querySelectorAll('#requests [data-pff-cl-hidden]').length),0);
  await page.locator('#page .pff-cl-chip',{hasText:'All'}).click();
  console.log('PASS Messenger tabs, requests and archived work through Messenger\'s own controls');

  const rowOf=(list,id)=>page.locator(`${list} [data-pff-cl-thread="${id}"]`).first();
  async function openTag(list,id){const r=rowOf(list,id);await r.hover();await r.locator('.pff-cl-tag').click();await page.locator('.pff-cl-menu').waitFor();}
  async function ask(item,text){await page.locator('.pff-cl-menu').getByRole('menuitem',{name:item}).click();const input=page.locator('.pff-cl-ask input');await input.fill('');await input.pressSequentially(text);await input.press('Enter');}
  await openTag('#page','111');await ask(/New label/,'Important');
  await until(()=>page.evaluate(()=>document.querySelectorAll('[data-pff-cl-cat=c1]').length===2),'a label made from the menu is put on that chat in both lists');
  assert.equal(await page.evaluate(()=>window.keys),0,'typing in our field never reaches Facebook\'s shortcuts');
  assert.equal(await page.evaluate(()=>window.rowClicks),0,'the tag button never opens the chat');
  await openTag('#page','333');await ask(/New label/,'Later');
  await until(async()=>(await rpc({type:'labels'})).labels.threads['10001']?.['333']==='c2','end-to-end encrypted chat link labelled');
  await openTag('#page','222');await page.locator('.pff-cl-menu').getByRole('menuitemradio',{name:'Important',exact:true}).click();
  await until(async()=>(await rpc({type:'labels'})).labels.threads['10001']?.['222']==='c1','an existing label is picked from the menu');
  await openTag('#page','222');await page.locator('.pff-cl-menu').getByRole('menuitem',{name:/Remove label/}).click();
  await until(async()=>!(await rpc({type:'labels'})).labels.threads['10001']?.['222'],'and taken off again');
  await rpc({type:'labelEdit',op:'createCategory',name:'Empty'});
  const withLabels=['All','Unread','Important','Later','Empty','Groups','Communities','Message requests','Archived chats'].join();
  await until(async()=>(await page.locator('#page .pff-cl-chip').allInnerTexts()).join()===withLabels&&(await page.locator('#popover .pff-cl-chip').allInnerTexts()).join()===withLabels,'labels sit after Unread in both rows');
  await until(async()=>(await ui.locator('.label-row').count())===3,'labels made in Facebook show in settings');
  console.log('PASS labels are made, picked and removed from the chat menu and saved through the worker');

  await page.locator('#page .pff-cl-chip').filter({hasText:/^Important$/}).click();
  await until(()=>page.evaluate(()=>document.querySelectorAll('#page .wrap[data-pff-cl-hidden]').length===2&&document.querySelectorAll('#popover .wrap[data-pff-cl-hidden]').length===2),'only Important chats stay visible');
  assert.equal(await page.evaluate(()=>document.querySelector('#page .live [role=tab][aria-selected=true]').textContent),'All','a label shows its chats out of All');
  assert.equal(await page.evaluate(()=>document.querySelectorAll('#requests [data-pff-cl-hidden]').length),0,'requests are never filtered');
  await page.evaluate(()=>document.querySelector('#page .rows').insertAdjacentHTML('afterbegin',`<div class="wrap"><div><div role="row" style="position:relative;height:60px"><div role="gridcell"><a role="link" href="/messages/t/555/">Chat 555</a></div></div></div></div>`));
  await until(()=>page.evaluate(()=>document.querySelector('[data-pff-cl-thread="555"]')?.closest('.wrap').hasAttribute('data-pff-cl-hidden')),'a chat Facebook adds later is filtered too');
  await page.locator('#page .pff-cl-chip',{hasText:'Empty'}).click();
  await until(()=>page.locator('#page .pff-cl-empty').isVisible(),'an empty filter explains why');
  await page.evaluate(()=>document.querySelector('#page .pff-cl-bar').remove());
  await until(()=>page.evaluate(()=>!!document.querySelector('#page .pff-cl-bar')),'the bar comes back after Facebook re-renders');
  await page.locator('#page .pff-cl-chip',{hasText:'All'}).click();
  await until(()=>page.evaluate(()=>!document.querySelector('[data-pff-cl-hidden]')),'All shows everything');
  console.log('PASS filters hide unmatched chats in both lists, follow new rows, explain empty results and survive re-renders');

  await openTag('#popover','222');await ask(/New folder/,'Team');
  await openTag('#popover','444');await page.locator('.pff-cl-menu').getByRole('menuitemradio',{name:'Team',exact:true}).click();
  await until(()=>page.evaluate(()=>{const folder=document.querySelector('#popover .pff-cl-folder');return folder&&folder.querySelector('small').textContent==='2 chats'&&folder.nextElementSibling?.querySelector('[data-pff-cl-thread="222"]')&&document.querySelectorAll('#popover .wrap[data-pff-cl-hidden]').length===2;}),'two chats fold into one folder row where the newer one was');
  await until(()=>page.evaluate(()=>document.querySelector('#page .pff-cl-folder small')?.textContent==='2 chats'),'a list counts filed chats it has not loaded, too');
  await page.locator('#page .pff-cl-folder-toggle').click();
  await until(()=>page.evaluate(()=>document.querySelectorAll('#page .pff-cl-member').length===1&&document.querySelector('#page .pff-cl-missing strong')?.textContent==='Chat 444'),'a chat this list has not loaded is listed by the name it had in the other list');
  await page.locator('#page .pff-cl-missing').click();
  await until(()=>page.evaluate(()=>window.opens.at(-1)==='/messages/e2ee/t/444/'),'clicking it opens the exact saved encrypted route');
  await page.locator('#page .pff-cl-folder-toggle').click();
  await until(async()=>await page.locator('#popover .pff-cl-folder-toggle').getAttribute('aria-expanded')==='false','closed again');
  await page.evaluate(()=>{window.opens=[];});
  assert.equal(await page.locator('#popover .pff-cl-folder-toggle').getAttribute('aria-expanded'),'false');
  await page.locator('#popover .pff-cl-folder-toggle').click();
  await until(()=>page.evaluate(()=>document.querySelectorAll('#popover .pff-cl-member').length===2),'opening the folder shows its chats');
  assert.equal(await page.evaluate(()=>document.querySelectorAll('#popover .pff-cl-member [id],#popover .pff-cl-member [data-pff-cl-thread]').length),0,'copies carry no ids');
  await page.locator('#popover .pff-cl-member[data-thread="444"] a').click();
  await until(()=>page.evaluate(()=>window.opens.join()==='/messages/e2ee/t/444/'),'a chat in the folder opens the real chat, once').catch(async e=>{console.log(await page.evaluate(()=>JSON.stringify([window.opens,document.querySelector('#popover .pff-cl-folder').outerHTML.slice(0,1500)])));throw e;});
  console.log('PASS chats fold into a folder row; opening it lists copies that open the real chat');

  await page.locator('#page .pff-cl-folder-head').hover();await page.locator('#page .pff-cl-folder-more').click();
  await ask(/Rename/,'Dev team');
  await until(()=>page.evaluate(()=>[...document.querySelectorAll('.pff-cl-folder-text strong')].every(n=>n.textContent==='Dev team')&&document.querySelectorAll('.pff-cl-folder').length===2),'renamed from its menu');
  await page.locator('#page .pff-cl-folder-head').hover();await page.locator('#page .pff-cl-folder-more').click();
  await page.locator('.pff-cl-menu [data-icon="🎮"]').click();
  await until(()=>page.evaluate(()=>document.querySelector('#page .pff-cl-folder-icon').textContent==='🎮'),'icon picked from the grid');
  await page.locator('#page .pff-cl-folder-head').hover();await page.locator('#page .pff-cl-folder-more').click();
  await ask(/Other emoji/,'🦊');
  await until(()=>page.evaluate(()=>[...document.querySelectorAll('.pff-cl-folder-icon')].every(n=>n.textContent==='🦊')),'any emoji can be the icon');
  await page.locator('#page .pff-cl-chip').filter({hasText:/^Important$/}).click();
  await until(()=>page.evaluate(()=>[...document.querySelectorAll('.pff-cl-folder')].every(n=>n.hasAttribute('data-pff-cl-hidden'))),'a folder with no chats under the filter hides');
  await page.locator('#page .pff-cl-chip',{hasText:'All'}).click();
  assert.equal(await page.evaluate(()=>window.keys),0);
  console.log('PASS folders are renamed and get a new icon from their own menu, and follow label filters');

  await rpc({type:'labelAssign',account:'10001',thread:'9999',category:'c1'});
  await page.locator('#page .pff-cl-chip').filter({hasText:/^Important$/}).click();
  await until(()=>page.evaluate(()=>document.querySelector('#page .pff-cl-unloaded .pff-cl-missing strong')?.textContent==='Chat …9999'),'a labelled chat the list has not loaded is offered under the filter').catch(async e=>{console.log(await page.evaluate(()=>document.querySelector('#page .pff-cl-bar').outerHTML));console.log(JSON.stringify((await rpc({type:'labels'})).labels));throw e;});
  await page.locator('#page .pff-cl-unloaded .pff-cl-missing').click();
  await until(()=>page.evaluate(()=>window.opens.at(-1)==='/messages/t/9999/'),'and opens from there');
  await page.locator('#page .pff-cl-chip',{hasText:'All'}).click();
  await until(()=>page.evaluate(()=>!document.querySelector('.pff-cl-unloaded')),'All lists only the page\'s own chats');
  await rpc({type:'labelAssign',account:'10001',thread:'9999',category:null});
  console.log('PASS filed chats that are not loaded are listed by name and open from the folder or the filter');

  await until(async()=>(await ui.locator('#folderList .label-row').count())===1,'the folder shows in settings');
  const folderName=ui.locator('#folderList .label-row [data-field=name]');await folderName.fill('Crew');await folderName.press('Enter');
  await until(()=>page.evaluate(()=>document.querySelector('#page .pff-cl-folder strong')?.textContent==='Crew'),'a folder renamed in settings updates the open tab');
  const name=ui.locator('#labelList .label-row[data-id=c1] [data-field=name]');await name.fill('VIP');await name.press('Enter');
  await until(()=>page.evaluate(()=>[...document.querySelectorAll('#page .pff-cl-chip')].some(c=>c.textContent==='VIP')),'a renamed label reaches the open tab');
  await ui.click('#addLabel');await until(()=>ui.evaluate(()=>document.querySelectorAll('#labelList .label-row').length===4),'label added');
  ui.once('dialog',dialog=>dialog.accept());
  await ui.locator('#labelList .label-row[data-id=c2] [data-action=delete]').click();
  await until(()=>page.evaluate(()=>!document.querySelector('[data-pff-cl-cat=c2]')),'deleting a label clears its chats');
  assert.equal((await rpc({type:'labels'})).labels.threads['10001']['333'],undefined);
  ui.once('dialog',dialog=>dialog.accept());
  await ui.locator('#folderList .label-row [data-action=delete]').click();
  await until(()=>page.evaluate(()=>!document.querySelector('.pff-cl-folder')&&!document.querySelector('[data-pff-cl-hidden]')),'deleting a folder puts its chats back');
  await openTag('#page','222');await ask(/New folder/,'Work');
  await until(()=>page.evaluate(()=>document.querySelectorAll('.pff-cl-folder').length===2),'folder made again for the switch test');
  console.log('PASS labels and folders are renamed, added and deleted in settings and update the open Facebook tab');

  await rpc({type:'save',settings:{chatLabels:false}});
  await until(()=>page.evaluate(()=>!document.querySelector('[data-pff-cl-ui],[data-pff-cl-thread],[data-pff-cl-hidden],[data-pff-cl-cat],[data-pff-cl-tabs]')),'turning the switch off removes everything');
  assert.ok(await page.evaluate(()=>getComputedStyle(document.querySelector('#page .live [role=tab]')).visibility==='visible'),'Messenger\'s own tabs are back');
  await rpc({type:'save',settings:{chatLabels:true}});
  await until(()=>page.evaluate(()=>document.querySelectorAll('.pff-cl-bar').length===2&&document.querySelectorAll('[data-pff-cl-cat=c1]').length===2&&document.querySelectorAll('.pff-cl-folder').length===2),'turning it back on restores labels and folders');
  console.log('PASS the switch removes and restores everything without reloading');
  await ui.bringToFront();await ui.screenshot({path:path.join(root,'options-labels.png'),fullPage:true});await page.bringToFront();
  const shot=path.join(root,'labels.png');await page.locator('#popover .pff-cl-folder-toggle').click();await page.locator('#page [role=row]').first().hover();await page.screenshot({path:shot});

  // Independent drafts and account-local changes use the live worker queue.
  const peer=await context.newPage();await peer.goto(base+'options.html?account=10001#labels');
  const nameField=(view,id)=>view.locator(`#labelList [data-id=${id}] [data-field=name]`);
  await nameField(ui,'c1').fill('First draft');
  await nameField(peer,'c3').fill('Second draft');
  await ui.evaluate(()=>document.activeElement.dispatchEvent(new FocusEvent('focusout',{bubbles:true})));await sleep(150);
  assert.equal(await nameField(ui,'c1').inputValue(),'First draft','switching window erased an unsaved name');
  await nameField(ui,'c1').press('Enter');
  await until(async()=> (await rpc({type:'labels',account:'10001'})).labels.categories[0].name==='First draft','first settings edit');
  assert.equal(await nameField(peer,'c3').inputValue(),'Second draft');
  await nameField(peer,'c3').press('Enter');
  await until(async()=> (await rpc({type:'labels',account:'10001'})).labels.categories.some(item=>item.name==='Second draft'),'second settings edit');
  assert.equal((await rpc({type:'labels',account:'10001'})).labels.categories[0].name,'First draft');
  await ui.setViewportSize({width:320,height:700});
  await until(()=>nameField(ui,'c1').evaluate(input=>input.clientWidth>=140),'narrow names retain a usable input');
  await peer.close();

  // An existing native menu and foreign controls never receive our actions.
  await page.evaluate(()=>{
    document.body.insertAdjacentHTML('beforeend','<div id="foreign" role="dialog"><button data-toggle="native">Invite</button><div role="tablist"><button role="tab">A</button><button role="tab">B</button><button role="tab">C</button></div><div role="tabpanel"><div role="grid"><div role="row">Unrelated</div></div></div></div>');
    document.querySelector('#foreign button[data-toggle]').onclick=()=>{window.nativeClick=true;};
    document.querySelector('#page .tabblock').insertAdjacentHTML('beforebegin','<div id="sidebar-tabs" role="tablist"><span role="tab">Calendar</span><span role="tab">People</span><span role="tab">Invite</span></div>');
    const trigger=document.querySelector('#page .options');
    trigger.addEventListener('click',event=>{
      event.stopPropagation();
      setTimeout(()=>document.body.insertAdjacentHTML('beforeend','<div id="native-options" role="menu"><div role="menuitem">Archive chat</div><div role="menuitem">Invitations par message</div></div>'),160);
    });
    document.body.insertAdjacentHTML('beforeend','<div id="other-menu" role="menu"><div role="menuitem">Archive chat</div></div>');
  });
  await page.locator('#foreign button[data-toggle]').click();
  assert.equal(await page.evaluate(()=>window.nativeClick),true);
  assert.equal(await page.locator('#foreign .pff-cl-bar').count(),0);
  assert.equal(await page.locator('#sidebar-tabs').evaluate(node=>getComputedStyle(node.firstElementChild).visibility),'visible');
  await page.locator('#page [data-open=requests]').click();
  await until(()=>page.evaluate(()=>window.opened.includes('Invitations par message')),'French requests came from the new menu');
  assert.equal(await page.locator('#other-menu').count(),1);
  await page.locator('#page [data-open=archived]').click();
  await page.locator('#native-options').waitFor();await sleep(180);
  assert.equal(await page.evaluate(()=>window.opened.includes('Archive chat')),false);
  await page.evaluate(()=>document.querySelector('#native-options').remove());

  // A recycled row is restored, and an in-place href change is recognized.
  await page.locator('#page [data-filter=c1]').click();
  await until(()=>rowOf('#page','555').evaluate(row=>!!row.closest('[data-pff-cl-hidden]')),'unmatched row hidden while filtering');
  await rowOf('#page','555').locator('a').evaluate(a=>a.href='/profile.php?id=555');
  await until(()=>page.locator('#page a[href*="profile.php"]').isVisible(),'recycled native row restored');
  await page.locator('#page a[href*="profile.php"]').evaluate(a=>a.href='/messages/t/556/');
  await until(()=>rowOf('#page','556').count(),'in-place route change was scanned');
  await page.locator('#page [data-tab="0"]').click();

  // Stay in the native list when two rows share a wrapper or the rows are virtual.
  await page.evaluate(()=>{
    const grid=document.querySelector('#page .rows');
    const rows=[...grid.querySelectorAll(':scope > .wrap')];
    const shared=document.createElement('div');shared.id='shared-wrap';grid.prepend(shared);
    shared.append(...rows.slice(0,2));
    const filed=grid.querySelector('a[href="/messages/t/222/"]').closest('.wrap');
    filed.style.position='absolute';filed.style.top='900px';
  });
  await until(()=>page.locator('#page a[href="/messages/t/222/"]').evaluate(a=>!a.closest('[data-pff-cl-hidden]')),'virtual filed row remains native');
  await page.locator('#page [data-filter=c1]').click();
  assert.equal(await page.locator('#shared-wrap').evaluate(node=>node.hasAttribute('data-pff-cl-hidden')),false);
  await page.locator('#page [data-tab="0"]').click();
  await page.evaluate(()=>{
    const shared=document.querySelector('#shared-wrap');shared.replaceWith(...shared.childNodes);
    const a=document.querySelector('#page a[href="/messages/t/222/"]');
    a.closest('.wrap').style.position='';
    a.insertAdjacentHTML('beforebegin','<a href="/profile.php?id=1">Avatar</a>');
    a.insertAdjacentHTML('afterend','<span role="img" aria-label="Unread"></span>');
  });
  await until(()=>page.locator('#page .pff-cl-folder-toggle.pff-cl-unread').count(),'folder shows the native unread marker');
  await page.locator('#page .pff-cl-folder-toggle').focus();
  const open=await page.locator('#page .pff-cl-folder-toggle').getAttribute('aria-expanded');
  if(open==='true'){
    await page.keyboard.press('Enter');
    await until(()=>page.locator('#page .pff-cl-folder-toggle').getAttribute('aria-expanded').then(v=>v==='false'),'folder closed');
  }
  await page.keyboard.press('Enter');
  await until(()=>page.locator('#page .pff-cl-member').count(),'folder opened from keyboard');
  assert.equal(await page.locator('#page .pff-cl-folder-toggle').evaluate(node=>node===document.activeElement),true);
  await page.locator('#page .pff-cl-member').first().click();
  assert.equal(await page.evaluate(()=>window.opens.at(-1)),'/messages/t/222/');

  // Remembered encrypted routes and every label match remain available with no native rows.
  const more=Object.fromEntries(Array.from({length:31},(_,i)=>[String(800+i),'c1']));
  await rpc({type:'labelImport',labels:{categories:[{id:'c1',name:'First draft'}],threads:{10001:more}}});
  await openTag('#page','333');await page.locator('.pff-cl-menu [data-category=c1]').click();
  await until(async()=> (await rpc({type:'labels',account:'10001'})).labels.routes[10001]?.[333]==='/messages/e2ee/t/333/','encrypted route persisted');
  await page.evaluate(()=>document.querySelector('#page .rows').replaceChildren());
  await page.locator('#page [data-tab="1"]').focus();
  await page.keyboard.press('Enter');
  await until(()=>page.locator('#page [data-tab="1"][aria-pressed=true]').count(),'native Unread selected');
  assert.equal(await page.locator('#page .pff-cl-folder').count(),0);
  await page.locator('#page [data-tab="2"]').click();
  await until(()=>page.locator('#page [data-tab="2"][aria-pressed=true]').count(),'native Groups selected');
  assert.equal(await page.locator('#page .pff-cl-folder').count(),0);
  await page.locator('#page [data-filter=c1]').click();
  await until(async()=>await page.locator('#page .pff-cl-unloaded button').count()>=32,'every remembered entry displayed in an empty grid');
  await page.locator('#page [data-open-thread="333"]').click();
  assert.equal(await page.evaluate(()=>window.opens.at(-1)),'/messages/e2ee/t/333/');

  // A short, RTL dark popover keeps its menu scrollable and its keys local.
  await page.locator('#popover [data-tab="0"]').click();
  await page.evaluate(()=>{
    const scope=document.querySelector('#popover');scope.dir='rtl';
    scope.style.setProperty('--card-background','#242526');
    const row=scope.querySelector('[data-pff-cl-thread="111"]');
    row.style.position='static';
  });
  await page.setViewportSize({width:1200,height:320});
  await openTag('#popover','111');
  const menu=page.locator('.pff-cl-menu');
  assert.deepEqual(await menu.evaluate(node=>[getComputedStyle(node).direction,getComputedStyle(node).backgroundColor,node.getBoundingClientRect().bottom<=innerHeight,node.scrollHeight>node.clientHeight]),
    ['rtl','rgb(36, 37, 38)',true,true]);
  await page.locator('#foreign button[data-toggle]').focus();await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('#foreign button[data-toggle]').evaluate(node=>node===document.activeElement),true);
  await page.locator('#popover [data-tab="0"]').click();
  await rpc({type:'save',settings:{chatLabels:false}});
  await until(()=>page.locator('.pff-cl-bar').count().then(n=>n===0),'disabled again');
  await rpc({type:'save',settings:{chatLabels:true}});
  await until(()=>rowOf('#popover','111').count(),'enabled again');
  assert.equal(await rowOf('#popover','111').evaluate(node=>getComputedStyle(node).position),'relative');


  // A preview is not a title. A newly mounted known list is still discovered.
  await page.evaluate(()=>{
    const scope=document.querySelector('#popover');
    const newScope=scope.cloneNode(true);newScope.id='new-popover';
    for(const node of newScope.querySelectorAll('[data-pff-cl-ui]'))node.remove();
    for(const node of newScope.querySelectorAll('[data-pff-cl-hidden],[data-pff-cl-tabs]')){
      node.removeAttribute('data-pff-cl-hidden');node.removeAttribute('data-pff-cl-tabs');
    }
    const anchor=newScope.querySelector('a[href="/messages/t/111/"]');
    anchor.href='/messages/t/606/';anchor.innerHTML='<span>Private preview</span><span>Actual name</span>';
    document.body.append(newScope);
  });
  await until(()=>rowOf('#new-popover','606').count(),'a newly mounted chat popover is discovered');
  await rpc({type:'labelAssign',account:'10001',thread:'606',category:'c1'});
  await until(async()=> (await rpc({type:'labels',account:'10001'})).labels.routes[10001]?.[606],'preview-first row was scanned');
  assert.equal((await rpc({type:'labels',account:'10001'})).labels.names[10001]?.[606],undefined);
  await page.evaluate(()=>document.querySelector('#new-popover').remove());
  await rpc({type:'labelCategories',account:'10001',op:'field',id:'c3',field:'name',value:'W'.repeat(40)});
  await page.locator('#popover [data-filter=c3]').filter({hasText:'W'.repeat(40)}).waitFor();
  assert.ok(await page.locator('#popover [data-filter=c3]').evaluate(chip=>chip.getBoundingClientRect().right<=chip.closest('.pff-cl-bar').getBoundingClientRect().right));
  const writes=await page.evaluate(async()=>{
    let count=0;const observer=new MutationObserver(records=>{count+=records.length;});
    observer.observe(document.querySelector('#popover .rows'),{subtree:true,attributes:true,attributeFilter:['data-pff-cl-item']});
    for(let i=0;i<3;i++){document.querySelector('#foreign').append(document.createElement('span'));await new Promise(resolve=>setTimeout(resolve,170));}
    observer.disconnect();return count;
  });
  assert.equal(writes,0,'foreign churn leaves native rows alone');

  // A stale menu opened as A cannot write under A after the cookie switches.
  await openTag('#popover','111');
  await page.evaluate(()=>{
    document.cookie='c_user=10002; Domain=.facebook.com; Path=/; Secure';
    document.querySelector('.pff-cl-menu [data-category=c3]').click();
  });
  await until(()=>page.locator('#popover .pff-cl-bar').count(),'list initialized for the second account');
  assert.equal(await page.locator('#popover [data-filter]').count(),0);
  assert.equal((await rpc({type:'labels',account:'10001'})).labels.threads[10001][111],'c1');
  await page.evaluate(()=>{document.cookie='c_user=; Domain=.facebook.com; Path=/; Max-Age=0; Secure';});
  await until(()=>page.locator('[data-pff-cl-ui],[data-pff-cl-hidden]').count().then(n=>n===0),'logout restores the native DOM without a focus event');
  await page.evaluate(()=>{document.cookie='c_user=10001; Domain=.facebook.com; Path=/; Secure';});
  await until(()=>page.locator('#popover .pff-cl-folder').count(),'A’s folder returned');

  const manager=await context.newPage();await manager.goto('chrome://extensions/');
  const dev=manager.locator('extensions-toolbar #devMode');
  if(await dev.getAttribute('aria-pressed')!=='true')await dev.click();
  await manager.locator('extensions-item').filter({hasText:'PitoFacebookFixer'}).locator('#dev-reload-button').click();
  await until(()=>page.locator('[data-pff-cl-ui],[data-pff-cl-hidden],[data-pff-cl-tabs]').count().then(n=>n===0),'Chrome extension reload restored the open chat list');
  console.log('PASS account changes, concurrent drafts, safe native controls and layout, remembered results, focus, and native extension reload');
  assert.deepEqual(errors,[]);
  console.log(`Screenshot: ${shot}`);
}finally{await context.close();}
