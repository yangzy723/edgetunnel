import { DurableObject } from "cloudflare:workers";
import { defaultScenario, validateScenario } from "./scenario.js";

const INITIAL_CASH = 10000000; // ¥100,000, in cents
const SESSION_AGE = 86400 * 2;
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
});
class HttpError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const fail = (message, status = 400) => { throw new HttpError(message, status); };
const hash = async value => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map(b => b.toString(16).padStart(2, "0")).join("");
const token = () => crypto.randomUUID() + crypto.randomUUID();
function cookie(request, name) {
  return request.headers.get("Cookie")?.split(";").map(x => x.trim()).find(x => x.startsWith(name + "="))?.slice(name.length + 1) || "";
}
function sessionCookie(request, role, value, age = SESSION_AGE) {
  return `${role === "admin" ? "host_session" : "player_session"}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return json({ error: "不允许跨站请求。" }, 403);
    if (!["GET", "POST"].includes(request.method)) return json({ error: "请求方法不支持。" }, 405);
    // One authoritative ledger per contest; changing CONTEST_ID creates a separate contest.
    return env.ROOM.get(env.ROOM.idFromName(env.CONTEST_ID || "first-event")).fetch(request);
  }
};

export class ContestRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.storage.transactionSync(() => {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), scenario TEXT NOT NULL, phase TEXT NOT NULL, round_index INTEGER NOT NULL, version INTEGER NOT NULL)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, nickname TEXT NOT NULL, code_hash TEXT UNIQUE NOT NULL, cash INTEGER NOT NULL CHECK(cash>=0), joined INTEGER NOT NULL DEFAULT 0)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, role TEXT NOT NULL, player_id TEXT, expires INTEGER NOT NULL)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS positions (player_id TEXT NOT NULL, symbol TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>=0), cost INTEGER NOT NULL CHECK(cost>=0), PRIMARY KEY(player_id,symbol))`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS trades (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, symbol TEXT NOT NULL, side TEXT NOT NULL, quantity INTEGER NOT NULL, price INTEGER NOT NULL, fee INTEGER NOT NULL, round_index INTEGER NOT NULL, created INTEGER NOT NULL, UNIQUE(player_id,request_id))`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, detail TEXT NOT NULL, created INTEGER NOT NULL)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS attempts (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL)`);
      this.sql.exec("INSERT OR IGNORE INTO settings VALUES (1, ?, 'waiting', 0, 1)", JSON.stringify(defaultScenario));
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  rows(query, ...args) { return this.sql.exec(query, ...args).toArray(); }
  one(query, ...args) { return this.rows(query, ...args)[0]; }
  settings() {
    const s = this.one("SELECT * FROM settings WHERE id=1");
    return { ...s, scenario: JSON.parse(s.scenario) };
  }
  audit(action, detail) { this.sql.exec("INSERT INTO audit(action,detail,created) VALUES(?,?,?)", action, JSON.stringify(detail), Date.now()); }
  async auth(request, role, required = true) {
    const raw = cookie(request, role === "admin" ? "host_session" : "player_session");
    const session = raw && this.one("SELECT * FROM sessions WHERE hash=? AND role=? AND expires>?", await hash(raw), role, Date.now());
    if (!session && required) fail(role === "admin" ? "请先验证主持人密码。" : "请先使用参与码登录。", 401);
    return session || null;
  }
  async throttle(request, kind, limit) {
    const bucket = `${kind}:${await hash(request.headers.get("CF-Connecting-IP") || "local")}:${Math.floor(Date.now() / 60000)}`;
    this.sql.exec("DELETE FROM attempts WHERE expires<?", Date.now());
    this.sql.exec("INSERT INTO attempts VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1", bucket, Date.now() + 120000);
    if (this.one("SELECT count FROM attempts WHERE bucket=?", bucket).count > limit) fail("尝试过于频繁，请一分钟后再试。", 429);
  }
  quotes(s = this.settings()) {
    return s.scenario.stocks.map((stock, i) => ({
      ...stock, price: s.scenario.rounds[s.round_index].prices[i],
      previous: s.scenario.rounds[Math.max(0, s.round_index - 1)].prices[i],
      history: s.scenario.rounds.slice(0, s.round_index + 1).map((r, n) => ({ round: n + 1, price: r.prices[i] }))
    }));
  }
  ranking(s = this.settings()) {
    const prices = new Map(this.quotes(s).map(q => [q.symbol, q.price]));
    const values = new Map();
    for (const p of this.rows("SELECT * FROM positions")) values.set(p.player_id, (values.get(p.player_id) || 0) + p.quantity * (prices.get(p.symbol) || 0));
    const players = this.rows("SELECT id,nickname,cash FROM players WHERE joined=1").map(p => ({
      id: p.id, nickname: p.nickname, assets: p.cash + (values.get(p.id) || 0),
      returnRate: (p.cash + (values.get(p.id) || 0) - INITIAL_CASH) / INITIAL_CASH
    })).sort((a,b) => b.assets - a.assets || a.id.localeCompare(b.id));
    let rank = 0, previous = null;
    return players.map((p, i) => { if (p.assets !== previous) rank = i + 1; previous = p.assets; return { ...p, rank }; });
  }
  publicState() {
    const s = this.settings();
    return {
      name: s.scenario.name, phase: s.phase, round: s.round_index + 1, totalRounds: s.scenario.rounds.length,
      version: s.version, initialCash: INITIAL_CASH, feeRate: 0.001,
      roundTitle: s.scenario.rounds[s.round_index].title,
      news: s.scenario.rounds.slice(0, s.round_index + 1).map((r,i) => ({ round: i+1, title: r.title, text: r.news })).reverse(),
      stocks: this.quotes(s), ranking: this.ranking(s)
    };
  }
  personal(id) {
    const p = this.one("SELECT id,nickname,cash FROM players WHERE id=?", id);
    return { ...p, positions: this.rows("SELECT symbol,quantity,cost FROM positions WHERE player_id=? AND quantity>0", id), trades: this.rows("SELECT id,symbol,side,quantity,price,fee,round_index,created FROM trades WHERE player_id=? ORDER BY id DESC LIMIT 200", id) };
  }
  broadcast() {
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send('{"type":"refresh"}'); } catch { try { ws.close(1011, "Reconnect"); } catch {} }
    }
  }
  async fetch(request) {
    try { return await this.route(request); }
    catch (e) {
      if (!(e instanceof HttpError)) console.error("Contest request failed", e);
      return json({ error: e instanceof HttpError ? e.message : "服务暂时不可用，请稍后重试。" }, e.status || 500);
    }
  }
  async route(request) {
    const url = new URL(request.url), path = url.pathname, method = request.method;
    if (method === "GET" && path === "/api/state") return json(this.publicState());
    if (method === "GET" && path === "/api/events") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") fail("需要 WebSocket 连接。", 426);
      if (this.ctx.getWebSockets().length >= 250) fail("实时连接已满，请稍后重试。", 503);
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (method === "GET" && path === "/api/me") {
      const session = await this.auth(request, "player", false);
      return json(session ? this.personal(session.player_id) : null);
    }
    if (method === "POST" && path === "/api/join") {
      // A venue often shares one public IP; allow the whole audience to enter together.
      await this.throttle(request, "join", 240);
      const data = await body(request);
      const code = typeof data.code === "string" ? data.code.replace(/[\s-]/g, "").toUpperCase() : "";
      if (!/^[A-Z0-9]{12}$/.test(code)) fail("请输入有效的 12 位参与码。");
      const p = this.one("SELECT * FROM players WHERE code_hash=?", await hash(code));
      if (!p) fail("参与码无效，请向主持人确认。", 401);
      const nickname = typeof data.nickname === "string" ? data.nickname.trim() : "";
      if (nickname.length > 20) fail("昵称请保持在 20 字以内。");
      const raw = token(), digest = await hash(raw);
      this.ctx.storage.transactionSync(() => {
        if (!p.joined && this.settings().phase === "ended") fail("比赛已结束，不能再新加入。已有账户仍可查看成绩。", 409);
        this.sql.exec("UPDATE players SET joined=1,nickname=? WHERE id=?", nickname || p.nickname, p.id);
        this.sql.exec("DELETE FROM sessions WHERE expires<?", Date.now());
        this.sql.exec("INSERT INTO sessions VALUES(?, 'player', ?, ?)", digest, p.id, Date.now() + SESSION_AGE * 1000);
      });
      this.broadcast();
      return json(this.personal(p.id), 200, { "Set-Cookie": sessionCookie(request, "player", raw) });
    }
    if (method === "POST" && path === "/api/logout") {
      await body(request);
      const role = url.searchParams.get("role") === "admin" ? "admin" : "player";
      const raw = cookie(request, role === "admin" ? "host_session" : "player_session");
      if (raw) this.sql.exec("DELETE FROM sessions WHERE hash=?", await hash(raw));
      return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(request, role, "", 0) });
    }
    if (method === "POST" && path === "/api/trade") {
      const session = await this.auth(request, "player"), d = await body(request);
      if (typeof d.symbol !== "string" || !["buy", "sell"].includes(d.side) || !Number.isSafeInteger(d.quantity) || d.quantity < 1 || d.quantity > 1000000 || typeof d.requestId !== "string" || !/^[\w-]{8,80}$/.test(d.requestId)) fail("交易参数不正确。");
      const fingerprint = JSON.stringify([d.symbol, d.side, d.quantity, d.version]);
      let trade;
      this.ctx.storage.transactionSync(() => {
        // Retry lookup comes first: an accepted order remains accepted even after the round closes.
        const old = this.one("SELECT * FROM trades WHERE player_id=? AND request_id=?", session.player_id, d.requestId);
        if (old) { if (old.fingerprint !== fingerprint) fail("订单编号已用于其他交易。", 409); trade = old; return; }
        const s = this.settings();
        if (s.phase !== "open") fail("当前不在交易时间，请等待主持人开放。", 409);
        if (d.version !== s.version) fail("行情已经更新，请查看最新价格后重新下单。", 409);
        const quote = this.quotes(s).find(q => q.symbol === d.symbol);
        if (!quote) fail("股票不存在。");
        const amount = quote.price * d.quantity, fee = Math.max(1, Math.round(amount / 1000));
        const player = this.one("SELECT cash FROM players WHERE id=?", session.player_id);
        const position = this.one("SELECT * FROM positions WHERE player_id=? AND symbol=?", session.player_id, d.symbol) || { quantity: 0, cost: 0 };
        if (d.side === "buy") {
          if (player.cash < amount + fee) fail("可用资金不足，请减少买入数量。");
          this.sql.exec("UPDATE players SET cash=cash-? WHERE id=?", amount+fee, session.player_id);
          this.sql.exec("INSERT INTO positions VALUES(?,?,?,?) ON CONFLICT(player_id,symbol) DO UPDATE SET quantity=quantity+excluded.quantity,cost=cost+excluded.cost", session.player_id, d.symbol, d.quantity, amount+fee);
        } else {
          if (position.quantity < d.quantity) fail("可卖数量不足。");
          const remaining = position.quantity - d.quantity;
          this.sql.exec("UPDATE players SET cash=cash+? WHERE id=?", amount-fee, session.player_id);
          this.sql.exec("UPDATE positions SET quantity=?,cost=? WHERE player_id=? AND symbol=?", remaining, remaining ? Math.round(position.cost * remaining / position.quantity) : 0, session.player_id, d.symbol);
        }
        this.sql.exec("INSERT INTO trades(player_id,request_id,fingerprint,symbol,side,quantity,price,fee,round_index,created) VALUES(?,?,?,?,?,?,?,?,?,?)", session.player_id, d.requestId, fingerprint, d.symbol, d.side, d.quantity, quote.price, fee, s.round_index, Date.now());
        trade = this.one("SELECT id,symbol,side,quantity,price,fee,round_index,created FROM trades WHERE player_id=? AND request_id=?", session.player_id, d.requestId);
      });
      // Return only public fill fields, including on replay.
      const { id,symbol,side,quantity,price,fee,round_index,created } = trade;
      this.broadcast();
      return json({ trade: { id,symbol,side,quantity,price,fee,round_index,created }, player: this.personal(session.player_id) });
    }
    if (method === "POST" && path === "/api/admin/login") {
      await this.throttle(request, "admin", 8);
      const d = await body(request);
      if (!this.env.STOCK_ADMIN_PASSWORD) fail("主持人密码尚未配置，请先设置 STOCK_ADMIN_PASSWORD。", 503);
      const a = await hash(String(d.password || "")), b = await hash(this.env.STOCK_ADMIN_PASSWORD);
      let difference = 0; for (let i=0; i<a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
      if (difference) fail("密码不正确。", 401);
      const raw = token();
      this.sql.exec("DELETE FROM sessions WHERE expires<?", Date.now());
      this.sql.exec("INSERT INTO sessions VALUES(?, 'admin', NULL, ?)", await hash(raw), Date.now()+SESSION_AGE*1000);
      return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(request, "admin", raw) });
    }
    if (path.startsWith("/api/admin/")) {
      await this.auth(request, "admin");
      if (method === "GET" && path === "/api/admin/state") {
        return json({ ...this.settings(), players: this.rows("SELECT id,nickname,joined FROM players"), audit: this.rows("SELECT * FROM audit ORDER BY id DESC LIMIT 30") });
      }
      if (method === "POST" && path === "/api/admin/participants") {
        const d = await body(request);
        if (!Number.isInteger(d.count) || d.count < 1 || d.count > 100) fail("每批可生成 1–100 个参与码。");
        const codes = [];
        const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        for (let i=0; i<d.count; i++) {
          const code = [...crypto.getRandomValues(new Uint8Array(12))].map(b => letters[b % 32]).join("");
          codes.push({ id: crypto.randomUUID(), code, digest: await hash(code) });
        }
        this.ctx.storage.transactionSync(() => {
          const count = this.one("SELECT COUNT(*) AS n FROM players").n;
          if (count + codes.length > 200) fail("本场最多支持 200 个参与名额。");
          if (this.settings().phase === "ended") fail("比赛已经结束，不能添加参与名额。", 409);
          codes.forEach((c,i) => this.sql.exec("INSERT INTO players(id,nickname,code_hash,cash) VALUES(?,?,?,?)", c.id, `投资者 ${count+i+1}`, c.digest, INITIAL_CASH));
          this.audit("create_participants", { count: codes.length });
        });
        return json({ codes: codes.map(({id,code}) => ({ id, code })) });
      }
      if (method === "POST" && path === "/api/admin/control") {
        const d = await body(request);
        this.ctx.storage.transactionSync(() => {
          const s = this.settings();
          if (d.version !== s.version) fail("活动状态已变化，请刷新后操作。", 409);
          let phase = s.phase, round = s.round_index;
          if (d.action === "start" && phase === "waiting") phase = "open";
          else if (d.action === "pause" && phase === "open") phase = "paused";
          else if (d.action === "resume" && phase === "paused") phase = "open";
          else if (d.action === "next" && phase === "paused" && round < s.scenario.rounds.length-1) round++;
          else if (d.action === "end" && phase === "paused") phase = "ended";
          else fail("当前状态不支持此操作。请先暂停交易，再切换行情或结束比赛。", 409);
          this.sql.exec("UPDATE settings SET phase=?,round_index=?,version=version+1 WHERE id=1", phase, round);
          this.audit(d.action, { round: round+1 });
        });
        this.broadcast(); return json(this.publicState());
      }
      if (method === "POST" && path === "/api/admin/scenario") {
        const d = await body(request);
        let scenario; try { scenario = validateScenario(d.scenario); } catch (e) { fail(e.message); }
        this.ctx.storage.transactionSync(() => {
          const s = this.settings();
          if (s.phase !== "waiting") fail("开赛后不能修改剧本。", 409);
          if (d.version !== s.version) fail("剧本已被更新，请刷新后再保存。", 409);
          this.sql.exec("UPDATE settings SET scenario=?,version=version+1 WHERE id=1", JSON.stringify(scenario));
          this.audit("scenario", { name: scenario.name, rounds: scenario.rounds.length });
        });
        this.broadcast(); return json({ ok:true });
      }
      if (method === "GET" && path === "/api/admin/export") {
        const kind = url.searchParams.get("kind");
        const rows = kind === "trades"
          ? [["成交编号","参与者","股票","方向","数量","成交价（元）","手续费（元）","轮次","时间"], ...this.rows("SELECT t.*,p.nickname FROM trades t JOIN players p ON p.id=t.player_id ORDER BY t.id").map(t => [t.id,t.nickname,t.symbol,t.side === "buy" ? "买入" : "卖出",t.quantity,t.price/100,t.fee/100,t.round_index+1,new Date(t.created).toISOString()])]
          : [["名次","参与者","总资产（元）","收益率"], ...this.ranking().map(p => [p.rank,p.nickname,p.assets/100,`${(p.returnRate*100).toFixed(2)}%`])];
        const csv = "\ufeff" + rows.map(row => row.map(v => { let s = String(v); if (/^[=+@\-\t\r]/.test(s)) s = "'"+s; return '"'+s.replaceAll('"','""')+'"'; }).join(",")).join("\r\n");
        return new Response(csv, { headers: { "Content-Type":"text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${kind === "trades" ? "trades" : "ranking"}.csv"`, "Cache-Control":"no-store" } });
      }
    }
    fail("接口不存在。", 404);
  }
  webSocketMessage(ws, message) { if (message !== "ping") ws.send('{"type":"refresh"}'); }
  webSocketClose(ws, code, reason, wasClean) { try { ws.close(code === 1006 ? 1000 : code, reason); } catch {} }
  webSocketError(ws) { try { ws.close(1011, "Reconnect"); } catch {} }
}
