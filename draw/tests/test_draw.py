"""Responsive mystery awards, same-phone repeat draws, receipt recovery and administration."""
import json, os, subprocess, tempfile
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
from backend import Backend

root=Path(__file__).resolve().parents[2]
previews=Path(tempfile.gettempdir())
subprocess.run(['python3',str(root/'build.py'),'--mode','standalone'],check=True)
html=json.loads((root/'dist/standalone/_worker.js/draw-page.js').read_text().splitlines()[0].removeprefix('export const DRAW_HTML = ').removesuffix(';'))
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),headless=True)
    backend=Backend(browser,root)
    page=browser.new_page(viewport={'width':1440,'height':1000},reduced_motion='reduce')
    errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
    def serve(route):
        path=urlparse(route.request.url).path
        if path.startswith('/draw/api/'):backend.route(route)
        elif path.startswith('/draw/images/'):route.fulfill(path=str(root/'dist/standalone'/path.lstrip('/')))
        else:route.fulfill(content_type='text/html',body=html)
    page.route('https://draw.test/**',serve)
    page.goto('https://draw.test/draw')
    page.locator('.brand-logo').evaluate('image=>image.decode()')
    expect(page.locator('.prize-card')).to_have_count(2)
    expect(page.locator('[data-id=grand] .prize-chance')).to_have_text('限量 1 份')
    expect(page.locator('[data-id=small] .prize-chance')).to_have_text('现场揭晓')
    assert not page.locator('.product-photo').count()
    assert '维达' not in page.locator('body').inner_text()
    assert page.locator('main').inner_text().find('Cookie')==-1
    assert not page.locator('.rules,#stage-note').count()
    page.screenshot(path=str(previews/'draw-desktop.png'),full_page=True,animations='disabled')
    # Simulate an early frame and prove that a grand result is not spoiled before reveal.
    page.emulate_media(reduced_motion='no-preference')
    page.evaluate("""() => {
      const original=requestAnimationFrame;
      window.requestAnimationFrame=callback=>{
        window.requestAnimationFrame=original;
        return original(()=>callback(performance.now()-100));
      };
    }""")
    backend.page.evaluate("() => {crypto.getRandomValues=array=>{if(array instanceof Uint32Array){array[0]=0;return array;}return originalRandom(array);};}")
    page.locator('#draw-button').click()
    page.wait_for_function('drawing')
    expect(page.locator('[data-id=grand] .prize-chance')).to_have_text('限量 1 份')
    page.evaluate("document.getElementById('draw-button').click()")
    page.wait_for_function('!drawing && history.length===1')
    expect(page.locator('#result-title')).to_have_text('神秘大奖')
    expect(page.locator('.prize-card.winner h3')).to_have_text('神秘大奖')
    expect(page.locator('[data-id=grand] .prize-chance')).to_have_text('已抽出')
    page.reload()
    expect(page.locator('#result-title')).to_have_text('神秘大奖')
    expect(page.locator('#draw-button')).to_be_enabled()
    expect(page.locator('#draw-label')).to_have_text('再抽一次')
    # All later attempts fall back to small, even when the random ticket requests grand.
    cookie_before=page.context.cookies()
    page.locator('#draw-button').click()
    page.wait_for_function('!drawing && history.length===2')
    expect(page.locator('#result-title')).to_have_text('神秘小奖')
    expect(page.locator('[data-id=small] .prize-chance')).to_have_text('现场揭晓')
    assert page.context.cookies()==cookie_before
    page.emulate_media(reduced_motion='reduce')
    # Management only controls activity availability; cancelled changes stay local.
    page.locator('#open-settings').click()
    page.locator('#admin-password').fill('wrong')
    page.locator('#auth-form [type=submit]').click()
    expect(page.locator('#auth-error')).to_contain_text('不正确')
    page.locator('#admin-password').fill('test-only-secret')
    page.locator('#auth-form [type=submit]').click()
    expect(page.locator('#grand-status')).to_contain_text('已揭晓')
    assert not page.locator('[name=weight],#add-gift,[name=name]').count()
    page.locator('#activity-enabled').uncheck()
    page.keyboard.press('Escape')
    page.locator('#open-settings').click()
    expect(page.locator('#activity-enabled')).to_be_checked()
    # A failed save preserves the only editable setting.
    page.locator('#activity-enabled').uncheck()
    page.route('**/draw/api/config',lambda route:route.fulfill(status=503,json={'error':'未能保存'}))
    page.locator('#settings .save-button').click()
    expect(page.locator('#settings-error')).to_contain_text('未能保存')
    expect(page.locator('#activity-enabled')).not_to_be_checked()
    page.unroute('**/draw/api/config')
    page.locator('#settings .save-button').click()
    expect(page.locator('#settings')).not_to_be_visible()
    page.context.clear_cookies(name='__Host-draw_visitor')
    page.reload()
    expect(page.locator('#draw-button')).to_be_disabled()
    page.locator('#open-settings').click()
    page.locator('#activity-enabled').check()
    page.locator('#settings .save-button').click()
    expect(page.locator('#draw-button')).to_be_enabled()
    # The same controls remain readable on phones, tablets and desktop, without reveal jumps.
    for width in (320,390,768,1440):
        page.context.clear_cookies(name='__Host-draw_visitor')
        page.set_viewport_size({'width':width,'height':1000})
        page.evaluate('localStorage.removeItem(HISTORY_KEY);localStorage.removeItem(DRAW_REQUEST_KEY)')
        page.reload()
        expect(page.locator('#draw-button')).to_be_enabled()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
        logo=page.locator('.brand-logo').bounding_box()
        settings=page.locator('#open-settings').bounding_box()
        assert abs(logo['width']/logo['height']-584/192)<.01
        assert logo['x']+logo['width']<settings['x'],width
        page.locator('#open-settings').click()
        expect(page.locator('#settings')).to_be_visible()
        assert page.locator('#settings').evaluate('el=>el.scrollWidth<=el.clientWidth')
        page.locator('#cancel-settings').click()
        if width==390:page.screenshot(path=str(previews/'draw-mobile.png'),full_page=True,animations='disabled')
        page.evaluate("""() => {
          window.geometry=()=>['.stage','.result','#draw-button','.prizes-panel'].flatMap(selector=>{
            const b=document.querySelector(selector).getBoundingClientRect();
            return [b.width,b.height,b.top+scrollY];
          });
          window.baseline=geometry();window.samples=[];window.watching=true;
          const sample=()=>{samples.push(geometry());if(watching)requestAnimationFrame(sample);};
          requestAnimationFrame(sample);
        }""")
        page.emulate_media(reduced_motion='no-preference' if width==390 else 'reduce')
        page.locator('#draw-button').click()
        expect(page.locator('#open-settings')).to_be_disabled()
        page.wait_for_function('!drawing && history.length===1')
        page.evaluate('watching=false;samples.push(geometry())')
        assert page.evaluate('samples.every(s=>s.every((v,i)=>Math.abs(v-baseline[i])<1))'),width
        expect(page.locator('#result-title')).to_have_text('神秘小奖')
        if width==390:page.screenshot(path=str(previews/'draw-result.png'),full_page=True,animations='disabled')
    assert not errors,errors
    backend.close();browser.close()
print('PASS: mystery awards; concealed reveal; single grand fallback; same-phone repeats; receipt recovery; admin controls; failed-save draft; pause/reopen; 320/390/768/1440 layouts; stable normal/reduced motion')
