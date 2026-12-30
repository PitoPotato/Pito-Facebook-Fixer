import { spawn } from "node:child_process";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";

const results=[];
async function run(label, file, env={}) {
  console.log(`\n[VERIFY] ${label}`);
  const started=Date.now();
  const code=await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[file],{stdio:"inherit",env:{...process.env,...env}});
    child.on("error",reject);child.on("exit",resolve);
  });
  results.push({label,passed:code===0,durationMs:Date.now()-started});
  await mkdir("test-results",{recursive:true});
  await writeFile("test-results/verification.json",JSON.stringify({
    isolatedProfilesOnly:true,primaryFacebookUsed:false,
    facebookProductionTestIncluded:false,results,
  },null,2));
  if(code!==0)throw Error(`${label} failed (${code})`);
}
// Node's test runner must receive --test as an actual argument, not a shell glob.
const unitFiles=(await readdir("tests/unit")).filter(name=>name.endsWith(".test.js")).sort().map(name=>`tests/unit/${name}`);
const unit=spawn(process.execPath,["--test",...unitFiles],{stdio:"inherit"});
const unitCode=await new Promise((resolve,reject)=>{unit.on("exit",resolve);unit.on("error",reject);});
if(unitCode!==0)throw Error("Unit/regression tests failed");
await run("Build extension", "scripts/build.mjs");
const current=path.resolve("test-results/browser-current/chrome-win64/chrome.exe");
for(let round=1;round<=5;round++) {
  const env=round%2===0&&existsSync(current)?{PFF_TEST_BROWSER:current}:{};
  await run(`Browser integration round ${round}/5 (${env.PFF_TEST_BROWSER?"Chromium 156":"Chromium 141"})`,"tests/browser/integration.mjs",env);
}
await run("Sustained writes, eviction and restart", "tests/browser/stress.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Bulk replacements, slow commits and delayed tombstones", "tests/browser/bulk.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Emoji, photo and voice persistence, playback and cleanup", "tests/browser/media.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Storage policy, selective cleanup, gallery and unplayed voice", "tests/browser/storage.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Recalled photos in place: album grid, retries, redraws and the zoom/switch viewer", "tests/browser/viewer.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Preferences persistence, concurrent views, startup and new UI", "tests/browser/settings.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Bilingual UI, persisted language and Pito branding", "tests/browser/i18n.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Backups, password lock, sender details, new media kinds and retries", "tests/browser/features.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Capture stays complete under scroll and observer limits", "tests/browser/adapter.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Labelled recalls preserve and restore captured text (EN/VI, stable/replaced IDs)", "tests/browser/recall.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Encrypted chats from Messenger's data layer: capture, recall pairing, rescue, contract", "tests/browser/bridge.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Typing focus held against chat popups, caret position kept", "tests/browser/focus.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Chat popup focus and read-receipt guard", "tests/browser/popup.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Unread chat boundaries and jump controls", "tests/browser/unread.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Chat labels and folders in Messenger and settings", "tests/browser/labels.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Settings page: locking, dialogs, search, narrow and high-contrast layouts", "tests/browser/ui-regressions.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Every delivery path, kind of text and edge case", "tests/browser/capture-matrix.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Install and update while Facebook is open", "tests/browser/open-tab.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Reused rows, late replies and extension reload", "tests/browser/capture-regressions.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
await run("Actual toolbar popup sizing and autosave", "tests/browser/popup-action.mjs", existsSync(current)?{PFF_TEST_BROWSER:current}:{});
console.log("\n[VERIFY] All automated checks passed. Production Facebook QA remains a separate requirement.");
