import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const python = process.env.PYTHON || 'python3';
const build = (mode, out) => execFileSync(python, [join(root, 'build.py'), '--mode', mode, '--out', out]);

async function outputFiles(folder) {
  const files = {};
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      for (const [name, value] of Object.entries(await outputFiles(join(folder, entry.name)))) {
        files[entry.name + '/' + name] = value;
      }
    } else {
      files[entry.name] = await readFile(join(folder, entry.name));
    }
  }
  return files;
}

async function fixture(t, mode) {
  const dir = await mkdtemp(join(tmpdir(), 'pages-build-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const out = join(dir, mode);
  build(mode, out);
  return { dir, out, modules: join(out, '_worker.js') };
}

test('legacy deployment command produces the same site from any working directory', async t => {
  for (const mode of ['combined', 'standalone']) {
    const { dir, out } = await fixture(t, mode);
    const legacy = join(dir, 'legacy');
    execFileSync(python, [join(root, 'eat/build.py'), '--mode', mode, '--out', legacy], { cwd: dir });
    assert.deepEqual(await outputFiles(legacy), await outputFiles(out));
    const external = join(dir, 'external');
    execFileSync(python, [join(root, 'build.py'), '--mode', mode, '--out', external], { cwd: dir });
    assert.deepEqual(await outputFiles(external), await outputFiles(out));
  }
});

test('build refuses output in source and repository metadata directories', () => {
  for (const path of ['', 'pages', 'pages/tests/output', 'eat', 'draw', 'music', 'stock-game', '.git', '.github']) {
    assert.throws(() => execFileSync(python, [join(root, 'build.py'), '--out', join(root, path)], { stdio: 'pipe' }),
      error => /Use an output directory outside/.test(error.stderr.toString()));
  }
});

 test('combined build keeps upstream byte-identical and is repeatable', async t => {
  const { out, modules } = await fixture(t, 'combined');
  const original = await readFile(join(root, '_worker.js'));
  assert.deepEqual(await readFile(join(modules, 'upstream.js')), original);
  const files = await readdir(modules);
  const initial = await Promise.all(files.map(name => readFile(join(modules, name))));
  build('combined', out);
  assert.deepEqual(await readdir(modules), files);
  assert.deepEqual(await Promise.all(files.map(name => readFile(join(modules, name)))), initial);
  assert.deepEqual(await readFile(join(root, '_worker.js')), original);
  // Import the real upstream bundle with the production adapter, without calling proxy code.
  const { default: worker } = await import(pathToFileURL(join(modules, 'index.js')));
  for (const path of ['/eat', '/eat/']) {
    const response = await worker.fetch(new Request(`https://example.test${path}`), {}, {});
    assert.equal(response.status, 200);
    assert.match(await response.text(), /大家的美味奖池/);
  }
  const head = await worker.fetch(new Request('https://example.test/eat', { method: 'HEAD' }), {}, {});
  assert.equal(await head.text(), '');
  const api = await worker.fetch(new Request('https://example.test/eat/api/pool'), {}, {});
  assert.equal(api.status, 503);
  assert.equal((await api.json()).code, 'NOT_CONFIGURED');
  const mealsApi = await worker.fetch(new Request('https://example.test/eat/api/meals'), {}, {});
  assert.equal(mealsApi.status, 503);
  assert.equal((await mealsApi.json()).code, 'NOT_CONFIGURED');
});

 test('adapter forwards untouched requests and preserves upstream exports/handlers', async t => {
  const { modules } = await fixture(t, 'combined');
  // A future upstream may rename variables or export a separate object: no source rewriting needed.
  await writeFile(join(modules, 'upstream.js'), `
    export class FutureBinding {};
    const service = {
      marker: 42,
      scheduled() { return 123; },
      async fetch(request, env, ctx) {
        if (this !== service) throw Error('Lost upstream receiver');
        env.received = {request, ctx};
        return env.result;
      }
    };
    export default service;
  `);
  const imported = await import(pathToFileURL(join(modules, 'index.js')));
  const worker = imported.default;
  assert.equal(typeof imported.FutureBinding, 'function');
  assert.equal(worker.scheduled(), 123);
  for (const [path, method, headers] of [
    ['/admin', 'GET'], ['/admin/config.json', 'POST'], ['/sub?token=x', 'GET'],
    ['/eatery', 'GET'], ['/eat/assets/missing', 'GET'], ['/eat', 'POST'],
    ['/eat', 'GET', { Upgrade: 'websocket' }],
    ['/eat/api/pool', 'GET', { Upgrade: 'websocket' }],
    ['/drawing', 'GET'], ['/draw/assets/missing', 'GET'], ['/draw', 'POST'],
    ['/stockyard', 'GET'], ['/stock/unknown', 'GET'], ['/stock', 'POST'],
    ['/draw', 'GET', { Upgrade: 'websocket' }],
  ]) {
    const request = new Request(`https://example.test${path}`, { method, headers, body: method === 'POST' ? 'unchanged' : undefined });
    const result = new Response('upstream');
    const env = { result }, ctx = {};
    assert.equal(await worker.fetch(request, env, ctx), result);
    assert.equal(env.received.request, request);
    assert.equal(env.received.ctx, ctx);
    if (method === 'POST') assert.equal(await request.text(), 'unchanged');
  }
});

test('draw routes serve the new page in both modes with independent cache validation', async t => {
  for (const mode of ['combined', 'standalone']) {
    const { modules, out } = await fixture(t, mode);
    const photos = await readdir(join(out, 'draw/images'));
    assert.equal(photos.length, 1);
    assert.match(photos[0], /^cib-logo\./);
    for (const name of photos) {
      const bytes = await readFile(join(out, 'draw/images', name));
      assert.ok(name.includes(createHash('sha256').update(bytes).digest('hex').slice(0,12)));
    }
    assert.deepEqual(JSON.parse(await readFile(join(out, '_routes.json'), 'utf8')).exclude, ['/draw/images/*', '/music', '/music/*']);
    assert.match(await readFile(join(out, '_headers'), 'utf8'), /immutable/);
    const { default: worker } = await import(pathToFileURL(join(modules, 'index.js')));
    const unavailable = await worker.fetch(new Request('https://example.test/draw/api/config'), {}, {});
    assert.equal(unavailable.status, 503);
    assert.equal((await unavailable.json()).code, 'UNAVAILABLE');
    const noPassword = await worker.fetch(new Request('https://example.test/draw/api/auth'), {}, {});
    assert.equal(noPassword.status, 503);
    assert.equal((await noPassword.json()).code, 'AUTH_NOT_CONFIGURED');
    for (const path of ['/draw', '/draw/']) {
      const url = 'https://example.test' + path;
      const first = await worker.fetch(new Request(url), {}, {});
      assert.equal(first.status, 200);
      const html = await first.text();
      assert.match(html, /兴享好礼/);
      assert.match(html, /神秘大奖/);
      assert.match(html, /神秘小奖/);
      assert.doesNotMatch(html, /维达联名抽纸|A5 软皮计划本|山茶花抽绳垃圾袋/);
      assert.doesNotMatch(html, /src="\/draw\/app.js"|href="\/draw\/styles.css"/);
      const tag = '"draw-page-' + createHash('sha256').update(html).digest('hex').slice(0,24) + '"';
      assert.equal(first.headers.get('ETag'), tag);
      const cached = await worker.fetch(new Request(url, {headers:{'If-None-Match': 'W/' + tag}}), {}, {});
      assert.equal(cached.status, 304);
      assert.equal(await cached.text(), '');
      const head = await worker.fetch(new Request(url, {method:'HEAD'}), {}, {});
      assert.equal(head.status, 200);
      assert.equal(await head.text(), '');
      assert.equal(head.headers.get('ETag'), tag);
      const stale = await worker.fetch(new Request(url, {headers:{'If-None-Match':'"old"'}}), {}, {});
      assert.equal(stale.status, 200);
    }
  }
});

test('stock page, assets and D1 routes join both builds without changing host routes', async t => {
  for (const mode of ['combined','standalone']) {
    const { modules, out } = await fixture(t,mode);
    const { default:worker } = await import(pathToFileURL(join(modules,'index.js')));
    for (const path of ['/stock','/stock/']) {
      const response = await worker.fetch(new Request('https://example.test'+path),{},{});
      assert.equal(response.status,200);
      const html = await response.text();
      assert.match(html,/src="\/stock\/app.js"/);
      assert.match(html,/href="\/stock\/styles.css"/);
      assert.match(response.headers.get('Content-Security-Policy'),/script-src 'self'/);
      const cached = await worker.fetch(new Request('https://example.test'+path,{headers:{'If-None-Match':response.headers.get('ETag')}}),{},{});
      assert.equal(cached.status,304);
    }
    const unavailable = await worker.fetch(new Request('https://example.test/stock/api/state'),{},{});
    assert.equal(unavailable.status,503);
    assert.match((await unavailable.json()).error,/STOCK_DB/);
    for (const asset of ['app.js','motion.js','styles.css','icon.svg']) {
      const source = await readFile(join(out,'stock',asset),'utf8');
      assert.doesNotMatch(source,/红仁勋|承认婚内不忠|nvidianews\.nvidia/,'Future scenario content and research must stay in worker modules');
      const request = new Request('https://example.test/stock/'+asset);
      const response = await worker.fetch(request,{ASSETS:{fetch:async received=>{assert.equal(received,request);return new Response(source);}}},{});
      assert.equal(await response.text(),source);
    }
  }
});

 test('standalone output has no upstream dependency and serves its own root', async t => {
  const { modules } = await fixture(t, 'standalone');
  assert.ok(!(await readdir(modules)).includes('upstream.js'));
  const { default: worker } = await import(pathToFileURL(join(modules, 'index.js')));
  const rootResponse = await worker.fetch(new Request('https://example.test/'), {}, {});
  assert.equal(rootResponse.status, 302);
  assert.equal(rootResponse.headers.get('Location'), 'https://example.test/eat');
  assert.equal((await worker.fetch(new Request('https://example.test/eat'), {}, {})).status, 200);
  assert.equal((await worker.fetch(new Request('https://example.test/admin'), {}, {})).status, 404);
});

test('pool revalidation returns no menu body and new food icons survive saves', async t => {
  const { modules } = await fixture(t, 'standalone');
  const { eatPoolAPI } = await import(pathToFileURL(join(modules, 'eat-api.js')));
  let row = { revision: 3, shops: '[]', updated_at: 'today' };
  const env = { EAT_DB: { withSession() { return { prepare(query) {
    return {
      args: [],
      bind(...args) { this.args = args; return this; },
      async first() {
        if (query.startsWith('UPDATE')) row = { ...row, revision: row.revision + 1, shops: this.args[0] };
        return row;
      }
    };
  } }; } } };
  const url = 'https://example.test/eat/api/pool';
  const first = await eatPoolAPI(new Request(url), env);
  assert.equal(first.headers.get('ETag'), '"eat-pool-3"');
  assert.equal((await first.json()).revision, 3);
  const unchanged = await eatPoolAPI(new Request(url, { headers: { 'If-None-Match': '"eat-pool-3"' } }), env);
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), '');
  assert.equal(unchanged.headers.get('Cache-Control'), 'no-store');
  const shops = ['🥣', '🥩', '🍝', '🍳', '🍛', '🥘', '🌮', '🥐', '🥯', '🦞'].map((emoji, i) => ({
    id: String(i), name: '美味 ' + i, emoji, category: '随时', price: null, note: '', enabled: true
  }));
  const saved = await eatPoolAPI(new Request(url, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: 3, shops })
  }), env);
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).shops, shops);
  const changed = await eatPoolAPI(new Request(url, { headers: { 'If-None-Match': '"eat-pool-3"' } }), env);
  assert.equal(changed.status, 200);
  assert.equal(changed.headers.get('ETag'), '"eat-pool-4"');
});

