"""Touch flows on narrow phones, landscape, short dialogs and live updates."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from common import Client, server, PASSWORD, ROOT


def fits(page):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')


def settle_motion(page):
    page.evaluate('() => Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{})))')


with server() as base, sync_playwright() as p:
    chrome = os.environ.get('CHROME_BIN') or ('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
        if Path('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome').exists() else None)
    browser = p.chromium.launch(executable_path=chrome, headless=True)
    admin = Client(base)
    admin.call('admin/login', {'password': PASSWORD})
    codes = admin.call('admin/participants', {'count': 2})['codes']
    rival = Client(base)
    rival.call('join', {'code': codes[1]['code'], 'nickname': '这是一个用于检查手机排版的较长参赛昵称'})
    state = admin.call('state')
    admin.call('admin/control', {'action': 'start', 'version': state['version']})
    errors = []
    out = ROOT / 'test-output'
    out.mkdir(exist_ok=True)
    saved = None
    for width, height in [(320,568), (360,740), (390,844), (430,932), (844,390)]:
        print('Checking touch viewport: %s x %s' % (width, height), flush=True)
        context = browser.new_context(viewport={'width':width,'height':height}, is_mobile=True,
            has_touch=True, reduced_motion='no-preference', storage_state=saved)
        page = context.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(base)
        page.locator('#quantity').wait_for()
        if not saved:
            page.locator('#account-button').tap()
            page.locator('#entry-code').fill(codes[0]['code'])
            page.locator('#nickname').fill('手机触控参赛者的较长昵称')
            page.get_by_role('button', name='登录', exact=True).tap()
            expect(page.locator('dialog')).not_to_be_visible()
            saved = context.storage_state()
        fits(page)
        if width <= 650:
            assert page.locator('.round-banner .round-clock').is_hidden()
            page.locator('[data-stock="QF02"]').tap()
            expect(page.locator('.stock-heading h2')).to_be_in_viewport()
            page.locator('#back-to-quotes').tap()
            expect(page.locator('#quote-search')).to_be_in_viewport()
            page.locator('[data-stock="YH01"]').tap()
            page.locator('#jump-to-trade').tap()
            expect(page.locator('#quantity')).to_be_in_viewport()
            for selector in ['.side-tab', '.quick-actions button', '#order-button']:
                assert all(el['height'] >= 44 for el in page.locator(selector).evaluate_all(
                    'els=>els.map(e=>e.getBoundingClientRect().toJSON())'))
        page.locator('#quantity').fill('10')
        page.locator('#order-button').tap()
        fits(page)
        # A short viewport also models the space left above a software keyboard.
        if width == 320:
            page.set_viewport_size({'width':320,'height':390})
        page.locator('#submit-order').tap()
        expect(page.locator('dialog')).not_to_be_visible()
        page.set_viewport_size({'width':width,'height':height})
        page.evaluate("location.hash='portfolio'")
        page.locator('.holdings-table').wait_for()
        fits(page)
        if width <= 650:
            assert page.locator('.holdings-table').evaluate('e=>e.scrollWidth <= e.clientWidth')
            assert page.locator('.trades-table').evaluate('e=>e.scrollWidth <= e.clientWidth')
            # The trade action must be reachable without swiping a wide table.
            button = page.locator('[data-sell]').first
            button.scroll_into_view_if_needed()
            expect(button).to_be_in_viewport(ratio=1)
            assert button.bounding_box()['height'] >= 44
            if width == 390:
                settle_motion(page)
                page.screenshot(path=str(out/'mobile-holdings.png'),full_page=True)
        page.locator('[data-sell]').first.tap()
        if width <= 650:
            expect(page.locator('#quantity')).to_be_in_viewport()
        expect(page.locator('#order-button')).to_have_text('确认卖出')
        page.locator('#order-button').tap()
        page.locator('#submit-order').tap()
        expect(page.locator('dialog')).not_to_be_visible()
        page.evaluate("location.hash='ranking'")
        page.locator('.ranking-table').wait_for()
        fits(page)
        assert page.locator('.ranking-table').evaluate('e=>e.scrollWidth <= e.clientWidth')
        if width == 390:
            settle_motion(page)
            page.screenshot(path=str(out/'mobile-ranking.png'),full_page=True)
            page.evaluate("location.hash='market'")
            page.locator('.watchlist-panel').wait_for()
            settle_motion(page)
            page.screenshot(path=str(out/'mobile.png'))
            # Polling without changes must not start new animations or rebuild inputs.
            page.evaluate("""() => {
                window.stableInput=document.querySelector('#quantity');window.repaints=0;
                const original=Element.prototype.animate;
                Element.prototype.animate=function(...a){repaints++;return original.apply(this,a)};
            }""")
            page.evaluate('refresh()')
            assert page.evaluate("stableInput===document.querySelector('#quantity') && repaints===0")
    assert not errors, errors
    # Release the isolated contexts together rather than reopening a sole context.
    browser.close()
    print('PASS: five touch viewports; stock/detail/trade navigation; 44px actions; short confirmation; '
          'buy/sell; readable holdings/history/ranking; unchanged sync without animation or input replacement')
