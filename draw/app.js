import { validateDrawConfig } from './model.js';
'use strict';
const $ = id => document.getElementById(id);
const HISTORY_KEY = 'cib-draw-mystery-history-v1';
const HISTORY_GENERATION_KEY = HISTORY_KEY+'-generation';
const DRAW_REQUEST_KEY = 'cib-draw-request-v1';
const probability = bps => `${Number((bps/100).toFixed(2))}%`;
const illustrations = {grand: '<path d="m29 72 55 22 51-26v63l-51 26-55-23Z" fill="#dcbd7f"/><path d="m84 94 51-26v63l-51 26Z" fill="#b98e4e"/><path d="m24 58 53-24 64 23-57 28Z" fill="#f5e4bb"/><path d="m24 58 60 27v20L24 79Z" fill="#e8cd99"/><path d="m84 85 57-28v21l-57 27Z" fill="#c9a56c"/><path d="m48 47 57 27v72l14-7V67L62 41Z" fill="#f9f0dc"/><path d="m111 47-57 26v71l14 6V79l57-26Z" fill="#fff5df"/><path d="M81 50C35 48 39 6 61 20c14 9 20 30 20 30Z" fill="#f8e7c3" stroke="#d0ab6d" stroke-width="2"/><path d="M82 50c4-42 35-49 36-28 1 19-36 28-36 28Z" fill="#ffefd0" stroke="#d0ab6d" stroke-width="2"/><ellipse cx="82" cy="49" rx="9" ry="7" fill="#e7c386"/>',gift: '<path d="m29 72 55 22 51-26v63l-51 26-55-23Z" fill="#a9c5ee"/><path d="m84 94 51-26v63l-51 26Z" fill="#5f8bc8"/><path d="m24 58 53-24 64 23-57 28Z" fill="#e0edff"/><path d="m24 58 60 27v20L24 79Z" fill="#bcd4f4"/><path d="m84 85 57-28v21l-57 27Z" fill="#87adde"/><path d="m48 47 57 27v72l14-7V67L62 41Z" fill="#eff6ff"/><path d="m111 47-57 26v71l14 6V79l57-26Z" fill="#f6faff"/><path d="M81 50C35 48 39 6 61 20c14 9 20 30 20 30Z" fill="#d4e5fb" stroke="#80a8d9" stroke-width="2"/><path d="M82 50c4-42 35-49 36-28 1 19-36 28-36 28Z" fill="#edf5ff" stroke="#80a8d9" stroke-width="2"/><ellipse cx="82" cy="49" rx="9" ry="7" fill="#a5c5ee"/>'};

let config = {activityEnabled:false,showQuantity:true,gifts:[]}, history = [], drawing = false, toastTimer;