test('both Eat APIs reject invalid and oversized bodies before accessing D1', async t => {
  const { modules } = await fixture(t, 'standalone');
  const { eatPoolAPI, eatMealsAPI } = await import(pathToFileURL(join(modules, 'eat-api.js')));
  const env = { EAT_DB: { withSession() { assert.fail('Rejected input must not access D1'); } } };
  for (const [path, api, method, limit] of [
    ['pool', eatPoolAPI, 'PUT', 100000],
    ['meals', eatMealsAPI, 'POST', 24000],
    ['meals', eatMealsAPI, 'PUT', 24000],
  ]) {
    for (const [body, extra, status] of [
      [undefined, {}, 400],
      ['{', {}, 400],
      [' '.repeat(limit + 1), {}, 413],
      ['{}', { 'Content-Length': String(limit + 1) }, 413],
    ]) {
      const request = new Request(`https://example.test/eat/api/${path}`, {
        method, body, headers: { 'Content-Type': 'application/json', ...extra },
      });
      const response = await api(request, env);
      assert.equal(response.status, status, `${method} ${path}: body limit ${limit}`);
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      assert.equal(typeof (await response.json()).error, 'string');
    }
  }
});

test('HTML revalidation skips unchanged content and sends the current page for stale tags', async t => {
  const { modules } = await fixture(t, 'standalone');
  const { default: worker } = await import(pathToFileURL(join(modules, 'index.js')));
  const request = (headers = {}, method = 'GET') => new Request('https://example.test/eat', { headers, method });
  const first = await worker.fetch(request(), {}, {});
  const html = await first.text();
  const etag = first.headers.get('ETag');
  assert.equal(etag, '"eat-page-' + createHash('sha256').update(html).digest('hex').slice(0, 24) + '"');
  for (const tag of [etag, `W/${etag}`, `"older", ${etag}`]) {
    const cached = await worker.fetch(request({ 'If-None-Match': tag }), {}, {});
    assert.equal(cached.status, 304);
    assert.equal(await cached.text(), '');
    assert.equal(cached.headers.get('Cache-Control'), 'no-cache');
    assert.equal(cached.headers.get('ETag'), etag);
  }
  const changed = await worker.fetch(request({ 'If-None-Match': '"previous-build"' }), {}, {});
  assert.equal(changed.status, 200);
  assert.equal(await changed.text(), html);
  const head = await worker.fetch(request({}, 'HEAD'), {}, {});
  assert.equal(head.headers.get('ETag'), etag);
  assert.equal(await head.text(), '');
});

