// Builds the GitHub Pages version: moves private data into data.enc (AES-GCM, PBKDF2 from 帳號+密碼) and adds a login gate.
// usage: LEDGER_USER=.. LEDGER_PASS=.. node build.js <src-dir> <out-dir>
const fs = require('fs'), path = require('path'), { webcrypto: C } = require('crypto');
const [src, out] = process.argv.slice(2);
const USER = process.env.LEDGER_USER, PASS = process.env.LEDGER_PASS, GAS = { url: process.env.LEDGER_GAS_URL || '', token: process.env.LEDGER_GAS_TOKEN || '' };
if (!USER || !PASS) throw new Error('LEDGER_USER / LEDGER_PASS required');
let s = fs.readFileSync(path.join(src, 'index.html'), 'utf8');
const hist = JSON.parse(fs.readFileSync(path.join(src, 'history.json'), 'utf8'));

function cut(re, repl) { const m = s.match(re); if (!m || s.match(new RegExp(re.source, 'g')).length !== 1) throw new Error('no unique match ' + re); s = s.replace(re, repl); return m; }
const imp = cut(/const IMP=(\[[\s\S]*?\}\]);/, 'let IMP=[];')[1];
const H = cut(/const HIST=(\[[^\n]*\]);/, 'let HIST=[];')[1];
const gs = cut(/const GS_ID='([^']+)',GS_SV='Google Sheets',GS_URL='https:\/\/docs\.google\.com\/spreadsheets\/d\/'\+GS_ID\+'\/edit';/,
  "let GS_ID='',GS_URL='';const GS_SV='Google Sheets';")[1];
