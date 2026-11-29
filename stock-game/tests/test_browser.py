import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from common import Client, server, PASSWORD, ROOT


with server() as base, sync_playwright() as p:
    executable = os.environ.get("CHROME_BIN")
    mac_chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    if not executable and Path(mac_chrome).exists():
        executable = mac_chrome
    browser = p.chromium.launch(executable_path=executable, headless=True, args=["--disable-gpu"])
    errors = []
    admin = Client(base)
    admin.call("admin/login", {"password": PASSWORD})
    codes = admin.call("admin/participants", {"count": 2})["codes"]
    context = browser.new_context(viewport={"width":1440,"height":1050}, reduced_motion="reduce")
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base)
    page.get_by_role("heading", name="下一步，由你判断。").wait_for()
    page.locator("#connection.live").wait_for()
    assert page.locator(".stock-tile").count() == 6
    for width, height in [(320,780),(390,844),(768,1024),(1440,1050)]:
        page.set_viewport_size({"width":width,"height":height})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
    page.set_viewport_size({"width":390,"height":844})
    page.locator("#account-button").click()
    page.locator("#entry-code").fill(codes[0]["code"])
    page.locator("#nickname").fill("手机参赛者")
    page.get_by_role("button", name="进入交易大厅").click()
    expect(page.locator("#account-button")).to_have_text("手机参赛者")
    assert page.locator("#order-button").is_disabled()
    s = admin.call("state")
    admin.call("admin/control", {"action":"start","version":s["version"]})
    expect(page.locator("#order-button")).to_be_enabled()
    page.locator("#quantity").fill("100")
    page.locator("#order-button").click()
    # Simulate a lost response AFTER the server has committed the fill.
    intercepted = []
    def lose_first_response(route):
        if not intercepted:
            intercepted.append(True)
            route.fetch()
            route.abort("failed")
        else:
            route.continue_()
    page.route("**/api/trade", lose_first_response)
    page.locator("#submit-order").click()
    expect(page.locator("#submit-order")).to_have_text("查询并重试")
    page.locator("#submit-order").click()
    expect(page.locator("dialog")).not_to_be_visible()
    assert len(context.request.get(base + "/api/me").json()["trades"]) == 1
    page.unroute("**/api/trade", lose_first_response)
    page.locator(".mobile-nav [data-nav='portfolio']").click()
    page.get_by_role("heading", name="当前持仓").wait_for()
    assert "100 股" in page.locator("main").inner_text()
    assert "买入" in page.locator("main").inner_text()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.locator("[data-sell]").click()
    page.locator("#order-button").wait_for()
    assert "确认卖出" in page.locator("#order-button").inner_text()
    page.locator("#order-button").click()
    page.locator("#submit-order").click()
    expect(page.locator("dialog")).not_to_be_visible()
    # A second session receives no private positions or fills.
    other = browser.new_context(viewport={"width":390,"height":844})
    second = other.new_page()
    second.goto(base + "/#portfolio")
    second.get_by_role("heading", name="你的组合，还在等你。").wait_for()
    # Host can enter, pause, advance, and reopen without refreshing participants.
    page.locator(".mobile-nav [data-nav='admin']").click()
    page.locator("#host-password").fill(PASSWORD)
    page.get_by_role("button",name="验证并进入").click()
    page.get_by_role("heading",name="交易与轮次").wait_for()
    page.locator("[data-control='pause']").click()
    page.locator("#confirm-control").click()
    page.locator("[data-control='next']").wait_for()
    page.locator("[data-control='next']").click()
    page.locator("#confirm-control").click()
    expect(page.locator(".timeline-item.current")).to_contain_text("R2")
    page.locator("[data-control='resume']").click()
    page.locator("#confirm-control").click()
    page.locator("[data-control='pause']").wait_for()
    # Log out of the host session while retaining the participant session.
    page.locator("#host-logout").click()
    page.locator("#host-password").wait_for()
    page.locator(".mobile-nav [data-nav='market']").click()
    page.locator("#quantity").wait_for()
    expect(page.locator("#toast")).not_to_have_class("visible", timeout=6000)
    page.set_viewport_size({"width":1440,"height":1050})
    out = ROOT / "test-output"
    out.mkdir(exist_ok=True)
    page.screenshot(path=str(out / "desktop.png"), full_page=True)
    page.set_viewport_size({"width":390,"height":844})
    page.screenshot(path=str(out / "mobile.png"))
    page.locator(".trade-card").scroll_into_view_if_needed()
    page.screenshot(path=str(out / "mobile-trade.png"))
    page.goto(base + "/#screen")
    page.locator(".screen-header").wait_for()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.set_viewport_size({"width":1440,"height":1050})
    screen_page = context.new_page()
    screen_page.goto(base + "/#screen")
    screen_page.locator(".screen-header").wait_for()
    screen_page.screenshot(path=str(out / "screen.png"))
    # Keyboard operation of the entry dialog remains available.
    second.goto(base)
    second.locator("#account-button").click()
    second.keyboard.press("Escape")
    assert not second.locator("dialog").evaluate("el=>el.open")
    assert not errors, errors
    browser.close()
    print("PASS: mobile login/buy/sell; private accounts; live host round updates; 320/390/768/1440 layouts; screen; keyboard dialog; no browser errors")
