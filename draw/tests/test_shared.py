"""Real SQLite: globally unique grand award, repeatable draws and shared controls."""
import hashlib, json, os, sqlite3, subprocess, uuid
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
from backend import Backend

root=Path(__file__).resolve().parents[2]
subprocess.run(['python3',str(root/'build.py'),'--mode','standalone'],check=True)
html=json.loads((root/'dist/standalone/_worker.js/draw-page.js').read_text().splitlines()[0].removeprefix('export const DRAW_HTML = ').removesuffix(';'))
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),headless=True)
    backend=Backend(browser,root);api=backend.request
    # An existing concrete-product campaign cannot leak into the new mystery campaign.
    legacy={'activityEnabled':True,'showQuantity':True,'gifts':[{'id':'book','name':'Old notebook'}]}
    backend.sql('CREATE TABLE draw_config(id INTEGER PRIMARY KEY, revision INTEGER, config TEXT, updated_at TEXT)',[])
    backend.sql('INSERT INTO draw_config VALUES(1,7,?,?)',[json.dumps(legacy),'old'])
    backend.sql('CREATE TABLE draw_visitors(id TEXT PRIMARY KEY,result TEXT)',[])
    old_token='f'*64
    backend.sql('INSERT INTO draw_visitors VALUES(?,?)',[hashlib.sha256(old_token.encode()).hexdigest(),json.dumps({'winner':{'name':'Old notebook'}})])
    assert api(missing=True)['status']==503
    assert api('auth',missing=True)['status']==503
    current=api()['data']
    assert len(current['config']['gifts'])==2 and not current['grandAwarded']
    assert 'Old notebook' not in json.dumps(current)
    assert api('participation',headers={'Cookie':'__Host-draw_visitor='+old_token})['data']['result'] is None
    assert api(headers={'If-None-Match':api()['headers']['etag']})['status']==304
    backend.page.evaluate("env.DRAW_ADMIN_PASSWORD=''")
    assert api('auth')['data']['code']=='AUTH_NOT_CONFIGURED'
    backend.page.evaluate("env.DRAW_ADMIN_PASSWORD='test-only-secret'")
    assert api(method='DELETE')['status']==405
    assert api(method='PUT',data=current)['status']==401
    assert api('auth','POST',{'password':'test-only-secret'},{'Content-Type':'application/json','Origin':'https://elsewhere.test'})['status']==403
    assert api('auth','POST',{'password':'wrong'})['status']==401
    assert api('auth','POST',{'password':'x'*25000})['status']==413
    login=api('auth','POST',{'password':'test-only-secret'})
    auth={'Content-Type':'application/json','Cookie':login['headers']['set-cookie'].split(';')[0]}
    assert all(flag in login['headers']['set-cookie'] for flag in ['HttpOnly','Secure','SameSite=Strict'])
    assert api('auth',headers=auth)['data']['authenticated']
    assert not api('auth',headers={'Cookie':auth['Cookie']+'x'})['data']['authenticated']
    assert api(method='PUT',data={'revision':7,'config':{}},headers=auth)['status']==400
    assert api(method='PUT',data=current,headers=auth)['status']==200
    assert api(method='PUT',data=current,headers=auth)['status']==409
    backend.page.evaluate("env.DRAW_ADMIN_PASSWORD='rotated-test-secret'")
    assert api(method='PUT',data=current,headers=auth)['status']==401
    backend.page.evaluate("env.DRAW_ADMIN_PASSWORD='test-only-secret'")
    for _ in range(10):assert api('auth','POST',{'password':'wrong'})['status']==401
    assert api('auth','POST',{'password':'test-only-secret'})['status']==429
    backend.connection.execute('DELETE FROM draw_auth_attempts');backend.connection.commit()
    assert api('draw','POST')['data']['code']=='VISITOR_REQUIRED'
    def visitor():
        response=api('participation')
        assert all(flag in response['headers']['set-cookie'] for flag in ['HttpOnly','Secure','SameSite=Strict'])
        return response['headers']['set-cookie'].split(';')[0]
    def concurrent(cookies, request_id=None):
        generation=api()['data']['generation']
        return backend.page.evaluate("""async operations=>Promise.all(operations.map(async ({cookie,payload})=>{
          const request=new Request('https://draw.test/draw/api/draw',{method:'POST',body:JSON.stringify(payload)});
          Object.defineProperty(request,'headers',{value:new Headers({Cookie:cookie,'Content-Type':'application/json'})});
          const response=await api(request,env);
          return {status:response.status,...await response.json()};
        }))""",[{'cookie':cookie,'payload':{'requestId':request_id or str(uuid.uuid4()),'generation':generation}} for cookie in cookies])
    # Same credential: one successful claim, all retries receive the exact same result.
    backend.page.evaluate("() => {crypto.getRandomValues=array=>{if(array instanceof Uint32Array){array[0]=9999;return array;}return originalRandom(array);};}")
    first=visitor();results=concurrent([first]*8,str(uuid.uuid4()))
    assert all(r['status']==200 for r in results)
    assert sum(not r['alreadyDrawn'] for r in results)==1
    assert all((r['winner'],r['time'])==(results[0]['winner'],results[0]['time']) for r in results)
    # The SAME phone can start thirty distinct draws, including concurrent requests.
    # Exactly one wins grand; all later operations receive small, without rotating cookies.
    tickets=[first]*30
    before_tag=api()['headers']['etag']
    backend.page.evaluate("() => {crypto.getRandomValues=array=>{if(array instanceof Uint32Array){array[0]=0;return array;}return originalRandom(array);};}")
    results=concurrent(tickets)
    assert all(r['status']==200 and not r['alreadyDrawn'] for r in results)
    assert sum(r['winner']['id']=='grand' for r in results)==1
    assert sum(r['winner']['id']=='small' for r in results)==29
    grand_index=next(i for i,r in enumerate(results) if r['winner']['id']=='grand')
    original=results[grand_index]
    assert all(r['winner']==original['winner'] and r['time']==original['time'] and r['alreadyDrawn'] for r in concurrent([tickets[grand_index]]*8,original['requestId']))
    assert backend.receipt(tickets[grand_index],original['requestId'])['data']['result']['winner']['id']=='grand'
    assert api('participation')['data']['result'] is None
    shared=api(headers={'If-None-Match':before_tag})
    assert shared['status']==200 and shared['data']['grandAwarded'] and shared['headers']['etag']!=before_tag
    assert api(headers={'If-None-Match':shared['headers']['etag']})['status']==304
    # Physical database constraint prevents a second grand receipt, even outside the API.
    grand_json=backend.connection.execute("SELECT result FROM draw_mystery_visitors WHERE json_extract(result,'$.winner.id')='grand'").fetchone()[0]
    try:
        backend.connection.execute('INSERT INTO draw_mystery_visitors VALUES(?,?)',['duplicate-grand',grand_json])
        raise AssertionError('Database allowed a second grand award')
    except sqlite3.IntegrityError:backend.connection.rollback()
    # Cold starts, changed settings and attempts to override weights cannot replenish grand.
    backend.page.evaluate("env.EAT_DB={withSession:env.EAT_DB.withSession}")
    assert api()['data']['grandAwarded']
    current=api()['data'];current['config']['gifts'][0]['weight']=100
    current['config']['gifts'][0]['name']='Override'
    saved=api(method='PUT',data=current,headers=auth)['data']
    assert saved['grandAwarded'] and saved['config']['gifts'][0]['weight']==200
    assert saved['config']['gifts'][0]['name']=='神秘大奖'
    assert backend.draw(visitor())['data']['winner']['id']=='small'
    # Legacy per-visitor results do not prevent another draw or disappear on upgrade.
    legacy_cookie='a'*64
    backend.connection.execute('INSERT INTO draw_mystery_visitors VALUES(?,?)',[hashlib.sha256(legacy_cookie.encode()).hexdigest(),json.dumps(next(r for r in results if r['winner']['id']=='small'))])
    backend.connection.commit()
    assert backend.draw('__Host-draw_visitor='+legacy_cookie)['status']==200
    assert api('draw','POST',{'generation':1,'requestId':'bad'},{'Cookie':first,'Content-Type':'application/json'})['status']==400
    assert backend.receipt(visitor(),original['requestId'])['data']['result'] is None
    # Shared activity settings and device-local history in two actual browser contexts.
    contexts=[browser.new_context(reduced_motion='reduce') for _ in range(2)]
    errors=[]
    def serve(route):
        path=urlparse(route.request.url).path
        if path.startswith('/draw/api/'):backend.route(route)
        elif path.startswith('/draw/images/'):route.fulfill(path=str(root/'dist/standalone'/path.lstrip('/')))
        else:route.fulfill(content_type='text/html',body=html)
    pages=[]
    for context in contexts:
        context.route('https://draw.test/**',serve)
        page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto('https://draw.test/draw');expect(page.locator('#draw-button')).to_be_enabled()
        pages.append(page)
    a,b=pages
    def settings(page):
        page.locator('#open-settings').click()
        page.locator('#admin-password').fill('test-only-secret')
        page.locator('#auth-form [type=submit]').click()
        expect(page.locator('#settings')).to_be_visible()
    settings(a);settings(b)
    a.locator('#activity-enabled').uncheck();a.locator('#settings .save-button').click()
    expect(a.locator('#settings')).not_to_be_visible()
    b.locator('#activity-enabled').uncheck();b.locator('#settings .save-button').click()
    expect(b.locator('#settings-error')).to_contain_text('其他管理员')
    expect(b.locator('#activity-enabled')).not_to_be_checked()
    b.on('dialog',lambda dialog:dialog.accept())
    b.locator('#reload-settings').click()
    expect(b.locator('#activity-enabled')).not_to_be_checked()
    b.locator('#activity-enabled').check();contexts[1].clear_cookies()
    b.locator('#settings .save-button').click();expect(b.locator('#reauth')).to_be_visible()
    b.locator('#reauth').click();b.locator('#admin-password').fill('test-only-secret')
    b.locator('#auth-form [type=submit]').click();expect(b.locator('#auth-dialog')).not_to_be_visible()
    expect(b.locator('#activity-enabled')).to_be_checked()
    b.locator('#settings .save-button').click();expect(b.locator('#settings')).not_to_be_visible()
    a.evaluate('window.dispatchEvent(new Event("focus"))')
    expect(a.locator('#draw-button')).to_be_enabled()
    a.locator('#draw-button').click();expect(a.locator('.history-item')).to_have_count(1)
    expect(b.locator('.history-item')).to_have_count(0)
    expect(a.locator('#result-title')).to_have_text('神秘小奖')
    a.evaluate('localStorage.removeItem(HISTORY_KEY)')
    a.reload();expect(a.locator('.history-item')).to_have_count(1)
    expect(a.locator('#result-title')).to_have_text('神秘小奖')
    tab=contexts[0].new_page();tab.goto('https://draw.test/draw')
    expect(tab.locator('#draw-button')).to_be_enabled()
    expect(tab.locator('#result-title')).to_have_text('神秘小奖')
    # A response lost after committing is recovered without another draw.
    recovery=browser.new_context(reduced_motion='reduce');recovery.route('https://draw.test/**',serve)
    lost=recovery.new_page();lost.goto('https://draw.test/draw')
    expect(lost.locator('#draw-button')).to_be_enabled()
    def lose(route):
        backend.request('draw','POST',json.loads(route.request.post_data),route.request.all_headers())
        route.fulfill(status=503,json={'error':'response lost'})
    lost.route('**/draw/api/draw',lose)
    lost.locator('#draw-button').click();expect(lost.locator('#retry-sync')).to_be_visible()
    lost.reload();expect(lost.locator('#draw-label')).to_have_text('再抽一次')
    expect(lost.locator('.history-item')).to_have_count(1)
    lost.unroute('**/draw/api/draw')
    lost.locator('#draw-button').click();expect(lost.locator('.history-item')).to_have_count(2)
    # A request lost BEFORE committing retries the same operation, including after reload.
    lost.route('**/draw/api/draw',lambda route:route.fulfill(status=503,json={'error':'offline'}))
    lost.locator('#draw-button').click();expect(lost.locator('#retry-sync')).to_be_visible()
    pending=lost.evaluate('drawRequest.requestId')
    before=backend.connection.execute('SELECT COUNT(result) FROM draw_mystery_visitors').fetchone()[0]
    lost.reload();expect(lost.locator('#draw-label')).to_have_text('重试抽奖')
    assert lost.evaluate('drawRequest.requestId')==pending
    expect(lost.locator('#draw-button')).to_be_enabled()
    lost.unroute('**/draw/api/draw')
    lost.locator('#draw-button').click();expect(lost.locator('.history-item')).to_have_count(3)
    assert lost.evaluate('receipt.requestId')==pending
    assert backend.connection.execute('SELECT COUNT(result) FROM draw_mystery_visitors').fetchone()[0]==before+1
    # Pause is authoritative even for an already open, stale page.
    current=api()['data'];current['config']['activityEnabled']=False
    assert api(method='PUT',data=current,headers=auth)['status']==200
    b.locator('#draw-button').click();expect(b.locator('#toast')).to_contain_text('暂停')
    assert api()['data']['grandAwarded']
    assert backend.draw(tickets[grand_index],original['requestId'])['data']['winner']['id']=='grand'
    assert set(api()['data'])=={'config','revision','updatedAt','grandAwarded','generation'}
    # No offline or local-storage fallback may generate an award.
    b.route('**/draw/api/config',lambda route:route.fulfill(status=503,json={'error':'offline'}))
    b.reload();expect(b.locator('#retry-sync')).to_be_visible();expect(b.locator('#draw-button')).to_be_disabled()
    assert not errors,errors
    backend.close();browser.close()
print('PASS: SQLite global one-grand constraint; 30 same-cookie concurrent grand tickets; per-operation retry idempotency; legacy isolation; primary state; auth/rotation/throttle; CAS and reauth drafts; pause; scoped receipts; pre/post-commit recovery; offline safety')