const IMPv = Function('return ' + imp)(), HISTv = JSON.parse(H);
cut(/\/\/ --- full history imported from[^\n]*\n/, '');
cut(/try\{const r=await fetch\('history\.json'\);const j=await r\.json\(\);/, "try{const j=await unlockData();");

// login gate: styles + markup right after <body>, logic before the boot block
const gateCss = `<style>
.gate{position:fixed;inset:0;z-index:20;background:radial-gradient(ellipse at 50% 0%,rgb(212 175 55/.18),transparent 60%),var(--band);display:grid;place-items:center;padding:16px;overflow:auto}
.gate form{width:min(380px,100%);background:var(--card);border:1px solid rgb(212 175 55/.45);border-radius:20px;box-shadow:0 10px 30px var(--sh);padding:26px 22px;display:grid;gap:12px;text-align:center}
.gate .lk{width:64px;height:64px;border-radius:50%;margin:0 auto 2px;display:grid;place-items:center;background:var(--sky)}
.gate h1{font-size:28px;color:var(--gold,var(--ink))}
.gate input:not([type=checkbox]){height:48px;border:2px solid var(--line);border-radius:12px;background:var(--bg);padding:0 14px;width:100%;font-size:17px}
.gate input:focus{border-color:var(--pri);outline:none}
.gate .gr{display:grid;grid-template-columns:3em minmax(0,1fr);gap:10px;align-items:center;text-align:left;font-weight:700;color:var(--mute)}
.gate .pw{position:relative;display:block}.gate .pw input{padding-right:48px}.gate #geye{position:absolute;right:2px;top:2px;width:44px;height:44px;background:none;color:var(--mute);border:0;border-radius:10px;display:grid;place-items:center}.gate #geye[aria-pressed=true]{color:var(--pri)}
.gate .rms{display:grid;gap:6px;justify-items:start;padding-left:calc(3em + 10px)}
.gate .rm{display:flex;gap:8px;align-items:center;font-size:15px;color:var(--ink)}.gate .rm input{width:20px;height:20px}
.gate button{height:50px;border:0;border-radius:12px;background:var(--pri);color:var(--onpri);font-weight:800;font-size:17px}
.gate .err{color:var(--out);min-height:1.3em;margin:0;font-size:14px}
.lo{height:36px;padding:0 14px;border-radius:18px;border:2px solid var(--line);background:var(--bg);font-weight:600;font-size:14px;color:var(--mute)}
</style>
<div class="gate" id="gate"><form id="gatef" autocomplete="on">
  <div class="lk"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="var(--pri)" stroke-width="2.2" stroke-linecap="round"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></div>
  <h1>家庭記帳本</h1><p class="mute" style="margin:0">請登入後查看</p>
  <label class="gr"><span>帳號</span><input id="gu" name="username" type="email" autocomplete="username" autocapitalize="none" required></label>
  <label class="gr"><span>密碼</span><span class="pw"><input id="gp" name="password" type="password" autocomplete="current-password" required><button type="button" id="geye" aria-label="顯示密碼" aria-pressed="false"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></button></span></label>
  <div class="rms"><label class="rm"><input type="checkbox" id="gru" checked>記住我的帳號</label><label class="rm"><input type="checkbox" id="grm">保持登入狀態</label></div>
  <p class="err" id="gerr" role="alert"></p>
  <button type="submit" id="gbtn">登入</button>
</form></div>`;
s = s.replace('<body>\n', '<body>\n' + gateCss + '\n');
if (!s.includes('id="gate"')) throw new Error('gate not inserted');
cut(/<h1>家庭記帳本<\/h1>\n    <div class="mnav">/, '<h1>家庭記帳本</h1>\n    <button type="button" class="lo" id="logout">登出</button>\n    <div class="mnav">');

const gateJs = `// ---------- login (data.enc is AES-GCM; key = PBKDF2(帳號+密碼)) ----------
const GK='ledger-gate',GU='ledger-user';
const b64d=t=>Uint8Array.from(atob(t),c=>c.charCodeAt(0)),b64e=u=>btoa(String.fromCharCode(...new Uint8Array(u)));
async function gateKey(u,p,salt,iter){const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(u.trim().toLowerCase()+'\\n'+p),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:iter,hash:'SHA-256'},base,{name:'AES-GCM',length:256},true,['decrypt'])}
async function gateOpen(key,E){const pt=await crypto.subtle.decrypt({name:'AES-GCM',iv:b64d(E.iv)},key,b64d(E.ct));return JSON.parse(new TextDecoder().decode(pt))}
function gateUse(D){HIST=D.HIST||[];IMP=D.IMP||[];GS_ID=D.gs||'';GS_URL=GS_ID?'https://docs.google.com/spreadsheets/d/'+GS_ID+'/edit':'';if(D.gas&&D.gas.url){GAS=D.gas;SEED=D.seed||null;setTimeout(gsKick,5000)}$('gate').remove();return D.hist}
async function unlockData(){const E=await (await fetch('data.enc',{cache:'no-cache'})).json();
  try{const k=localStorage.getItem(GK);if(k){const key=await crypto.subtle.importKey('raw',b64d(k),'AES-GCM',false,['decrypt']);return gateUse(await gateOpen(key,E))}}catch(e){try{localStorage.removeItem(GK)}catch(_){}}
  $('geye').onclick=()=>{const p=$('gp'),on=p.type==='password';p.type=on?'text':'password';$('geye').setAttribute('aria-pressed',on);$('geye').setAttribute('aria-label',on?'隱藏密碼':'顯示密碼')};
  try{const u=localStorage.getItem(GU);if(u){$('gu').value=u}}catch(e){}
  ($('gu').value?$('gp'):$('gu')).focus();
  return new Promise(res=>{$('gatef').onsubmit=async ev=>{ev.preventDefault();const b=$('gbtn');b.disabled=true;b.textContent='登入中…';$('gerr').textContent='';
    try{const key=await gateKey($('gu').value,$('gp').value,b64d(E.salt),E.iter);const D=await gateOpen(key,E);
      try{if($('gru').checked)localStorage.setItem(GU,$('gu').value.trim());else localStorage.removeItem(GU)}catch(e){}
      if($('grm').checked){try{localStorage.setItem(GK,b64e(await crypto.subtle.exportKey('raw',key)))}catch(e){}}
      res(gateUse(D))}
    catch(e){$('gerr').textContent='帳號或密碼不對';$('gp').value='';$('gp').focus();b.disabled=false;b.textContent='登入'}}})}
$('logout').onclick=()=>{try{localStorage.removeItem(GK)}catch(e){}location.reload()};
`;
cut(/\}catch\(e\)\{if\(!recRan\)runRec\(\)\}/, '}catch(e){if(GAS.url)await syPull(true);if(!recRan)runRec();if(!S.inv.histImported)importHistory();if(GAS.url)gasQuotes(false)}');
cut(/  else saveLocal\(\);\n/, '  else{saveLocal();if(typeof syQueue===\'function\')syQueue(keys)}\n');
cut(/富邦買入\$\{/, '市場匯率${');
cut(/正在從 Google 財經和富邦更新現價與匯率…（約 1 分鐘）/, '正在從 Google 試算表讀取現價與匯率…');
cut(/會自動從 Google 財經讀現價、從台北富邦讀美元即期銀行買入匯率/, '會自動從 Google 試算表（GOOGLEFINANCE）讀現價和美元兌台幣市場匯率');
cut(/async function fireUpdate\(manual\)\{/, 'async function fireUpdate(manual){if(GAS.url)return gasQuotes(manual);');
cut(/async function gsFlush\(\)\{\n/, 'async function gsFlush(){\n  if(GAS.url)return gasFlush();\n');
const syncJs = `// ---------- 雲端同步（GitHub 版：資料存在 Google 試算表的「記帳本(GitHub)-同步」分頁）----------
const SY={pend:new Set(),t:null,busy:false,ok:false};let SEED=null;
const syKey=k=>k==='hist'||k==='meta'||k==='inv'?k:'add-'+k;
const syDoc=k=>k==='hist'?{o:S.over}:k==='meta'?S.meta:k==='inv'?S.inv:{items:S.added[k]||[]};
async function gasCall(body){const r=await fetch(GAS.url,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({token:GAS.token,...body})});const j=await r.json();if(!j.ok)throw new Error(j.error||'failed');if(body.action&&!j.v)throw new Error('old');return j}
const SYOK='已同步到雲端（Google 試算表）· 手機和電腦開同一頁都看得到';
function syQueue(keys){if(!SY.ok){SY.off=true;return}for(const k of keys)SY.pend.add(k);clearTimeout(SY.t);SY.t=setTimeout(syPush,800)}
async function syPush(){if(SY.busy){clearTimeout(SY.t);SY.t=setTimeout(syPush,800);return}const ks=[...SY.pend];SY.pend.clear();if(!ks.length)return;SY.busy=true;sync('同步中…');
  try{const docs={};for(const k of ks)docs[syKey(k)]=JSON.stringify(syDoc(k));await gasCall({action:'push',docs});if(!SY.pend.size)sync(SYOK)}
  catch(e){for(const k of ks)SY.pend.add(k);sync('同步失敗，新紀錄先存在這台裝置，稍後自動重試',true);clearTimeout(SY.t);SY.t=setTimeout(syPush,30000)}
  finally{SY.busy=false}}
function syApply(D){const over={},added={};let meta=null,inv=null;
  for(const k in D){const b=typeof D[k]==='string'?JSON.parse(D[k]):D[k];if(k==='hist')Object.assign(over,b.o||{});else if(k==='meta')meta=normMeta(b);else if(k==='inv')inv=normInv(b);else if(k.startsWith('add-'))added[k.slice(4)]=(b.items||[]).map(x=>({...x}))}
  S.over=over;S.added=added;S.meta=meta||newMeta();S.inv=inv||normInv({});saveLocal();rebuild()}
async function syPull(first){if(SY.busy||SY.pend.size)return;SY.busy=true;if(first)sync('正在從雲端讀取…');
  try{const D=(await gasCall({action:'pull'})).docs||{};
    if(Object.keys(D).length){syApply(D);SY.ok=true;sync(SYOK)}
    else{if(SEED)syApply(SEED);SY.ok=true;SY.busy=false;syQueue(['hist','meta','inv',...Object.keys(S.added)])}}
  catch(e){if(!SY.ok){sync(e.message==='old'?'試算表裡的 Apps Script 還是舊版，請更新後重新整理':'雲端連不上，現在記的帳只存在這台裝置',true);setTimeout(()=>{if(!SY.off&&!SY.ok)syPull(true)},30000)}}
  finally{SY.busy=false}}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&GAS.url&&SY.ok)syPull(false)});
// 現價與匯率：由試算表的 GOOGLEFINANCE 讀取（經 Apps Script）
async function gasQuotes(manual){if(qBusy){if(manual)toast('正在更新中，請稍候');return}qBusy=true;QERR='';renderInv();
  try{const H=invCalc();delete H.__cash;const held=new Set(Object.values(H).filter(x=>x.qty>0).map(x=>x.h.sid));const codes=[...new Map(S.inv.hold.filter(s=>s.code&&held.has(s.id)).map(s=>[s.code.toUpperCase(),{code:s.code.toUpperCase(),ex:exOf(s)}])).values()];
    const j=await gasCall({action:'quotes',codes});QI={prices:j.prices||{},fx:j.fx||null,updated:j.updated||new Date().toISOString()};
    qBusy=false;const miss=codes.filter(c=>!QI.prices[c.code]).map(c=>c.code);QERR=miss.length?'讀不到 '+miss.join('、')+' 的現價':'';render();if(manual)toast('現價與匯率已更新')}
  catch(e){qBusy=false;QERR=e.message==='old'?'試算表裡的 Apps Script 需要更新':'無法讀取現價，稍後再試';renderInv()}}
`;
const gasJs = `// ---------- Google 試算表備份（GitHub 版：經由試算表裡的 Apps Script）----------
let GAS={url:'',token:''};
const GAS_TAB={L:'記帳本(GitHub)-收支',I:'記帳本(GitHub)-投資交易',A:'記帳本(GitHub)-帳戶與持股'};
async function gasFlush(){if(gsBusy){gsT=setTimeout(gsFlush,2000);return}
  const ks=[...gsDirty];gsDirty.clear();if(!ks.length)return;gsBusy=true;
  try{const tabs={},hs={};
    for(const k of ks){const rows=gsRows(k);if(k==='A')rows.splice(-1,1);const hv=gsHash(rows);let old=null;try{old=localStorage.getItem('gash-'+k)}catch(e){}
      if(old===hv)continue;if(k==='A')rows.push(['更新時間',new Date().toLocaleString('zh-TW')]);tabs[GAS_TAB[k]]=rows.map(r=>r.map(v=>v==null?'':v));hs[k]=hv}
    if(Object.keys(tabs).length){gsStat('正在備份到 Google 試算表…');
      const r=await fetch(GAS.url,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({token:GAS.token,tabs})});
      const j=await r.json();if(!j.ok)throw new Error(j.error||'failed');
      for(const k in hs){try{localStorage.setItem('gash-'+k,hs[k])}catch(e){}}}
    const t=new Date();gsStat(\`<a href="\${GS_URL}" target="_blank" rel="noopener" style="color:inherit">已備份到 Google 試算表</a> · \${String(t.getHours()).padStart(2,'0')}:\${String(t.getMinutes()).padStart(2,'0')}\`)}
  catch(err){for(const k of ks)gsDirty.add(k);gsStat('Google 試算表備份失敗，稍後重試',true);clearTimeout(gsT);gsT=setTimeout(gsFlush,60000)}
  finally{gsBusy=false}}
`;
cut(/\$\('fd'\)\.value=today;setType\(0\);\n\(async\(\)=>\{/, m => syncJs + gasJs + gateJs + m);

(async () => {
  const salt = C.getRandomValues(new Uint8Array(16)), iv = C.getRandomValues(new Uint8Array(12)), iter = 600000;
  const base = await C.subtle.importKey('raw', new TextEncoder().encode(USER.trim().toLowerCase() + '\n' + PASS), 'PBKDF2', false, ['deriveKey']);
  const key = await C.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const pt = new TextEncoder().encode(JSON.stringify({ hist, HIST: HISTv, IMP: IMPv, gs, gas: GAS, seed: process.env.LEDGER_SEED ? JSON.parse(fs.readFileSync(process.env.LEDGER_SEED, 'utf8')) : null }));
  const ct = await C.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt);
  const b = u => Buffer.from(u).toString('base64');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'data.enc'), JSON.stringify({ v: 1, iter, salt: b(salt), iv: b(iv), ct: b(ct) }));
  fs.writeFileSync(path.join(out, 'index.html'), s);
  // leak check: nothing private left in the page
  for (const bad of [gs, 'cost:2368', '"2015-01-30"', '健康生活園']) if (s.includes(bad)) throw new Error('leak: ' + bad);
  console.log('built', Buffer.byteLength(s), 'bytes html,', fs.statSync(path.join(out, 'data.enc')).size, 'bytes data.enc');
})();
