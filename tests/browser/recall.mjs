import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdir,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';

// Real extension and storage, synthetic Messenger only: the accessible row
// label includes its displayed payload, including the recall notice itself.
const root=path.resolve('test-results/recall-browser');
const profile=path.join(root,'profiles',crypto.randomUUID());
await mkdir(profile,{recursive:true});
const context=await chromium.launchPersistentContext(profile,{
  executablePath:process.env.PFF_TEST_BROWSER||path.resolve('test-results/browser/chrome-win/chrome.exe'),
  headless:true,ignoreDefaultArgs:['--disable-extensions'],
  args:[`--disable-extensions-except=${path.resolve('dist')}`,`--load-extension=${path.resolve('dist')}`],
});
context.setDefaultTimeout(10000);
const errors=[];context.on('weberror',error=>errors.push(error.error().message));
await context.route(/^https?:\/\//,route=>route.request().url().startsWith('https://www.facebook.com/')?
  route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div role="log" data-thread-id="20002" id="chat"></div>'}):route.abort());
await context.addCookies([{name:'c_user',value:'10001',domain:'.facebook.com',path:'/',secure:true,sameSite:'Lax'}]);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,message){const end=Date.now()+10000;while(Date.now()<end){if(await check())return;await sleep(100);}throw Error(message);}
const report={synthetic:true,primaryFacebookUsed:false,cases:[]};
try{
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  const ui=await context.newPage();await ui.goto(`chrome-extension://${new URL(worker.url()).hostname}/options.html`);
  const rpc=message=>ui.evaluate(async message=>{const result=await chrome.runtime.sendMessage(message);if(!result?.ok)throw Error(result?.error);return result;},message);
  await rpc({type:'save',settings:{bridgeCapture:false}});
  const page=await context.newPage();await page.goto('https://www.facebook.com/messages/t/20002/');
  const records=async()=>(await rpc({type:'list',state:'all'})).rows;
  const record=async id=>(await records()).find(row=>row.id===id);
  const tabStatus=async()=>{
    return ui.evaluate(async()=>{
      const [tab]=await chrome.tabs.query({url:'https://www.facebook.com/*'});
      return chrome.tabs.sendMessage(tab.id,{type:'tabStatus'});
    });
  };
  for(const [index,notice] of ['Bạn đã xóa một tin nhắn','An đã thu hồi một tin nhắn','You unsent a message'].entries()){
    for(const replaceId of [false,true]){
      const originalId=`msgr.${7800000000000000000n+BigInt(index*10+Number(replaceId))}`;
      const recalledId=replaceId?`msgr.${7810000000000000000n+BigInt(index)}`:originalId;
      const payload=`PFF nội dung gốc ${index} ${replaceId?'đổi mã':'giữ mã'} 😀`;
      const nativeId=originalId.replace('msgr.','20002@msgr.');
      const nativeRecallId=recalledId.replace('msgr.','20002@msgr.');
      await page.evaluate(({nativeId,payload})=>{
        const article=document.createElement('div');article.setAttribute('role','article');
        const row=document.createElement('div');row.setAttribute('data-message-id',nativeId);
        row.setAttribute('aria-label',`Lúc 11:28, Bạn: ${payload}`);
        row.innerHTML='<h4 dir="auto">Bạn đã gửi</h4><span dir="auto"></span><span dir="auto">Đã gửi</span>';
        row.querySelector('span').textContent=payload;article.append(row);
        const neighbour=document.createElement('div');
        neighbour.setAttribute('data-message-id',`mid.neighbour.${nativeId.split('.').at(-1)}`);
        neighbour.innerHTML='<span dir="auto">Unchanged message</span>';
        article.append(neighbour);document.getElementById('chat').append(article);
      },{nativeId,payload});
      await until(async()=>(await record(originalId))?.text===payload,'Original payload was not captured');
      const before=await record(originalId);
      await page.evaluate(({nativeId,nativeRecallId,notice,replaceId})=>{
        const old=document.querySelector(`[data-message-id="${nativeId}"]`);
        const row=replaceId?document.createElement('div'):old;
        row.setAttribute('data-message-id',nativeRecallId);row.setAttribute('data-is-unsent','true');row.setAttribute('aria-label',`Lúc 11:28, Bạn: ${notice}`);
        row.innerHTML='<h4 dir="auto">Bạn đã gửi</h4><span dir="auto"></span><span dir="auto">Đã gửi</span>';
        row.querySelector('span').textContent=notice;if(replaceId)old.replaceWith(row);
      },{nativeId,nativeRecallId,notice,replaceId});
      await sleep(1000);
      const after=await record(originalId);
      const bubble=page.locator(`[data-message-id="${nativeRecallId}"] [data-pff-restored]`);
      const restored=await bubble.count()?await bubble.textContent():null;
      const passed=!!after?.removedAt&&after.text===payload&&restored===payload;
      report.cases.push({notice,replaceId,originalCaptured:before.text===payload,afterText:after?.text,
        removed:!!after?.removedAt,restored,passed});
    }
  }
  // The same words are valid user content when a message model identifies it
  // as text. It must stay a normal message, even in a payload-bearing label.
  await page.evaluate(()=>{
    const row=document.createElement('div');row.setAttribute('data-message-id','mid.literal.model');
    row.setAttribute('aria-label','Lúc 11:29, Bạn: Bạn đã xóa một tin nhắn');
    row.innerHTML='<span dir="auto">Bạn đã xóa một tin nhắn</span>';
    row.__reactFiber$fixture={memoizedProps:{message:{messageId:'mid.literal.model',threadKey:'20002',text:'Bạn đã xóa một tin nhắn',isUnsent:false}},return:null};
    document.getElementById('chat').append(row);
  });
  await until(async()=>!!await record('mid.literal.model'),'Literal message text was lost');
  assert.equal((await record('mid.literal.model')).removedAt,0);
  report.literalModelPreserved=true;
  await page.evaluate(()=>{
    const row=document.createElement('div');row.setAttribute('data-message-id','mid.literal.explicit');
    row.setAttribute('aria-label','Lúc 11:29, Bạn: Bạn đã xóa một tin nhắn');
    row.innerHTML='<span dir="auto" data-message-text>Bạn đã xóa một tin nhắn</span>';
    document.getElementById('chat').append(row);
  });
  await until(async()=>!!await record('mid.literal.explicit'),'Explicit literal message text was lost');
  assert.equal((await record('mid.literal.explicit')).removedAt,0);
  report.literalExplicitPreserved=true;
  // A notice without an earlier capture must stay visibly unrecovered and be
  // counted separately from a saved result awaiting its DOM target.
  await page.evaluate(()=>{
    const row=document.createElement('div');row.setAttribute('data-message-id','mid.never.captured');row.setAttribute('data-is-unsent','true');
    row.setAttribute('aria-label','Lúc 11:30, Bạn: Bạn đã xóa một tin nhắn');
    row.innerHTML='<span dir="auto">Bạn đã xóa một tin nhắn</span>';document.getElementById('chat').append(row);
  });
  await until(async()=>(await tabStatus()).visible.unmatched===1,'Missing original capture was not diagnosed');
  assert.equal(await record('mid.never.captured'),undefined);
  assert.equal(await page.locator('[data-message-id="mid.never.captured"] [data-pff-restored]').count(),0);
  report.missingCaptureDiagnosed=true;
  report.status=await tabStatus();report.errors=errors;
  assert.deepEqual(report.status.visible,{restored:6,waitingForDom:0,unmatched:1,locked:0});
  await page.screenshot({path:path.join(root,'restored.png')});
  await writeFile(path.join(root,'report.json'),JSON.stringify(report,null,2));
  assert.deepEqual(errors,[]);
  assert.ok(report.cases.every(item=>item.passed),JSON.stringify(report.cases,null,2));
  console.log('PASS labelled recalls: original capture → recall detection → unchanged saved text → restored bubble (EN/VI, stable/replaced IDs)');
}finally{
  await context.close();
  const relative=path.relative(path.join(root,'profiles'),profile);
  assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative),'Cleanup must stay inside the test profile directory');
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
}
