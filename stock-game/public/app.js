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
let socket, reconnectTimer, refreshTimer, toastTimer, refreshPromise, refreshAgain = false;
let pendingOrder = null, orderInFlight = false, uncertainOrder = false, newCodes = [];
let reconnectDelay = 1000, lastView = "", draftScenario = "", draftDirty = false;
let deferredRender = false;
let quoteSearch = "", quoteSort = "default", quoteDirection = -1, chartMode = "chart";
const main = $("#main"), dialog = $("#dialog");
// Let the user's click finish before applying a push update deferred while typing.
main.addEventListener("focusout",()=>setTimeout(()=>{if(deferredRender && !dialog.open)render();},100));
function view() { const hash = location.hash.slice(1); return ["market","portfolio","ranking","admin","screen"].includes(hash) ? hash : "market"; }
function toast(message) {
  clearTimeout(toastTimer); $("#toast").textContent = message; $("#toast").classList.add("visible");
  toastTimer = setTimeout(() => $("#toast").classList.remove("visible"), 4000);
}
async function api(path, data) {
  const response = await fetch(`/api/${path}`, { method:data === undefined ? "GET" : "POST", credentials:"same-origin", headers:data === undefined ? {} : {"Content-Type":"application/json"}, body:data === undefined ? undefined : JSON.stringify(data) });
  const result = await response.json();
  if (!response.ok) { const e = new Error(result.error || "操作失败，请重试。"); e.status = response.status; throw e; }
  return result;
}
function phaseLabel() { return { waiting:"等待开赛", open:"交易进行中", paused:"交易已暂停", ended:"比赛已结束" }[state.phase]; }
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
  const total = assets(), gain = player ? (total-state.initialCash)/state.initialCash : 0;
  const rank = state.ranking.find(p => p.id === player?.id)?.rank;
  const metrics = [
    ["总资产", player ? money(total) : "—", ""],
    ["可用资金", player ? money(player.cash) : "—", ""],
    ["持仓市值", player ? money(portfolioValue()) : "—", ""],
    ["累计盈亏", player ? `${total>state.initialCash?"+":""}${money(total-state.initialCash)}` : "—", tone(gain)],
    ["收益率", player ? percent(gain) : "—", tone(gain)],
    ["当前排名", rank ? `${rank} / ${state.ranking.length}` : "—", ""]
  ];
  return `<section class="account-strip" aria-label="账户资产">${metrics.map(([label,value,color])=>`<div class="account-metric"><span>${label}</span><strong class="${color}">${value}</strong></div>`).join("")}</section>${!player?`<div class="login-notice"><span>登录后查看账户并参与交易，初始资金 ¥${money(state.initialCash)}。</span><button class="text-button" data-action="join">参与码登录</button></div>`:""}`;
}
function heading(title, subtitle) {
  return `<div class="page-heading"><div><h1>${title}</h1><p class="subtitle">${subtitle}</p></div>${phasePill()}</div>`;
}
function quoteRows() {
  const term=quoteSearch.trim().toLowerCase();
  let list=state.stocks.filter(q=>`${q.name} ${q.symbol} ${q.sector}`.toLowerCase().includes(term));
  if(quoteSort!=="default")list=[...list].sort((a,b)=>quoteDirection*(quoteSort==="price"?a.price-b.price:(a.price-a.previous)/a.previous-(b.price-b.previous)/b.previous));
  return list.length ? list.map(q=>{const change=(q.price-q.previous)/q.previous;return `<button class="quote-row ${q.symbol===selected?"selected":""}" data-stock="${esc(q.symbol)}" aria-pressed="${q.symbol===selected}"><span class="quote-name">${esc(q.name)}<small>${esc(q.symbol)}</small></span><span class="quote-number ${tone(change)}">${money(q.price)}</span><span class="quote-number ${tone(change)}">${percent(change)}</span></button>`;}).join("") : '<div class="empty">未找到相关股票</div>';
}
function watchlist() {
  return `<section class="card watchlist-panel" aria-label="股票行情"><div class="panel-heading"><h2>全部股票</h2><span class="meta">${state.stocks.length} 只</span></div><label class="quote-search"><span class="sr-only">搜索股票名称、代码或行业</span><input id="quote-search" type="search" placeholder="名称 / 代码 / 行业" value="${esc(quoteSearch)}" autocomplete="off"></label><div class="quote-columns"><span>名称 / 代码</span><button data-sort="price" aria-label="按最新价排序">最新价${quoteSort==="price"?`<small>${quoteDirection===-1?"降序":"升序"}</small>`:""}</button><button data-sort="change" aria-label="按涨跌幅排序">涨跌幅${quoteSort==="change"?`<small>${quoteDirection===-1?"降序":"升序"}</small>`:""}</button></div><div id="quote-rows">${quoteRows()}</div><div class="watchlist-foot">人民币 · 每轮固定报价</div></section>`;
}
function chart(q) {
  const values=q.history.map(p=>p.price),base=values[0],low=Math.min(...values),high=Math.max(...values);
  const spread=Math.max(high-low,base*.08,20),min=Math.max(0,low-spread*.2),max=high+spread*.2;
  const x=i=>values.length===1?280:26+i/(values.length-1)*485;
  const y=price=>155-(price-min)/(max-min)*128;
  const points=values.map((p,i)=>[x(i),y(p)]);
  const path=points.map((p,i)=>`${i?"L":"M"}${p.join(",")}`).join(" ");
  const grid=[0,1,2,3].map(i=>{const yy=27+i*42.7,price=max-(max-min)*i/3;return `<line x1="20" y1="${yy}" x2="520" y2="${yy}" stroke="#e9edf2" stroke-dasharray="3 4"/><text x="530" y="${yy+4}">${(price/100).toFixed(2)}</text>`;}).join("");
  const labels=points.map((p,i)=>`<text x="${p[0]}" y="184" text-anchor="middle">${values.length>10 && i%2 && i!==values.length-1?"":`第${i+1}轮`}</text>`).join("");
  const hits=points.map((p,i)=>`<circle class="chart-point" cx="${p[0]}" cy="${p[1]}" r="11" fill="transparent" data-point="${i}" tabindex="0" aria-label="第 ${i+1} 轮，${money(values[i])} 元"><title>第 ${i+1} 轮 · ${money(values[i])} 元</title></circle>`).join("");
  return `<svg class="chart" viewBox="0 0 590 200" role="group" aria-label="${esc(q.name)}已发布价格走势">${grid}${values.length>1?`<path d="${path} L${points.at(-1)[0]},160 L${points[0][0]},160Z" fill="#2868c8" fill-opacity=".04"/><path d="${path}" fill="none" stroke="#2868c8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`:`<line x1="26" y1="${y(base)}" x2="511" y2="${y(base)}" stroke="#2868c8" stroke-opacity=".35" stroke-dasharray="4 4"/>`}<circle cx="${points.at(-1)[0]}" cy="${points.at(-1)[1]}" r="3" fill="#2868c8"/>${hits}${labels}</svg>`;
}
function renderMarket() {
  const q = stock(), change = (q.price-q.previous)/q.previous, prices=q.history.map(p=>p.price);
  const history=`<div class="table-scroll"><table class="price-history"><thead><tr><th>轮次</th><th>价格</th><th>涨跌额</th><th>涨跌幅</th></tr></thead><tbody>${q.history.map((p,i)=>{const prev=prices[Math.max(0,i-1)],delta=p.price-prev;return `<tr><td>第 ${p.round} 轮</td><td>${money(p.price)}</td><td class="${tone(delta)}">${delta>0?"+":""}${money(delta)}</td><td class="${tone(delta)}">${percent(delta/prev)}</td></tr>`;}).reverse().join("")}</tbody></table></div>`;
  return `${heading("行情中心", `第 ${state.round} / ${state.totalRounds} 轮 · ${esc(state.roundTitle)}`)}${summary()}
  <div class="terminal-layout">${watchlist()}<div class="chart-column">
    <section class="card quote-detail"><div class="card-head"><div class="stock-heading"><h2>${esc(q.name)}</h2><span class="stock-code">${esc(q.symbol)}</span><span class="sector-tag">${esc(q.sector)}</span></div><button class="text-button mobile-trade-jump" id="jump-to-trade">交易</button></div>
      <div class="price-row"><span class="stock-price ${tone(change)}">${money(q.price)}</span><div class="price-change ${tone(change)}"><span>${q.price-q.previous>0?"+":""}${money(q.price-q.previous)}</span><span>${percent(change)}</span></div><span class="quote-currency">人民币</span></div>
      <dl class="quote-stats"><div><dt>上一轮</dt><dd>${money(q.previous)}</dd></div><div><dt>开赛价</dt><dd>${money(prices[0])}</dd></div><div><dt>阶段最高</dt><dd>${money(Math.max(...prices))}</dd></div><div><dt>阶段最低</dt><dd>${money(Math.min(...prices))}</dd></div></dl>
      <div class="chart-toolbar"><div class="chart-tabs"><button data-chart="chart" class="${chartMode==="chart"?"active":""}" aria-pressed="${chartMode==="chart"}">价格走势</button><button data-chart="history" class="${chartMode==="history"?"active":""}" aria-pressed="${chartMode==="history"}">历史报价</button></div><span id="chart-readout" class="meta">第 ${state.round} 轮 · ${money(q.price)} 元</span></div>
      ${chartMode==="chart"?`<div class="chart-wrap">${chart(q)}</div>${q.history.length===1?'<p class="chart-note">首轮报价，暂无历史走势</p>':""}`:history}
      <div class="chart-footer"><span>${esc(q.description)}</span></div></section>
      <section class="card news-panel"><div class="panel-heading"><h2>市场资讯</h2><span class="meta">已发布 ${state.news.length} 条</span></div><div class="news-list">${state.news.map(n=>`<article class="news-item"><span class="news-round">第 ${n.round} 轮</span><div><h3>${esc(n.title)}</h3><p>${esc(n.text)}</p></div></article>`).join("")}</div></section>
    </div><aside class="market-aside"><section class="card trade-card ${side==="sell"?"sell-order":"buy-order"}"><h2>买卖委托</h2><div class="side-tabs"><button class="side-tab ${side==="buy"?"active":""}" data-side="buy" aria-pressed="${side==="buy"}">买入</button><button class="side-tab sell ${side==="sell"?"active":""}" data-side="sell" aria-pressed="${side==="sell"}">卖出</button></div><div class="trade-name"><strong>${esc(q.name)}</strong><span class="muted">${esc(q.symbol)}</span></div><div class="order-price"><span>委托价格</span><strong>${money(q.price)}<small> 元</small></strong></div><label class="field" for="quantity">委托数量<div class="quantity-wrap"><input id="quantity" type="number" inputmode="numeric" min="1" max="1000000" step="1" value="${quantity}" autocomplete="off"><span>股</span></div></label><div class="quick-actions"><button data-fraction=".25">1/4</button><button data-fraction=".5">1/2</button><button data-fraction="1">全部</button></div><div id="order-estimate"></div><button class="button full" id="order-button">${player?`确认${side==="buy"?"买入":"卖出"}`:"参与码登录"}</button><p class="trade-hint">${state.phase==="open"?"按本轮价格即时成交":state.phase==="ended"?"比赛已结束":"当前未开放交易"}</p></section><section class="card trading-rules"><h3>交易规则</h3><p>初始资金 ${money(state.initialCash)} 元<br>手续费 0.1%，最低 0.01 元<br>整数股交易 · 不支持做空</p></section></aside></div>`;
}
function updateEstimate() {
  const q = stock(), amount = Number.isSafeInteger(quantity) && quantity > 0 ? q.price*quantity : 0, fee = amount ? Math.max(1,Math.round(amount/1000)) : 0;
  $("#order-estimate").innerHTML = `<div class="detail-row"><span>${side==="buy" ? "可用资金" : "可卖数量"}</span><span>${side==="buy" ? `¥${money(player?.cash || 0)}` : `${position().quantity.toLocaleString()} 股`}</span></div><div class="detail-row"><span>预计手续费</span><span>¥${money(fee)}</span></div><div class="detail-row total"><span>${side==="buy" ? "预计支出" : "预计到账"}</span><span>¥${money(side==="buy"?amount+fee:Math.max(0,amount-fee))}</span></div>`;
  let reason = "";
  if (player) {
    if (state.phase !== "open") reason = state.phase === "ended" ? "比赛已结束" : "等待开放交易";
    else if (!amount || quantity>1000000) reason = "请输入有效数量";
    else if (side === "buy" && amount+fee>player.cash) reason = "可用资金不足";
    else if (side === "sell" && quantity>position().quantity) reason = "可卖数量不足";
  }
  $("#order-button").disabled = !!reason;
  $("#order-button").textContent = reason || (player ? `确认${side==="buy"?"买入":"卖出"}` : "参与码登录");
}
function portfolio() {
  if (!player) return `${heading("资金持仓", "查看账户资产、持仓与成交记录")}<div class="card empty"><h2>请先登录交易账户</h2><p>使用主持人发放的参与码，即可领取模拟资金。</p><button class="button" data-action="join">参与比赛</button></div>`;
  return `${heading("资金持仓", "持仓盈亏按当前已发布价格计算")}${summary()}<section class="card"><h2 class="table-title">当前持仓</h2>${player.positions.length ? `<div class="table-scroll"><table><thead><tr><th>股票</th><th>持有数量</th><th>持仓均价</th><th>最新价格</th><th>持仓市值</th><th>浮动盈亏</th><th></th></tr></thead><tbody>${player.positions.map(p => { const q=state.stocks.find(s=>s.symbol===p.symbol),value=p.quantity*q.price,gain=value-p.cost; return `<tr><td class="table-name">${esc(q.name)}<small>${esc(q.symbol)}</small></td><td>${p.quantity.toLocaleString()} 股</td><td>${money(p.cost/p.quantity)}</td><td>${money(q.price)}</td><td>${money(value)}</td><td class="${tone(gain)}">${gain>0?"+":""}${money(gain)}</td><td><button class="text-button" data-sell="${esc(q.symbol)}">交易</button></td></tr>`; }).join("")}</tbody></table></div>` : '<div class="empty">暂无持仓</div>'}</section><div class="section-heading"><h2>成交记录</h2><span class="meta">仅你和主持人可见 · 最近 200 笔</span></div><section class="card">${player.trades.length ? `<div class="table-scroll"><table><thead><tr><th>时间 / 轮次</th><th>股票</th><th>方向</th><th>数量</th><th>成交价</th><th>手续费</th></tr></thead><tbody>${player.trades.map(t=>`<tr><td>${new Date(t.created).toLocaleTimeString("zh-CN",{hour12:false})}<span class="badge">R${t.round_index+1}</span></td><td>${esc(state.stocks.find(s=>s.symbol===t.symbol)?.name || t.symbol)}</td><td class="${t.side==="buy"?"up":"down"}">${t.side==="buy"?"买入":"卖出"}</td><td>${t.quantity.toLocaleString()}</td><td>${money(t.price)}</td><td>${money(t.fee)}</td></tr>`).join("")}</tbody></table></div>` : '<div class="empty">暂无成交记录</div>'}</section>`;
}
function rankingTable(limit) {
  const list = state.ranking.slice(0,limit || 200);
  return list.length ? `<div class="card table-scroll"><table><thead><tr><th>名次</th><th>参与者</th><th>总资产</th><th>累计收益率</th></tr></thead><tbody>${list.map(p=>`<tr class="${view()!=="screen" && player?.id===p.id?"me-row":""}"><td><span class="rank-number ${p.rank<=3?"winner":""}">${p.rank}</span></td><td class="table-name">${esc(p.nickname)}${view()!=="screen" && player?.id===p.id?'<span class="badge">我</span>':""}</td><td>¥${money(p.assets)}</td><td class="rank-return ${tone(p.returnRate)}">${percent(p.returnRate)}</td></tr>`).join("")}</tbody></table></div>` : '<div class="card empty">暂无参赛账户</div>';
}
function ranking() { return `${heading(state.phase==="ended"?"最终排名":"比赛排名", `${state.ranking.length} 人参赛 · 按总资产排序，相同资产并列`)}${rankingTable()}`; }
function hostView() {
  if (!host) return `<section class="card host-login"><div class="host-icon">${icon("settings")}</div><h1>主持人控制台</h1><p class="subtitle">管理参赛账户、行情与交易状态。</p><form id="host-login" class="form-stack"><label class="field" for="host-password">主持人密码<input id="host-password" type="password" required autocomplete="current-password" maxlength="200"></label><p class="form-error" id="host-error" role="alert"></p><button class="button full">验证并进入</button></form></section>`;
  const labels = { start:"开始比赛",pause:"暂停交易",resume:"开放交易",next:"发布下一轮",end:"结束比赛",scenario:"更新活动剧本",create_participants:"生成参与名额" };
  const s = host.scenario;
  return `${heading("比赛管理", `已登录 ${host.players.filter(p=>p.joined).length} 人 / 已生成 ${host.players.length} 个名额`)}<div class="host-grid"><section class="card host-card"><h2>交易与轮次</h2><p class="subtitle">先暂停交易，再发布下一轮行情。发布后需要手动开放交易。</p><div class="detail-row"><span>当前轮次</span><strong>第 ${state.round} / ${state.totalRounds} 轮 · ${esc(state.roundTitle)}</strong></div><div class="control-buttons">${state.phase==="waiting"?'<button class="button" data-control="start">开始比赛</button>':""}${state.phase==="open"?'<button class="button" data-control="pause">暂停交易</button>':""}${state.phase==="paused"?`<button class="button" data-control="resume">开放本轮交易</button><button class="button secondary" data-control="next" ${state.round>=state.totalRounds?"disabled":""}>发布下一轮</button><button class="button danger" data-control="end">结束比赛</button>`:""}</div>${state.phase==="ended"?'<div class="host-notice">比赛已封盘，资产与排名已固定。新活动请使用新的 CONTEST_ID。</div>':""}<div class="timeline">${s.rounds.map((r,i)=>`<div class="timeline-item ${i+1===state.round?"current":""}"><span>R${i+1} · ${esc(r.title)}</span><small>${i+1<state.round?"已发布":i+1===state.round?"当前轮次":"未发布"}</small></div>`).join("")}</div><div class="host-tools"><a class="button ghost small" href="#screen">打开现场大屏</a><button class="button ghost small" id="host-logout">退出主持人</button></div></section>
    <section class="card host-card"><h2>发放参与码</h2><p class="subtitle">一人一码，可跨设备恢复账户。生成后请立即保存，服务端只保留凭证哈希。</p><form id="create-codes" class="form-stack"><label class="field" for="code-count">本批生成数量<input id="code-count" type="number" min="1" max="100" value="20" required inputmode="numeric"></label><button class="button secondary" ${state.phase==="ended"?"disabled":""}>生成参与码</button></form>${newCodes.length?`<div class="code-result">${newCodes.map((c,i)=>`<code>${i+1}. ${esc(c.code.match(/.{1,4}/g).join("-"))}</code>`).join("")}</div><button class="text-button" id="download-codes">下载本批参与码 CSV</button>`:""}<div class="section-heading"><h2>导出活动数据</h2></div><div class="host-tools"><a class="button ghost small" href="/api/admin/export">导出排行榜</a><a class="button ghost small" href="/api/admin/export?kind=trades">导出成交记录</a></div><div class="section-heading"><h2>最近操作</h2></div><ul class="audit-list">${host.audit.slice(0,6).map(a=>`<li><span>${esc(labels[a.action] || a.action)}</span><time>${new Date(a.created).toLocaleTimeString("zh-CN",{hour12:false})}</time></li>`).join("") || "尚无操作记录"}</ul></section>
    <section class="card host-card wide"><h2>活动剧本</h2><p class="subtitle">开赛前可编辑股票、每轮新闻和价格。价格单位为分，例如 2400 表示 ¥24.00。未来行情仅主持人可见。</p><div class="host-tools"><button class="button ghost small" id="download-scenario">下载当前剧本</button><label class="button ghost small" for="import-scenario">导入 JSON 剧本<input id="import-scenario" type="file" accept="application/json,.json" hidden ${state.phase!=="waiting"?"disabled":""}></label></div><form id="scenario-form" class="form-stack"><label class="field" for="scenario-editor">剧本内容<textarea id="scenario-editor" class="scenario-editor" spellcheck="false" ${state.phase!=="waiting"?"readonly":""}>${esc(draftDirty?draftScenario:JSON.stringify(s,null,2))}</textarea></label><p class="form-error" id="scenario-error" role="alert"></p><button class="button" ${state.phase!=="waiting"?"disabled":""}>保存活动剧本</button></form></section></div>`;
}
function screen() {
  return `<div class="screen-header"><div><div class="screen-label">模拟交易比赛</div><h1>${esc(state.name)}</h1></div><div class="screen-round">第 ${state.round} / ${state.totalRounds} 轮<br>${phaseLabel()}</div></div><div class="screen-ticker">${state.stocks.map(s=>`<div class="ticker-card">${esc(s.name)}<strong>${money(s.price)}</strong><span class="change ${tone(s.price-s.previous)}">${percent((s.price-s.previous)/s.previous)}</span></div>`).join("")}</div><p class="screen-news">${esc(state.news[0].text)}</p>${rankingTable(10)}<div class="section-heading"><span class="screen-exit">${state.ranking.length} 人参赛 · ${state.phase==="ended"?"最终排名":"实时排名"}</span><a href="#admin" class="screen-exit">返回控制台</a></div>`;
}
function render(force = false) {
  if (!state) return;
  const currentView = view();
  // Do not replace an active form during push updates: preserve quantity, cursor and script drafts.
  if (!force && currentView === lastView && main.contains(document.activeElement) && ["INPUT","TEXTAREA"].includes(document.activeElement.tagName)) { deferredRender=true; return; }
  deferredRender=false;
  const changed = currentView !== lastView;
  lastView = currentView;
  document.body.classList.toggle("screen-mode",currentView==="screen");
  document.querySelectorAll("[data-nav]").forEach(el=>{el.classList.toggle("active",el.dataset.nav===currentView);if(el.dataset.nav===currentView)el.setAttribute("aria-current","page");else el.removeAttribute("aria-current");});
  $("#contest-name").textContent = state.name;
  $("#account-button").textContent = player ? player.nickname : "参与码登录";
  main.innerHTML = ({market:renderMarket,portfolio,ranking,admin:hostView,screen})[currentView]();
  if (changed) { main.classList.remove("fade-in"); void main.offsetWidth; main.classList.add("fade-in"); }
  if (currentView==="market") updateEstimate();
  bindView();
}
async function refresh(force = false) {
  if (refreshPromise) { refreshAgain=true; return refreshPromise; }
  refreshPromise = (async()=>{
    try {
      const [next,me] = await Promise.all([api("state"),api("me")]);
      state=next;player=me; selected=state.stocks.some(q=>q.symbol===selected)?selected:state.stocks[0].symbol;
      if (view()==="admin") { try {host=await api("admin/state");} catch(e) {if(e.status===401)host=null;else throw e;} }
      render(force);
    } catch(e) {
      if (!state) main.innerHTML=`<section class="card error-panel"><h1>暂时未能连接交易大厅</h1><p>${esc(e.message)}</p><button class="button" id="retry-load">重新连接</button></section>`;
      else toast(e.message || "网络暂时不可用，正在尝试重连。");
      $("#retry-load")?.addEventListener("click",()=>refresh(true));
    } finally {refreshPromise=null;if(refreshAgain){refreshAgain=false;scheduleRefresh();}}
  })();
  return refreshPromise;
}
function scheduleRefresh() {clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>refresh(),180);}
function connection(text,live=false){$("#connection").textContent=text;$("#connection").classList.toggle("live",live);}
function connect() {
  clearTimeout(reconnectTimer);
  if (socket && [WebSocket.OPEN,WebSocket.CONNECTING].includes(socket.readyState)) return;
  socket = new WebSocket(`${location.protocol==="https:"?"wss":"ws"}://${location.host}/api/events`);
  socket.onopen=()=>{connection("实时同步",true);reconnectDelay=1000;refresh();};
  socket.onmessage=e=>{if(e.data!=="pong")scheduleRefresh();};
  socket.onclose=()=>{connection("正在重连");reconnectTimer=setTimeout(connect,reconnectDelay);reconnectDelay=Math.min(15000,reconnectDelay*1.8);};
  socket.onerror=()=>socket.close();
}
setInterval(()=>{if(socket?.readyState===WebSocket.OPEN)socket.send("ping");else if(document.visibilityState==="visible")refresh();},25000);
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"){refresh();connect();}});
window.addEventListener("online",()=>{refresh();connect();});
window.addEventListener("hashchange",async()=>{if(view()==="admin")await refresh(true);else render(true);window.scrollTo({top:0});});

