export { defaultScenario } from "./demo-scenario.js";

export function validateScenario(value) {
  const fail = () => { throw new Error("剧本格式不正确：需要 2–12 只股票、2–20 轮行情，价格使用整数分。"); };
  if (!value || typeof value.name !== "string" || !value.name.trim() || value.name.length > 60) fail();
  if (!Array.isArray(value.stocks) || value.stocks.length < 2 || value.stocks.length > 12) fail();
  const mode = value.mode ?? "manual";
  if (!["manual", "auto"].includes(mode)) fail();
  const notice=value.notice??'';
  if(typeof notice!=='string'||notice.length>240)fail();
  const uncertaintyBps=value.uncertaintyBps??0;
  if(!Number.isInteger(uncertaintyBps)||uncertaintyBps<0||uncertaintyBps>500)throw new Error("不确定性幅度须为 0–5%。");
  const seen = new Set();
  const stocks = value.stocks.map(s => {
    if (!s || !/^[A-Z0-9]{2,8}$/.test(s.symbol) || seen.has(s.symbol)) fail();
    seen.add(s.symbol);
    if (typeof s.name !== "string" || !s.name.trim() || s.name.length > 20 || typeof s.sector !== "string" || s.sector.length > 20 || typeof s.description !== "string" || s.description.length > 200 || !/^#[0-9a-f]{6}$/i.test(s.color)) fail();
    return { symbol: s.symbol, name: s.name.trim(), sector: s.sector, color: s.color, description: s.description };
  });
  if (!Array.isArray(value.rounds) || value.rounds.length < 2 || value.rounds.length > 20) fail();
  const rounds = value.rounds.map(r => {
    if (!r || typeof r.title !== "string" || !r.title.trim() || r.title.length > 40 || typeof r.news !== "string" || r.news.length > 600 || !Array.isArray(r.prices) || r.prices.length !== stocks.length || r.prices.some(p => !Number.isSafeInteger(p) || p < 1 || p > 10000000)) fail();
    const durationSeconds = r.durationSeconds ?? 180, briefingSeconds = r.briefingSeconds ?? 15;
    const notes = r.notes ?? "", pauseAfter = r.pauseAfter ?? false, newsTiming=r.newsTiming??"together";
    if(!["before","together"].includes(newsTiming))fail();
    if (!Number.isInteger(durationSeconds) || durationSeconds < 15 || durationSeconds > 7200 ||
      !Number.isInteger(briefingSeconds) || briefingSeconds < 0 || briefingSeconds > 120 ||
      typeof notes !== "string" || notes.length > 600 || typeof pauseAfter !== "boolean") {
      throw new Error("每轮交易时长须为 15–7200 秒，阅读时间须为 0–120 秒；教学备注最多 600 字。");
    }
    const items=r.bulletins??[],sources=r.references??[];
    if(!Array.isArray(items)||items.length>5||!Array.isArray(sources)||sources.length>4)throw Error('每日最多 5 条消息、4 个参考来源。');
    const bulletins=items.map(item=>{
      if(!item||typeof item.type!=='string'||!item.type.trim()||item.type.length>12||typeof item.title!=='string'||!item.title.trim()||item.title.length>50||typeof item.text!=='string'||!item.text.trim()||item.text.length>280||!Array.isArray(item.symbols)||item.symbols.length>12||item.symbols.some(symbol=>!seen.has(symbol)))throw Error('消息需要分类、标题、正文和有效的关联股票；正文最多 280 字。');
      return {type:item.type.trim(),title:item.title.trim(),text:item.text.trim(),symbols:[...new Set(item.symbols)]};
    });
    const references=sources.map(source=>{
      if(!source||typeof source.title!=='string'||!source.title.trim()||source.title.length>120||typeof source.url!=='string'||source.url.length>500)throw Error('参考来源需要标题和 HTTPS 链接。');
      let url;try{url=new URL(source.url);}catch{throw Error('参考来源需要有效的 HTTPS 链接。');}
      if(url.protocol!=='https:'||url.username||url.password)throw Error('参考来源仅支持不含账户信息的 HTTPS 链接。');
      return {title:source.title.trim(),url:url.href};
    });
    return { title: r.title.trim(), news: r.news, prices: [...r.prices], durationSeconds, briefingSeconds, newsTiming, pauseAfter, notes, bulletins, references };
  });
  return { name: value.name.trim(), mode, uncertaintyBps, notice, stocks, rounds };
}

// Draw once per competition; only the winning start transaction persists results.
export function realizePrices(scenario, nextUint32=()=>crypto.getRandomValues(new Uint32Array(1))[0]) {
  const amplitude=scenario.uncertaintyBps,span=amplitude*2+1,limit=Math.floor(4294967296/span)*span;
  return scenario.rounds.map((r,round)=>r.prices.map(price=>{
    if(!round||!amplitude)return price;
    let value;do{value=nextUint32();}while(value>=limit);
    return Math.max(1,Math.min(10000000,Math.round(price*(10000+value%span-amplitude)/10000)));
  }));
}
