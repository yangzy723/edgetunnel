"""Reset transactions, configurable odds, stale requests and multi-device recovery."""
import json, os, subprocess, tempfile, uuid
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
    login=api('auth','POST',{'password':'test-only-secret'})
    auth={'Content-Type':'application/json','Cookie':login['headers']['set-cookie'].split(';')[0]}
    def update(chance):
        current=api()['data']
        return api(method='PUT',data={'revision':current['revision'],'config':{'activityEnabled':True,'grandChanceBps':chance}},headers=auth)['data']
    def visitor():
        response=api('participation')
        return response['headers']['set-cookie'].split(';')[0]
    def reset():
        current=api()['data']
        payload={'revision':current['revision'],'requestId':str(uuid.uuid4())}
        return api('reset','POST',payload,auth),payload
    backend.page.evaluate("() => {crypto.getRandomValues=array=>{if(array instanceof Uint32Array){array[0]=0;return array;}return originalRandom(array);};}")
    state=update(0);zero=visitor()
    assert backend.draw(zero)['data']['winner']['id']=='small'
    state=update(10000);owner=visitor();old_generation=state['generation']
    assert backend.draw(owner)['data']['winner']['id']=='grand'
    assert update(375)['grandAwarded']
    before=api()['data']
    request={'revision':before['revision'],'requestId':str(uuid.uuid4())}
    assert api('reset','GET')['status']==405
    assert api('reset','POST',request)['status']==401
    assert api('reset','POST',request,{**auth,'Origin':'https://elsewhere.test'})['status']==403
    assert api('reset','POST',{'revision':before['revision']},auth)['status']==400
    # Simultaneous retries must reset once, preserving the configured 3.75%.
    results=backend.page.evaluate("""async ({payload,headers})=>Promise.all(Array.from({length:12},async()=>{
      const request=new Request('https://draw.test/draw/api/reset',{method:'POST',body:JSON.stringify(payload)});
      Object.defineProperty(request,'headers',{value:new Headers(headers)});
      const response=await api(request,env);
      return {status:response.status,...await response.json()};
    }))""",{'payload':request,'headers':auth})
    assert all(r['status']==200 for r in results),results
    assert sum(not r['alreadyReset'] for r in results)==1
    state=api()['data']
    assert state['generation']==before['generation']+1 and not state['grandAwarded']
    assert state['config']['grandChanceBps']==375 and state['config']['activityEnabled']
    assert backend.connection.execute('SELECT COUNT(*) FROM draw_mystery_visitors').fetchone()[0]==0
    assert backend.draw(owner,generation=old_generation)['data']['code']=='RESET'
    assert api('participation',headers={'Cookie':owner})['data']['result'] is None
    # Retrying a committed reset must not erase someone who entered afterwards.
    new_owner=visitor()
    new_award=backend.draw(new_owner)['data'];assert new_award['winner']['id']=='grand'
    replay=api('reset','POST',request,auth)['data']
    assert replay['alreadyReset'] and replay['grandAwarded']
    assert backend.receipt(new_owner,new_award['requestId'])['data']['result']['winner']['id']=='grand'
    stale={**request,'requestId':str(uuid.uuid4())}
    assert api('reset','POST',stale,auth)['status']==409
    # A reset racing a draw already past its initial checks cannot claim a new award.
    backend.page.evaluate("""() => {
      window.originalBinding=env.EAT_DB;
      env.EAT_DB={withSession(mode){
        const session=originalBinding.withSession(mode);
        return {...session,prepare(query){
          const statement=session.prepare(query),first=statement.first.bind(statement);
          statement.first=async()=>{
            if(window.blockDraw && query.startsWith('INSERT INTO draw_mystery_visitors')){
              window.blockDraw=false;window.drawBlocked=true;
              await new Promise(resolve=>window.releaseDraw=resolve);
            }
            return first();
          };
          return statement;
        }};
      }};
    }""")
    blocked=visitor()
    backend.page.evaluate("""({cookie,generation})=>{
      window.blockDraw=true;window.drawBlocked=false;
      window.pendingDraw=(async()=>{
        const request=new Request('https://draw.test/draw/api/draw',{method:'POST',body:JSON.stringify({generation,requestId:crypto.randomUUID()})});
        Object.defineProperty(request,'headers',{value:new Headers({Cookie:cookie,'Content-Type':'application/json'})});
        const response=await api(request,env);return {status:response.status,...await response.json()};
      })();
    }""",{'cookie':blocked,'generation':api()['data']['generation']})
    backend.page.wait_for_function('drawBlocked')
    reset()
    backend.page.evaluate('() => releaseDraw()')
    old=backend.page.evaluate('pendingDraw')
    assert old['status']==409 and old['code']=='RESET'
    assert not api()['data']['grandAwarded']
    backend.page.evaluate('env.EAT_DB=originalBinding')
    # A failed batch rolls back both campaign generation and record deletion.
    survivor=visitor();surviving_award=backend.draw(survivor)['data']
    before=api()['data']
    backend.page.evaluate("""() => {
      window.originalBinding=env.EAT_DB;
      env.EAT_DB={withSession(mode){
        const session=originalBinding.withSession(mode);
        return {...session,batch(statements){
          statements[1]=session.prepare('SELECT * FROM nonexistent_reset_test_table');
          return session.batch(statements);
        }};
      }};
    }""")
    failed,_=reset()
    assert failed['status']==503
    assert api()['data']['generation']==before['generation']
    assert backend.receipt(survivor,surviving_award['requestId'])['data']['result'] is not None
    backend.page.evaluate('env.EAT_DB=originalBinding')
    # Both phones clear their previous results after an administrator reset.
    update(10000);reset()
    contexts=[browser.new_context(viewport={'width':390,'height':844},reduced_motion='reduce') for _ in range(2)]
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
        page.locator('#draw-button').click();expect(page.locator('#draw-label')).to_have_text('再抽一次')
        pages.append(page)
    a,b=pages
    a.locator('#open-settings').click();a.locator('#admin-password').fill('test-only-secret')
    a.locator('#auth-form [type=submit]').click()
    a.locator('#grand-probability').fill('3.75')
    expect(a.locator('#small-probability')).to_have_text('96.25%')
    a.screenshot(path=str(Path(tempfile.gettempdir())/'draw-settings-mobile.png'),full_page=True)
    a.locator('#settings .save-button').click()
    expect(a.locator('#settings')).not_to_be_visible()
    assert api()['data']['config']['grandChanceBps']==375 and api()['data']['grandAwarded']
    a.locator('#open-settings').click()
    a.locator('#reset-activity').click();expect(a.locator('#reset-confirmation')).to_be_visible()
    expect(a.locator('#confirm-reset')).to_be_in_viewport()
    expect(a.locator('#settings .dialog-footer')).not_to_be_visible()
    assert a.locator('#settings').evaluate('el=>el.scrollWidth<=el.clientWidth')
    a.screenshot(path=str(Path(tempfile.gettempdir())/'draw-reset-mobile.png'),full_page=True)
    before=api()['data']['generation']
    a.locator('#cancel-reset').click()
    assert api()['data']['generation']==before
    a.locator('#reset-activity').click();a.locator('#confirm-reset').click()
    expect(a.locator('#grand-status')).to_contain_text('尚未揭晓')
    expect(a.locator('#grand-probability')).to_have_value('3.75')
    expect(a.locator('.history-item')).to_have_count(0)
    a.locator('#cancel-settings').click()
    expect(a.locator('#draw-button')).to_be_enabled()
    b.evaluate('window.dispatchEvent(new Event("focus"))')
    expect(b.locator('#draw-button')).to_be_enabled()
    expect(b.locator('.history-item')).to_have_count(0)
    expect(b.locator('[data-id=grand] .prize-chance')).to_have_text('限量 1 份')
    # Lose a reset response after commit; retry cannot clear a new entrant's award.
    a.locator('#open-settings').click()
    seen=[]
    def lose_first(route):
        if not seen:
            seen.append(True)
            backend.request('reset','POST',json.loads(route.request.post_data),route.request.all_headers())
            route.fulfill(status=503,json={'error':'response lost'})
        else:backend.route(route)
    a.route('**/draw/api/reset',lose_first)
    a.locator('#reset-activity').click();a.locator('#confirm-reset').click()
    expect(a.locator('#settings-error')).to_be_visible()
    other=visitor();other_award=backend.draw(other)['data'];assert other_award['winner']['id']=='grand'
    committed=api()['data']['generation']
    a.locator('#confirm-reset').click()
    expect(a.locator('#reset-confirmation')).not_to_be_visible()
    assert api()['data']['generation']==committed and api()['data']['grandAwarded']
    assert backend.receipt(other,other_award['requestId'])['data']['result'] is not None
    assert not errors,errors
    backend.close();browser.close()
print('PASS: configurable 0/3.75/100 percent odds; authenticated atomic reset; concurrent/lost-response idempotency; stale draw rejection; rollback; cancelled reset; two mobile pages recover; local history cleared')
