import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {normalizeSettings,LANGUAGE_CODES} from '../../src/shared.js';
import {tr,localeFor,localizeError,registerLanguage,LANGUAGES} from '../../src/i18n.js';
import {EXTRA_LANGUAGES} from '../../src/locales/extra/index.js';

test('English is the default for new and existing settings; only listed languages are kept',()=>{
  for(const language of [undefined,'auto','xx','',null,'EN'])assert.equal(normalizeSettings({language}).language,'en');
  for(const language of LANGUAGE_CODES)assert.equal(normalizeSettings({language}).language,language);
  assert.equal(normalizeSettings({language:'en',theme:'dark',maxBytes:64*1024*1024}).theme,'dark');
  assert.deepEqual(LANGUAGES.map(entry=>entry.code),[...LANGUAGE_CODES]);assert.equal(LANGUAGE_CODES[0],'en');
});
test('every added language covers every English text with the same placeholders',async()=>{
  const placeholders=s=>[...s.matchAll(/\{(\w+)\}/g)].map(m=>m[1]).sort();
  const english={};
  for(const name of ['static','messages'])for(const [key,value] of Object.entries(JSON.parse(await readFile(`src/locales/${name}.json`,'utf8'))))english[key]=value.en;
  assert.deepEqual(Object.keys(EXTRA_LANGUAGES).sort(),LANGUAGE_CODES.filter(code=>code!=='en'&&code!=='vi').sort());
  for(const [code,dictionary] of Object.entries(EXTRA_LANGUAGES)){
    assert.deepEqual(Object.keys(dictionary).sort(),Object.keys(english).sort(),`${code}: keys differ from English`);
    for(const [key,text] of Object.entries(english)){assert.ok(dictionary[key].trim(),`${code}.${key} empty`);assert.deepEqual(placeholders(dictionary[key]),placeholders(text),`${code}.${key}`);}
  }
});
test('an added language is used once registered and falls back to English before that',()=>{
  assert.equal(tr('errBusy','de'),'The archive is busy. Please try again.');
  registerLanguage('de',EXTRA_LANGUAGES.de);
  assert.equal(tr('errBusy','de'),EXTRA_LANGUAGES.de.errBusy);assert.equal(tr('galleryPosition','de',{index:2,count:5}),'Foto 2 von 5');
  assert.equal(localeFor('ja'),'ja-JP');assert.equal(localeFor('xx'),'en-US');
  registerLanguage('en',{errBusy:'x'});registerLanguage('xx',{errBusy:'x'});assert.equal(tr('errBusy','en'),'The archive is busy. Please try again.');
});
test('every static and dynamic message has matching English/Vietnamese placeholders',async()=>{
  for(const name of ['static','messages']){
    const catalog=JSON.parse((await readFile(`src/locales/${name}.json`,'utf8')).replace(/^\uFEFF/,''));
    for(const [key,value] of Object.entries(catalog)){
      assert.ok(value.en?.trim(),`${key}: English missing`);assert.ok(value.vi?.trim(),`${key}: Vietnamese missing`);
      const placeholders=s=>[...s.matchAll(/\{(\w+)\}/g)].map(m=>m[1]).sort();assert.deepEqual(placeholders(value.en),placeholders(value.vi),key);
    }
  }
});
test('parameter interpolation and local error translation preserve technical details',()=>{
  assert.equal(tr('recallDetected','en',{date:'Jan 1'}),'Recall detected · Jan 1');
  assert.equal(tr('previousImage','vi'),'Ảnh trước');assert.equal(localeFor('vi'),'vi-VN');assert.equal(localeFor('en'),'en-US');
  assert.equal(localizeError('errBusy','en'),'The archive is busy. Please try again.');assert.equal(localizeError('errBusy','vi'),'Kho đang bận; thử lại sau.');
  assert.match(localizeError('errSource:document_url','en'),/could not be verified.*document_url/);assert.match(localizeError('errSource:document_url','vi'),/Không xác thực.*document_url/);
  assert.equal(localizeError('Some browser error','vi'),'Some browser error');
});
test('every error code raised in the source has a translation in both languages',async()=>{
  const {readdir}=await import('node:fs/promises');
  const catalog=JSON.parse(await readFile('src/locales/messages.json','utf8'));
  for(const file of await readdir('src')){
    if(!file.endsWith('.js'))continue;
    const code=await readFile(`src/${file}`,'utf8');
    assert.equal(/Error\(['"`][^'"`]*[À-ỹ]/u.test(code),false,`${file} raises a hardcoded Vietnamese error`);
    for(const [,key] of code.matchAll(/['"`](err[A-Z]\w+)['"`]/g))assert.ok(catalog[key]?.en&&catalog[key]?.vi,`${file}: ${key} has no translation`);
  }
});

test('browser metadata has an English default and local descriptions without the old recall-only claim',async()=>{
  const manifest=JSON.parse(await readFile('extension/manifest.json','utf8'));
  assert.equal(manifest.default_locale,'en');
  assert.equal(manifest.incognito,'not_allowed');
  assert.equal(manifest.description,'__MSG_extensionDescription__');
  assert.ok(manifest.short_name);
  for(const code of LANGUAGE_CODES){
    const catalog=JSON.parse(await readFile(`extension/_locales/${code==='zh'?'zh_CN':code==='pt'?'pt_BR':code}/messages.json`,'utf8'));
    assert.ok(catalog.extensionDescription.message.length<=132,code);
  }
  const catalog=JSON.parse(await readFile('src/locales/static.json','utf8'));
  assert.equal(catalog.capture.en,'Save messages on this device');
  assert.equal(catalog.popupCapture.en,catalog.capture.en);
  assert.match(EXTRA_LANGUAGES.pt.purgeDone,/Total de/);
});
