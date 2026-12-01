import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {stockAPI} from '../src/api.js';
import {defaultScenario} from '../src/scenario.js';

// Execute production SQL against SQLite; each batch has D1's transaction semantics.
function binding(sqlite, reject = () => false) {
  function prepare(sql, args = []) {
    const execute = () => {
      if (reject(sql)) throw Error('Injected transaction failure');
      const results = sqlite.prepare(sql).all(...args);
      return {results, meta: sqlite.prepare('SELECT changes() AS changes').get()};
    };
    return {sql, bind: (...values) => prepare(sql, values),
      all: async () => execute(), first: async () => execute().results[0] || null};
  }
  return {prepare, batch: async statements => {
    sqlite.exec('BEGIN');
    try {
      const results = [];
      for (const stmt of statements) results.push(await stmt.all());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) {sqlite.exec('ROLLBACK'); throw error;}
  }};
}

function client(db) {
  let cookie = '';
  return async (path, data, status = 200) => {
    const response = await stockAPI(new Request('https://example.com/stock/api/' + path, {
      method: data ? 'POST' : 'GET', headers: {'Content-Type':'application/json', Cookie:cookie},
      body: data ? JSON.stringify(data) : undefined
    }), {STOCK_DB:db, STOCK_ADMIN_PASSWORD:'test-password'});
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    if (response.headers.has('Set-Cookie')) cookie = response.headers.get('Set-Cookie').split(';')[0];
    return result;
  };
}

async function competition(sqlite) {
  const db = binding(sqlite), host = client(db), player = client(db);
  await host('admin/login', {password:'test-password'});
  const code = (await host('admin/participants', {count:1})).codes[0].code;
  await player('join', {code, nickname:'Investor'});
  let state = await host('state');
  const scenario = structuredClone(defaultScenario);
  scenario.name = 'Saved competition';
  await host('admin/scenario', {scenario, version:state.version});
  state = await host('state');
  state = await host('admin/control', {action:'start', version:state.version});
  await player('trade', {symbol:state.stocks[0].symbol, side:'buy', quantity:10,
    version:state.version, requestId:crypto.randomUUID()});
  return {host, player};
}

test('existing development data is replaced by the default competition in one transaction', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    await competition(sqlite);
    sqlite.exec("CREATE TABLE other_app(value TEXT); INSERT INTO other_app VALUES('untouched'); UPDATE stock_defaults SET generation=generation-1");
    const fresh = client(binding(sqlite)), state = await fresh('state');
    assert.equal(state.name, defaultScenario.name);
    assert.equal(state.phase, 'waiting');
    assert.equal(state.round, 1); assert.equal(state.totalRounds, 20);
    assert.equal(state.stocks.length, 12); assert.deepEqual(state.ranking, []);
    assert.equal(await fresh('me'), null);
    for (const table of ['stock_players','stock_sessions','stock_positions','stock_trades','stock_audit','stock_attempts']) {
      assert.equal(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
    }
    assert.equal(sqlite.prepare('SELECT prices FROM stock_realization').get().prices, null);
    assert.equal(sqlite.prepare('SELECT deadline FROM stock_clock').get().deadline, null);
    assert.equal(sqlite.prepare('SELECT value FROM other_app').get().value, 'untouched');
    assert.doesNotMatch(JSON.stringify(state), /notes|references|realizedPrices/);
  } finally {sqlite.close();}
});

test('cold starts and older code preserve saved edits, accounts, sessions and trading', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    const {player} = await competition(sqlite);
    const before = await player('me');
    const state = await client(binding(sqlite))('state');
    assert.equal(state.name, 'Saved competition');
    assert.equal(state.phase, 'open'); assert.equal(state.ranking.length, 1);
    assert.deepEqual(await player('me'), before);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM stock_sessions').get().n, 2);
    sqlite.exec('UPDATE stock_defaults SET generation=generation+1');
    assert.equal((await client(binding(sqlite))('state')).name, 'Saved competition');
    assert.deepEqual(await player('me'), before);
  } finally {sqlite.close();}
});

test('failed initialization rolls back deletions and retries on the same binding', async t => {
  const failures = t.mock.method(console, 'error', () => {});
  const sqlite = new DatabaseSync(':memory:');
  try {
    await competition(sqlite);
    sqlite.exec('UPDATE stock_defaults SET generation=0');
    let broken = true;
    const db = binding(sqlite, sql => broken && sql.startsWith('INSERT OR IGNORE INTO stock_settings'));
    const request = client(db);
    await request('state', undefined, 503);
    assert.equal(failures.mock.callCount(), 1);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM stock_trades').get().n, 1);
    assert.equal(sqlite.prepare('SELECT generation FROM stock_defaults').get().generation, 0);
    assert.equal(sqlite.prepare('SELECT phase FROM stock_settings').get().phase, 'open');
    broken = false;
    assert.equal((await request('state')).phase, 'waiting');
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM stock_trades').get().n, 0);
  } finally {sqlite.close();}
});