function openDialog(html) { $("#dialog-content").innerHTML=html; if(!dialog.open)dialog.showModal(); $("#close-dialog")?.addEventListener("click",closeDialog); }
function closeDialog() { if(orderInFlight || uncertainOrder)return; dialog.close();pendingOrder=null; }
dialog.addEventListener("cancel",e=>{if(orderInFlight || uncertainOrder)e.preventDefault();else pendingOrder=null;});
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
  $("#jump-to-trade")?.addEventListener("click",()=>{$(".trade-card").scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth",block:"center"});});
  bindQuoteRows();
  $("#quote-search")?.addEventListener("input",e=>{quoteSearch=e.target.value;$("#quote-rows").innerHTML=quoteRows();bindQuoteRows();});
  main.querySelectorAll("[data-sort]").forEach(el=>el.onclick=()=>{const key=el.dataset.sort;quoteDirection=quoteSort===key?-quoteDirection:-1;quoteSort=key;render(true);});
  main.querySelectorAll("[data-chart]").forEach(el=>el.onclick=()=>{chartMode=el.dataset.chart;render(true);});
  main.querySelectorAll("[data-point]").forEach(el=>{
    const show=()=>{const point=stock().history[Number(el.dataset.point)];$("#chart-readout").textContent=`第 ${point.round} 轮 · ${money(point.price)} 元`;};
    const clear=()=>{$("#chart-readout").textContent=`第 ${state.round} 轮 · ${money(stock().price)} 元`;};
    el.addEventListener("pointerenter",show);el.addEventListener("focus",show);el.addEventListener("pointerleave",clear);el.addEventListener("blur",clear);
  });
  main.querySelectorAll("[data-side]").forEach(el=>el.onclick=()=>{side=el.dataset.side;render(true);});
  $("#quantity")?.addEventListener("input",e=>{quantity=Number(e.target.value);updateEstimate();});
  main.querySelectorAll("[data-fraction]").forEach(el=>el.onclick=()=>{
    if(!player){joinDialog();return;}
    const q=stock(),max=side==="buy"?maxBuyQuantity(q.price,player.cash):Math.min(1000000,position().quantity);
    quantity=Math.min(1000000,Math.floor(max*Number(el.dataset.fraction)));render(true);
  });
  $("#order-button")?.addEventListener("click",orderDialog);
  main.querySelectorAll('[data-action="join"]').forEach(el=>el.onclick=joinDialog);
  main.querySelectorAll("[data-sell]").forEach(el=>el.onclick=()=>{selected=el.dataset.sell;side="sell";quantity=Math.min(position(selected).quantity,100);location.hash="market";});
  $("#host-login")?.addEventListener("submit",async e=>{e.preventDefault();const button=e.target.querySelector("button");button.disabled=true;try{await api("admin/login",{password:$("#host-password").value});await refresh(true);}catch(err){$("#host-error").textContent=err.message;}finally{button.disabled=false;}});
  $("#host-logout")?.addEventListener("click",async()=>{try{await api("logout?role=admin",{});host=null;render(true);}catch(e){toast(e.message);}});
  main.querySelectorAll("[data-control]").forEach(el=>el.onclick=()=>controlDialog(el.dataset.control));
  $("#create-codes")?.addEventListener("submit",async e=>{e.preventDefault();const b=e.target.querySelector("button");b.disabled=true;try{newCodes=(await api("admin/participants",{count:Number($("#code-count").value)})).codes;await refresh(true);toast("参与码已生成，请下载保存。");}catch(err){toast(err.message);}finally{b.disabled=false;}});
  $("#download-codes")?.addEventListener("click",()=>download("参与码.csv","\ufeff序号,参与码\r\n"+newCodes.map((c,i)=>`${i+1},${c.code.match(/.{1,4}/g).join("-")}`).join("\r\n"),"text/csv;charset=utf-8"));
  $("#download-scenario")?.addEventListener("click",()=>download("活动剧本.json",JSON.stringify(host.scenario,null,2)));
  $("#scenario-editor")?.addEventListener("input",e=>{draftDirty=true;draftScenario=e.target.value;});
  $("#import-scenario")?.addEventListener("change",async e=>{const file=e.target.files[0];if(!file)return;if(file.size>60000){toast("剧本文件请保持在 60 KB 以内。");return;}try{draftScenario=JSON.stringify(JSON.parse(await file.text()),null,2);draftDirty=true;$("#scenario-editor").value=draftScenario;}catch{toast("无法读取 JSON 文件。");}});
  $("#scenario-form")?.addEventListener("submit",async e=>{e.preventDefault();const button=e.target.querySelector("button");button.disabled=true;try{let parsed;try{parsed=JSON.parse($("#scenario-editor").value);}catch{throw new Error("JSON 格式不正确，请检查括号、引号与逗号。");}await api("admin/scenario",{scenario:parsed,version:host.version});draftDirty=false;await refresh(true);toast("活动剧本已保存。");}catch(err){$("#scenario-error").textContent=err.message;}finally{button.disabled=false;}});
}
function bindQuoteRows(){main.querySelectorAll("[data-stock]").forEach(el=>el.onclick=()=>{selected=el.dataset.stock;quantity=100;render(true);});}
function controlDialog(action) {
  const messages={start:["开始比赛？","所有已登录参与者将可以按第一轮价格交易。"],pause:["暂停交易？","暂停后所有参与者都无法成交，直到你重新开放。"],resume:["开放本轮交易？",`将按第 ${state.round} 轮价格接受买卖委托。`],next:["发布下一轮行情？","新价格和新闻将向所有参与者发布。发布后仍保持暂停，请择时开放交易。"],end:["结束本次比赛？","本操作不可撤销。所有持仓将按当前价格计入最终资产，交易永久关闭。"]};
  const [title,text]=messages[action],version=state.version;
  openDialog(`${dialogHead(title)}<p class="dialog-description">${text}</p><p class="form-error" id="control-error" role="alert"></p><div class="modal-actions"><button class="button ghost" id="cancel-control">取消</button><button class="button ${action==="end"?"danger":""}" id="confirm-control">确认</button></div>`);
  $("#cancel-control").onclick=()=>dialog.close();
  $("#confirm-control").onclick=async e=>{e.target.disabled=true;try{await api("admin/control",{action,version});dialog.close();await refresh(true);toast("活动状态已更新。");}catch(err){$("#control-error").textContent=err.message;e.target.disabled=false;}};
}
refresh(true);connect();
