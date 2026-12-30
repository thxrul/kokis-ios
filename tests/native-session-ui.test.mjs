import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../web/native-account.js',import.meta.url),'utf8');
const html=readFileSync(new URL('../web/index.html',import.meta.url),'utf8');
const tick=()=>new Promise(setImmediate);
function screen(options = false){
 const opts = typeof options === 'boolean' ? { failFinish: options } : (options || {});
 const elements=new Map([...html.matchAll(/<[^>]+id="([^"]+)"[^>]*>/g)].map(([tag,id])=>[id,{hidden:tag.includes(' hidden'),disabled:tag.includes(' disabled'),textContent:'',dataset:{},showModal(){},close(){}}]));
 const calls=[];
 const dispatched=[];
 const tauriListeners=new Map();
 const dataset={};
 const windowObj={dispatchEvent(ev){dispatched.push(ev);},__TAURI__:{core:{invoke:async(name,...args)=>{
 calls.push({name,args});
 if(opts.handlers && name in opts.handlers){
  const h=opts.handlers[name];
  return typeof h==='function'?h(...args):h;
 }
 if(name==='account_status')return {available:false,has_session:false};
 if(name==='finish_music_login'&&opts.failFinish)throw new Error('YouTube Music did not verify this account');
 }},event:{listen:async(eventName,cb)=>{tauriListeners.set(eventName,cb);return()=>{};}}}};
 vm.runInNewContext(source,{document:{documentElement:{dataset},getElementById:id=>elements.get(id)},CustomEvent:class{constructor(type,data){this.type=type;this.detail=data.detail;}},window:windowObj});
 return{get:id=>elements.get(id),calls,dispatched,dataset,window:windowObj,emitTauri:(name,payload)=>tauriListeners.get(name)?.({payload})};
}
test('native login opens a login window and requires explicit verified completion',async()=>{
 const ui=screen();await tick();assert.equal(ui.get('google-sign-in').disabled,false);
 assert.equal(ui.get('welcome-section').hidden,false);
 await ui.get('google-sign-in').onclick();
 assert.equal(ui.get('finish-sign-in').hidden,false);
 assert.doesNotMatch(ui.get('welcome-heading').textContent,/signed in/);
 await ui.get('finish-sign-in').onclick();
 assert.match(ui.get('welcome-heading').textContent,/signed in/);
 assert.equal(ui.get('welcome-section').hidden,true);
 assert.equal(ui.calls.find(c=>c.name==='finish_music_login').args.length,0);
 await ui.get('disconnect-google').onclick();
 assert.equal(ui.get('welcome-section').hidden,false);
});
test('failed account verification never claims login success',async()=>{
 const ui=screen(true);await tick();await ui.get('google-sign-in').onclick();await ui.get('finish-sign-in').onclick();
 assert.doesNotMatch(ui.get('welcome-heading').textContent,/signed in/);
 assert.equal(ui.get('finish-sign-in').hidden,false);
});
test('cancel closes login without creating a native session',async()=>{
 const ui=screen();await tick();await ui.get('google-sign-in').onclick();await ui.get('cancel-sign-in').onclick();
 assert.ok(ui.calls.some(c=>c.name==='cancel_music_login'));
 assert.equal(ui.get('finish-sign-in').hidden,true);
 assert.doesNotMatch(ui.get('welcome-heading').textContent,/signed in/);
});
test('continue-guest enters Guest Mode and music-login-ready auto-completes sign-in',async()=>{
 const ui=screen();await tick();
 ui.get('continue-guest').onclick();
 assert.equal(ui.dataset.guestMode,'true');
 assert.equal(ui.get('continue-guest').hidden,true);
 assert.equal(ui.get('titlebar-mode-badge'),undefined,'Titlebar mode badge is removed');
 const guestEvent=ui.dispatched.at(-1);
 assert.equal(guestEvent.detail.connected,false);
 assert.equal(guestEvent.detail.guest,true);

 // Start sign-in from Guest Mode and trigger music-login-ready event
 await ui.get('google-sign-in').onclick();
 ui.emitTauri('music-login-ready',{});
 await tick();
 assert.ok(ui.calls.some(c=>c.name==='finish_music_login'));
 assert.equal(ui.dataset.accountVerified,'true');
 assert.equal(ui.dataset.guestMode,'false');
 assert.equal(ui.get('titlebar-mode-badge'),undefined,'Titlebar mode badge is removed');
});

test('transient network failure during restore_google_session shows Retry banner without forcing re-login, and retries cleanly',async()=>{
 let attempt=0;
 const ui=screen({
  handlers:{
   account_status:()=>({available:true,has_session:true}),
   restore_google_session:()=>{
    attempt++;
    if(attempt===1)throw new Error('Could not reach YouTube Music: temporary connection timeout');
    return null;
   },
  },
 });
 await tick();
 assert.equal(ui.dataset.accountVerified,'false');
 assert.equal(ui.get('session-retry-banner').hidden,false,'Retry banner should be visible on transient error');
 assert.equal(ui.get('google-sign-in').hidden,true,'Should not force re-login on transient error when session is saved');
 assert.equal(ui.window.__KYUUTUBE_ACCOUNT__.getState().hasSession,true);
 assert.match(ui.get('session-retry-msg').textContent,/saved/i);

 // Clicking Retry in banner restores saved session cleanly
 await ui.get('session-retry-btn').onclick();
 await tick();
 assert.equal(ui.dataset.accountVerified,'true');
 assert.equal(ui.get('session-retry-banner').hidden,true);
 assert.equal(ui.get('titlebar-mode-badge'),undefined,'Titlebar mode badge is removed');
});

test('explicit auth revocation during restore_google_session hides Retry banner and prompts re-login',async()=>{
 const ui=screen({
  handlers:{
   account_status:()=>({available:true,has_session:true}),
   restore_google_session:()=>{throw new Error('Google session was revoked or expired');},
  },
 });
 await tick();
 assert.equal(ui.dataset.accountVerified,'false');
 assert.equal(ui.get('session-retry-banner').hidden,true,'Retry banner must not hide re-login prompt on explicit revocation');
 assert.equal(ui.get('google-sign-in').hidden,false,'Re-login button must be visible on explicit revocation');
 assert.match(ui.get('account-state').textContent,/Please sign in again/);
});

test('OSStatus -34018 and iOS Keychain errors produce clear actionable messages',async()=>{
 const uiUnsigned=screen({
  handlers:{
   account_status:()=>({available:true,has_session:false}),
   begin_music_login:()=>{throw new Error('iOS Keychain read failed (OSStatus -34018)');},
  },
 });
 await tick();
 await uiUnsigned.get('google-sign-in').onclick();
 assert.match(uiUnsigned.get('account-state').textContent,/OSStatus -34018/);
 assert.match(uiUnsigned.get('account-state').textContent,/unsigned build/i);

 const uiLocked=screen({
  handlers:{
   account_status:()=>({available:true,has_session:false}),
   begin_music_login:()=>{throw new Error('iOS Keychain write failed (OSStatus -25308)');},
  },
 });
 await tick();
 await uiLocked.get('google-sign-in').onclick();
 assert.match(uiLocked.get('account-state').textContent,/Keychain/i);
 assert.doesNotMatch(uiLocked.get('account-state').textContent,/-34018/);
});

test('Complete sign-in error prompts user to tap Done and leaveGuestMode restores welcome screen',async()=>{
 const ui=screen({
  handlers:{
   account_status:()=>({available:true,has_session:false}),
   finish_music_login:()=>{throw new Error('Complete sign-in on YouTube Music before finishing');},
  },
 });
 await tick();
 ui.window.__KYUUTUBE_ACCOUNT__.enterGuestMode();
 assert.equal(ui.dataset.guestMode,'true');
 assert.equal(ui.get('welcome-section').hidden,true);

 ui.window.__KYUUTUBE_ACCOUNT__.leaveGuestMode();
 assert.equal(ui.dataset.guestMode,'false');
 assert.equal(ui.get('welcome-section').hidden,false);

 await ui.get('google-sign-in').onclick();
 await ui.get('finish-sign-in').onclick();
 assert.match(ui.get('account-state').textContent,/tap Done/i);
});
