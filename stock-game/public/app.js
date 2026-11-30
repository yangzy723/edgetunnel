const $ = s => document.querySelector(s);
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const money = cents => (cents / 100).toLocaleString("zh-CN", { minimumFractionDigits:2, maximumFractionDigits:2 });
const percent = n => { const p=n*100, digits=p && Math.abs(p)<.01 ? Math.min(6,Math.ceil(-Math.log10(Math.abs(p)))) : 2; return `${n>0?"+":""}${p.toFixed(digits)}%`; };
const tone = n => n > 0 ? "up" : n < 0 ? "down" : "neutral";
const icons = {
  market:'<path d="M3 17 8 12l4 3 8-10M15 5h5v5"/>',
  wallet:'<path d="M4 6h15v14H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h13v2M15 11h6v5h-6z"/>',
  trophy:'<path d="M7 3h10v6a5 5 0 0 1-10 0zM7 5H3v3a4 4 0 0 0 5 4m9-7h4v3a4 4 0 0 1-5 4M12 14v6m-4 1h8"/>',
  settings:'<path d="M12 3 20 7v5c0 5-8 9-8 9s-8-4-8-9V7z"/><path d="m8 12 3 3 5-6"/>',
  screen:'<rect x="3" y="3" width="18" height="13" rx="2"/><path d="M12 16v5m-5 0h10"/>',
  news:'<path d="M4 4h13v16H4zM17 8h4v10a2 2 0 0 1-2 2H4M7 8h7m-7 4h7m-7 4h5"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.info}</svg>`;
document.querySelectorAll("[data-icon]").forEach(el => { el.innerHTML = icon(el.dataset.icon); });

let state, player = null, host = null, selected, side = "buy", quantity = 100;
let refreshTimer, toastTimer, refreshPromise, refreshAgain = false, pollTimer, pollBusy = false, lastFullSync = 0;
let pendingOrder = null, orderInFlight = false, uncertainOrder = false, newCodes = [];
let lastView = "", draftDirty = false, scenarioDraft = null, draftVersion = null, jsonDraft = null, editorRound = 0, hostTab = "run";
let timingReceived=performance.now(), deadlineRequested=null, previewTimer, renderedVersion=null, renderedScene="", renderedQuoteRound=null;
let tradeScrollRequested = false;
let quoteSearch = "", quoteSort = "default", quoteDirection = -1, chartMode = "chart";
const main = $("#main"), dialog = $("#dialog");
function bind(el,event,fn){if(el)el["on"+event]=fn;}
function on(selector,event,fn){bind($(selector),event,fn);}
function view() { const hash = location.hash.slice(1); return ["market","portfolio","ranking","admin","screen"].includes(hash) ? hash : "market"; }
function scrollToPanel(selector) {
  if (!matchMedia("(max-width:650px)").matches) return;
  $(selector)?.scrollIntoView({behavior:StockUI.reduced()?"instant":"smooth",block:"start"});
}
function toast(message) {
  clearTimeout(toastTimer); $("#toast").textContent = message; $("#toast").classList.add("visible");
  toastTimer = setTimeout(() => $("#toast").classList.remove("visible"), 4000);
}
async function api(path, data) {
  const response = await fetch(`/stock/api/${path}`, { method:data === undefined ? "GET" : "POST", credentials:"same-origin", headers:data === undefined ? {} : {"Content-Type":"application/json"}, body:data === undefined ? undefined : JSON.stringify(data) });
  const result = await response.json();
  if (!response.ok) { const e = new Error(result.error || "操作失败，请重试。"); e.status = response.status; throw e; }
  return result;
}
function phaseLabel() { return { waiting:"等待开赛", open:"交易进行中", paused:"交易已停止", briefing:"阅读新消息", ended:"比赛已结束" }[state.phase]; }
function phasePill() { return `<span class="phase-pill ${state.phase}">${phaseLabel()}</span>`; }
function stock() { return state.stocks.find(s => s.symbol === selected) || state.stocks[0]; }
function position(symbol = selected) { return player?.positions.find(p => p.symbol === symbol) || { quantity:0, cost:0 }; }
function portfolioValue() { return player ? player.positions.reduce((sum,p) => sum + p.quantity*(state.stocks.find(q => q.symbol === p.symbol)?.price || 0), 0) : 0; }
function assets() { return player ? player.cash + portfolioValue() : state.initialCash; }
function maxBuyQuantity(price,cash) {
  let low=0,high=Math.min(1000000,Math.floor(cash/price));
  while(low<high){const mid=Math.ceil((low+high)/2),amount=mid*price; if(amount+Math.max(1,Math.round(amount/1000))<=cash)low=mid;else high=mid-1;}
  return low;
}
function summary() {
  if(!player)return `<section class="entry-notice"><div><strong>用模拟资金，做一次自己的投资决策。</strong><p>输入参与码领取 ¥${money(state.initialCash)}，看资讯、选股票、买卖并查看排名。</p></div><button class="button" data-action="join">参与比赛</button></section>`;
  const total=assets(),gain=(total-state.initialCash)/state.initialCash,rank=state.ranking.find(p=>p.id===player.id)?.rank;
  const metrics=[['总资产',money(total),''],['可用资金',money(player.cash),''],['累计收益率',percent(gain),tone(gain)],[state.phase==='ended'?'最终排名':'当前排名',rank?`${rank} / ${state.ranking.length}`:'—','']];
  return `<section class="account-strip" aria-label="账户资产">${metrics.map(([label,value,color])=>`<div class="account-metric"><span>${label}</span><strong data-motion-key="account-${label}" class="${color}">${value}</strong></div>`).join('')}</section>`;
}
function heading(title, subtitle) {
  return `<div class="page-heading"><div><h1>${title}</h1><p class="subtitle">${subtitle}</p></div>${phasePill()}</div>`;
}
function quoteRows() {
  const term=quoteSearch.trim().toLowerCase();
  let list=state.stocks.filter(q=>`${q.name} ${q.symbol} ${q.sector}`.toLowerCase().includes(term));
  if(quoteSort!=="default")list=[...list].sort((a,b)=>quoteDirection*(quoteSort==="price"?a.price-b.price:(a.price-a.previous)/a.previous-(b.price-b.previous)/b.previous));
  return list.length ? list.map(q=>{const change=(q.price-q.previous)/q.previous;return `<button data-motion-key="quote-${esc(q.symbol)}" class="quote-row ${q.symbol===selected?"selected":""}" data-stock="${esc(q.symbol)}" aria-pressed="${q.symbol===selected}"><span class="quote-name">${esc(q.name)}<small>${esc(q.symbol)} · ${esc(q.sector)}</small></span><span class="quote-number ${tone(change)}">${money(q.price)}</span><span class="quote-number ${tone(change)}">${percent(change)}</span></button>`;}).join("") : '<div class="empty">未找到相关股票</div>';
}
function watchlist() {
  return `<section class="card watchlist-panel" aria-label="股票行情"><div class="panel-heading"><h2>全部股票</h2><span class="meta">${state.stocks.length} 只</span></div><label class="quote-search"><span class="sr-only">搜索股票名称、代码或行业</span><input id="quote-search" type="search" placeholder="名称 / 代码 / 行业" value="${esc(quoteSearch)}" autocomplete="off"></label><div class="quote-columns"><span>名称 / 代码</span><button data-sort="price" aria-label="按最新价排序">最新价${quoteSort==="price"?`<small>${quoteDirection===-1?"降序":"升序"}</small>`:""}</button><button data-sort="change" aria-label="按涨跌幅排序">涨跌幅${quoteSort==="change"?`<small>${quoteDirection===-1?"降序":"升序"}</small>`:""}</button></div><div id="quote-rows">${quoteRows()}</div><div class="watchlist-foot">${state.stocks.filter(q=>q.price>q.previous).length} 涨 · ${state.stocks.filter(q=>q.price<q.previous).length} 跌 · 人民币报价</div></section>`;
}
function chart(q) {
  const values=q.history.map(p=>p.price),base=values[0],low=Math.min(...values),high=Math.max(...values);
  const spread=Math.max(high-low,base*.08,20),min=Math.max(0,low-spread*.2),max=high+spread*.2;
  const x=i=>values.length===1?280:26+i/(values.length-1)*485;
  const y=price=>155-(price-min)/(max-min)*128;
  const points=values.map((p,i)=>[x(i),y(p)]);
  const path=points.map((p,i)=>`${i?"L":"M"}${p.join(",")}`).join(" ");
  const grid=[0,1,2,3].map(i=>{const yy=27+i*42.7,price=max-(max-min)*i/3;return `<line x1="20" y1="${yy}" x2="520" y2="${yy}" stroke="#e9edf2" stroke-dasharray="3 4"/><text x="530" y="${yy+4}">${(price/100).toFixed(2)}</text>`;}).join("");
  const labels=points.map((p,i)=>`<text x="${p[0]}" y="184" text-anchor="middle">${values.length>10 && i%2 && i!==values.length-1?"":`第${i+1}日`}</text>`).join("");
  const hits=points.map((p,i)=>`<circle class="chart-point" cx="${p[0]}" cy="${p[1]}" r="11" fill="transparent" data-point="${i}" tabindex="0" aria-label="第 ${i+1} 日，${money(values[i])} 元"><title>第 ${i+1} 日 · ${money(values[i])} 元</title></circle>`).join("");
  return `<svg class="chart" viewBox="0 0 590 200" role="group" aria-label="${esc(q.name)}已发布价格走势">${grid}${values.length>1?`<path d="${path} L${points.at(-1)[0]},160 L${points[0][0]},160Z" fill="#2868c8" fill-opacity=".04"/><path d="${path}" fill="none" stroke="#2868c8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`:`<line x1="26" y1="${y(base)}" x2="511" y2="${y(base)}" stroke="#2868c8" stroke-opacity=".35" stroke-dasharray="4 4"/>`}<circle cx="${points.at(-1)[0]}" cy="${points.at(-1)[1]}" r="3" fill="#2868c8"/>${hits}${labels}</svg>`;
}
function renderMarket() {
  const q = stock(), change = (q.price-q.previous)/q.previous, prices=q.history.map(p=>p.price);
  const history=`<div class="table-scroll"><table class="price-history"><thead><tr><th>交易日</th><th>价格</th><th>涨跌额</th><th>涨跌幅</th></tr></thead><tbody>${q.history.map((p,i)=>{const prev=prices[Math.max(0,i-1)],delta=p.price-prev;return `<tr><td>第 ${p.round} 日</td><td>${money(p.price)}</td><td class="${tone(delta)}">${delta>0?"+":""}${money(delta)}</td><td class="${tone(delta)}">${percent(delta/prev)}</td></tr>`;}).reverse().join("")}</tbody></table></div>`;
  return `${heading("行情中心", `第 ${state.round} / ${state.totalRounds} 日 · ${esc(state.roundTitle)}`)}${roundBanner()}${summary()}
  <div class="terminal-layout">${watchlist()}<div class="chart-column">
    <section class="card quote-detail"><div class="card-head"><div class="stock-heading"><h2>${esc(q.name)}</h2><span class="stock-code">${esc(q.symbol)}</span><span class="sector-tag">${esc(q.sector)}</span></div><div class="quote-actions"><button class="text-button mobile-quote-back" id="back-to-quotes">股票列表</button><button class="text-button mobile-trade-jump" id="jump-to-trade">去交易</button></div></div>
      <div class="price-row"><span data-motion-key="stock-price" class="stock-price ${tone(change)}">${money(q.price)}</span><div class="price-change ${tone(change)}"><span>${q.price-q.previous>0?"+":""}${money(q.price-q.previous)}</span><span>${percent(change)}</span></div><span class="quote-currency">人民币</span></div>
      <dl class="quote-stats"><div><dt>上一交易日</dt><dd>${money(q.previous)}</dd></div><div><dt>开赛价</dt><dd>${money(prices[0])}</dd></div><div><dt>阶段最高</dt><dd>${money(Math.max(...prices))}</dd></div><div><dt>阶段最低</dt><dd>${money(Math.min(...prices))}</dd></div></dl>
      <div class="chart-toolbar"><div class="chart-tabs"><button data-chart="chart" class="${chartMode==="chart"?"active":""}" aria-pressed="${chartMode==="chart"}">价格走势</button><button data-chart="history" class="${chartMode==="history"?"active":""}" aria-pressed="${chartMode==="history"}">历史报价</button></div><span id="chart-readout" class="meta">第 ${state.quoteRound??state.round} 日 · ${money(q.price)} 元</span></div>
      ${chartMode==="chart"?`<div class="chart-wrap">${chart(q)}</div>${q.history.length===1?'<p class="chart-note">首日报价，暂无历史走势</p>':""}`:history}
      <div class="chart-footer"><span>${esc(q.description)}</span></div></section>
      <section class="card news-panel"><details><summary>此前资讯 · ${Math.max(0,state.news.length-1)} 条</summary><div class="news-list">${state.news.slice(1).map(n=>`<details class="archive-day" data-motion-key="archive-${n.round}"><summary><span>第 ${n.round} 日</span><strong>${esc(n.title)}</strong><small>${newsItems(n).length} 条</small></summary><p>${esc(n.text)}</p>${bulletinFeed(n,true)}</details>`).join('')||'<div class="empty">后续资讯将在活动推进时发布。</div>'}</div></details></section>
    </div><aside class="market-aside"><section class="card trade-card ${side==="sell"?"sell-order":"buy-order"}"><h2>买卖委托</h2><div class="side-tabs"><button class="side-tab ${side==="buy"?"active":""}" data-side="buy" aria-pressed="${side==="buy"}">买入</button><button class="side-tab sell ${side==="sell"?"active":""}" data-side="sell" aria-pressed="${side==="sell"}">卖出</button></div><div class="trade-name"><strong>${esc(q.name)}</strong><span class="muted">${esc(q.symbol)}</span></div><div class="order-price"><span>委托价格</span><strong>${money(q.price)}<small> 元</small></strong></div><label class="field" for="quantity">委托数量<div class="quantity-wrap"><input id="quantity" type="number" inputmode="numeric" min="1" max="1000000" step="1" value="${quantity}" autocomplete="off"><span>股</span></div></label><div class="quick-actions"><button data-fraction=".25">${side==="buy"?"买入":"卖出"} 1/4</button><button data-fraction=".5">${side==="buy"?"买入":"卖出"}一半</button><button data-fraction="1">${side==="buy"?"全部买入":"全部卖出"}</button></div><div id="order-estimate"></div><button class="button full" id="order-button">${player?`确认${side==="buy"?"买入":"卖出"}`:"参与码登录"}</button><p class="trade-hint">${state.phase==="open"?"按当日价格即时成交":state.phase==="ended"?"比赛已结束":"当前未开放交易"}</p></section><section class="card trading-rules"><h3>交易规则</h3><p>初始资金 ${money(state.initialCash)} 元<br>手续费 0.1%，最低 0.01 元<br>整数股交易 · 不支持做空</p></section></aside></div>`;
}
function updateEstimate() {
  const q = stock(), amount = Number.isSafeInteger(quantity) && quantity > 0 ? q.price*quantity : 0, fee = amount ? Math.max(1,Math.round(amount/1000)) : 0;
  const estimate = `<div class="detail-row"><span>${side==="buy" ? "可用资金" : "可卖数量"}</span><span>${side==="buy" ? `¥${money(player?.cash || 0)}` : `${position().quantity.toLocaleString()} 股`}</span></div><div class="detail-row"><span>预计手续费</span><span>¥${money(fee)}</span></div><div class="detail-row total"><span>${side==="buy" ? "预计支出" : "预计到账"}</span><span>¥${money(side==="buy"?amount+fee:Math.max(0,amount-fee))}</span></div>`;
  if($("#order-estimate").innerHTML!==estimate)$("#order-estimate").innerHTML=estimate;
  let reason = "";
  if (player) {
    if (!$("#connection").classList.contains("live")) reason="等待重新连接";
    else if(state.timing?.deadline!=null && state.timing.deadline-state.timing.serverNow-(performance.now()-timingReceived)<=0) reason="正在更新下一阶段";
    else if (state.phase !== "open") reason = state.phase === "ended" ? "比赛已结束" : state.phase==="briefing"?"阅读资讯后开放交易":"等待开放交易";
    else if (!amount || quantity>1000000) reason = "请输入有效数量";
    else if (side === "buy" && amount+fee>player.cash) reason = "可用资金不足";
    else if (side === "sell" && quantity>position().quantity) reason = "可卖数量不足";
  }
  $("#order-button").disabled = !!reason;
  $("#order-button").textContent = reason || (player ? `确认${side==="buy"?"买入":"卖出"}` : "参与码登录");
}
function portfolio() {
  if (!player) return `${heading("资金持仓", "查看账户资产、持仓与成交记录")}<div class="card empty"><h2>请先登录交易账户</h2><p>使用主持人发放的参与码，即可领取模拟资金。</p><button class="button" data-action="join">参与比赛</button></div>`;
  return `${heading("资金持仓", "持仓盈亏按当前已发布价格计算")}${summary()}<section class="card"><h2 class="table-title">当前持仓</h2>${player.positions.length ? `<div class="table-scroll"><table class="holdings-table"><thead><tr><th>股票</th><th>持有数量</th><th>持仓均价</th><th>最新价格</th><th>持仓市值</th><th>浮动盈亏</th><th></th></tr></thead><tbody>${player.positions.map(p => { const q=state.stocks.find(s=>s.symbol===p.symbol),value=p.quantity*q.price,gain=value-p.cost; return `<tr data-motion-key="position-${esc(p.symbol)}"><th scope="row" class="table-name">${esc(q.name)}<small>${esc(q.symbol)}</small></th><td data-label="持有数量">${p.quantity.toLocaleString()} 股</td><td data-label="持仓均价">${money(p.cost/p.quantity)}</td><td data-label="最新价格">${money(q.price)}</td><td data-label="持仓市值">${money(value)}</td><td data-label="浮动盈亏" class="${tone(gain)}">${gain>0?"+":""}${money(gain)}</td><td class="position-action"><button class="text-button" data-sell="${esc(q.symbol)}" aria-label="交易${esc(q.name)}">交易</button></td></tr>`; }).join("")}</tbody></table></div>` : '<div class="empty">尚未持有股票。先到行情页了解公司，再决定是否买入。</div>'}</section>${review()}<div class="section-heading"><h2>成交记录</h2><span class="meta">仅你和主持人可见 · 最近 200 笔</span></div><section class="card">${player.trades.length ? `<div class="table-scroll"><table class="trades-table"><thead><tr><th>时间 / 交易日</th><th>股票</th><th>方向</th><th>数量</th><th>成交价</th><th>手续费</th></tr></thead><tbody>${player.trades.map(t=>`<tr><td>${new Date(t.created).toLocaleTimeString("zh-CN",{hour12:false})}<span class="badge">R${t.round_index+1}</span></td><td class="trade-stock">${esc(state.stocks.find(s=>s.symbol===t.symbol)?.name || t.symbol)}</td><td class="trade-direction ${t.side==="buy"?"up":"down"}">${t.side==="buy"?"买入":"卖出"}</td><td data-label="数量">${t.quantity.toLocaleString()} 股</td><td data-label="成交价">${money(t.price)}</td><td data-label="手续费">${money(t.fee)}</td></tr>`).join("")}</tbody></table></div>` : '<div class="empty">暂无成交记录</div>'}</section>`;
}
function rankingTable(limit) {
  const list = state.ranking.slice(0,limit || 200);
  return list.length ? `<div class="card table-scroll"><table class="ranking-table"><thead><tr><th>名次</th><th>参与者</th><th>总资产</th><th>累计收益率</th></tr></thead><tbody>${list.map(p=>`<tr data-motion-key="rank-${esc(p.id)}" class="${view()!=="screen" && player?.id===p.id?"me-row":""}"><td><span class="rank-number ${p.rank<=3?"winner":""}">${p.rank}</span></td><td class="table-name">${esc(p.nickname)}${view()!=="screen" && player?.id===p.id?'<span class="badge">我</span>':""}</td><td>¥${money(p.assets)}</td><td class="rank-return ${tone(p.returnRate)}">${percent(p.returnRate)}</td></tr>`).join("")}</tbody></table></div>` : '<div class="card empty">暂无参赛账户</div>';
}
function ranking() {
  const me=state.ranking.find(p=>p.id===player?.id);
  return `${heading(state.phase==='ended'?'最终排名':'比赛排名',`${state.ranking.length} 人参赛 · 总资产相同并列`)}<div class="competition-note">${state.phase==='ended'?'本场已收盘，未卖出的持仓按最终价格计入资产。':'排名随行情和交易更新。留意风险，也给自己的判断一点耐心。'}${me?`<strong>你排在第 ${me.rank} 名 · ${percent(me.returnRate)}</strong>`:''}</div><div class="podium">${(state.ranking.filter(p=>p.rank<=3).length<=3?state.ranking.filter(p=>p.rank<=3):[]).map(p=>`<article><span class="podium-place">第 ${p.rank} 名</span><h2>${esc(p.nickname)}</h2><strong class="${tone(p.returnRate)}">${percent(p.returnRate)}</strong><small>总资产 ¥${money(p.assets)}</small></article>`).join('')}</div>${rankingTable()}${state.phase==='ended'?'<a class="button secondary review-link" href="#portfolio">回看我的交易与决策</a>':''}`;
}
function durationLabel(seconds) {
  if(seconds<60)return `${seconds} 秒`;
  return `${Math.round(seconds/60*10)/10} 分钟`;
}
function roundClock() {
  return `<div class="round-clock"><span data-clock-label>当前阶段</span><strong data-clock>—</strong></div>`;
}
function newsItems(n) {
  return n.bulletins?.length?n.bulletins:[{type:'资讯',title:n.title,text:n.text,symbols:[]}];
}
function bulletinFeed(n,interactive=false,companies=state.stocks,expanded=false) {
  return `<div class="bulletin-list">${newsItems(n).map((item,i)=>`<details class="bulletin" data-motion-key="bulletin-${n.round}-${i}" ${expanded||i===0?'open':''}><summary><span class="news-type ${item.type==='待核实消息'?'unconfirmed':''}">${esc(item.type)}</span><span class="bulletin-title">${esc(item.title)}</span></summary><div class="bulletin-body"><p>${esc(item.text)}</p>${item.symbols?.length?`<div class="news-stocks">${item.symbols.map(symbol=>{const q=companies.find(q=>q.symbol===symbol);return q?(interactive?`<button type="button" class="news-stock" data-news-stock="${esc(symbol)}" aria-label="查看${esc(q.name)}行情">${esc(q.name)} <span aria-hidden="true">↗</span></button>`:`<span class="news-stock-label">${esc(q.name)}</span>`):'';}).join('')}</div>`:''}</div></details>`).join('')}</div>`;
}
function sourceLinks(r) {
  const refs=(r.references||[]).filter(ref=>{try{const u=new URL(ref.url);return u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}});
  return refs.length?`<details class="source-notes"><summary>现实案例参考 · ${refs.length} 个来源</summary><p>用于理解改编依据；游戏时序、经营情节和报价以剧本为准。</p>${refs.map(ref=>`<a href="${esc(ref.url)}" target="_blank" rel="noopener noreferrer">${esc(ref.title)} ↗</a>`).join('')}</details>`:'';
}
function bulletinEditor(r,s) {
  const items=r.bulletins||[],refs=r.references||[];
  const types=['公司公告','财报','宏观政策','地缘动态','行业动态','经营更新','市场观察','待核实消息'];
  return `<section class="bulletin-editor"><div class="section-heading"><h3>当日分类消息</h3><span class="meta">${items.length} / 5 条</span></div><p class="editor-hint">概览用于概括主题；消息逐条呈现事实。首条默认展开，关联公司可直接查看行情。</p>${items.map((item,i)=>`<details class="bulletin-edit-card" data-motion-key="edit-bulletin-${editorRound}-${i}" ${i===0?'open':''}><summary><span class="news-type">${esc(item.type)}</span><span class="bulletin-editor-title">${esc(item.title)||'新消息'}</span></summary><div class="bulletin-edit-fields"><div class="bulletin-edit-heading"><label class="field">消息分类<select data-bulletin="${i}" data-key="type">${[...new Set([...types,item.type])].map(type=>`<option ${type===item.type?'selected':''}>${esc(type)}</option>`).join('')}</select></label><button type="button" class="text-button danger-text" data-remove-bulletin="${i}">移除消息</button></div><label class="field">消息标题<input data-bulletin="${i}" data-key="title" value="${esc(item.title)}" maxlength="50" required></label><label class="field">消息正文<textarea data-bulletin="${i}" data-key="text" rows="3" maxlength="280" required>${esc(item.text)}</textarea></label><details class="related-editor"><summary>关联公司 · ${(item.symbols||[]).length} 家</summary><div class="company-choices">${s.stocks.map(q=>`<label><input type="checkbox" data-bulletin-symbol="${i}" value="${esc(q.symbol)}" ${(item.symbols||[]).includes(q.symbol)?'checked':''}>${esc(q.name)}</label>`).join('')}</div></details></div></details>`).join('')}<button type="button" class="button ghost small" id="add-bulletin" ${items.length>=5?'disabled':''}>＋ 添加消息</button>${!items.length?'<p class="editor-hint">当前使用兼容模式，直接展示上方概览新闻。</p>':''}</section><details class="reference-editor"><summary>现实来源 · 仅主持人可见（${refs.length}）</summary><p class="editor-hint">填写原始公告、财报或可靠报道链接；教学备注解释改编与因果，不向参与者公开。</p>${refs.map((ref,i)=>`<div class="reference-fields"><label class="field">来源标题<input data-reference="${i}" data-key="title" value="${esc(ref.title)}" maxlength="120" required></label><label class="field">HTTPS 链接<input data-reference="${i}" data-key="url" type="url" value="${esc(ref.url)}" maxlength="500" required></label><button type="button" class="text-button danger-text" data-remove-reference="${i}">移除来源</button></div>`).join('')}<button type="button" class="button ghost small" id="add-reference" ${refs.length>=4?'disabled':''}>＋ 添加来源</button></details>`;
}
function roundBanner() {
  const latest=state.news[0];
  const message=state.phase==='waiting'?'先了解公司与规则，等待老师开赛。':state.phase==='briefing'?state.quoteRound<state.round?'新消息已发布。当前显示上一交易日报价，阅读结束后统一更新价格并开放交易。':'资讯与新报价已发布，阅读结束后开放交易。':state.phase==='paused'?'交易暂时停止，等待主持人恢复。':state.phase==='ended'?'比赛已收盘，持仓按最终报价计入成绩。':'结合新闻判断，按自己的计划进行交易。';
  const count=newsItems(latest).length;
  return `<section class="round-banner ${state.phase} ${state.timing?.deadline==null?'untimed':''}" aria-label="比赛进度"><div data-motion-key="round-news" class="round-news"><span class="eyebrow">${state.phase==='ended'?'本场已结束':`模拟第 ${state.round} / ${state.totalRounds} 日`} · ${state.timing?.automatic?(state.timing.held?'赛程已停住':'自动赛程'):'逐日推进'}</span><h2>${esc(latest.title)}</h2><p>${esc(latest.text)}</p><small>${message}</small></div>${roundClock()}<div class="round-progress" aria-label="交易日进度">${Array.from({length:state.totalRounds},(_,i)=>`<span class="${i<state.round-1?'past':i===state.round-1?'current':'future'}"></span>`).join('')}</div></section><section class="card daily-news"><div class="panel-heading"><div><h2>今日简报 <span class="brief-count">${count} 条</span></h2><p class="meta">先读信息，再看价格与风险</p></div><button type="button" class="text-button mobile-quote-back" id="jump-to-quotes">查看行情 ↓</button></div>${bulletinFeed(latest,true,state.stocks,matchMedia("(min-width:1101px)").matches)}${state.notice?`<p class="scenario-notice">${esc(state.notice)}</p>`:''}</section>`;
}
function updateClock() {
  if(!state||document.visibilityState!=="visible")return;
  const t=state.timing,ms=t?.deadline==null?t?.remainingMs:Math.max(0,t.deadline-t.serverNow-(performance.now()-timingReceived));
  const seconds=Math.max(0,Math.ceil((ms||0)/1000));
  const label=state.phase==='waiting'?'等待老师开赛':state.phase==='ended'?'最终成绩已结算':state.phase==='paused'?'等待恢复交易':state.phase==='briefing'?'距离开放交易':t?.held?'停留当日 · 可继续交易':t?.automatic?'当日交易剩余':'等待发布下一交易日';
  const text=ms==null||t?.held&&state.phase==='open'?'—':`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
  document.querySelectorAll('[data-clock-label]').forEach(el=>{if(el.textContent!==label)el.textContent=label;});
  document.querySelectorAll('[data-clock]').forEach(el=>{if(el.textContent!==text)el.textContent=text;el.classList.toggle('time-low',seconds<=15&&ms!=null&&state.phase!=='paused');});
  if(t?.deadline!=null&&ms<=0&&deadlineRequested!==t.deadline){deadlineRequested=t.deadline;if($('#order-estimate'))updateEstimate();poll();}
}
function draft() {
  if(!scenarioDraft){scenarioDraft=structuredClone(host.scenario);draftVersion=host.version;}
  return scenarioDraft;
}
function markDraft() {
  draftDirty=true;
  document.querySelectorAll('[data-draft-status]').forEach(el=>{el.textContent='有未保存修改';});
}
function adminTabs() {
  return `<nav class="host-tabs" aria-label="管理功能">${[['run','运行台'],['scenario','活动剧本'],['people','参与者与成绩']].map(([key,label])=>`<button data-host-tab="${key}" class="${hostTab===key?'active':''}" aria-pressed="${hostTab===key}">${label}</button>`).join('')}</nav>`;
}
function hostRun() {
  const current=host.scenario.rounds[state.round-1],next=host.scenario.rounds[state.round];
  const automatic=state.timing.automatic;
  return `<div class="host-grid"><section class="card host-card"><div class="panel-title"><div><span class="eyebrow">${automatic?'自动赛程':'逐日推进'}</span><h2>赛程与交易</h2></div>${roundClock()}</div><h3 class="current-event" data-motion-key="host-current-event">${esc(current.title)}</h3><p class="subtitle">${esc(current.news)}</p>${bulletinFeed({...current,round:state.round})}${sourceLinks(current)}${current.notes?`<div class="teacher-note"><strong>当日教学提示</strong><p>${esc(current.notes)}</p></div>`:''}
  <p class="host-explanation">${state.phase==='waiting'?'先检查剧本并发放参与码，准备好后开始比赛。':state.phase==='briefing'?'参与者正在阅读新消息，阅读结束后统一开放交易。':automatic?(state.timing.held?'自动推进已关闭，交易照常进行；你可以随时发布下一交易日。':'按计划计时推进，也可以提前发布下一交易日或停止自动推进。'):'当前交易日不会自行结束。可以随时讨论，准备好后再发布下一交易日；交易照常进行。'}</p>
  <div class="control-buttons">${state.phase==='waiting'?`<button class="button" data-control="start" ${draftDirty?'disabled':''}>开始比赛</button><button class="button ghost" data-host-tab="scenario">检查活动剧本</button>`:state.phase==='open'?`<button class="button" data-control="${state.round<state.totalRounds?'next':'end'}">${state.round<state.totalRounds?'发布下一交易日':'结束比赛并结算'}</button>`:state.phase==='briefing'?'<button class="button secondary" data-control="advance">立即更新报价并开盘</button>':state.phase==='paused'?'<button class="button" data-control="resume">恢复交易</button>':''}<button class="button ghost" data-preview>本机预演</button></div>
  ${automatic&&state.phase==='open'?`<div class="host-tools"><button class="text-button" data-control="${state.timing.held?'continue':'hold'}">${state.timing.held?'恢复自动推进':'停止自动推进'}</button><button class="text-button" data-control="extend">当日延长 1 分钟</button></div>`:''}
  ${draftDirty?'<div class="host-notice">有未保存的剧本，请先保存或恢复云端版本。</div>':''}${state.phase==='ended'?'<div class="host-notice">本场已结算，可以导出成绩并回看交易。</div>':''}
  <details class="timeline-details"><summary>完整赛程 · 仅主持人可见</summary><div class="timeline">${host.scenario.rounds.map((r,i)=>`<div class="timeline-item ${i+1===state.round?'current':''}"><span>第 ${i+1} 日 · ${esc(r.title)}</span><small>${i+1<state.round?'已发布':i+1===state.round?'当前交易日':'未发布'}</small></div>`).join('')}</div></details><div class="host-tools"><a class="button ghost small" href="#screen">打开现场大屏</a><button class="button ghost small" id="host-logout">退出主持人</button></div></section>
  <section class="card host-card"><h2>现场概览</h2><div class="host-stats"><div><strong data-motion-key="joined">${host.players.filter(p=>p.joined).length}</strong><span>已入场</span></div><div><strong data-motion-key="invited">${host.players.length}</strong><span>已发放名额</span></div></div>${next?`<div class="next-event"><span class="eyebrow">下一条事件 · 主持人预览</span><h3>${esc(next.title)}</h3><p>${esc(next.news)}</p></div>`:'<div class="next-event"><h3>最后一日</h3><p>准备好后结束比赛，按当前报价结算。</p></div>'}<button class="button secondary" data-host-tab="people">管理参与者与导出</button><div class="section-heading"><h2>最近操作</h2></div>${auditList()}</section></div>`;
}

function auditList() {
  const labels={start:'开始比赛',pause:'停止交易',resume:'恢复交易',hold:'停止自动推进',continue:'恢复自动推进',next:'发布下一交易日',end:'结束比赛',scenario:'保存活动剧本',create_participants:'生成参与名额',auto_stage:'自动推进阶段',advance:'提前推进',extend:'延长当前阶段'};
  return `<ul class="audit-list">${host.audit.slice(0,8).map(a=>`<li><span>${esc(labels[a.action]||a.action)}</span><time>${new Date(a.created).toLocaleTimeString('zh-CN',{hour12:false})}</time></li>`).join('')||'<li>尚无操作记录</li>'}</ul>`;
}
function hostPeople() {
  return `<div class="host-grid"><section class="card host-card"><h2>发放参与码</h2><p class="subtitle">一人一码，可换设备恢复账户。生成后立即下载保存，再私下发给参与者。</p><form id="create-codes" class="form-stack"><label class="field" for="code-count">本批生成数量<input id="code-count" type="number" min="1" max="100" value="20" required inputmode="numeric"></label><button class="button" ${state.phase==='ended'?'disabled':''}>生成参与码</button></form>${newCodes.length?`<div class="code-result">${newCodes.map((c,i)=>`<code>${i+1}. ${esc(c.code.match(/.{1,4}/g).join('-'))}</code>`).join('')}</div><button class="button secondary" id="download-codes">下载本批参与码 CSV</button><p class="subtitle">离开或刷新前请保存。旧参与码不在后台重复展示。</p>`:''}</section><section class="card host-card"><h2>成绩与记录</h2><p class="subtitle">最终成绩按收盘时总资产排名；相同资产并列。不强制卖出持仓。</p><div class="host-tools"><a class="button secondary" href="/stock/api/admin/export">导出排行榜</a><a class="button ghost" href="/stock/api/admin/export?kind=trades">导出成交记录</a></div><div class="section-heading"><h2>入场情况</h2><span class="meta">${host.players.filter(p=>p.joined).length} / ${host.players.length}</span></div><div class="participant-list">${host.players.map(p=>`<div><span>${esc(p.nickname)}</span><small>${p.joined?'已入场':'等待入场'}</small></div>`).join('')||'<p class="subtitle">先生成参与码，再邀请同学入场。</p>'}</div></section></div>`;
}
function scenarioEditor() {
  const s=draft(),locked=state.phase!=='waiting';
  editorRound=Math.min(editorRound,s.rounds.length-1);
  const r=s.rounds[editorRound];
  return `<section class="card scenario-card"><div class="editor-heading"><div><h2>活动剧本</h2><p class="subtitle">选择逐日推进或自动赛程；编辑每日简报、关联公司、计划价格与小幅不确定性。未来行情仅主持人可见。</p></div><div class="host-tools"><button class="button ghost small" id="load-template" ${locked?'disabled':''}>载入 12 股 / 20 日示例</button><button class="button ghost small" data-preview>本机预演</button></div></div>${locked?'<div class="host-notice">比赛已开始，剧本保持锁定。仍可查看、下载和预演。</div>':''}<form id="scenario-form"><fieldset class="editor-fieldset"><div class="scenario-settings"><label class="field">活动名称<input data-config="name" value="${esc(s.name)}" maxlength="60" required></label><label class="field">运行方式<select data-config="mode"><option value="manual" ${s.mode==='manual'?'selected':''}>逐日推进 · 推荐</option><option value="auto" ${s.mode==='auto'?'selected':''}>按时间自动推进</option></select></label><label class="field">价格不确定性（±%）<input data-config="uncertaintyBps" type="number" min="0" max="5" step="0.1" value="${(s.uncertaintyBps||0)/100}"><small>开赛时生成一份共享报价；0 表示固定剧本。</small></label></div><div class="event-editor"><div class="event-sidebar"><div class="event-list" role="group" aria-label="交易日列表">${s.rounds.map((item,i)=>`<button type="button" data-event="${i}" class="${i===editorRound?'selected':''}"><span class="event-index">${i+1}</span><span>${esc(item.title)}<small>${durationLabel(item.durationSeconds)}${item.pauseAfter?' · 讲解':''}</small></span></button>`).join('')}</div><button type="button" class="button ghost full small" id="add-event" ${s.rounds.length>=20?'disabled':''}>＋ 添加交易日</button></div><div class="event-fields"><div class="event-heading"><span class="eyebrow">第 ${editorRound+1} 日${editorRound===0?' · 开盘设置':''}</span><button type="button" class="text-button danger-text" id="remove-event" ${s.rounds.length<=2?'disabled':''}>移除此交易日</button></div><label class="field">事件标题<input data-round="title" value="${esc(r.title)}" maxlength="40" required></label><label class="field">交易日概览<textarea data-round="news" rows="3" maxlength="600">${esc(r.news)}</textarea></label>${bulletinEditor(r,s)}<div class="timing-fields"><label class="field">交易时间（分钟）<input data-round="durationSeconds" type="number" value="${r.durationSeconds/60}" min="0.25" max="120" step="any" required></label><label class="field">阅读时间（秒）<input data-round="briefingSeconds" type="number" value="${r.briefingSeconds}" min="0" max="120" step="1" required ${editorRound===0?'disabled':''}></label></div><label class="field">消息发布顺序<select data-round="newsTiming"><option value="before" ${r.newsTiming==='before'?'selected':''}>新闻先行，阅读后更新报价</option><option value="together" ${r.newsTiming==='together'?'selected':''}>新闻与报价同步发布</option></select></label><div class="section-heading"><h3>${editorRound?'设置相对上一交易日的涨跌':'设置开盘价格'}</h3></div><p class="editor-hint">${editorRound?'输入涨跌百分比，自动预览新价格。调整当日不会改变其他交易日已设定的价格。':'以人民币元填写。初始资金为每人 100,000 元。'}</p><div class="price-editor">${s.stocks.map((q,i)=>{const previous=editorRound?s.rounds[editorRound-1].prices[i]:r.prices[i];return `<label class="price-edit-row"><span>${esc(q.name)}<small>${esc(q.symbol)}</small></span><span class="price-input"><input data-price="${i}" type="number" step="any" ${editorRound?'min="-99" max="1000"':'min="0.01" max="100000"'} value="${editorRound?Number(((r.prices[i]/previous-1)*100).toFixed(2)):r.prices[i]/100}" required><small>${editorRound?'%':'元'}</small></span><strong data-price-preview="${i}">¥${money(r.prices[i])}</strong></label>`;}).join('')}</div><label class="field teacher-field">教学备注 · 仅主持人可见<textarea data-round="notes" rows="2" maxlength="600" placeholder="例如：讨论分散持仓，以及盈利与风险之间的关系。">${esc(r.notes)}</textarea></label></div></div><details class="stock-editor"><summary>股票资料</summary><div class="stock-form-grid">${s.stocks.map((q,i)=>`<div><span class="eyebrow">${esc(q.symbol)}</span><label class="field">公司名称<input data-company="${i}" data-key="name" value="${esc(q.name)}" maxlength="20" required></label><label class="field">所属行业<input data-company="${i}" data-key="sector" value="${esc(q.sector)}" maxlength="20"></label><label class="field">公司介绍<textarea data-company="${i}" data-key="description" maxlength="200" rows="2">${esc(q.description)}</textarea></label></div>`).join('')}</div></details></fieldset><div class="editor-save"><p data-draft-status>${draftDirty?'有未保存修改':'与云端版本一致'}</p><div><button type="button" class="button ghost" id="reset-draft">恢复云端版本</button><button type="submit" class="button" ${locked?'disabled':''}>保存活动剧本</button></div></div><p class="form-error" id="scenario-error" role="alert"></p></form><details class="advanced-editor"><summary>导入导出与高级 JSON 编辑</summary><div class="host-tools"><button class="button ghost small" id="download-scenario">下载剧本 JSON</button><label class="button ghost small" for="import-scenario">导入剧本<input id="import-scenario" type="file" accept="application/json,.json" hidden ${locked?'disabled':''}></label></div><label class="field">JSON 内容<textarea id="scenario-editor" class="scenario-editor" spellcheck="false" ${locked?'readonly':''}>${esc(jsonDraft??JSON.stringify(s,null,2))}</textarea></label><button class="button secondary small" id="apply-json" ${locked?'disabled':''}>应用到编辑器</button><p class="form-error" id="json-error" role="alert"></p></details></section>`;
}
function hostView() {
  if(!host)return `<section class="card host-login"><div class="host-icon">${icon('settings')}</div><h1>主持人控制台</h1><p class="subtitle">提前编排每日简报与行情，现场逐日推进；准备好后再进入下一交易日。</p><form id="host-login" class="form-stack"><label class="field" for="host-password">主持人密码<input id="host-password" type="password" required autocomplete="current-password" maxlength="200"></label><p class="form-error" id="host-error" role="alert"></p><button class="button full">验证并进入</button></form></section>`;
  return `${heading('比赛管理',`${host.players.filter(p=>p.joined).length} 人已入场 · ${state.totalRounds} 日行情`)}${adminTabs()}${hostTab==='scenario'?scenarioEditor():hostTab==='people'?hostPeople():hostRun()}`;
}
function previewDialog() {
  if(jsonDraft!=null){toast('请先将 JSON 修改应用到编辑器，再进行预演。');return;}
  const s=structuredClone(draftDirty?draft():host.scenario);
  let index=0,playing=false;
  function paint(){
    const r=s.rounds[index];
    openDialog(`${dialogHead('剧本预演')}<p class="dialog-description">预演展示计划价格；开启不确定性后，正式报价可能有小幅差异。本机预演不改变正式比赛。${draftDirty?'当前预演的是未保存草稿。':''}</p><div class="preview-event"><span class="eyebrow">第 ${index+1} / ${s.rounds.length} 日 · ${durationLabel(r.durationSeconds)}</span><h3>${esc(r.title)}</h3><p>${esc(r.news)}</p></div>${bulletinFeed({...r,round:index+1},false,s.stocks)}${sourceLinks(r)}<div class="preview-prices">${s.stocks.map((q,i)=>{const prev=s.rounds[Math.max(0,index-1)].prices[i],change=(r.prices[i]-prev)/prev;return `<div><span>${esc(q.name)}</span><strong>¥${money(r.prices[i])}</strong><small class="${tone(change)}">${percent(change)}</small></div>`;}).join('')}</div>${r.notes?`<div class="teacher-note"><strong>教学提示</strong><p>${esc(r.notes)}</p></div>`:''}<div class="preview-status">${s.mode==='manual'?'准备好后由主持人发布下一交易日。':'按设定时间推进，也可随时停止自动推进。'}</div><div class="modal-actions"><button class="button ghost" id="preview-prev" ${index===0?'disabled':''}>上一交易日</button><button class="button secondary" id="preview-play">${playing?'暂停预演':'自动预演'}</button><button class="button" id="preview-next" ${index===s.rounds.length-1?'disabled':''}>下一交易日</button></div>`,true);
    $('#preview-prev').onclick=()=>{index--;paint();};
    $('#preview-next').onclick=()=>{index++;paint();};
    $('#preview-play').onclick=()=>{playing=!playing;paint();};
    clearTimeout(previewTimer);
    if(playing)previewTimer=setTimeout(()=>{if(index<s.rounds.length-1){index++;if(index===s.rounds.length-1)playing=false;paint();}else{playing=false;paint();}},2500);
  }
  paint();
}
function review() {
  if(state.phase!=='ended')return '';
  return `<section class="card review-panel"><div class="panel-heading"><h2>回看本场决策</h2><span class="meta">结合资讯与成交记录复盘</span></div><div class="review-list">${[...state.news].reverse().map(n=>{const trades=player?.trades.filter(t=>t.round_index+1===n.round)||[];return `<article><span class="eyebrow">第 ${n.round} 日</span><h3>${esc(n.title)}</h3><p>${esc(n.text)}</p>${bulletinFeed(n)}<div class="review-trades">${trades.map(t=>`<span class="${t.side==='buy'?'up':'down'}">${t.side==='buy'?'买入':'卖出'} ${esc(state.stocks.find(s=>s.symbol===t.symbol)?.name||t.symbol)} ${t.quantity} 股 · ¥${money(t.price)}</span>`).join('')||'<span>所列成交记录中，当日没有交易。</span>'}</div></article>`;}).join('')}</div></section>`;
}

function screen() {
  return `<div class="screen-header"><div><div class="screen-label">模拟交易比赛</div><h1>${esc(state.name)}</h1></div><div class="screen-round">第 ${state.round} / ${state.totalRounds} 日<br>${phaseLabel()}${roundClock()}</div></div><div class="screen-ticker">${state.stocks.map(s=>`<div class="ticker-card">${esc(s.name)}<strong>${money(s.price)}</strong><span class="change ${tone(s.price-s.previous)}">${percent((s.price-s.previous)/s.previous)}</span></div>`).join("")}</div><section class="screen-brief"><div class="section-heading"><h2>今日简报</h2><span>${newsItems(state.news[0]).length} 条消息</span></div>${bulletinFeed(state.news[0],false,state.stocks,true)}</section>${rankingTable(10)}<div class="section-heading"><span class="screen-exit">${state.ranking.length} 人参赛 · ${state.phase==="ended"?"最终排名":"实时排名"}</span><a href="#admin" class="screen-exit">返回控制台</a></div>`;
}
function render(force = false) {
  if (!state) return;
  const currentView = view();
  // Keep drafts stable during ordinary polling. A market phase change must still
  // refresh prices and disable trading immediately; restore the active input.
  const editing=currentView===lastView && main.contains(document.activeElement) && ['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName);
  const critical=currentView!=='admin' && renderedVersion!==state.version;
  const focusId=editing&&critical?document.activeElement.id:null;
  // Keyed updates preserve active fields and scroll positions.
  const changed = currentView !== lastView;
  lastView = currentView;
  document.body.classList.toggle("screen-mode",currentView==="screen");
  document.querySelectorAll("[data-nav]").forEach(el=>{el.classList.toggle("active",el.dataset.nav===currentView);if(el.dataset.nav===currentView)el.setAttribute("aria-current","page");else el.removeAttribute("aria-current");});
  $("#contest-name").textContent = state.name;
  $("#account-button").textContent = player ? player.nickname : "参与码登录";
  const scene=currentView+'/'+(currentView==='admin'?hostTab+'/'+(hostTab==='scenario'?editorRound:''):currentView==='market'?selected+'/'+side+'/'+chartMode:'');
  const panel=changed?null:currentView==='admin'?(renderedScene.startsWith('admin/'+hostTab+'/')?'.event-fields':'.host-grid,.scenario-card'):'.quote-detail';
  StockUI.update(main,({market:renderMarket,portfolio,ranking,admin:hostView,screen})[currentView](),{enter:scene!==renderedScene,panel});
  if(currentView==='market'&&(renderedQuoteRound!==state.quoteRound||scene!==renderedScene)){
    const line=main.querySelector('.chart path[stroke]');
    if(line){const length=line.getTotalLength();StockUI.animate(line,[{strokeDasharray:String(length),strokeDashoffset:length},{strokeDasharray:String(length),strokeDashoffset:0}],380);}
  }
  renderedScene=scene;renderedQuoteRound=state.quoteRound;
  document.body.classList.toggle("admin-mode",currentView==="admin");
  if (currentView==="market") updateEstimate();
  renderedVersion=state.version;
  bindView();
  if(focusId)document.getElementById(focusId)?.focus({preventScroll:true});
  updateClock();
}
async function refresh(force = false) {
  if (refreshPromise) { refreshAgain=true; return refreshPromise; }
  refreshPromise = (async()=>{
    try {
      const [next,me] = await Promise.all([api("state"),api("me")]);
      state=next;timingReceived=performance.now();player=me;lastFullSync=Date.now();connection("已同步",true); selected=state.stocks.some(q=>q.symbol===selected)?selected:state.stocks[0].symbol;
      if (view()==="admin") { try {host=await api("admin/state");} catch(e) {if(e.status===401){host=null;scenarioDraft=null;draftDirty=false;jsonDraft=null;}else throw e;} }
      if(!draftDirty){scenarioDraft=null;jsonDraft=null;}
      render(force);
    } catch(e) {
      connection("同步失败");
      if (!state) main.innerHTML=`<section class="card error-panel"><h1>暂时未能连接交易大厅</h1><p>${esc(e.message)}</p><button class="button" id="retry-load">重新连接</button></section>`;
      else toast(e.message || "网络暂时不可用，正在尝试重连。");
      on("#retry-load","click",()=>refresh(true));
    } finally {refreshPromise=null;if(refreshAgain){refreshAgain=false;scheduleRefresh();}}
  })();
  return refreshPromise;
}
function scheduleRefresh() {clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>refresh(),180);}
function connection(text,live=false){$("#connection").textContent=text;$("#connection").classList.toggle("live",live);if($("#order-estimate"))updateEstimate();}
async function poll() {
  if(pollBusy)return;
  pollBusy=true;
  try {
    if(document.visibilityState==="visible"){
      const latest=await api("status");
      if(!state||latest.revision!==state.revision||Date.now()-lastFullSync>60000)await refresh();
      else connection("已同步",true);
    }
  }catch{connection("正在重连");}
  finally{pollBusy=false;clearTimeout(pollTimer);pollTimer=setTimeout(poll,5000);}
}
function resumeSync(){clearTimeout(pollTimer);refresh(true);pollTimer=setTimeout(poll,5000);}
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")resumeSync();});
window.addEventListener("online",resumeSync);
window.addEventListener("hashchange",async()=>{if(view()==="admin")await refresh(true);else render(true);if(tradeScrollRequested && view()==="market"){tradeScrollRequested=false;scrollToPanel(".trade-card");}else window.scrollTo({top:0});});

function openDialog(html,wide=false) { dialog.classList.toggle("wide-dialog",wide); $("#dialog-content").innerHTML=html; if(!dialog.open){dialog.showModal();StockUI.animate(dialog,[{opacity:0,transform:"translateY(12px) scale(.985)"},{opacity:1,transform:"translateY(0) scale(1)"}],220);} on("#close-dialog","click",closeDialog); }
function closeDialog() { if(orderInFlight || uncertainOrder)return; clearTimeout(previewTimer); dialog.close();pendingOrder=null; }
dialog.addEventListener("cancel",e=>{if(orderInFlight || uncertainOrder)e.preventDefault();else {pendingOrder=null;clearTimeout(previewTimer);}});
dialog.addEventListener("close",()=>{clearTimeout(previewTimer);});
function dialogHead(title){return `<div class="dialog-heading"><h2>${title}</h2><button class="close-button" id="close-dialog" aria-label="关闭">${icon("close")}</button></div>`;}
function joinDialog() {
  if(uncertainOrder){orderDialog();return;}
  if(player){
    openDialog(`${dialogHead("我的参赛账户")}<p class="dialog-description">账户：${esc(player.nickname)}。可在其他设备上使用同一参与码登录。</p><button class="button ghost full" id="player-logout">退出当前账户</button>`);
    $("#player-logout").onclick=async()=>{try{await api("logout",{});dialog.close();await refresh(true);toast("已退出账户");}catch(e){toast(e.message);}};
    return;
  }
  openDialog(`${dialogHead("登录交易账户")}<p class="dialog-description">使用主办方发放的参与码登录。初始资金为 ¥${money(state.initialCash)} 模拟资金。</p><form id="join-form" class="form-stack"><label class="field" for="entry-code">参与码<input id="entry-code" placeholder="XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="20" required></label><label class="field" for="nickname">你的昵称<input id="nickname" placeholder="为排行榜取一个名字（可选）" maxlength="20" autocomplete="nickname"></label><p class="form-error" id="join-error" role="alert"></p><button class="button full">登录</button></form>`);
  $("#join-form").onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector("button");button.disabled=true;try{await api("join",{code:$("#entry-code").value,nickname:$("#nickname").value});dialog.close();await refresh(true);toast("登录成功");}catch(err){$("#join-error").textContent=err.message;}finally{button.disabled=false;}};
}
$("#account-button").onclick=joinDialog;
function orderDialog() {
  if(!player){joinDialog();return;}
  if(!pendingOrder){
    if(!Number.isSafeInteger(quantity)||quantity<1||quantity>1000000){toast("请输入 1–1,000,000 之间的整数股数。");return;}
    const q=stock(); pendingOrder={symbol:q.symbol,side,quantity,version:state.version,requestId:crypto.randomUUID(),price:q.price,name:q.name};
  }
  const o=pendingOrder,amount=o.quantity*o.price,fee=Math.max(1,Math.round(amount/1000));
  openDialog(`${dialogHead("确认交易")}<p class="dialog-description">请确认股票、数量与成交金额。</p><div class="detail-row"><span>交易股票</span><strong>${esc(o.name)}</strong></div><div class="detail-row"><span>交易方向</span><span>${o.side==="buy"?"买入":"卖出"}</span></div><div class="detail-row"><span>数量 / 单价</span><span>${o.quantity.toLocaleString()} 股 / ¥${money(o.price)}</span></div><div class="detail-row"><span>手续费</span><span>¥${money(fee)}</span></div><div class="detail-row total"><span>${o.side==="buy"?"合计支出":"合计到账"}</span><strong>¥${money(o.side==="buy"?amount+fee:amount-fee)}</strong></div><p class="form-error" id="trade-error" role="alert">${uncertainOrder?"网络中断，成交状态待确认。请用下方按钮安全查询并重试同一笔订单。":""}</p><div class="modal-actions"><button class="button ghost" id="cancel-order" ${uncertainOrder?"disabled":""}>取消</button><button class="button" id="submit-order">${uncertainOrder?"查询并重试":"确认成交"}</button></div>`);
  $("#cancel-order").onclick=closeDialog;
  $("#submit-order").onclick=async()=>{
    if(orderInFlight)return;orderInFlight=true;$("#submit-order").disabled=true;$("#cancel-order").disabled=true;$("#close-dialog").disabled=true;
    try {
      await api("trade",{symbol:o.symbol,side:o.side,quantity:o.quantity,version:o.version,requestId:o.requestId});
      uncertainOrder=false;pendingOrder=null;dialog.close();await refresh(true);toast(`${o.side==="buy"?"买入":"卖出"}成功 · ${o.name} ${o.quantity} 股`);
    } catch(e) {
      uncertainOrder=!e.status || e.status>=500;
      $("#trade-error").textContent=uncertainOrder?"网络未能确认结果。点击查询并重试可核对同一订单，不会重复成交。":e.message;
      if(uncertainOrder){$("#submit-order").textContent="查询并重试";}
      else{pendingOrder=null;$("#submit-order").textContent="返回查看";$("#submit-order").onclick=()=>{dialog.close();refresh(true);};$("#cancel-order").disabled=false;$("#close-dialog").disabled=false;}
    } finally {orderInFlight=false;$("#submit-order") && ($("#submit-order").disabled=false);}
  };
}
function download(filename,text,type="application/json") {const blob=new Blob([text],{type}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function bindView() {
  on("#jump-to-trade","click",()=>scrollToPanel(".trade-card"));
  on("#back-to-quotes","click",()=>scrollToPanel(".watchlist-panel"));
  on("#jump-to-quotes","click",()=>scrollToPanel(".watchlist-panel"));
  bindQuoteRows();
  main.querySelectorAll('[data-news-stock]').forEach(el=>el.onclick=()=>{selected=el.dataset.newsStock;quoteSearch='';quantity=100;render(true);scrollToPanel('.quote-detail');});
  on("#quote-search","input",e=>{quoteSearch=e.target.value;StockUI.update($("#quote-rows"),quoteRows());bindQuoteRows();});
  main.querySelectorAll("[data-sort]").forEach(el=>el.onclick=()=>{const key=el.dataset.sort;quoteDirection=quoteSort===key?-quoteDirection:-1;quoteSort=key;render(true);});
  main.querySelectorAll("[data-chart]").forEach(el=>el.onclick=()=>{chartMode=el.dataset.chart;render(true);});
  main.querySelectorAll("[data-point]").forEach(el=>{
    const show=()=>{const point=stock().history[Number(el.dataset.point)];$("#chart-readout").textContent=`第 ${point.round} 日 · ${money(point.price)} 元`;};
    const clear=()=>{$("#chart-readout").textContent=`第 ${state.quoteRound??state.round} 日 · ${money(stock().price)} 元`;};
    bind(el,"pointerenter",show);bind(el,"focus",show);bind(el,"pointerleave",clear);bind(el,"blur",clear);
  });
  main.querySelectorAll("[data-side]").forEach(el=>el.onclick=()=>{side=el.dataset.side;render(true);});
  on("#quantity","input",e=>{quantity=Number(e.target.value);updateEstimate();});
  main.querySelectorAll("[data-fraction]").forEach(el=>el.onclick=()=>{
    if(!player){joinDialog();return;}
    const q=stock(),max=side==="buy"?maxBuyQuantity(q.price,player.cash):Math.min(1000000,position().quantity);
    quantity=Math.min(1000000,Math.floor(max*Number(el.dataset.fraction)));render(true);
  });
  on("#order-button","click",orderDialog);
  main.querySelectorAll('[data-action="join"]').forEach(el=>el.onclick=joinDialog);
  main.querySelectorAll("[data-sell]").forEach(el=>el.onclick=()=>{selected=el.dataset.sell;side="sell";quantity=Math.min(position(selected).quantity,100);tradeScrollRequested=matchMedia("(max-width:650px)").matches;location.hash="market";});
  on("#host-login","submit",async e=>{e.preventDefault();const button=e.target.querySelector("button");button.disabled=true;try{await api("admin/login",{password:$("#host-password").value});await refresh(true);}catch(err){$("#host-error").textContent=err.message;}finally{button.disabled=false;}});
  on("#host-logout","click",async()=>{try{await api("logout?role=admin",{});host=null;scenarioDraft=null;draftDirty=false;jsonDraft=null;newCodes=[];render(true);}catch(e){toast(e.message);}});
  main.querySelectorAll("[data-control]").forEach(el=>el.onclick=()=>controlDialog(el.dataset.control));
  on("#create-codes","submit",async e=>{e.preventDefault();const b=e.target.querySelector("button");b.disabled=true;try{newCodes=(await api("admin/participants",{count:Number($("#code-count").value)})).codes;await refresh(true);toast("参与码已生成，请下载保存。");}catch(err){toast(err.message);}finally{b.disabled=false;}});
  on("#download-codes","click",()=>download("参与码.csv","\ufeff序号,参与码\r\n"+newCodes.map((c,i)=>`${i+1},${c.code.match(/.{1,4}/g).join("-")}`).join("\r\n"),"text/csv;charset=utf-8"));
  bindHostEditor();

}
function parseScenario(text) {
  const value=JSON.parse(text);
  if(!value || typeof value.name!=='string' || !Array.isArray(value.stocks) || value.stocks.length<2 || value.stocks.length>12 || !Array.isArray(value.rounds) || value.rounds.length<2 || value.rounds.length>20)throw Error('剧本需要活动名称、2–12 只股票和 2–20 日行情。');
  if(value.stocks.some(q=>!q||typeof q.name!=='string'||typeof q.symbol!=='string'||typeof q.description!=='string'||typeof q.sector!=='string'))throw Error('股票资料不完整，请检查名称、代码、行业和介绍。');
  if(value.rounds.some(r=>!r||typeof r.title!=='string'||typeof r.news!=='string'||!Array.isArray(r.prices)||r.prices.length!==value.stocks.length||r.prices.some(p=>!Number.isSafeInteger(p)||p<1||p>10000000)))throw Error('每日需要标题、新闻和每只股票的价格；JSON 中的价格使用整数分。');
  for(const r of value.rounds){
    const items=r.bulletins??[],refs=r.references??[];
    if(!Array.isArray(items)||items.length>5||items.some(item=>!item||typeof item.type!=='string'||!item.type.trim()||item.type.length>12||typeof item.title!=='string'||!item.title.trim()||item.title.length>50||typeof item.text!=='string'||!item.text.trim()||item.text.length>280||!Array.isArray(item.symbols)||item.symbols.length>12||item.symbols.some(symbol=>!value.stocks.some(q=>q.symbol===symbol))))throw Error('分类消息不完整：每日最多 5 条，正文最多 280 字，关联公司须在股票列表中。');
    if(!Array.isArray(refs)||refs.length>4||refs.some(ref=>{try{const u=new URL(ref.url);return typeof ref.title!=='string'||!ref.title.trim()||ref.title.length>120||ref.url.length>500||u.protocol!=='https:'||!!u.username||!!u.password;}catch{return true;}}))throw Error('参考来源需要标题和有效的 HTTPS 链接，每日最多 4 个。');
  }
  return {...value,mode:value.mode??'manual',uncertaintyBps:value.uncertaintyBps??0,rounds:value.rounds.map(r=>({...r,durationSeconds:r.durationSeconds??180,briefingSeconds:r.briefingSeconds??15,newsTiming:r.newsTiming??'together',pauseAfter:r.pauseAfter??false,notes:r.notes??''}))};
}
function bindHostEditor() {
  on('#load-template','click',()=>{
    openDialog(`${dialogHead('载入新的教学示例？')}<p class="dialog-description">将替换当前编辑器草稿，保存后才会更新正式活动。需要保留原剧本时请先下载。</p><div class="modal-actions"><button class="button ghost" id="cancel-template">取消</button><button class="button" id="confirm-template">载入示例</button></div>`);
    $('#cancel-template').onclick=closeDialog;
    $('#confirm-template').onclick=async e=>{e.target.disabled=true;try{const value=await api('admin/template');draft();scenarioDraft=value;editorRound=0;jsonDraft=null;markDraft();dialog.close();render(true);}catch(err){toast(err.message);e.target.disabled=false;}};
  });
  main.querySelectorAll('[data-host-tab]').forEach(el=>el.onclick=()=>{hostTab=el.dataset.hostTab;render(true);});
  main.querySelectorAll('[data-preview]').forEach(el=>el.onclick=previewDialog);
  main.querySelectorAll('[data-event]').forEach(el=>el.onclick=()=>{editorRound=Number(el.dataset.event);render(true);});
  if(state.phase!=='waiting') {
    main.querySelectorAll('.editor-fieldset input,.editor-fieldset textarea,.editor-fieldset select,#add-event,#remove-event,#add-bulletin,#add-reference,[data-remove-bulletin],[data-remove-reference]').forEach(el=>{el.disabled=true;});
  }
  main.querySelectorAll('[data-config]').forEach(el=>bind(el,'input',()=>{draft()[el.dataset.config]=el.dataset.config==='uncertaintyBps'?Math.round(Number(el.value)*100):el.value;markDraft();}));
  main.querySelectorAll('[data-round]').forEach(el=>bind(el,'input',()=>{
    const key=el.dataset.round;
    draft().rounds[editorRound][key]=el.type==='checkbox'?el.checked:key==='durationSeconds'?Math.round(Number(el.value)*60):key==='briefingSeconds'?Number(el.value):el.value;
    markDraft();
  }));
  main.querySelectorAll('[data-bulletin]').forEach(el=>bind(el,'input',()=>{
    const item=draft().rounds[editorRound].bulletins[Number(el.dataset.bulletin)];item[el.dataset.key]=el.value;
    const card=el.closest('.bulletin-edit-card');
    if(el.dataset.key==='title')card.querySelector('.bulletin-editor-title').textContent=el.value||'新消息';
    if(el.dataset.key==='type')card.querySelector('.news-type').textContent=el.value;
    markDraft();
  }));
  main.querySelectorAll('[data-bulletin-symbol]').forEach(el=>bind(el,'change',()=>{
    const item=draft().rounds[editorRound].bulletins[Number(el.dataset.bulletinSymbol)],symbols=new Set(item.symbols||[]);
    if(el.checked)symbols.add(el.value);else symbols.delete(el.value);item.symbols=[...symbols];
    el.closest('.related-editor').querySelector('summary').textContent=`关联公司 · ${item.symbols.length} 家`;markDraft();
  }));
  on('#add-bulletin','click',()=>{const r=draft().rounds[editorRound];r.bulletins??=[];if(r.bulletins.length>=5)return;r.bulletins.push({type:'公司公告',title:'新消息',text:'',symbols:[]});markDraft();render(true);const card=main.querySelectorAll('.bulletin-edit-card')[r.bulletins.length-1];card.open=true;card.querySelector('[data-key=title]').focus();});
  main.querySelectorAll('[data-remove-bulletin]').forEach(el=>el.onclick=()=>{draft().rounds[editorRound].bulletins.splice(Number(el.dataset.removeBulletin),1);markDraft();render(true);});
  main.querySelectorAll('[data-reference]').forEach(el=>bind(el,'input',()=>{draft().rounds[editorRound].references[Number(el.dataset.reference)][el.dataset.key]=el.value;markDraft();}));
  on('#add-reference','click',()=>{const r=draft().rounds[editorRound];r.references??=[];if(r.references.length>=4)return;r.references.push({title:'',url:''});markDraft();render(true);const panel=$('.reference-editor');panel.open=true;panel.querySelectorAll('input').item((r.references.length-1)*2)?.focus();});
  main.querySelectorAll('[data-remove-reference]').forEach(el=>el.onclick=()=>{draft().rounds[editorRound].references.splice(Number(el.dataset.removeReference),1);markDraft();render(true);});
  main.querySelectorAll('[data-company]').forEach(el=>bind(el,'input',()=>{draft().stocks[Number(el.dataset.company)][el.dataset.key]=el.value;markDraft();}));
  main.querySelectorAll('[data-price]').forEach(el=>bind(el,'input',()=>{
    const s=draft(),i=Number(el.dataset.price),value=Number(el.value);
    const price=Math.round(editorRound?s.rounds[editorRound-1].prices[i]*(1+value/100):value*100);
    s.rounds[editorRound].prices[i]=price;
    $(`[data-price-preview="${i}"]`).textContent=Number.isSafeInteger(price)&&price>0?`¥${money(price)}`:'请检查价格';
    markDraft();
  }));
  on('#add-event','click',()=>{
    const s=draft();if(s.rounds.length>=20)return;
    s.rounds.push({title:'新交易日',news:'',prices:[...s.rounds.at(-1).prices],durationSeconds:180,briefingSeconds:15,newsTiming:'before',pauseAfter:false,notes:''});
    editorRound=s.rounds.length-1;markDraft();render(true);
  });
  on('#remove-event','click',()=>{const s=draft();if(s.rounds.length<=2)return;s.rounds.splice(editorRound,1);editorRound=Math.min(editorRound,s.rounds.length-1);markDraft();render(true);});
  on('#download-scenario','click',()=>download('活动剧本.json',JSON.stringify(draftDirty?draft():host.scenario,null,2)));
  on('#scenario-editor','input',e=>{jsonDraft=e.target.value;markDraft();});
  on('#apply-json','click',()=>{
    try{scenarioDraft=parseScenario($('#scenario-editor').value);jsonDraft=null;markDraft();editorRound=0;render(true);toast('已载入编辑器，请检查并保存。');}catch(e){$('#json-error').textContent=e.message;}
  });
  on('#import-scenario','change',async e=>{
    const file=e.target.files[0];if(!file)return;
    try{if(file.size>60000)throw Error('剧本请保持在 60 KB 以内。');const next=parseScenario(await file.text());scenarioDraft=next;jsonDraft=null;editorRound=0;markDraft();render(true);toast('已导入草稿，保存后才会更新正式活动。');}catch(err){$('#json-error').textContent=err.message;}
  });
  on('#scenario-form','submit',async e=>{
    e.preventDefault();const button=e.target.querySelector('button[type="submit"]');button.disabled=true;
    try{if(jsonDraft!=null)throw Error('高级 JSON 还有未应用的修改，请先点击“应用到编辑器”。');await api('admin/scenario',{scenario:draft(),version:draftVersion});draftDirty=false;scenarioDraft=null;await refresh(true);toast('剧本已保存，可以预演或开始比赛。');}
    catch(err){$('#scenario-error').textContent=err.message+(err.status===409?' 草稿已保留，可先下载备份，再恢复云端版本。':'');}
    finally{if(button.isConnected)button.disabled=false;}
  });
  on('#reset-draft','click',()=>{
    openDialog(`${dialogHead('恢复云端版本？')}<p class="dialog-description">将放弃当前未保存的修改。需要保留时，可先下载剧本。</p><p class="form-error" id="reset-error" role="alert"></p><div class="modal-actions"><button class="button ghost" id="cancel-reset">取消</button><button class="button" id="confirm-reset">恢复云端版本</button></div>`);
    $('#cancel-reset').onclick=closeDialog;
    $('#confirm-reset').onclick=async e=>{e.target.disabled=true;try{host=await api('admin/state');draftDirty=false;scenarioDraft=null;jsonDraft=null;dialog.close();await refresh(true);}catch(err){$('#reset-error').textContent=err.message;e.target.disabled=false;}};
  });
}
function bindQuoteRows(){main.querySelectorAll("[data-stock]").forEach(el=>el.onclick=()=>{selected=el.dataset.stock;quantity=100;render(true);scrollToPanel(".quote-detail");});}
function controlDialog(action) {
  const messages={start:['开始比赛？',state.timing.automatic?'开始计时并自动推进。停止自动推进后仍可正常交易。':'开放首日交易。之后由你点击“发布下一交易日”，不需要单独暂停讲解。'],next:['发布下一交易日消息？','先发布新闻并进入短暂阅读期，再统一更新报价、开放交易。'],advance:['立即开放交易？','结束当日阅读窗口，统一公布当日成交报价。'],hold:['停止自动推进？','停留在当前交易日，交易照常进行。你可以讲解、手动发布下一交易日，或恢复计时。'],continue:['恢复自动推进？','从保留的剩余时间继续计时，参与者交易不受影响。'],extend:['当日延长 1 分钟？','增加当前交易日的剩余时间。'],pause:['停止交易？','暂时关闭所有参与者的成交。'],resume:['恢复交易？','恢复当前交易日的交易。'],end:['结束本次比赛？','不可撤销。按当前已发布报价结算所有账户。']};
  const [title,text]=messages[action],version=state.version;
  openDialog(`${dialogHead(title)}<p class="dialog-description">${text}</p><p class="form-error" id="control-error" role="alert"></p><div class="modal-actions"><button class="button ghost" id="cancel-control">取消</button><button class="button ${action==="end"?"danger":""}" id="confirm-control">确认</button></div>`);
  $("#cancel-control").onclick=()=>dialog.close();
  $("#confirm-control").onclick=async e=>{e.target.disabled=true;try{await api("admin/control",{action,version});dialog.close();await refresh(true);toast("活动状态已更新。");}catch(err){$("#control-error").textContent=err.message;e.target.disabled=false;}};
}
setInterval(updateClock,500);
resumeSync();
