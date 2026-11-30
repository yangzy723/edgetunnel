"""Exercise real automatic transitions and private teaching content on Pages/D1."""
from concurrent.futures import ThreadPoolExecutor
import json
import time
import uuid
from common import Client, server, PASSWORD


def wait_deadline(state):
    timing=state['timing']
    delay=max(0,(timing['deadline']-timing['serverNow'])/1000)+.25
    time.sleep(delay)


with server() as base:
    host,public,player=Client(base),Client(base),Client(base)
    host.call('admin/login',{'password':PASSWORD})
    initial=host.call('admin/state')
    scenario=initial['scenario']
    scenario['rounds']=scenario['rounds'][:2]
    # Old imports retain manual behavior; only an explicit auto setting enables timers.
    del scenario['mode']
    host.call('admin/scenario',{'scenario':scenario,'version':initial['version']})
    assert not public.call('state')['timing']['automatic']
    scenario['mode']='auto'
    for r in scenario['rounds']:
        r.update(durationSeconds=15,briefingSeconds=2,pauseAfter=False,notes='PRIVATE-TEACHING-NOTE')
    scenario['rounds'][1]['title']='UNPUBLISHED-NEWS'
    host.call('admin/scenario',{'scenario':scenario,'version':host.call('admin/state')['version']})
    before=public.call('state')
    assert 'UNPUBLISHED-NEWS' not in json.dumps(before) and 'PRIVATE-TEACHING-NOTE' not in json.dumps(before)
    code=host.call('admin/participants',{'count':1})['codes'][0]['code']
    player.call('join',{'code':code,'nickname':'自动赛程测试'})
    s=host.call('admin/control',{'action':'start','version':before['version']})
    payload={'symbol':s['stocks'][0]['symbol'],'side':'buy','quantity':1,'version':s['version'],'requestId':str(uuid.uuid4())}
    fill=player.call('trade',payload)
    s=host.call('admin/control',{'action':'pause','version':s['version']})
    remaining=s['timing']['remainingMs'];time.sleep(.2)
    assert public.call('state')['timing']['remainingMs']==remaining
    s=host.call('admin/control',{'action':'resume','version':s['version']})
    host.call('logout?role=admin',{})
    wait_deadline(s)
    # No host heartbeat: participant requests drive one and only one durable transition.
    with ThreadPoolExecutor(max_workers=12) as pool:
        list(pool.map(lambda _:public.call('status'),range(24)))
    s=public.call('state')
    assert s['round']==2 and s['news'][0]['title']=='UNPUBLISHED-NEWS'
    assert 'PRIVATE-TEACHING-NOTE' not in json.dumps(s)
    if s['phase']=='briefing':
        assert s['quoteRound']==1 and s['stocks'][0]['price']==before['stocks'][0]['price']
        assert len(s['stocks'][0]['history'])==1
    player.call('trade',{**payload,'requestId':str(uuid.uuid4())},status=409)
    assert player.call('trade',payload)['trade']['id']==fill['trade']['id']
    if s['phase']=='briefing':
        player.call('trade',{**payload,'version':s['version'],'requestId':str(uuid.uuid4())},status=409)
        wait_deadline(s)
    s=public.call('state');assert s['phase']=='open'
    host.call('admin/login',{'password':PASSWORD})
    audit=host.call('admin/state')['audit']
    assert len([a for a in audit if a['action']=='auto_stage'])==2
    wait_deadline(s)
    ended=public.call('state')
    assert ended['phase']=='ended' and ended['round']==2 and ended['timing']['deadline'] is None
    player.call('trade',{**payload,'version':ended['version'],'requestId':str(uuid.uuid4())},status=409)
    assert len(player.call('me')['trades'])==1
    print('PASS: legacy/manual import; server deadlines; frozen pause; no host heartbeat; concurrent once-only advancement; atomic news/quotes; private notes; stale/briefing order rejection; replay; automatic close')

with server() as base:
    host,public,player=Client(base),Client(base),Client(base)
    host.call('admin/login',{'password':PASSWORD})
    s=host.call('admin/state');scenario=s['scenario']
    scenario['mode']='auto';scenario['rounds']=scenario['rounds'][:2]
    for r in scenario['rounds']:r.update(durationSeconds=15,briefingSeconds=3,newsTiming='before')
    host.call('admin/scenario',{'scenario':scenario,'version':s['version']})
    code=host.call('admin/participants',{'count':1})['codes'][0]['code']
    player.call('join',{'code':code})
    version=public.call('state')['version']
    with ThreadPoolExecutor(max_workers=2) as pool:
        starts=list(pool.map(lambda _:host.call('admin/control',{'action':'start','version':version},status=(200,409)),range(2)))
    assert sum('phase' in result for result in starts)==1
    realized=host.call('admin/state')['realizedPrices']
    s=public.call('state')
    s=host.call('admin/control',{'action':'hold','version':s['version']})
    assert s['phase']=='open' and s['timing']['held'] and s['timing']['deadline'] is None
    payload={'symbol':s['stocks'][0]['symbol'],'side':'buy','quantity':1,'version':s['version'],'requestId':str(uuid.uuid4())}
    player.call('trade',payload)
    s=host.call('admin/control',{'action':'next','version':s['version']})
    assert s['phase']=='briefing' and s['quoteRound']==1
    host.call('admin/control',{'action':'end','version':s['version']},status=409)
    assert 'realizedPrices' not in json.dumps(s)
    player.call('trade',{**payload,'requestId':str(uuid.uuid4()),'version':s['version']},status=409)
    wait_deadline(s)
    s=public.call('state')
    assert s['phase']=='open' and s['timing']['held'] and s['timing']['deadline'] is None
    assert s['quoteRound']==2 and s['stocks'][0]['price']==realized[1][0]
    assert host.call('admin/state')['realizedPrices']==realized
    for _ in range(3):assert public.call('state')['stocks'][0]['price']==realized[1][0]
    s=host.call('admin/control',{'action':'continue','version':s['version']})
    assert s['timing']['deadline'] is not None and not s['timing']['held']
    print('PASS: concurrent start freezes one shared realization; held schedule keeps trading open; direct next round; news-before-price without stale-price fills; stable prices across refreshes; resume automatic timing')
