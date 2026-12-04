import { DRAW_DEFAULTS, validateDrawConfig, pickDrawGift } from './model.js';

const VISITOR_COOKIE = '__Host-draw_visitor';
const ADMIN_COOKIE = '__Host-draw_admin';
const validRequestId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const cookieValue = (request,name) => (request.headers.get('Cookie') || '').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1);
const cookie = (name,value,age) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const GRAND_AWARDED = "EXISTS(SELECT 1 FROM draw_mystery_visitors WHERE json_extract(result,'$.winner.id')='grand')";
const SELECT = `SELECT revision, config, updated_at, generation, ${GRAND_AWARDED} AS grand_awarded FROM draw_config JOIN draw_campaign USING(id) WHERE id = 1`;
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}
});
const data = row => ({revision:row.revision,config:validateDrawConfig(JSON.parse(row.config)),updatedAt:row.updated_at,generation:row.generation,grandAwarded:!!row.grand_awarded});
const initialized = new WeakMap();

async function database(binding) {
  if (!binding) throw Error('DATABASE');
  const db = binding.withSession('first-primary');
  if (!initialized.has(binding)) {
    const ready = (async () => {
      await db.prepare('CREATE TABLE IF NOT EXISTS draw_config (id INTEGER PRIMARY KEY CHECK(id = 1), revision INTEGER NOT NULL, config TEXT NOT NULL, updated_at TEXT NOT NULL)').run();
      await db.prepare('CREATE TABLE IF NOT EXISTS draw_mystery_visitors (id TEXT PRIMARY KEY, result TEXT)').run();
      await db.prepare('CREATE TABLE IF NOT EXISTS draw_campaign (id INTEGER PRIMARY KEY CHECK(id=1), generation INTEGER NOT NULL, last_reset TEXT, operation_id TEXT)').run();
      await db.prepare('INSERT OR IGNORE INTO draw_campaign(id,generation) VALUES(1,1)').run();
      await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS draw_one_mystery_grand ON draw_mystery_visitors(json_extract(result,'$.winner.id')) WHERE json_extract(result,'$.winner.id')='grand'").run();
      await db.prepare('CREATE TABLE IF NOT EXISTS draw_auth_attempts (id TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL)').run();
      await db.prepare('INSERT OR IGNORE INTO draw_config (id, revision, config, updated_at) VALUES (1, 1, ?, ?)')
        .bind(JSON.stringify(DRAW_DEFAULTS),new Date().toISOString()).run();
    })();
    initialized.set(binding, ready);
    ready.catch(() => initialized.delete(binding));
  }
  await initialized.get(binding);
  return db;
}
async function body(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw Error('JSON');
  const reader = request.body?.getReader();
  if (!reader) throw Error('JSON');
  let length = 0; const chunks = [];
  while (true) {
    const {done,value} = await reader.read(); if(done) break;
    length += value.byteLength;
    if(length > 24000) { await reader.cancel(); throw Error('TOO_LARGE'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length); let offset = 0;
  for(const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes));
}
const encode = value => new TextEncoder().encode(value);
const hex = bytes => [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2,'0')).join('');
async function digest(text) { return hex(await crypto.subtle.digest('SHA-256',encode(text))); }
function equal(a,b) {
  if(a.length !== b.length) return false;
  let diff = 0; for(let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i);
  return diff === 0;
}
async function signature(password,message) {
  const key = await crypto.subtle.importKey('raw',encode(password),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return hex(await crypto.subtle.sign('HMAC',key,encode('draw-admin-v1:' + message)));
}
async function authorized(request,password) {
  const token = cookieValue(request,ADMIN_COOKIE);
  if(!token || token.length > 160) return false;
  const [expiry,nonce,mac,...rest] = token.split('.');
  const now = Math.floor(Date.now()/1000);
  if(rest.length || !/^\d{10}$/.test(expiry) || !/^[a-f0-9]{32}$/.test(nonce || '') || !/^[a-f0-9]{64}$/.test(mac || '') || Number(expiry) <= now || Number(expiry) > now+1800) return false;
  return equal(mac,await signature(password,expiry+'.'+nonce));
}
function pick(count) {
  const random = new Uint32Array(1), limit = Math.floor(4294967296/count)*count;
  do { crypto.getRandomValues(random); } while(random[0]>=limit);
  return random[0]%count;
}

export async function drawAPI(request,env) {
  const url = new URL(request.url), path = url.pathname, method = request.method;
  const methods = path === '/draw/api/config' ? ['GET','PUT'] : path === '/draw/api/auth' ? ['GET','POST','DELETE'] : ['/draw/api/draw','/draw/api/reset'].includes(path) ? ['POST'] : path === '/draw/api/participation' ? ['GET'] : [];
  if(!methods.length) return json({error:'接口不存在'},404);
  if(!methods.includes(method)) return json({error:'不支持的请求方法'},405,{Allow:methods.join(', ')});
  if(method !== 'GET') {
    const origin = request.headers.get('Origin');
    if((origin && origin !== url.origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site') return json({error:'请从本站操作'},403);
  }
  if(path === '/draw/api/auth' && method === 'DELETE') return json({authenticated:false},200,{'Set-Cookie':cookie(ADMIN_COOKIE,'',0)});
  try {
    let password;
    if(path === '/draw/api/auth' || method === 'PUT' || path === '/draw/api/reset') {
      password = env.DRAW_ADMIN_PASSWORD;
      if(typeof password !== 'string' || !password.length) return json({error:'管理密码尚未配置，请在变量和密钥中设置 DRAW_ADMIN_PASSWORD',code:'AUTH_NOT_CONFIGURED'},503);
      if(path !== '/draw/api/auth' || method !== 'POST') {
        const authenticated = await authorized(request,password);
        if(path === '/draw/api/auth') return json({authenticated});
        if(!authenticated) return json({error:'管理验证已失效，请重新输入密码',code:'UNAUTHORIZED'},401);
      }
    }
    const db = await database(env.DRAW_DB || env.EAT_DB);
    const resetConflict = async () => json({error:'活动已重置，请重新同步后再抽奖',code:'RESET',...data(await db.prepare(SELECT).first())},409);
    if(path === '/draw/api/auth') {
      const attempt = await body(request);
      if(typeof attempt?.password !== 'string' || attempt.password.length > 256) return json({error:'请输入有效的管理密码'},400);
      const now = Math.floor(Date.now()/1000), id = await digest(request.headers.get('CF-Connecting-IP') || 'unknown');
      await db.prepare('DELETE FROM draw_auth_attempts WHERE expires <= ?').bind(now).run();
      const row = await db.prepare('INSERT INTO draw_auth_attempts (id, attempts, expires) VALUES (?, 1, ?) ON CONFLICT(id) DO UPDATE SET attempts = attempts + 1 RETURNING attempts')
        .bind(id,now+900).first();
      if(row.attempts > 10) return json({error:'尝试次数过多，请 15 分钟后再试'},429,{'Retry-After':'900'});
      if(!equal(await digest(attempt.password),await digest(password))) return json({error:'管理密码不正确'},401);
      await db.prepare('DELETE FROM draw_auth_attempts WHERE id = ?').bind(id).run();
      const message = (now+1800)+'.'+hex(crypto.getRandomValues(new Uint8Array(16)));
      return json({authenticated:true},200,{'Set-Cookie':cookie(ADMIN_COOKIE,message+'.'+await signature(password,message),1800)});
    }
    if(method === 'PUT') {
      const input = await body(request);
      if(!Number.isSafeInteger(input?.revision) || input.revision < 1) return json({error:'缺少有效的奖池版本'},400);
      let config;
      try { config = validateDrawConfig(input.config); } catch(error) { return json({error:error.message},400); }
      const row = await db.prepare(`UPDATE draw_config SET config = ?, revision = revision + 1, updated_at = ? WHERE id = 1 AND revision = ? RETURNING revision, config, updated_at, (SELECT generation FROM draw_campaign WHERE id=1) AS generation, ${GRAND_AWARDED} AS grand_awarded`)
        .bind(JSON.stringify(config),new Date().toISOString(),input.revision).first();
      if(!row) return json({error:'其他管理员已更新奖池。你的修改已保留，请加载最新版后再修改。',code:'CONFLICT',...data(await db.prepare(SELECT).first())},409);
      return json(data(row));
    }
    if(path === '/draw/api/reset') {
      const input=await body(request);
      if(!Number.isSafeInteger(input?.revision) || input.revision<1 || !validRequestId(input.requestId)) return json({error:'缺少有效的活动版本或重置编号'},400);
      const operation=crypto.randomUUID();
      const result=await db.batch([
        db.prepare('UPDATE draw_campaign SET generation=generation+1,last_reset=?,operation_id=? WHERE id=1 AND last_reset IS NOT ? AND EXISTS(SELECT 1 FROM draw_config WHERE id=1 AND revision=?)').bind(input.requestId,operation,input.requestId,input.revision),
        db.prepare('DELETE FROM draw_mystery_visitors WHERE EXISTS(SELECT 1 FROM draw_campaign WHERE operation_id=?)').bind(operation),
        db.prepare('UPDATE draw_config SET revision=revision+1,updated_at=? WHERE id=1 AND EXISTS(SELECT 1 FROM draw_campaign WHERE operation_id=?)').bind(new Date().toISOString(),operation)
      ]);
      const current=data(await db.prepare(SELECT).first());
      if(!result[0].meta.changes && (await db.prepare('SELECT last_reset FROM draw_campaign WHERE id=1').first()).last_reset!==input.requestId) return json({error:'活动已由其他管理员更新，请加载最新版后再重置',code:'CONFLICT',...current},409);
      return json({...current,alreadyReset:!result[0].meta.changes});
    }
    const current = data(await db.prepare(SELECT).first());
    let visitor, token;
    if(path === '/draw/api/participation' || path === '/draw/api/draw') {
      token = cookieValue(request,VISITOR_COOKIE);
      if(/^[a-f0-9]{64}$/.test(token || '')) {
        visitor = await db.prepare('SELECT id FROM draw_mystery_visitors WHERE id = ? AND EXISTS(SELECT 1 FROM draw_campaign WHERE generation=?)').bind(await digest(token),current.generation).first();
      }
      if(path === '/draw/api/participation') {
        const requestId=url.searchParams.get('requestId');
        if(requestId!==null && !validRequestId(requestId)) return json({error:'无效的抽奖编号'},400);
        const headers={};
        if(!visitor) {
          if(!/^[a-f0-9]{64}$/.test(token || '')) token=hex(crypto.getRandomValues(new Uint8Array(32)));
          const created=await db.prepare('INSERT OR IGNORE INTO draw_mystery_visitors (id, result) SELECT ?,NULL WHERE EXISTS(SELECT 1 FROM draw_campaign WHERE generation=?) RETURNING id').bind(await digest(token),current.generation).first();
          if(!created && (await db.prepare(SELECT).first()).generation!==current.generation) return resetConflict();
          headers['Set-Cookie']=cookie(VISITOR_COOKIE,token,31536000);
        }
        const stored=requestId && await db.prepare('SELECT result FROM draw_mystery_visitors WHERE id=?').bind(await digest(`${token}:${current.generation}:${requestId.toLowerCase()}`)).first();
        return json({result:stored?.result?JSON.parse(stored.result):null,generation:current.generation},200,headers);
      }
      if(!visitor && /^[a-f0-9]{64}$/.test(token || '')) return resetConflict();
      if(!visitor) return json({error:'请允许本站 Cookie，并刷新页面后再试',code:'VISITOR_REQUIRED'},401);
    }
    if(path === '/draw/api/draw') {
      const input=await body(request);
      if(!validRequestId(input?.requestId) || !Number.isSafeInteger(input.generation)) return json({error:'缺少有效的活动或抽奖编号'},400);
      if(input.generation!==current.generation) return resetConflict();
      const requestId=input.requestId.toLowerCase(), ticketId=await digest(`${token}:${current.generation}:${requestId}`);
      const existing=await db.prepare('SELECT result FROM draw_mystery_visitors WHERE id=?').bind(ticketId).first();
      if(existing?.result) return json({...current,...JSON.parse(existing.result),alreadyDrawn:true});
      if(!current.config.activityEnabled) return json({error:'活动已暂停，请稍后再来',code:'PAUSED',...current},409);
      const winner = pickDrawGift(current.config,pick), time=Date.now();
      const result = gift=>JSON.stringify({winner:gift,time,requestId,showQuantity:false,generation:current.generation});
      // Each operation gets its own immutable receipt; retries cannot consume another prize.
      // The same atomic insert and unique index retain the global one-grand limit.
      const claimed = await db.prepare(`INSERT INTO draw_mystery_visitors(id,result) SELECT ?,CASE WHEN ? AND NOT ${GRAND_AWARDED} THEN ? ELSE ? END WHERE EXISTS(SELECT 1 FROM draw_campaign WHERE generation=?) AND EXISTS(SELECT 1 FROM draw_config WHERE revision=?) ON CONFLICT(id) DO NOTHING RETURNING result`)
        .bind(ticketId,winner.id==='grand'?1:0,result(current.config.gifts[0]),result(current.config.gifts[1]),current.generation,current.revision).first();
      const stored = claimed || await db.prepare('SELECT result FROM draw_mystery_visitors WHERE id = ?').bind(ticketId).first();
      const latest=data(await db.prepare(SELECT).first());
      if(latest.generation!==current.generation) return resetConflict();
      if(!stored?.result) return json({error:'活动设置已更新，请重新同步后再抽奖',code:'CONFIG_CHANGED',...latest},409);
      return json({...latest,...JSON.parse(stored.result),alreadyDrawn:!claimed});
    }
    const etag = `"draw-mystery-v2-${current.revision}-${Number(current.grandAwarded)}"`;
    if(request.headers.get('If-None-Match') === etag) return new Response(null,{status:304,headers:{ETag:etag,'Cache-Control':'no-store'}});
    return json(current,200,{ETag:etag});
  } catch(error) {
    if(error.message === 'TOO_LARGE') return json({error:'数据过大'},413);
    if(error.message === 'JSON' || error instanceof SyntaxError) return json({error:'请求数据格式不正确'},400);
    return json({error:'云端服务暂不可用，请检查 D1 绑定和管理密码配置并重试',code:'UNAVAILABLE'},503);
  }
}