let receipt = null, participationReady = false, grandAwarded = false;
let generation = 0, historyGeneration = 1, resetRequest = null, drawRequest = null;
let revision = 0, cloudReady = false, starting = false, saving = false, openingSettings = false;
let syncController, syncEpoch = 0, syncTask, editorRevision = 0;
function controls() {
  $('draw-button').disabled = drawing || starting || saving || openingSettings || !cloudReady || !participationReady || !config.activityEnabled || !config.gifts.some(g=>g.enabled);
  $('open-settings').disabled = drawing || starting || saving || openingSettings;
}
function cloudStatus(message, failed=false) {
  $('cloud-message').textContent = message;
  $('retry-sync').hidden = !failed;
}
async function api(path, options={}) {
  const controller = options.signal ? null : new AbortController();
  const timeout = controller && setTimeout(()=>controller.abort(),12000);
  try {
    const response = await fetch('/draw/api/'+path,{cache:'no-store',credentials:'same-origin',...options,signal:options.signal || controller.signal});
    if(response.status===304) return null;
    let result;
    try { result=await response.json(); } catch(_) { throw Error('云端响应异常，请稍后重试'); }
    if(!response.ok) { const error=Error(result.error || '云端请求失败'); error.data=result; error.status=response.status; throw error; }
    return result;
  } finally { if(timeout) clearTimeout(timeout); }
}
function snapshot(value) {
  if(!value || !Number.isSafeInteger(value.revision) || value.revision<revision) return;
  const nextGeneration=value.generation??1;
  if(nextGeneration<generation) return;
  const next=validateDrawConfig(value.config), changed=value.revision!==revision || !cloudReady || grandAwarded!==!!value.grandAwarded || generation!==nextGeneration;
  if(generation!==nextGeneration) {
    receipt=null; participationReady=false;
    if(drawRequest && drawRequest.generation!==nextGeneration) setDrawRequest(null);
    if(historyGeneration!==nextGeneration) {
      history=[]; renderHistory();
      try { localStorage.removeItem(HISTORY_KEY); } catch(_) {}
    }
    generation=historyGeneration=nextGeneration;
    try { localStorage.setItem(HISTORY_GENERATION_KEY,String(generation)); } catch(_) {}
  }
  config=next; revision=value.revision; grandAwarded=!!value.grandAwarded; cloudReady=true;
  if(changed) renderPool();
  cloudStatus(config.activityEnabled ? '好礼已就绪' : '活动暂时休息');
  controls();
}
function stopSync() { syncEpoch++; syncController?.abort(); syncTask=null; }
async function syncConfig(force=false, checkParticipation=true) {
  if(!force && (drawing || starting || saving || openingSettings || $('settings').open || $('auth-dialog').open)) return;
  if(syncTask && !force) return syncTask;
  stopSync(); const epoch=syncEpoch;
  const controller=new AbortController(); syncController=controller;
  const timer=setTimeout(()=>controller.abort(),10000);
  const task=(async()=>{
    try {
      const recovering=!cloudReady;
      const value=await api('config',{signal:controller.signal,headers:cloudReady?{'If-None-Match':`"draw-mystery-v2-${revision}-${Number(grandAwarded)}"`}:{}});
      if(epoch!==syncEpoch) return;
      if(value) snapshot(value);
      // Keep the last operation across reloads and recover an uncertain response.
      if(checkParticipation&&!receipt || !participationReady || recovering || drawRequest&&!receipt) {
        const loadParticipation=()=>api('participation'+(drawRequest?'?requestId='+drawRequest.requestId:''),{signal:controller.signal});
        const participation=await (navigator.locks ? navigator.locks.request('draw-visitor',loadParticipation) : loadParticipation());
        if(epoch!==syncEpoch) return;
        if(participation.generation!==generation) {
          snapshot(await api('config',{signal:controller.signal}));
          if(epoch!==syncEpoch) return;
          if(participation.generation!==generation) throw Error('活动刚刚更新，请重试');
        }
        participationReady=true;
        receipt=participation.result?{...participation.result,generation:participation.generation}:null;
        if(receipt) rememberResult(receipt);
      }
      cloudReady=true; cloudStatus(config.activityEnabled?'好礼已就绪':'活动暂时休息'); controls();
      if(receipt) showReceipt(); else resetResult();
    } catch(error) {
      if(epoch!==syncEpoch) return;
      if(error.data?.code==='RESET') snapshot(error.data);
      cloudReady=false; cloudStatus('暂时连接不上，请稍后重试',true); controls();
      if(force) throw error;
    } finally { clearTimeout(timer); if(epoch===syncEpoch) syncTask=null; }
  })();
  syncTask=task; return task;
}

