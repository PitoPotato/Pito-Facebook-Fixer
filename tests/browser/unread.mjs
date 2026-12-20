import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';

// Synthetic Facebook only. The fixture reproduces what was measured on a test
// account: Messenger's in-memory LS database has a "threads" table whose rows
// carry lastReadWatermarkTimestampMs, and a "messages" table keyed by chat; the
// open chat is a [role=log] whose messages carry data-message-id, and Messenger
// moves the watermark to the newest message right after the chat opens.
const root=path.resolve('test-results/unread-browser'),profile=path.join(root,'profiles',crypto.randomUUID());await mkdir(profile,{recursive:true});
const fixture=`<!doctype html><meta charset="utf-8"><style>body{font:15px system-ui;margin:0}#scroll{height:220px;overflow-y:auto;width:420px}.row{padding:4px 10px}[data-message-id]{display:inline-block;padding:6px 10px;border:1px solid #ccd;border-radius:16px}</style>
<div role="main" id="main"></div>
<script>
(()=>{
  const ME=10001,i64=n=>[Math.floor(n/4294967296),n%4294967296],num=v=>v[0]*4294967296+v[1];
  const threads=[],messages=[],writes=[];
  const range=(rows,key)=>rows.filter(r=>num(r.threadKey)===num(key));
  const query=rows=>({rows,getKeyRange:k=>query(range(rows,k)),filter:f=>query(rows.filter(f))});
  const modules={
    CurrentUserInitialData:{USER_ID:String(ME)},
    I64:{to_string:v=>String(num(v))},
    LSDatabaseSingleton:{LSDatabaseSingleton:Promise.resolve({tables:{threads,messages}})},
    ReQL:{fromTableAscending:t=>query([...t].sort((a,b)=>num(a.timestampMs||[0,0])-num(b.timestampMs||[0,0]))),
      fromTableDescending:t=>query([...t].sort((a,b)=>num(b.timestampMs||[0,0])-num(a.timestampMs||[0,0]))),
      toArrayAsync:q=>new Promise(r=>setTimeout(()=>r(q.rows.map(x=>({...x}))),3)),
      firstAsync:q=>new Promise(r=>setTimeout(()=>r(q.rows[0]&&{...q.rows[0]}),3))},
  };
  window.require=name=>{if(!(name in modules))throw Error('Requiring unknown module "'+name+'"');return modules[name];};
  window.fb={threads,messages,writes,i64,num,
    thread(key,watermark,last){threads.push({threadKey:i64(key),lastReadWatermarkTimestampMs:i64(watermark),lastActivityTimestampMs:i64(last)});},
    message(key,id,ts,sender,admin=false){messages.push({threadKey:i64(key),messageId:id,timestampMs:i64(ts),senderId:i64(sender),isAdminMessage:admin,isUnsent:false});
      const t=threads.find(r=>num(r.threadKey)===key);if(t&&num(t.lastActivityTimestampMs)<ts)t.lastActivityTimestampMs=i64(ts);},
    read(key){const t=threads.find(r=>num(r.threadKey)===key);t.lastReadWatermarkTimestampMs=t.lastActivityTimestampMs;},
    open(key){
      history.pushState({},'', '/messages/t/'+key+'/');
      const main=document.getElementById('main');main.innerHTML='<div role="log"><div id="scroll"><div id="list"></div></div></div>';
      for(const m of messages.filter(m=>num(m.threadKey)===key))fb.render(m.messageId);
      document.getElementById('scroll').scrollTop=1e6;
    },
    render(id){const row=document.createElement('div');row.className='row';row.innerHTML='<div role="article"><div data-message-id="'+id+'">'+id+'</div></div>';document.getElementById('list').append(row);},
  };
  // Chat 30003: two read messages, then a notice, one of the viewer's own, and three unread from others.
  fb.thread(30003,1794400002000,1794400002000);
  fb.message(30003,'mid.$a1',1794400001000,20002);fb.message(30003,'mid.$a2',1794400002000,ME);
  fb.message(30003,'mid.$a3',1794400003000,20002,true);fb.message(30003,'mid.$a4',1794400004000,ME);
  for(let i=5;i<=7;i++)fb.message(30003,'mid.$a'+i,1794400000000+i*1000,20002);
  // Chat 30004: all read.
  fb.thread(30004,1794400009000,1794400009000);fb.message(30004,'mid.$b1',1794400009000,20002);
  for(let i=8;i<=20;i++)fb.message(30003,'mid.$old'+i,1794399000000+i*1000,20002); // older, read
})();
</script>`;
const context=await chromium.launchPersistentContext(profile,{executablePath:process.env.PFF_TEST_BROWSER||path.resolve('test-results/browser/chrome-win/chrome.exe'),headless:true,
  ignoreDefaultArgs:['--disable-extensions'],args:[`--disable-extensions-except=${path.resolve('dist')}`,`--load-extension=${path.resolve('dist')}`]});
