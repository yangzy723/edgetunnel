"""Exercise teaching setup, private preview and administration on desktop/touch."""
import os
import uuid
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from common import Client, server, PASSWORD, ROOT

with server() as base, sync_playwright() as p:
    chrome=os.environ.get('CHROME_BIN') or ('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' if Path('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome').exists() else None)
    browser=p.chromium.launch(executable_path=chrome,headless=True)
    context=browser.new_context(viewport={'width':1440,'height':1050},reduced_motion='reduce')
    page=context.new_page();errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    admin=Client(base);admin.call('admin/login',{'password':PASSWORD})
    page.goto(base+'/#admin')
    page.locator('#host-password').fill(PASSWORD)
    page.get_by_role('button',name='验证并进入').click()
    page.get_by_role('heading',name='交易与轮次').wait_for()
    page.locator('.host-tabs [data-host-tab="scenario"]').click()
    page.locator('[data-event="1"]').click()
    page.locator('[data-round="title"]').fill('企业订单落地')
    page.locator('[data-round="news"]').fill('公司获得新的项目订单，市场重新评估未来收入。')
    page.locator('[data-round="notes"]').fill('PRIVATE-CLASSROOM-NOTE')
    page.locator('[data-price="0"]').fill('10')
    expect(page.locator('[data-price-preview="0"]')).to_have_text('¥26.40')
    # Switching events or receiving background state must retain the edited draft.
    page.locator('[data-event="0"]').click();page.locator('[data-event="1"]').click()
    expect(page.locator('[data-round="title"]')).to_have_value('企业订单落地')
    page.locator('#add-event').click();expect(page.locator('[data-event]')).to_have_count(9)
    page.locator('#remove-event').click();expect(page.locator('[data-event]')).to_have_count(8)
    page.locator('[data-event="1"]').click()
    page.get_by_role('button',name='保存活动剧本',exact=True).click()
    expect(page.locator('[data-draft-status]')).to_have_text('与云端版本一致')
    saved=admin.call('admin/state')
    assert saved['scenario']['rounds'][1]['prices'][0]==2640
    assert saved['scenario']['rounds'][1]['notes']=='PRIVATE-CLASSROOM-NOTE'
    before_version=saved['version']
    page.locator('[data-preview]').click()
    page.locator('#preview-next').click()
    expect(page.locator('.preview-event')).to_contain_text('企业订单落地')
    expect(page.locator('.teacher-note')).to_contain_text('PRIVATE-CLASSROOM-NOTE')
    page.locator('#preview-play').click()
    page.locator('#close-dialog').click()
    assert admin.call('admin/state')['version']==before_version
    assert admin.call('state')['phase']=='waiting'
    # Another host changing the cloud version cannot overwrite this host's draft.
    page.locator('[data-round="title"]').fill('我的未保存草稿')
    current=admin.call('admin/state');other=current['scenario'];other['name']='另一位老师的活动'
    admin.call('admin/scenario',{'scenario':other,'version':current['version']})
    page.evaluate('refresh()')
    page.get_by_role('button',name='保存活动剧本',exact=True).click()
    expect(page.locator('#scenario-error')).to_contain_text('草稿已保留')
    expect(page.locator('[data-round="title"]')).to_have_value('我的未保存草稿')
    page.locator('#reset-draft').click();page.locator('#confirm-reset').click()
    expect(page.locator('[data-config="name"]')).to_have_value('另一位老师的活动')
    page.locator('[data-event="1"]').click()
    expect(page.locator('[data-round="title"]')).to_have_value('企业订单落地')
    # Bad imports do not replace the current editor data.
    page.locator('.advanced-editor summary').click()
    page.locator('#import-scenario').set_input_files({'name':'bad.json','mimeType':'application/json','buffer':b'{}'})
    expect(page.locator('#json-error')).to_contain_text('剧本需要')
    expect(page.locator('[data-round="title"]')).to_have_value('企业订单落地')
    # Real touch viewports: forms, stock price fields and modal remain within the screen.
    out=ROOT/'test-output';out.mkdir(exist_ok=True)
    for width,height in [(320,780),(390,844),(768,1024),(1440,1050)]:
        page.set_viewport_size({'width':width,'height':height})
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
    page.set_viewport_size({'width':1440,'height':1050})
    page.locator('.advanced-editor summary').click()
    page.screenshot(path=str(out/'host-editor.png'),full_page=True)
    mobile=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,reduced_motion='reduce',storage_state=context.storage_state())
    touch=mobile.new_page();touch.on('pageerror',lambda error:errors.append(str(error)))
    touch.goto(base+'/#admin');touch.locator('.host-tabs [data-host-tab="scenario"]').tap()
    touch.locator('[data-event="1"]').tap()
    assert touch.evaluate('document.documentElement.scrollWidth<=innerWidth')
    touch.screenshot(path=str(out/'host-editor-mobile.png'),full_page=True)
    page.locator('.host-tabs [data-host-tab="run"]').click()
    page.locator('[data-control="start"]').click();page.locator('#confirm-control').click()
    page.locator('[data-control="pause"]').wait_for()
    page.locator('[data-control="pause"]').click();page.locator('#confirm-control').click()
    expect(page.locator('[data-control="resume"]')).to_be_visible()
    frozen=page.locator('[data-clock]').inner_text();page.wait_for_timeout(1200)
    assert page.locator('[data-clock]').inner_text()==frozen
    page.reload();page.locator('[data-control="resume"]').wait_for()
    assert page.locator('[data-clock]').inner_text()==frozen
    page.screenshot(path=str(out/'host-run.png'),full_page=True)
    page.locator('.host-tabs [data-host-tab="scenario"]').click()
    expect(page.locator('[data-round="title"]')).to_be_disabled()
    page.locator('[data-event="1"]').click()
    expect(page.locator('[data-round="title"]')).to_have_value('企业订单落地')
    spectator=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,reduced_motion='reduce')
    public=spectator.new_page();public.goto(base)
    public.locator('.round-banner').wait_for()
    expect(public.locator('.mobile-nav a')).to_have_count(3)
    assert 'PRIVATE-CLASSROOM-NOTE' not in public.locator('body').inner_text()
    assert '企业订单落地' not in public.locator('body').inner_text()
    # A participant can review their own actual fill after closing, never private notes.
    code=admin.call('admin/participants',{'count':1})['codes'][0]['code']
    assert spectator.request.post(base+'/api/join',data={'code':code,'nickname':'复盘同学'}).ok
    s=admin.call('state');s=admin.call('admin/control',{'action':'resume','version':s['version']})
    assert spectator.request.post(base+'/api/trade',data={'symbol':s['stocks'][0]['symbol'],'side':'buy','quantity':10,'version':s['version'],'requestId':str(uuid.uuid4())}).ok
    admin.call('admin/control',{'action':'end','version':s['version']})
    public.reload();public.locator('.phase-pill.ended').wait_for()
    assert 'PRIVATE-CLASSROOM-NOTE' not in public.locator('body').inner_text()
    public.locator('.mobile-nav [data-nav="portfolio"]').click()
    expect(public.locator('.review-panel')).to_contain_text('回看本场决策')
    expect(public.locator('.review-trades').first).to_contain_text('买入 云海科技 10 股')
    public.locator('.mobile-nav [data-nav="ranking"]').click()
    expect(public.get_by_role('heading',name='最终排名')).to_be_visible()
    assert not errors,errors
    browser.close()
    print('PASS: visual event/price editor; draft retention and version conflicts; safe import; isolated preview; private notes; desktop/touch admin layouts; locked live scenario; persistent paused countdown; three participant tabs')
