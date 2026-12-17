// Synthetic performance check for chat labels and folders. Fixtures only.
//   PFF_PERF_VARIANTS="none,base=/path/to/old/dist,current=dist" node tests/labels-perf.mjs
// Each variant runs two scenes and reports the browser's own main-thread time
// (script, style recalculation, layout) while the page keeps changing:
//   feed  – a busy news feed and no chat list open (most of Facebook's time)
//   list  – /messages with 80 chats, labels, an open folder, previews updating
import {chromium} from 'playwright';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';

const root=path.resolve('test-results/labels-perf'),rounds=Number(process.env.PFF_PERF_ROUNDS||3),seconds=Number(process.env.PFF_PERF_SECONDS||4);
const variants=(process.env.PFF_PERF_VARIANTS||'none,current=dist').split(',').map(entry=>{const [name,value]=entry.split('=');return {name,extension:name==='none'?null:path.resolve(value)};});
const browser=process.env.PFF_TEST_BROWSER||path.resolve('test-results/browser-current/chrome-win64/chrome.exe');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const median=values=>{const s=[...values].sort((a,b)=>a-b);return s[Math.floor(s.length/2)];};
const CHATS=80;
// Roughly the depth of a real chat row: avatar, name, preview, time, status.
const row=i=>`<div class="wrap"><div><div role="row" style="position:relative;height:68px;display:flex;align-items:center"><div role="gridcell" style="flex:1"><a role="link" href="/messages/t/${1000+i}/" style="display:flex;gap:8px;text-decoration:none;color:inherit"><div><div><img alt="" width="48" height="48" style="border-radius:50%;background:#ccc"></div></div><div><div><div><span><span style="font-weight:${i%7===0?700:500}">Người ${i}</span></span></div></div><div><div><span><span class="preview" style="font-weight:${i%7===0?700:400}">Tin nhắn mới nhất số ${i}</span></span><span> · </span><span><span>${i%59}p</span></span></div></div></div></a></div><div role="gridcell"><div role="button" aria-haspopup="menu" aria-label="Menu">⋯</div></div></div></div></div>`;
const tabs=['Tất cả','Chưa đọc','Nhóm','Cộng đồng'].map((name,i)=>`<div style="float:left"><div role="tab" aria-selected="${i===0}">${name}</div></div>`).join('');
const list=`<div role="navigation" aria-label="Chats" style="width:360px;height:600px;overflow:auto;float:left"><div style="height:40px"><h1>Đoạn chat</h1><div role="button" aria-haspopup="menu" class="options">⋯</div><input role="combobox"></div><div class="tabblock"><div><div role="tablist">${tabs}</div></div></div><div role="tabpanel"><div><div role="grid" aria-label="Chats"><div class="rows">${Array.from({length:CHATS},(_,i)=>row(i)).join('')}</div></div></div></div></div>`;
const feedOf=count=>Array.from({length:count},(_,i)=>`<div class="post" role="article"><h3>Post ${i}</h3><span class="counter">0</span><img alt="" width="4" height="4"><p>${'lorem '.repeat(30)}</p><a href="/profile.php?id=${i}">Người ${i}</a></div>`).join(''),feed=feedOf(150);
const script=`<script>window.require=()=>({getID:()=> '10001'});
window.churnFeed=ms=>new Promise(done=>{const posts=[...document.querySelectorAll('.post')],start=performance.now();let n=0;const timer=setInterval(()=>{for(let i=0;i<40;i++){const post=posts[(n+i)%posts.length];post.querySelector('.counter').firstChild.data=String(n);const extra=document.createElement('div');extra.innerHTML='<span><b>new</b> node</span>';post.append(extra);if(post.children.length>8)post.children[5].remove();}n++;if(performance.now()-start>=ms){clearInterval(timer);done();}},16);});
window.churnList=ms=>new Promise(done=>{const previews=[...document.querySelectorAll('.preview')],start=performance.now();if(!previews.length)return done();let n=0;const timer=setInterval(()=>{previews[(n*13)%previews.length].firstChild.data='Tin mới '+n;n++;if(performance.now()-start>=ms){clearInterval(timer);done();}},100);});
</script>`;
const pages={
  feed:`<!doctype html><meta charset="utf-8"><body style="font:14px system-ui"><div role="main" id="feed" style="height:600px;overflow:auto">${feed}</div>${script}</body>`,
  list:`<!doctype html><meta charset="utf-8"><body style="font:14px system-ui">${list}<div role="main" id="feed" style="height:600px;overflow:auto;margin-left:370px">${feedOf(40)}</div>${script}</body>`,
};
async function metrics(session){const {metrics}=await session.send('Performance.getMetrics');return Object.fromEntries(metrics.map(m=>[m.name,m.value]));}
async function run(variant,scene){
  const profile=path.join(root,'profiles',crypto.randomUUID());await mkdir(profile,{recursive:true});
  const args=variant.extension?[`--disable-extensions-except=${variant.extension}`,`--load-extension=${variant.extension}`]:[];
  const context=await chromium.launchPersistentContext(profile,{executablePath:browser,headless:true,ignoreDefaultArgs:variant.extension?['--disable-extensions']:[],args,viewport:{width:1100,height:700}});
  try{
    await context.route(/^https?:\/\//,route=>route.request().url().startsWith('https://www.facebook.com/')?route.fulfill({contentType:'text/html',body:pages[scene]}):route.abort());
    await context.addCookies([{name:'c_user',value:'10001',domain:'.facebook.com',path:'/',secure:true,sameSite:'Lax'}]);
    if(variant.extension){
      const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker'),base=`chrome-extension://${new URL(worker.url()).hostname}/`;
      const ui=await context.newPage();await ui.goto(base+'options.html#labels');
      const rpc=m=>ui.evaluate(async m=>{const r=await chrome.runtime.sendMessage(m);if(!r?.ok)throw Error(r?.error);return r;},m);
      for(const name of ['Việc','Nhà','Bạn'])await rpc({type:'labelEdit',op:'createCategory',name});
      await rpc({type:'labelEdit',op:'createFolder',name:'Lớp',icon:'🎓'});
      for(let i=0;i<30;i++)await rpc({type:'labelAssign',account:'10001',thread:String(1000+i*2),category:`c${1+i%3}`});
      for(const i of [3,9,21,40,55])await rpc({type:'labelEdit',op:'assignFolder',account:'10001',thread:String(1000+i),folder:'f1'});
      await ui.close();
    }
    const page=await context.newPage();await page.goto(scene==='list'?'https://www.facebook.com/messages/t/1000/':'https://www.facebook.com/');
    if(variant.extension&&scene==='list'){
      await page.waitForFunction(()=>document.querySelector('.pff-cl-folder-toggle'),null,{timeout:10000});
      await page.click('.pff-cl-folder-toggle');await page.waitForFunction(()=>document.querySelectorAll('.pff-cl-member').length===5);
    }
    await sleep(800);
    const session=await context.newCDPSession(page);await session.send('Performance.enable');
    const profiling=process.env.PFF_PERF_PROFILE===`${variant.name}/${scene}`;
    if(profiling){await session.send('Profiler.enable');await session.send('Profiler.start');}
    const before=await metrics(session);
    await page.evaluate(ms=>Promise.all([window.churnFeed(ms),window.churnList?.(ms)]),seconds*1000);
    await sleep(300);
    const after=await metrics(session);
    if(profiling){
      // Self time by function, for the extension's own scripts only.
      const {profile}=await session.send('Profiler.stop'),self=new Map(),interval=(profile.endTime-profile.startTime)/profile.samples.length/1000;
      const byId=new Map(profile.nodes.map(node=>[node.id,node]));
      for(const id of profile.samples){const frame=byId.get(id).callFrame;if(!frame.url.startsWith('chrome-extension://'))continue;const key=`${frame.functionName||'(anonymous)'} ${frame.url.split('/').pop()}:${frame.lineNumber+1}`;self.set(key,(self.get(key)||0)+interval);}
      console.log([...self].sort((a,b)=>b[1]-a[1]).slice(0,12).map(([key,ms])=>`  ${ms.toFixed(1).padStart(7)} ms  ${key}`).join('\n'));
    }
    const ms=key=>Math.round((after[key]-before[key])*1000);
    return {script:ms('ScriptDuration'),style:ms('RecalcStyleDuration'),layout:ms('LayoutDuration'),task:ms('TaskDuration')};
  }finally{await context.close();}
}
const results={};
for(const variant of variants)for(const scene of Object.keys(pages)){
  const samples=[];for(let i=0;i<rounds;i++)samples.push(await run(variant,scene));
  const out=Object.fromEntries(Object.keys(samples[0]).map(key=>[key,median(samples.map(s=>s[key]))]));
  results[`${variant.name}/${scene}`]=out;console.log(`${variant.name.padEnd(8)} ${scene.padEnd(5)} script ${String(out.script).padStart(5)} ms  style ${String(out.style).padStart(5)} ms  layout ${String(out.layout).padStart(5)} ms  main thread ${String(out.task).padStart(5)} ms  (${seconds}s, median of ${rounds})`);
}
await mkdir(root,{recursive:true});await writeFile(path.join(root,'results.json'),JSON.stringify(results,null,2));
