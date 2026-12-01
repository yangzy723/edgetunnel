import { defaultScenario, validateScenario, realizePrices } from "./scenario.js";
import { nextStage, controlTransition, publicTiming, quoteRound } from "./timeline.js";

const INITIAL_CASH = 10000000; // ¥100,000, in cents
const SESSION_AGE = 86400 * 2;
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options":"nosniff", ...headers }
});
class HttpError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const fail = (message, status = 400) => { throw new HttpError(message, status); };
const hash = async value => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map(b => b.toString(16).padStart(2, "0")).join("");
const token = () => crypto.randomUUID() + crypto.randomUUID();
function cookie(request, name) {
  return request.headers.get("Cookie")?.split(";").map(x => x.trim()).find(x => x.startsWith(name + "="))?.slice(name.length + 1) || "";
}
function sessionCookie(request, role, value, age = SESSION_AGE) {
  return `${role === "admin" ? "stock_host_session" : "stock_player_session"}=${value}; Path=/stock/; HttpOnly; SameSite=Strict; Max-Age=${age}${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;
}
async function body(request) {
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) fail("请使用 JSON 请求。", 415);
  // Bound the stream as well as Content-Length, so chunked bodies cannot grow unbounded.
  if (Number(request.headers.get("Content-Length")) > 65536) fail("内容过大。", 413);
  const reader = request.body?.getReader();
  if (!reader) fail("请求内容为空。");
  let length = 0, parts = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 65536) { await reader.cancel(); fail("内容过大。", 413); }
    parts.push(value);
  }
  try {
    const bytes = new Uint8Array(length); let offset = 0;
    for (const part of parts) { bytes.set(part, offset); offset += part.length; }
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (!data || typeof data !== "object" || Array.isArray(data)) fail("请求格式错误。");
    return data;
  } catch (e) { if (e instanceof HttpError) throw e; fail("请求格式错误。"); }
}

const initialized = new WeakMap();
// Bump only when intentionally replacing the development competition's defaults.
// The persisted generation prevents polling, cold starts and older deployments from resetting it again.
const DEFAULT_GENERATION = 2;
const schema = [
  `CREATE TABLE IF NOT EXISTS stock_defaults (id INTEGER PRIMARY KEY CHECK(id=1), generation INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS stock_settings (id INTEGER PRIMARY KEY CHECK(id=1), scenario TEXT NOT NULL, phase TEXT NOT NULL, round_index INTEGER NOT NULL, version INTEGER NOT NULL, revision INTEGER NOT NULL, operation_id TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_realization (id INTEGER PRIMARY KEY CHECK(id=1), prices TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_clock (id INTEGER PRIMARY KEY CHECK(id=1), deadline INTEGER, remaining INTEGER, resume_phase TEXT)`,
  `CREATE TABLE IF NOT EXISTS stock_players (id TEXT PRIMARY KEY, nickname TEXT NOT NULL, code_hash TEXT UNIQUE NOT NULL, cash INTEGER NOT NULL CHECK(cash>=0), joined INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS stock_sessions (hash TEXT PRIMARY KEY, role TEXT NOT NULL, player_id TEXT, expires INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS stock_positions (player_id TEXT NOT NULL, symbol TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>=0), cost INTEGER NOT NULL CHECK(cost>=0), PRIMARY KEY(player_id,symbol))`,
  `CREATE TABLE IF NOT EXISTS stock_trades (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, symbol TEXT NOT NULL, side TEXT NOT NULL, quantity INTEGER NOT NULL, price INTEGER NOT NULL, fee INTEGER NOT NULL, round_index INTEGER NOT NULL, created INTEGER NOT NULL, execution_token TEXT UNIQUE NOT NULL, applied INTEGER NOT NULL DEFAULT 0, UNIQUE(player_id,request_id))`,
  `CREATE TABLE IF NOT EXISTS stock_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, detail TEXT NOT NULL, created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS stock_attempts (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS stock_trade_history ON stock_trades(player_id,id DESC)`
];
async function database(binding) {
  if (!binding) fail("股票数据库尚未配置，请在当前 Pages 项目中绑定 D1 数据库，变量名为 STOCK_DB。",503);
  if (!initialized.has(binding)) {
    const outdated = `NOT EXISTS(SELECT 1 FROM stock_defaults WHERE id=1 AND generation>=${DEFAULT_GENERATION})`;
    const ready=binding.batch([
      ...schema.map(sql=>binding.prepare(sql)),
      ...["stock_trades","stock_positions","stock_sessions","stock_players","stock_audit","stock_attempts","stock_settings","stock_clock","stock_realization"]
        .map(table=>binding.prepare(`DELETE FROM ${table} WHERE ${outdated}`)),
      binding.prepare("INSERT OR IGNORE INTO stock_settings VALUES(1,?,'waiting',0,1,1,NULL)").bind(JSON.stringify(defaultScenario)),
      binding.prepare("INSERT OR IGNORE INTO stock_clock(id) VALUES(1)"),
      binding.prepare("INSERT OR IGNORE INTO stock_realization(id) VALUES(1)"),
      binding.prepare("INSERT INTO stock_defaults VALUES(1,?) ON CONFLICT(id) DO UPDATE SET generation=MAX(generation,excluded.generation)").bind(DEFAULT_GENERATION)
    ]);
    initialized.set(binding,ready);
    ready.catch(()=>initialized.delete(binding));
  }
  await initialized.get(binding);
  // Without read sessions D1 routes queries to the primary; snapshots below use atomic batches.
  return binding;
}
function quotes(s) {
  const round=quoteRound(s),prices=s.realizedPrices||s.scenario.rounds.map(r=>r.prices);
  return s.scenario.stocks.map((stock,i)=>({...stock,price:prices[round][i],previous:prices[Math.max(0,round-1)][i],history:prices.slice(0,round+1).map((p,n)=>({round:n+1,price:p[i]}))}));
}
function ranking(s,players,positions) {
  const prices=new Map(quotes(s).map(q=>[q.symbol,q.price])), values=new Map();
  for(const p of positions)values.set(p.player_id,(values.get(p.player_id)||0)+p.quantity*(prices.get(p.symbol)||0));
  const sorted=players.map(p=>({id:p.id,nickname:p.nickname,assets:p.cash+(values.get(p.id)||0),returnRate:(p.cash+(values.get(p.id)||0)-INITIAL_CASH)/INITIAL_CASH})).sort((a,b)=>b.assets-a.assets||a.id.localeCompare(b.id));
  let rank=0,previous=null;
  return sorted.map((p,i)=>{if(p.assets!==previous)rank=i+1;previous=p.assets;return {...p,rank};});
}
const settingsRow = ({realized_prices,...row})=>({...row,scenario:validateScenario(JSON.parse(row.scenario)),realizedPrices:realized_prices?JSON.parse(realized_prices):null});
const settingsSQL = "SELECT s.*,c.deadline,c.remaining,c.resume_phase,r.prices AS realized_prices FROM stock_settings s JOIN stock_clock c ON c.id=s.id JOIN stock_realization r ON r.id=s.id WHERE s.id=1";
const fillFields = "id,symbol,side,quantity,price,fee,round_index,created";
class StockService {
  constructor(db,env){this.db=db;this.env=env;}
  stmt(sql,...args){return this.db.prepare(sql).bind(...args);}
  async rows(sql,...args){return (await this.stmt(sql,...args).all()).results;}
  one(sql,...args){return this.stmt(sql,...args).first();}
  async settings(){return settingsRow(await this.one(settingsSQL));}
  async transition(s, plan, action) {
    const op = crypto.randomUUID();
    const result = await this.db.batch([
      this.stmt("UPDATE stock_settings SET phase=?,round_index=?,version=version+1,revision=revision+1,operation_id=? WHERE id=1 AND version=?", plan.phase,plan.round_index,op,s.version),
      this.stmt("UPDATE stock_clock SET deadline=?,remaining=?,resume_phase=? WHERE id=1 AND EXISTS(SELECT 1 FROM stock_settings WHERE operation_id=?)",plan.deadline,plan.remaining,plan.resume_phase,op),
      ...(action==="start"?[this.stmt("UPDATE stock_realization SET prices=? WHERE id=1 AND EXISTS(SELECT 1 FROM stock_settings WHERE operation_id=?)",JSON.stringify(realizePrices(s.scenario)),op)]:[]),
      this.audit(action,{round:plan.round_index+1,phase:plan.phase},op)
    ]);
    return !!result[0].meta.changes;
  }
  async syncClock() {
    // A long offline interval can cross every stage. Bound catch-up by the maximum
    // scenario length; simultaneous requests arbitrate each transition using CAS.
    for(let i=0;i<42;i++) {
      const s=await this.settings(),now=Date.now();
      if(!["open","briefing"].includes(s.phase) || s.deadline==null || s.deadline>now)return;
      await this.transition(s,nextStage(s,s.deadline),"auto_stage");
    }
    fail("活动正在同步，请稍后重试。",503);
  }
  audit(action,detail,operation){return this.stmt("INSERT INTO stock_audit(action,detail,created) SELECT ?,?,? FROM stock_settings WHERE id=1 AND operation_id=?",action,JSON.stringify(detail),Date.now(),operation);}
  async publicState(){
    const data=await this.db.batch([this.stmt(settingsSQL),this.stmt("SELECT id,nickname,cash FROM stock_players WHERE joined=1"),this.stmt("SELECT * FROM stock_positions WHERE quantity>0")]);
    const s=settingsRow(data[0].results[0]);
    return {name:s.scenario.name,notice:s.scenario.notice,timing:publicTiming(s),quoteRound:quoteRound(s)+1,phase:s.phase,round:s.round_index+1,totalRounds:s.scenario.rounds.length,version:s.version,revision:s.revision,initialCash:INITIAL_CASH,feeRate:.001,roundTitle:s.scenario.rounds[s.round_index].title,news:s.scenario.rounds.slice(0,s.round_index+1).map((r,i)=>({round:i+1,title:r.title,text:r.news,bulletins:r.bulletins})).reverse(),stocks:quotes(s),ranking:ranking(s,data[1].results,data[2].results)};
  }
  async personal(id){
    const data=await this.db.batch([this.stmt("SELECT id,nickname,cash FROM stock_players WHERE id=?",id),this.stmt("SELECT symbol,quantity,cost FROM stock_positions WHERE player_id=? AND quantity>0",id),this.stmt(`SELECT ${fillFields} FROM stock_trades WHERE player_id=? ORDER BY id DESC LIMIT 200`,id)]);
    return {...data[0].results[0],positions:data[1].results,trades:data[2].results};
  }
  async auth(request,role,required=true){
    const raw=cookie(request,role==="admin"?"stock_host_session":"stock_player_session");
    const session=raw&&await this.one("SELECT * FROM stock_sessions WHERE hash=? AND role=? AND expires>?",await hash(raw),role,Date.now());
    if(!session&&required)fail(role==="admin"?"请先验证主持人密码。":"请先使用参与码登录。",401);
    return session||null;
  }
  async throttle(request,kind,limit){
    const bucket=`${kind}:${await hash(request.headers.get("CF-Connecting-IP")||"local")}:${Math.floor(Date.now()/60000)}`;
    const result=await this.db.batch([this.stmt("DELETE FROM stock_attempts WHERE expires<?",Date.now()),this.stmt("INSERT INTO stock_attempts VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1 RETURNING count",bucket,Date.now()+120000)]);
    if(result[1].results[0].count>limit)fail("尝试过于频繁，请一分钟后再试。",429);
  }
  async trade(request){
    const session=await this.auth(request,"player"),d=await body(request);
    if(!Number.isSafeInteger(d.version)||d.version<1)fail("缺少有效行情版本，请刷新后重新下单。",409);
    if(typeof d.symbol!=="string"||!["buy","sell"].includes(d.side)||!Number.isSafeInteger(d.quantity)||d.quantity<1||d.quantity>1000000||typeof d.requestId!=="string"||!/^[\w-]{8,80}$/.test(d.requestId))fail("交易参数不正确。");
    const fingerprint=JSON.stringify([d.symbol,d.side,d.quantity,d.version]),s=await this.settings(),quote=quotes(s).find(q=>q.symbol===d.symbol);
    if(!quote)fail("股票不存在。");
    const amount=quote.price*d.quantity,fee=Math.max(1,Math.round(amount/1000)),execution=crypto.randomUUID(),now=Date.now();
    const claim=this.stmt(`INSERT INTO stock_trades(player_id,request_id,fingerprint,symbol,side,quantity,price,fee,round_index,created,execution_token)
      SELECT ?,?,?,?,?,?,?,?,?,?,? FROM stock_settings WHERE id=1 AND phase='open' AND version=?
      AND NOT EXISTS(SELECT 1 FROM stock_clock WHERE id=1 AND deadline<=CAST((julianday('now')-2440587.5)*86400000 AS INTEGER))
      AND EXISTS(SELECT 1 FROM stock_players WHERE id=? AND cash>=?)
      AND (?='buy' OR EXISTS(SELECT 1 FROM stock_positions WHERE player_id=? AND symbol=? AND quantity>=?))
      ON CONFLICT(player_id,request_id) DO NOTHING`,session.player_id,d.requestId,fingerprint,d.symbol,d.side,d.quantity,quote.price,fee,s.round_index,now,execution,d.version,session.player_id,d.side==="buy"?amount+fee:0,d.side,session.player_id,d.symbol,d.quantity);
    // Every cash/position write is gated by the newly claimed, unapplied fill. The whole batch
    // commits atomically. A repeated request, including a replay of this batch, cannot apply twice.
    const gate="EXISTS(SELECT 1 FROM stock_trades WHERE execution_token=? AND applied=0)";
    const positionWrite=d.side==="buy"
      ?this.stmt(`INSERT INTO stock_positions SELECT ?,?,?,? WHERE ${gate} ON CONFLICT(player_id,symbol) DO UPDATE SET quantity=quantity+excluded.quantity,cost=cost+excluded.cost`,session.player_id,d.symbol,d.quantity,amount+fee,execution)
      :this.stmt(`UPDATE stock_positions SET cost=CASE WHEN quantity=? THEN 0 ELSE CAST(ROUND(cost*(quantity-?)*1.0/quantity) AS INTEGER) END,quantity=quantity-? WHERE player_id=? AND symbol=? AND ${gate}`,d.quantity,d.quantity,d.quantity,session.player_id,d.symbol,execution);
    const result=await this.db.batch([
      claim,
      this.stmt(`UPDATE stock_players SET cash=cash+? WHERE id=? AND ${gate}`,d.side==="buy"?-amount-fee:amount-fee,session.player_id,execution),positionWrite,
      this.stmt(`UPDATE stock_settings SET revision=revision+1 WHERE id=1 AND ${gate}`,execution),
      this.stmt("UPDATE stock_trades SET applied=1 WHERE execution_token=? AND applied=0",execution),
      this.stmt(`SELECT ${fillFields},fingerprint FROM stock_trades WHERE player_id=? AND request_id=?`,session.player_id,d.requestId)
    ]);
    const stored=result.at(-1).results[0];
    if(!stored){
      await this.syncClock();
      const current=await this.settings();
      if(current.phase!=="open")fail("当前不在交易时间，请等待主持人开放。",409);
      if(current.version!==d.version)fail("行情已经更新，请查看最新价格后重新下单。",409);
      const account=await this.one("SELECT cash FROM stock_players WHERE id=?",session.player_id);
      if(d.side==="buy"&&account.cash<amount+fee)fail("可用资金不足，请减少买入数量。");
      if(d.side==="sell")fail("可卖数量不足。");
      fail("账户状态已更新，请重新确认委托。",409);
    }
    if(stored.fingerprint!==fingerprint)fail("订单编号已用于其他交易。",409);
    const {fingerprint:ignored,...trade}=stored;
    return json({trade,player:await this.personal(session.player_id)});
  }
  async route(request){
    const url=new URL(request.url),path=url.pathname.replace(/^\/stock/,""),method=request.method;
    if(method==="GET"&&path==="/api/status")return json(await this.one("SELECT revision FROM stock_settings WHERE id=1"));
    if(method==="GET"&&path==="/api/state")return json(await this.publicState());
    if(method==="GET"&&path==="/api/me"){const session=await this.auth(request,"player",false);return json(session?await this.personal(session.player_id):null);}
    if(method==="POST"&&path==="/api/join"){
      await this.throttle(request,"join",240);
      const d=await body(request),code=typeof d.code==="string"?d.code.replace(/[\s-]/g,"").toUpperCase():"";
      if(!/^[A-Z0-9]{12}$/.test(code))fail("请输入有效的 12 位参与码。");
      const p=await this.one("SELECT id FROM stock_players WHERE code_hash=?",await hash(code));
      if(!p)fail("参与码无效，请向主持人确认。",401);
      const nickname=typeof d.nickname==="string"?d.nickname.trim():"";
      if(nickname.length>20)fail("昵称请保持在 20 字以内。");
      const raw=token(),digest=await hash(raw);
      const result=await this.db.batch([
        this.stmt("UPDATE stock_players SET joined=1,nickname=CASE WHEN ?='' THEN nickname ELSE ? END WHERE id=? AND (joined=1 OR EXISTS(SELECT 1 FROM stock_settings WHERE id=1 AND phase!='ended'))",nickname,nickname,p.id),
        this.stmt("DELETE FROM stock_sessions WHERE expires<?",Date.now()),
        this.stmt("INSERT INTO stock_sessions SELECT ?,'player',id,? FROM stock_players WHERE id=? AND joined=1",digest,Date.now()+SESSION_AGE*1000,p.id),
        this.stmt("UPDATE stock_settings SET revision=revision+1 WHERE id=1 AND EXISTS(SELECT 1 FROM stock_sessions WHERE hash=?)",digest)
      ]);
      if(!result[0].meta.changes)fail("比赛已结束，不能再新加入。已有账户仍可查看成绩。",409);
      return json(await this.personal(p.id),200,{"Set-Cookie":sessionCookie(request,"player",raw)});
    }
    if(method==="POST"&&path==="/api/logout"){
      await body(request);const role=url.searchParams.get("role")==="admin"?"admin":"player",raw=cookie(request,role==="admin"?"stock_host_session":"stock_player_session");
      if(raw)await this.stmt("DELETE FROM stock_sessions WHERE hash=?",await hash(raw)).run();
      return json({ok:true},200,{"Set-Cookie":sessionCookie(request,role,"",0)});
    }
    if(method==="POST"&&path==="/api/trade")return this.trade(request);
    if(method==="POST"&&path==="/api/admin/login"){
      await this.throttle(request,"admin",8);const d=await body(request);
      if(!this.env.STOCK_ADMIN_PASSWORD)fail("主持人密码尚未配置，请先设置 STOCK_ADMIN_PASSWORD。",503);
      const a=await hash(String(d.password||"")),b=await hash(this.env.STOCK_ADMIN_PASSWORD);let difference=0;
      for(let i=0;i<a.length;i++)difference|=a.charCodeAt(i)^b.charCodeAt(i);
      if(difference)fail("密码不正确。",401);
      const raw=token();
      await this.db.batch([this.stmt("DELETE FROM stock_sessions WHERE expires<?",Date.now()),this.stmt("INSERT INTO stock_sessions VALUES(?,'admin',NULL,?)",await hash(raw),Date.now()+SESSION_AGE*1000)]);
      return json({ok:true},200,{"Set-Cookie":sessionCookie(request,"admin",raw)});
    }
    if(path.startsWith("/api/admin/")){
      await this.auth(request,"admin");
      if(method==="GET"&&path==="/api/admin/state"){
        const data=await this.db.batch([this.stmt(settingsSQL),this.stmt("SELECT id,nickname,joined FROM stock_players"),this.stmt("SELECT * FROM stock_audit ORDER BY id DESC LIMIT 30")]);
        return json({...settingsRow(data[0].results[0]),players:data[1].results,audit:data[2].results});
      }
      if(method==="POST"&&path==="/api/admin/participants"){
        const d=await body(request);if(!Number.isInteger(d.count)||d.count<1||d.count>100)fail("每批可生成 1–100 个参与码。");
        const letters="ABCDEFGHJKLMNPQRSTUVWXYZ23456789",codes=[];
        for(let i=0;i<d.count;i++){const code=[...crypto.getRandomValues(new Uint8Array(12))].map(b=>letters[b%32]).join("");codes.push({id:crypto.randomUUID(),code,digest:await hash(code)});}
        const op=crypto.randomUUID(),inserts=[];
        for(let i=0;i<codes.length;i+=20){const group=codes.slice(i,i+20),values=group.map(()=>"(?,?,?,?)").join(","),args=group.flatMap(c=>[c.id,`投资者 ${c.id.slice(0,6)}`,c.digest,INITIAL_CASH]);
          inserts.push(this.stmt(`INSERT INTO stock_players(id,nickname,code_hash,cash) SELECT column1,column2,column3,column4 FROM (VALUES ${values}) WHERE EXISTS(SELECT 1 FROM stock_settings WHERE id=1 AND operation_id=?)`,...args,op));}
        const result=await this.db.batch([this.stmt("UPDATE stock_settings SET operation_id=?,revision=revision+1 WHERE id=1 AND phase!='ended' AND (SELECT COUNT(*) FROM stock_players)+?<=200",op,codes.length),...inserts,this.audit("create_participants",{count:codes.length},op)]);
        if(!result[0].meta.changes)fail("比赛已结束或参赛名额超过 200 人。",409);
        return json({codes:codes.map(({id,code})=>({id,code}))});
      }
      if(method==="POST"&&path==="/api/admin/control"){
        const d=await body(request),s=await this.settings();if(d.version!==s.version)fail("活动状态已变化，请刷新后操作。",409);
        let plan;
        try { plan=controlTransition(s,d.action,Date.now()); } catch(e) { fail(e.message,409); }
        if(!await this.transition(s,plan,d.action))fail("活动状态已变化，请刷新后操作。",409);
        return json(await this.publicState());
      }
      if(method==="POST"&&path==="/api/admin/scenario"){
        const d=await body(request);let scenario;try{scenario=validateScenario(d.scenario);}catch(e){fail(e.message);}
        if(!Number.isSafeInteger(d.version)||d.version<1)fail("缺少有效剧本版本，请刷新后重试。",409);
        const op=crypto.randomUUID(),result=await this.db.batch([this.stmt("UPDATE stock_settings SET scenario=?,version=version+1,revision=revision+1,operation_id=? WHERE id=1 AND phase='waiting' AND version=?",JSON.stringify(scenario),op,d.version),this.audit("scenario",{name:scenario.name,rounds:scenario.rounds.length},op)]);
        if(!result[0].meta.changes)fail("开赛后不能修改剧本，或剧本版本已更新。",409);
        return json({ok:true});
      }
      if(method==="GET"&&path==="/api/admin/export"){
        const kind=url.searchParams.get("kind"),rows=kind==="trades"
          ?[["成交编号","参与者","股票","方向","数量","成交价（元）","手续费（元）","轮次","时间"],...(await this.rows("SELECT t.*,p.nickname FROM stock_trades t JOIN stock_players p ON p.id=t.player_id ORDER BY t.id")).map(t=>[t.id,t.nickname,t.symbol,t.side==="buy"?"买入":"卖出",t.quantity,t.price/100,t.fee/100,t.round_index+1,new Date(t.created).toISOString()])]
          :[["名次","参与者","总资产（元）","收益率"],...(await this.publicState()).ranking.map(p=>[p.rank,p.nickname,p.assets/100,`${(p.returnRate*100).toFixed(2)}%`])];
        const csv="\ufeff"+rows.map(row=>row.map(v=>{let s=String(v);if(/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';}).join(",")).join("\r\n");
        return new Response(csv,{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="${kind==="trades"?"trades":"ranking"}.csv"`,"Cache-Control":"no-store"}});
      }
    }
    fail("接口不存在。",404);
  }
}
export async function stockAPI(request,env){
  try{
    const url=new URL(request.url),origin=request.headers.get("Origin");
    if((origin&&origin!==url.origin)||request.headers.get("Sec-Fetch-Site")==="cross-site")fail("不允许跨站请求。",403);
    if(!["GET","POST"].includes(request.method))fail("请求方法不支持。",405);
    const service=new StockService(await database(env.STOCK_DB),env);
    await service.syncClock();
    return await service.route(request);
  }catch(e){
    if(!(e instanceof HttpError))console.error("Stock request failed",e);
    return json({error:e instanceof HttpError?e.message:"股票服务暂时不可用，请检查 STOCK_DB 绑定后重试。"},e.status||503);
  }
}