context.setDefaultTimeout(10000);
const errors=[];context.on('weberror',e=>errors.push(e.error().message));
await context.route(/^https?:\/\//,route=>route.request().url().startsWith('https://www.facebook.com/')?route.fulfill({contentType:'text/html',body:fixture}):route.abort());
await context.addCookies([{name:'c_user',value:'10001',domain:'.facebook.com',path:'/',secure:true,sameSite:'Lax'}]);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(check,message,timeout=8000){const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await sleep(100);}throw Error(message);}
const report={synthetic:true,primaryFacebookUsed:false};
try{
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker'),ui=await context.newPage();
  await ui.goto(`chrome-extension://${new URL(worker.url()).hostname}/options.html`);
  const rpc=m=>ui.evaluate(async m=>{const r=await chrome.runtime.sendMessage(m);if(!r?.ok)throw Error(r?.error);return r;},m);
  assert.equal((await rpc({type:'status'})).settings.unreadDivider,true,'The unread line is on by default');
  const page=await context.newPage();await page.goto('https://www.facebook.com/messages/');
  await sleep(1200); // the chat list is showing; read positions are remembered meanwhile
  const dividerBefore=()=>page.evaluate(()=>{const d=document.querySelector('.pff-unread-divider');return d?d.parentElement.querySelector('[data-message-id]')?.dataset.messageId:null;});

  // 1. Opening a chat: Messenger marks it read at once, the line still shows the
  // position from before, at the first unread message that is not a notice or the viewer's own.
  await page.evaluate(()=>{fb.open(30003);setTimeout(()=>fb.read(30003),50);});
  await until(async()=>await dividerBefore()==='mid.$a5','The line was not drawn above the first unread message');
  await until(async()=>await page.evaluate(()=>fb.num(fb.threads[0].lastReadWatermarkTimestampMs))===1794400007000,'Messenger itself moved the read position');
  await sleep(600);
  assert.equal(await dividerBefore(),'mid.$a5','The line moved once Messenger marked the chat read');
  assert.equal(await page.locator('.pff-unread-divider').count(),1);
  assert.match(await page.locator('.pff-unread-divider').innerText(),/NEW|MỚI/);
  report.dividerAtFirstUnread=true;report.ownAndNoticesSkipped=true;report.positionFromBeforeOpen=true;

  // 2. The line is above the view after scrolling down: the bar offers a jump.
  await page.evaluate(()=>{const s=document.getElementById('scroll');s.scrollTop=1e6;});
  await until(async()=>page.evaluate(()=>{const j=document.querySelector('.pff-unread-jump');return !!j&&!j.hidden&&/3/.test(j.textContent);}),'The jump bar with the unread count did not appear');
  await page.locator('.pff-unread-jump').click();
  await until(async()=>page.evaluate(()=>{const d=document.querySelector('.pff-unread-divider').getBoundingClientRect(),s=document.getElementById('scroll').getBoundingClientRect();return d.top>=s.top-2&&d.bottom<=s.bottom+2;}),'Jump did not bring the line into view');
  report.jumpBar=true;

  // 2b. A chat that is closed or hidden takes its bar with it (a style change is
  // seen by the 2-second check, a removed chat at once).
  await page.evaluate(()=>{document.getElementById('scroll').scrollTop=1e6;});
  await until(async()=>page.evaluate(()=>{const j=document.querySelector('.pff-unread-jump');return !!j&&!j.hidden;}),'bar before hiding');
  // The bar is part of the chat window: another popup drawn over the chat covers it too.
  assert.equal(await page.evaluate(()=>{
    const j=document.querySelector('.pff-unread-jump');if(!j.closest('[role="log"]'))return 'outside the chat';
    const r=j.getBoundingClientRect(),cover=document.createElement('div');cover.id='cover';cover.style.cssText='position:fixed;inset:0;z-index:5;background:#fff';document.body.append(cover);
    const top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);cover.remove();return top===cover?'covered':'on top';}),'covered','The bar must sit inside the chat and under popups drawn over it');
  report.barInsideChat=true;
  await page.evaluate(()=>{document.getElementById('main').style.display='none';});
  await until(async()=>page.evaluate(()=>{const j=document.querySelector('.pff-unread-jump');return !j||j.hidden;}),'The bar stayed after the chat was hidden',3000);
  await page.evaluate(()=>{document.getElementById('main').style.display='';});
  report.hiddenChatHidesBar=true;
  // The line takes the row colour Messenger gives each chat theme.
  assert.equal(await page.evaluate(()=>{document.documentElement.style.setProperty('--mwp-message-row-background','rgb(1, 2, 3)');return getComputedStyle(document.querySelector('.pff-unread-divider')).backgroundColor;}),'rgb(1, 2, 3)');
  report.themeBackground=true;

  // 3. A message that arrives while the chat is open is not unread, and a re-render keeps the line.
  await page.evaluate(()=>{fb.message(30003,'mid.$a8',1794400008000,20002);fb.render('mid.$a8');fb.read(30003);
    const row=document.querySelector('.pff-unread-divider').parentElement;row.replaceChildren(...[...row.children].filter(c=>!c.classList.contains('pff-unread-divider')));});
  await sleep(800);
  assert.equal(await dividerBefore(),'mid.$a5','The line moved or vanished after a new message or a re-render');
  assert.equal(await page.locator('.pff-unread-divider').count(),1);
  report.newMessagesWhileOpenIgnored=true;report.survivesRerender=true;

  // 4. Another chat, already read: no line, and the first chat's line is gone.
  await page.evaluate(()=>fb.open(30004));
  await sleep(1200);
  assert.equal(await page.locator('.pff-unread-divider').count(),0,'A read chat must not show a line');
  report.readChatHasNoLine=true;

  // 5. Back to the first chat: it was read when it was opened, so no line now.
  await page.evaluate(()=>fb.open(30003));
  await sleep(1200);
  assert.equal(await page.locator('.pff-unread-divider').count(),0,'Reopening a chat read earlier must not show a line');
  report.reopenedChatHasNoLine=true;

  // 6. Answering clears the line, like Discord.
  await page.evaluate(()=>{fb.threads.find(t=>fb.num(t.threadKey)===30004).lastReadWatermarkTimestampMs=fb.i64(1794400008500);fb.message(30004,'mid.$b2',1794400009500,20002);});
  await sleep(1800);
  await page.evaluate(()=>fb.open(30004));
  await until(async()=>await dividerBefore()==='mid.$b1','second chat line');
  await page.evaluate(()=>{fb.message(30004,'mid.$b3',1794400010000,10001);fb.render('mid.$b3');});
  await until(async()=>await page.locator('.pff-unread-divider').count()===0,'Sending a reply did not clear the line',6000);
  report.replyClearsLine=true;

  // 7. The switch.
  await page.evaluate(()=>{fb.threads.find(t=>fb.num(t.threadKey)===30003).lastReadWatermarkTimestampMs=fb.i64(1794400004000);});
  await sleep(1800);
  await page.evaluate(()=>fb.open(30003));
  await until(async()=>await dividerBefore()==='mid.$a5','line before switch-off');
  // The line follows the extension's language, including one sent with the settings.
  await rpc({type:'save',settings:{language:'de'}});
  await until(async()=>/Neue Nachrichten/.test(await page.locator('.pff-unread-divider').innerText()),'The line did not switch to German');
  await rpc({type:'save',settings:{language:'en'}});
  await until(async()=>/New messages/.test(await page.locator('.pff-unread-divider').innerText()),'The line did not switch back to English');
  report.followsLanguage=true;
  await rpc({type:'save',settings:{unreadDivider:false}});
  await until(async()=>await page.locator('.pff-unread-divider,.pff-unread-jump').count()===0,'Turning the setting off did not remove the line');
  report.switchOff=true;

  assert.deepEqual(errors,[],'No page errors');
  report.pageErrors=0;
  console.log(JSON.stringify(report,null,2));
}finally{await context.close();}
