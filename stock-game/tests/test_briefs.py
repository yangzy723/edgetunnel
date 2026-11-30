"""Daily editing, private sources, legacy import and news-first touch flows."""
import copy
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from common import Client, server, PASSWORD, ROOT

with server() as base, sync_playwright() as p:
    chrome=os.environ.get('CHROME_BIN') or ('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
        if Path('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome').exists() else None)
    browser=p.chromium.launch(executable_path=chrome,headless=True)
    admin=Client(base);admin.call('admin/login',{'password':PASSWORD})
    public=Client(base)
    template=admin.call('admin/state')['scenario']
    assert len(template['stocks'])==12 and len(template['rounds'])==20
    original=public.call('state')
    assert len(original['news'][0]['bulletins'])==3
    assert 'references' not in json.dumps(original) and 'notes' not in json.dumps(original)
    assert template['rounds'][1]['bulletins'][0]['title'] not in json.dumps(original,ensure_ascii=False)
    context=browser.new_context(viewport={'width':1440,'height':1050},reduced_motion='reduce')
    page=context.new_page();errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(base+'/#admin');page.locator('#host-password').fill(PASSWORD)
    page.get_by_role('button',name='验证并进入').click()
    page.locator('.host-tabs [data-host-tab="scenario"]').click()
    page.locator('[data-event="1"]').click()
    page.locator('#add-bulletin').click()
    expect(page.locator('.bulletin-edit-card')).to_have_count(4)
    assert page.locator('.bulletin-edit-card').last.evaluate('el=>el.open')
    page.locator('[data-bulletin="3"][data-key="text"]').fill('一条准备移除的消息。')
    page.locator('[data-remove-bulletin="3"]').click()
    expect(page.locator('.bulletin-edit-card')).to_have_count(3)
    page.locator('[data-bulletin="0"][data-key="title"]').fill('CLOUD-FIRST：供电与交付')
    page.locator('[data-bulletin="0"][data-key="text"]').fill('项目订单仍在，计划 & <b>交付</b>需要按实际进度验证。')
    first=page.locator('.bulletin-edit-card').first
    first.locator('.related-editor summary').click()
    first.locator('input[value="HA06"]').check()
    page.locator('.reference-editor>summary').click()
    page.locator('[data-reference="0"][data-key="title"]').fill('PRIVATE-SOURCE-MARKER')
    page.locator('[data-round="notes"]').fill('PRIVATE-DAILY-NOTE')
    page.locator('[data-event="2"]').click()
    page.locator('[data-bulletin="0"][data-key="title"]').fill('FUTURE-ARTICLE-SECRET')
    page.locator('[data-event="1"]').click()
    page.evaluate('refresh()')
    expect(page.locator('[data-bulletin="0"][data-key="title"]')).to_have_value('CLOUD-FIRST：供电与交付')
    page.get_by_role('button',name='保存活动剧本',exact=True).click()
    expect(page.locator('[data-draft-status]')).to_have_text('与云端版本一致')
    saved=admin.call('admin/state')['scenario']
    assert saved['rounds'][1]['bulletins'][0]['symbols']==['MS11','HA06']
    assert saved['rounds'][1]['references'][0]['title']=='PRIVATE-SOURCE-MARKER'
    # JSON validation cannot replace a good draft with malformed news or script links.
    page.locator('.advanced-editor>summary').click()
    invalid=copy.deepcopy(saved);invalid['rounds'][0]['references']=[{'title':'bad','url':'javascript:alert(1)'}]
    page.locator('#import-scenario').set_input_files({'name':'bad.json','mimeType':'application/json','buffer':json.dumps(invalid).encode()})
    expect(page.locator('#json-error')).to_contain_text('HTTPS')
    expect(page.locator('[data-bulletin="0"][data-key="title"]')).to_have_value('CLOUD-FIRST：供电与交付')
    page.locator('[data-preview]').click();page.locator('#preview-next').click()
    expect(page.locator('.source-notes')).to_contain_text('PRIVATE-SOURCE-MARKER')
    assert page.locator('.source-notes a').first.get_attribute('rel')=='noopener noreferrer'
    expect(page.locator('.teacher-note')).to_contain_text('PRIVATE-DAILY-NOTE')
    page.locator('#close-dialog').click()
    # A real D1 save/read of an old single-news script still works in the new UI.
    legacy=copy.deepcopy(saved);legacy.pop('notice',None)
    for r in legacy['rounds']:r.pop('bulletins',None);r.pop('references',None)
    admin.call('admin/scenario',{'scenario':legacy,'version':admin.call('state')['version']})
    mobile=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,reduced_motion='reduce')
    code=admin.call('admin/participants',{'count':1})['codes'][0]['code']
    assert mobile.request.post(base+'/api/join',data={'code':code,'nickname':'简报测试'}).ok
    touch=mobile.new_page();touch.on('pageerror',lambda e:errors.append(str(e)))
    touch.goto(base)
    expect(touch.locator('.daily-news .bulletin')).to_have_count(1)
    admin.call('admin/scenario',{'scenario':saved,'version':admin.call('state')['version']})
    touch.evaluate('refresh()')
    expect(touch.locator('.daily-news .bulletin')).to_have_count(3)
    second=touch.locator('.daily-news .bulletin').nth(1)
    second.locator('summary').tap();touch.evaluate('refresh()')
    assert second.evaluate('el=>el.open')
    second.locator('[data-news-stock="HZ07"]').tap()
    expect(touch.locator('.stock-heading h2')).to_have_text('兴叶银行')
    expect(touch.locator('.stock-heading h2')).to_be_in_viewport()
    s=admin.call('state');s=admin.call('admin/control',{'action':'start','version':s['version']})
    old_price=s['stocks'][0]['price']
    s=admin.call('admin/control',{'action':'next','version':s['version']})
    touch.evaluate('refresh()')
    assert s['phase']=='briefing' and s['quoteRound']==1 and s['stocks'][0]['price']==old_price
    assert len(s['stocks'][0]['history'])==1
    payload=json.dumps(public.call('state'))
    for hidden in ['PRIVATE-SOURCE-MARKER','PRIVATE-DAILY-NOTE','FUTURE-ARTICLE-SECRET','references','realizedPrices']:
        assert hidden not in payload
    expect(touch.locator('#order-button')).to_be_disabled()
    expect(touch.locator('.daily-news')).to_contain_text('CLOUD-FIRST')
    assert not touch.locator('.daily-news .bulletin').nth(1).evaluate('el=>el.open')
    expect(touch.locator('.round-progress span')).to_have_count(20)
    expect(touch.locator('.round-progress .current')).to_have_count(1)
    assert touch.locator('.daily-news b').count()==0
    assert 'PRIVATE-SOURCE-MARKER' not in touch.locator('body').inner_text()
    out=ROOT/'test-output';out.mkdir(exist_ok=True)
    touch.evaluate('scrollTo(0,0)')
    touch.screenshot(path=str(out/'daily-mobile.png'),full_page=True)
    for width in [320,390,768,1440]:
        touch.set_viewport_size({'width':width,'height':844})
        assert touch.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
    touch.set_viewport_size({'width':390,'height':844})
    touch.locator('#jump-to-quotes').tap()
    expect(touch.locator('#quote-search')).to_be_in_viewport()
    touch.locator('.news-panel>details>summary').tap()
    touch.locator('.archive-day>summary').tap()
    expect(touch.locator('.archive-day .bulletin')).to_have_count(3)
    s=admin.call('admin/control',{'action':'advance','version':s['version']})
    touch.evaluate('refresh()');expect(touch.locator('#order-button')).to_be_enabled()
    desktop=context.new_page();desktop.goto(base)
    expect(desktop.locator('.daily-news .bulletin[open]')).to_have_count(3)
    desktop.screenshot(path=str(out/'daily-desktop.png'),full_page=True)
    # The host sees research; participant and projector only receive published facts.
    page.goto(base+'/#screen');page.locator('.screen-brief').wait_for()
    expect(page.locator('.screen-brief .bulletin[open]')).to_have_count(3)
    assert 'PRIVATE-SOURCE-MARKER' not in page.locator('body').inner_text()
    page.screenshot(path=str(out/'daily-screen.png'),full_page=True)
    page.goto(base+'/#admin');page.locator('.host-tabs [data-host-tab="scenario"]').click()
    page.locator('[data-event="1"]').click()
    expect(page.locator('#add-bulletin')).to_be_disabled()
    expect(page.locator('[data-bulletin="0"][data-key="text"]')).to_be_disabled()
    assert not errors,errors
    browser.close()
    print('PASS: daily message editing and linked companies; private research; safe JSON; legacy D1 read; '
          'touch navigation; stable expanded state; hidden future news/prices; 20-day progress; projector; live lock')
