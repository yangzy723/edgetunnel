from concurrent.futures import ThreadPoolExecutor
import uuid
from common import Client, server, PASSWORD


def order(state, quantity=10, **changes):
    return dict(symbol=state["stocks"][0]["symbol"], side="buy", quantity=quantity,
                version=state["version"], requestId=str(uuid.uuid4()), **changes)


with server() as base:
    public, host, a, b = [Client(base) for _ in range(4)]
    state = public.call("state")
    assert state["phase"] == "waiting" and len(state["stocks"]) == 12
    assert "scenario" not in state and len(state["news"]) == 1
    assert len(state["stocks"][0]["history"]) == 1
    assert public.call("me") is None
    public.call("admin/state", status=401)
    public.call("admin/control", {"action": "start", "version": 1}, status=401)
    public.call("admin/login", {"password": "wrong"}, status=401)
    host.call("admin/login", {"password": PASSWORD})
    codes = host.call("admin/participants", {"count": 3})["codes"]
    assert len(set(c["code"] for c in codes)) == 3
    a.call("join", {"code": codes[0]["code"], "nickname": "小林"})
    b.call("join", {"code": codes[1]["code"], "nickname": "小周"})
    a.call("trade", order(state), status=409)
    # Invalid scenario cannot overwrite the host's draft or any balance.
    host_state = host.call("admin/state")
    host.call("admin/scenario", {"scenario": {}, "version": state["version"]}, status=400)
    state = host.call("admin/control", {"action": "start", "version": state["version"]})
    host.call("admin/scenario", {"scenario": host_state["scenario"], "version": state["version"]}, status=409)
    host.call("admin/control", {"action": "resume", "version": state["version"]}, status=409)
    a.call("trade", order(state, 1000000), status=400)
    a.call("trade", {**order(state), "quantity": 1.5}, status=400)
    a.call("trade", {**order(state), "side": "sell"}, status=400)
    a.call("trade", {**order(state), "version": state["version"] - 1}, status=409)
    # Concurrent retry of ONE order must write ONE fill.
    payload = order(state, 100)
    before_revision = public.call("status")["revision"]
    with ThreadPoolExecutor(max_workers=10) as pool:
        results = list(pool.map(lambda _: a.call("trade", payload), range(20)))
    assert len(set(r["trade"]["id"] for r in results)) == 1
    assert public.call("status")["revision"] == before_revision + 1
    me = a.call("me")
    assert len(me["trades"]) == 1 and me["positions"][0]["quantity"] == 100
    price = state["stocks"][0]["price"]
    fee = round(price * 100 / 1000)
    assert me["cash"] == state["initialCash"] - 100 * price - fee
    a.call("trade", {**payload, "quantity": 101}, status=409)
    assert b.call("me")["positions"] == [] and b.call("me")["trades"] == []
    assert all("cash" not in r and "positions" not in r for r in public.call("state")["ranking"])
    # Fifty independent concurrent fills must preserve the full cash/position ledger.
    with ThreadPoolExecutor(max_workers=12) as pool:
        list(pool.map(lambda _: a.call("trade", order(state, 1)), range(50)))
    me = a.call("me")
    assert me["positions"][0]["quantity"] == 150 and len(me["trades"]) == 51
    assert me["cash"] == state["initialCash"] - price * 150 - fee - max(1,round(price/1000))*50
    # Different orders racing for the same balance/holding must never overspend or oversell.
    def competing_order(side):
        return b.call("trade", {**order(state,1000),"side":side},status=(200,400))
    with ThreadPoolExecutor(max_workers=12) as pool:
        buys = list(pool.map(lambda _:competing_order("buy"),range(20)))
    assert sum("trade" in result for result in buys) == 4
    b_me = b.call("me")
    assert b_me["cash"] == state["initialCash"] - 4*(price*1000+round(price))
    assert b_me["positions"][0]["quantity"] == 4000
    with ThreadPoolExecutor(max_workers=12) as pool:
        sells = list(pool.map(lambda _:competing_order("sell"),range(20)))
    assert sum("trade" in result for result in sells) == 4
    assert b.call("me")["positions"] == []
    assert b.call("me")["cash"] == state["initialCash"] - 8*round(price)
    # Rehearse an audience entering and trading from separate sessions on one venue IP.
    audience_codes = host.call("admin/participants", {"count": 30})["codes"]
    def audience_trade(code):
        client = Client(base)
        client.call("join", {"code": code["code"]})
        client.call("trade", order(state, 2))
        return client.call("me")
    with ThreadPoolExecutor(max_workers=12) as pool:
        audience = list(pool.map(audience_trade, audience_codes))
    assert len(set(p["id"] for p in audience)) == 30
    assert all(p["positions"][0]["quantity"] == 2 for p in audience)
    snapshot_cash = me["cash"]
    state = host.call("admin/control", {"action": "pause", "version": state["version"]})
    a.call("trade", order(state), status=409)
    # A successful fill is still replayable after the market closes.
    assert a.call("trade", payload)["trade"]["id"] == results[0]["trade"]["id"]
    state = host.call("admin/control", {"action": "next", "version": state["version"]})
    assert state["round"] == 2 and state["phase"] == "paused" and len(state["news"]) == 2
    host.call("admin/control", {"action": "resume", "version": state["version"]-1}, status=409)
    state = host.call("admin/control", {"action": "resume", "version": state["version"]})
    assert public.call("state")["ranking"][0]["assets"] == snapshot_cash + state["stocks"][0]["price"]*150
    sell = {**order(state, 150), "side": "sell"}
    a.call("trade", sell)
    assert a.call("me")["positions"] == []
    # Recover the same server account from a new browser/session.
    recovered = Client(base)
    recovered.call("join", {"code": codes[0]["code"]})
    assert recovered.call("me") == a.call("me")
    state = host.call("admin/control", {"action": "pause", "version": state["version"]})
    state = host.call("admin/control", {"action": "end", "version": state["version"]})
    a.call("trade", order(state), status=409)
    Client(base).call("join", {"code": codes[2]["code"]}, status=409)
    assert "小林" in host.call("admin/export")
    assert "买入" in host.call("admin/export?kind=trades")
    host.call("state", headers={"Origin": "https://other.example"}, status=403)
    a.call("logout", {})
    assert a.call("me") is None
    assert recovered.call("me") is not None
    print("PASS: production Pages/D1; private sessions; host auth; hidden future quotes; concurrent/idempotent fills; no overspending/overselling; exact balances; stale quotes; phase control; recovery; final ranking; exports; origin checks")
