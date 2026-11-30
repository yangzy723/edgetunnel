"""Check actual animations plus DOM, focus, scroll and listener stability."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from common import Client, server, PASSWORD, ROOT

SPY = """window.motionCalls=0;const animate=Element.prototype.animate;
Element.prototype.animate=function(...args){window.motionCalls++;return animate.apply(this,args);};"""

with server() as base, sync_playwright() as p:
    chrome=os.environ.get('CHROME_BIN') or ('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' if Path('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome').exists() else None)
    browser=p.chromium.launch(executable_path=chrome,headless=True)
    context=browser.new_context(viewport={'width':1440,'height':1050},reduced_motion='no-preference')
    context.add_init_script(SPY)
    admin=Client(base);admin.call('admin/login',{'password':PASSWORD})
    code=admin.call('admin/participants',{'count':1})['codes'][0]['code']
    assert context.request.post(base+'/api/join',data={'code':code,'nickname':'动效测试'}).ok
    page=context.new_page();errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(base);page.locator('#quantity').wait_for()
    assert page.evaluate('motionCalls')>0
    page.locator('#quantity').fill('137');page.locator('#quantity').focus()
    page.evaluate("""window.saved={input:document.querySelector('#quantity'),
      chart:document.querySelector('.quote-detail'),list:document.querySelector('#quote-rows')};""")
    for _ in range(5):page.evaluate('refresh()')
    assert page.evaluate("saved.input===document.querySelector('#quantity') && saved.chart===document.querySelector('.quote-detail') && saved.list===document.querySelector('#quote-rows')")
    expect(page.locator('#quantity')).to_have_value('137')
    expect(page.locator('#quantity')).to_be_focused()
    page.set_viewport_size({'width':390,'height':844})
    page.evaluate("document.querySelector('#quote-rows').scrollTop=80")
    page.evaluate('refresh()')
    assert page.evaluate("document.querySelector('#quote-rows').scrollTop")==80
    page.set_viewport_size({'width':1440,'height':1050})
    before=page.evaluate('motionCalls')
    page.locator('[data-stock="QF02"]').click()
    assert page.evaluate('motionCalls')>before
    page.evaluate("location.hash='admin'")
    page.locator('#host-password').fill(PASSWORD)
    page.get_by_role('button',name='验证并进入').click()
    page.locator('.host-tabs [data-host-tab="scenario"]').click()
    before=page.evaluate('motionCalls')
    page.locator('[data-event="1"]').click()
    assert page.evaluate('motionCalls')>before
    page.locator('[data-round="title"]').fill('保留中的事件标题')
    page.locator('[data-round="title"]').focus()
    page.evaluate("window.savedField=document.querySelector('[data-round=title]')")
    for _ in range(3):page.evaluate('refresh()')
    assert page.evaluate("savedField===document.querySelector('[data-round=title]')")
    expect(page.locator('[data-round="title"]')).to_have_value('保留中的事件标题')
    page.locator('.host-tabs [data-host-tab="people"]').click()
    for _ in range(4):page.evaluate('refresh()')
    page.locator('#code-count').fill('1')
    before=len(admin.call('admin/state')['players'])
    page.locator('#create-codes button').click()
    expect(page.locator('.code-result code')).to_have_count(1)
    assert len(admin.call('admin/state')['players'])==before+1
    # Reduced motion must suppress JavaScript animation, including dialog entries.
    reduced=browser.new_context(viewport={'width':390,'height':844},reduced_motion='reduce')
    reduced.add_init_script(SPY)
    quiet=reduced.new_page();quiet.goto(base);quiet.locator('#quantity').wait_for()
    quiet.locator('[data-stock="QF02"]').click();quiet.locator('#account-button').click()
    assert quiet.evaluate('motionCalls')==0
    quiet.keyboard.press('Escape')
    assert not errors,errors
    browser.close()
    print('PASS: real tab/stock/dialog animations; stable DOM/focus across polling; retained teacher drafts; no duplicate listeners; reduced-motion suppression')
