import messages from './locales/messages.json' with {type:'json'};
import {LANGUAGE_CODES} from './shared.js';

// English is the source language. Vietnamese ships inside every bundle; the
// other languages live in locales/extra and are registered where they are used
// (extension pages import them, content scripts receive theirs with settings).
export const LANGUAGES=Object.freeze([
  {code:'en',name:'English',locale:'en-US'},
  {code:'vi',name:'Tiếng Việt',locale:'vi-VN'},
  {code:'es',name:'Español',locale:'es-ES'},
  {code:'pt',name:'Português (Brasil)',locale:'pt-BR'},
  {code:'fr',name:'Français',locale:'fr-FR'},
  {code:'de',name:'Deutsch',locale:'de-DE'},
  {code:'id',name:'Bahasa Indonesia',locale:'id-ID'},
  {code:'th',name:'ไทย',locale:'th-TH'},
  {code:'zh',name:'简体中文',locale:'zh-CN'},
  {code:'ja',name:'日本語',locale:'ja-JP'},
  {code:'ko',name:'한국어',locale:'ko-KR'},
  {code:'ru',name:'Русский',locale:'ru-RU'},
]);
const extra=new Map();
export function registerLanguage(code,dictionary){
  if(LANGUAGE_CODES.includes(code)&&code!=='en'&&code!=='vi'&&dictionary&&typeof dictionary==='object')extra.set(code,dictionary);
}
export const localeFor=language=>LANGUAGES.find(entry=>entry.code===language)?.locale||'en-US';
// One lookup for both catalogs: entry is {en, vi} from messages.json or static.json.
export function translateEntry(key,entry,language='en'){
  const value=entry?.[language]??extra.get(language)?.[key];
  return typeof value==='string'&&value?value:entry?.en;
}
export function tr(key,language='en',params={}){
  const template=translateEntry(key,messages[key],language)??key;
  return template.replace(/\{(\w+)\}/g,(_,name)=>String(params[name]??''));
}
// Errors travel as stable codes and are translated only where they are shown.
export function localizeError(value,language='en'){
  const message=String(value||'');
  const source=message.match(/^errSource:(.+)$/);
  if(source)return tr('errSource',language,{reason:source[1]});
  return /^err[A-Z]/.test(message)&&messages[message]?tr(message,language):message;
}