test('music builds four static questions with anonymous media and short URL redirects', async t => {
  const {modules,out}=await fixture(t,'combined');
  const {default:worker}=await import(pathToFileURL(join(modules,'index.js')));
  for(const letter of 'ABCD') {
    const html=await readFile(join(out,`music/Test-${letter}/index.html`),'utf8');
    assert.match(html,new RegExp(`题目 ${letter}`));
    assert.match(html,/preload="none"/);
    assert.doesNotMatch(html,/autoplay|\{\{/);
    const path=html.match(/src="(\/music\/assets\/track-[^"]+\.mp3)"/)[1];
    const bytes=await readFile(join(out,path));
    assert.ok(bytes.length>0);
    assert.notEqual(bytes.subarray(0,3).toString(),'ID3');
    assert.equal(bytes[0],255);
    for(const method of ['GET','HEAD']) {
      const response=await worker.fetch(new Request(`https://example.test/Test-${letter}?entry=qr`,{method}),{},{});
      assert.equal(response.status,302);
      assert.equal(response.headers.get('Location'),`https://example.test/music/Test-${letter}/?entry=qr`);
    }
  }
  assert.equal((await readdir(join(out,'music/assets'))).filter(name=>name.endsWith('.mp3')).length,4);
  assert.ok(!(await readdir(modules)).some(name=>name.endsWith('.mp3')));
});