function toast(message) {
  clearTimeout(toastTimer); $('toast').textContent = message; $('toast').hidden = false;
  toastTimer = setTimeout(() => $('toast').hidden = true, 4500);
}
try {
  const pending=JSON.parse(localStorage.getItem(DRAW_REQUEST_KEY) || 'null');
  if(pending && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(pending.requestId) && Number.isSafeInteger(pending.generation)) drawRequest=pending;
  historyGeneration=Number(localStorage.getItem(HISTORY_GENERATION_KEY))||1;
  const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
  if (!Array.isArray(saved)) throw Error();
  history = saved.filter(item => item && typeof item.name === 'string' && item.name.length <= 32 &&
    Object.hasOwn(illustrations, item.icon) &&
    Number.isFinite(item.time) && !isNaN(new Date(item.time).getTime())).slice(0,12);
} catch (_) { toast('未能读取本机记录，本次仍可正常抽奖。'); }
function setDrawRequest(value) {
  drawRequest=value;
  try {
    if(value) localStorage.setItem(DRAW_REQUEST_KEY,JSON.stringify(value));
    else localStorage.removeItem(DRAW_REQUEST_KEY);
  } catch(_) { toast('本机记录暂时无法保存'); }
}
function art(icon) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 160 160'); svg.setAttribute('aria-hidden','true');
  svg.innerHTML = illustrations[icon] || illustrations.gift;
  return svg;
}
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function renderPool() {
  const gifts = config.gifts.filter(gift => gift.enabled);
  $('prize-grid').replaceChildren(...gifts.map(gift => {
    const card = el('article','prize-card'); card.dataset.id = gift.id;
    const claimed=gift.id==='grand' && grandAwarded;
    card.classList.toggle('claimed',claimed);
    const picture = el('div','prize-art'); picture.append(art(gift.icon));
    card.append(picture,el('h3','',gift.name));
    card.append(el('span','prize-chance',gift.id==='grand'?(claimed?'已抽出':'限量 1 份'):'现场揭晓'));
    return card;
  }));
  $('pool-empty').hidden = !!gifts.length;
  $('prize-grid').hidden = !gifts.length;
  controls();
  resetResult();
}
function rememberResult(result) {
  if(result.generation!=null && result.generation!==generation) return;
  const item={name:result.winner.name,icon:result.winner.icon,time:result.time,requestId:result.requestId};
  if(!history.some(old=>old.requestId&&item.requestId?old.requestId===item.requestId:old.time===item.time&&old.name===item.name)) {
    history.unshift(item); history=history.slice(0,12);
    try { localStorage.setItem(HISTORY_KEY,JSON.stringify(history)); }
    catch (_) { toast('结果已由云端保存，本机记录暂时无法保存。'); }
    renderHistory();
  }
}
function showReceipt() {
  const winner=receipt.winner;
  document.querySelector('.stage').classList.add('won');
  $('hero-art').replaceChildren(art(winner.icon));
  $('result-kicker').textContent='恭喜抽中';
  $('result-title').textContent=winner.name;
  $('result-detail').textContent='';
  $('draw-label').textContent='再抽一次';
  $('stage-status').textContent='已揭晓';
  for(const card of $('prize-grid').children) card.classList.toggle('winner',card.dataset.id===winner.id);
  controls();
}
function resetResult() {
  if(receipt) { showReceipt(); return; }
  document.querySelector('.stage').classList.remove('won');
  $('hero-art').replaceChildren(art('gift'));
  $('result-kicker').textContent = '幸运抽奖';
  $('result-title').textContent = '开启今日好礼';
  $('result-detail').textContent = !cloudReady ? '正在连接…' : !config.activityEnabled ? '活动暂未开放' : '';
  $('draw-label').textContent = drawRequest?'重试抽奖':'开始抽奖';
  $('stage-status').textContent=config.activityEnabled?'准备就绪':'暂未开放';
}
function renderHistory() {
  if (!history.length) { $('history-list').replaceChildren(el('p','history-empty','暂无记录')); return; }
  $('history-list').replaceChildren(...history.map(item => {
    const card = el('div','history-item'), copy = el('div');
    copy.append(el('b','',item.name),el('small','',[
      new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(item.time)
    ].filter(Boolean).join(' · ')));
    card.append(art(item.icon),copy); return card;
  }));
}
function celebrate() {
  const nodes = Array.from({length:matchMedia('(max-width:760px)').matches ? 16 : 26}, (_,i) => {
    const node = el('i'); node.style.background = ['#e6c585','#6e9be4','#adc9ed','#fff1cc'][i%4];
    node.style.setProperty('--x',`${(Math.random()-.5)*innerWidth*.85}px`);
    node.style.setProperty('--y',`${150+Math.random()*innerHeight*.65}px`);
    node.style.setProperty('--r',`${Math.random()*720-360}deg`); return node;
  });
  $('confetti').replaceChildren(...nodes);
  setTimeout(() => $('confetti').replaceChildren(),1400);
}
async function draw() {
  if (drawing || starting || saving || openingSettings || !cloudReady || !participationReady || !config.activityEnabled || $('settings').open || $('auth-dialog').open) return;
  if(receipt || !drawRequest) setDrawRequest({requestId:crypto.randomUUID(),generation});
  receipt=null; resetResult();
  starting=true; stopSync(); controls(); $('draw-label').textContent='正在抽奖…';
  let result;
  try {
    result=await api('draw',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(drawRequest)});
    snapshot(result.alreadyDrawn?result:{...result,grandAwarded});
    if(result.alreadyDrawn) { receipt=result; rememberResult(result); starting=false; showReceipt(); return; }
  } catch(error) {
    if(error.data?.config) snapshot(error.data);
    else { cloudReady=false; cloudStatus('暂未收到结果，请重试查看',true); }
    starting=false; controls(); $('draw-label').textContent='重试抽奖'; toast(error.message || '网络异常，请重试');
    if(error.data?.code==='RESET') syncConfig(true).catch(()=>{});
    return;
  }
  const gifts=config.gifts.filter(g=>g.enabled);
  const index=gifts.findIndex(g=>g.id===result.winner.id);
  if(index<0) { starting=false; controls(); toast('奖池响应异常，请重试'); return; }
  starting=false;
  const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const duration = reduced ? 80 : gifts.length === 1 ? 750 : 2900;
  const cards = [...$('prize-grid').children], stage = document.querySelector('.stage');
  resetResult(); drawing = true; stage.classList.add('drawing');
  cards.forEach(card => card.classList.remove('active','winner'));
  $('draw-button').disabled = true; $('open-settings').disabled = true;
  $('draw-label').textContent = '正在抽奖…';
  $('stage-status').textContent='抽奖中';
  $('result-kicker').textContent = '幸运抽奖';
  $('result-title').textContent = '即将揭晓';
  $('result-detail').textContent = '';
  const start = performance.now(), steps = gifts.length * 4 + index;
  let active = -1, frame, fallback, finished = false;
  const select = next => {
    if(next === active) return;
    cards[active]?.classList.remove('active'); cards[next].classList.add('active'); active = next;
  };
  const finish = () => {
    if(finished) return; finished = true;
    clearTimeout(fallback); cancelAnimationFrame(frame); select(index);
    stage.classList.remove('drawing');
    receipt=result; rememberResult(result); drawing=false; snapshot(result); showReceipt();
    if (!reduced) celebrate();
  };
  const tick = now => {
    // A frame's timestamp can slightly precede the click that schedules it.
    const progress = Math.max(0,Math.min(1,(now-start)/duration));
    select(Math.floor((1-Math.pow(1-progress,2.5))*steps) % gifts.length);
    if (progress >= 1) finish(); else frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick); fallback = setTimeout(finish,duration+250);
}
function fillSettings() {
  $('settings-error').hidden=true; $('reload-settings').hidden=true; $('reauth').hidden=true;
  $('activity-enabled').checked=config.activityEnabled;
  $('grand-status').textContent=grandAwarded?'已揭晓 · 大奖名额已使用':'尚未揭晓 · 剩余 1 份';
  $('grand-probability').value=config.grandChanceBps/100;
  updateProbability();
  $('reset-confirmation').hidden=true; resetRequest=null;
  editorRevision=revision;
}
function updateProbability() {
  const chance=Number($('grand-probability').value);
  $('small-probability').textContent=Number.isFinite(chance)&&chance>=0&&chance<=100?probability(10000-Math.round(chance*100)):'—';
}
$('grand-probability').oninput=updateProbability;
function showAuth() {
  $('auth-error').hidden=true; $('admin-password').value=''; $('auth-dialog').showModal();
}
async function openSettings() {
  if(drawing || starting || saving || openingSettings) return;
  openingSettings=true; stopSync(); controls();
  try {
    const session=await api('auth');
    if(!session.authenticated) { showAuth(); return; }
    await syncConfig(true); fillSettings(); $('settings').showModal();
  } catch(error) { toast(error.message || '暂时无法打开设置'); }
  finally { openingSettings=false; controls(); }
}
let authenticating=false;
$('auth-form').onsubmit=async event=>{
  event.preventDefault(); if(authenticating) return;
  authenticating=true; $('auth-error').hidden=true;
  const button=$('auth-form').querySelector('[type=submit]'); button.disabled=true;
  try {
    await api('auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:$('admin-password').value})});
    $('admin-password').value='';
    if(!$('settings').open) { await syncConfig(true); fillSettings(); $('settings').showModal(); }
    else { $('reauth').hidden=true; $('settings-error').hidden=true; }
    $('auth-dialog').close();
  } catch(error) { $('auth-error').textContent=error.message || '验证失败，请重试'; $('auth-error').hidden=false; }
  finally { authenticating=false; button.disabled=false; }
};
$('cancel-auth').onclick=()=>{if(!authenticating) $('auth-dialog').close();};
$('auth-dialog').addEventListener('cancel',event=>{if(authenticating) event.preventDefault();});
$('auth-dialog').addEventListener('close',()=>{$('admin-password').value='';});
$('reauth').onclick=showAuth;
$('reload-settings').onclick=async()=>{
  if(!confirm('将放弃当前未保存的修改，加载云端最新版。继续吗？')) return;
  try { await syncConfig(true); fillSettings(); } catch(error) { toast(error.message); }
};
$('settings-form').onsubmit = async event => {
  event.preventDefault(); if(saving) return;
  $('settings-error').hidden=true; $('reload-settings').hidden=true; $('reauth').hidden=true;
  try {
    const next = validateDrawConfig({activityEnabled:$('activity-enabled').checked,grandChanceBps:Math.round(Number($('grand-probability').value)*100)});
    saving=true; stopSync(); controls();
    const fields=[...$('settings-form').querySelectorAll('input,select,button')];
    const previous=fields.map(node=>node.disabled); fields.forEach(node=>node.disabled=true);
    try {
      const value=await api('config',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:editorRevision,config:next})});
      snapshot(value); $('settings').close(); toast('设置已保存');
    } finally { fields.forEach((node,i)=>node.disabled=previous[i]); }
  } catch(error) {
    $('settings-error').textContent=error.message || '保存失败，你的修改仍保留在这里'; $('settings-error').hidden=false;
    $('reload-settings').hidden=error.status!==409; $('reauth').hidden=error.status!==401;
    $('settings-error').scrollIntoView({block:'nearest'});
  } finally { saving=false; controls(); }
};
$('reset-activity').onclick=()=>{
  $('reset-confirmation').hidden=false;
  $('cancel-reset').focus({preventScroll:true});
  $('reset-confirmation').scrollIntoView({block:'nearest'});
};
$('cancel-reset').onclick=()=>{$('reset-confirmation').hidden=true; $('reset-activity').focus();};
$('confirm-reset').onclick=async()=>{
  if(saving) return;
  resetRequest??={revision:editorRevision,requestId:crypto.randomUUID()};
  saving=true; stopSync(); controls();
  $('settings-error').hidden=true; $('reload-settings').hidden=true; $('reauth').hidden=true;
  const fields=[...$('settings-form').querySelectorAll('input,button')], previous=fields.map(node=>node.disabled);
  fields.forEach(node=>node.disabled=true);
  try {
    const value=await api('reset',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(resetRequest)});
    snapshot(value);
    await syncConfig(true);
    fillSettings(); toast('活动已重置');
  } catch(error) {
    $('settings-error').textContent=error.status?error.message:'暂未确认重置结果，请重试；重复请求不会重复重置';
    $('settings-error').hidden=false;
    $('reload-settings').hidden=error.status!==409; $('reauth').hidden=error.status!==401;
    $('settings-error').scrollIntoView({block:'nearest'});
  } finally { fields.forEach((node,i)=>node.disabled=previous[i]); saving=false; controls(); }
};
$('settings').addEventListener('cancel',event=>{if(saving) event.preventDefault();});
$('settings').addEventListener('close',()=>{if(!saving) syncConfig();});
$('open-settings').onclick = openSettings; $('empty-settings').onclick = openSettings;
$('close-settings').onclick = $('cancel-settings').onclick = () => { if(!saving) $('settings').close(); };
$('draw-button').onclick = draw;
$('retry-sync').onclick=()=>syncConfig(true).catch(()=>{});
renderPool(); renderHistory(); syncConfig();
function autoSync(checkParticipation=false) {
  if(document.hidden) return;
  return syncConfig(false,checkParticipation);
}
// Stagger shared-state checks and stop polling while the page is hidden.
setInterval(()=>autoSync(),60000+Math.floor(Math.random()*15000));
let foregroundTimer;
function foregroundSync() {
  clearTimeout(foregroundTimer);
  if(document.hidden) return;
  foregroundTimer=setTimeout(()=>autoSync(true),250);
}
window.addEventListener('focus',foregroundSync);
document.addEventListener('visibilitychange',foregroundSync);
