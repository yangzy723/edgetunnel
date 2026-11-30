import assert from 'node:assert/strict';
import {test} from 'node:test';
import {defaultScenario,validateScenario} from '../src/scenario.js';

test('cross-industry sample has readable daily briefs, linked companies and private research',()=>{
  const s=validateScenario(defaultScenario),appearances=new Map(s.stocks.map(q=>[q.symbol,0]));
  assert.equal(s.stocks.length,12);assert.equal(s.rounds.length,20);
  assert.equal(s.uncertaintyBps,100);assert.match(s.notice,/模拟行情/);
  for(const [i,r] of s.rounds.entries()){
    assert.equal(r.bulletins.length,3);
    assert.equal(r.briefingSeconds,i?40:0);
    for(const item of r.bulletins)for(const symbol of item.symbols)appearances.set(symbol,appearances.get(symbol)+1);
    for(const source of r.references)assert.equal(new URL(source.url).protocol,'https:');
  }
  assert.ok([...appearances.values()].every(n=>n>=2),'Every company participates in the story more than once');
  assert.match(s.rounds[2].bulletins[0].text,/伊朗|霍尔木兹/);
  assert.match(s.rounds[6].bulletins[0].text,/供电/);
  assert.match(s.rounds[12].bulletins[0].text,/承认婚内不忠/);
  assert.deepEqual(s.rounds.at(-1).prices,s.rounds.at(-2).prices);
  const published={notice:s.notice,stocks:s.stocks,news:s.rounds.map(({title,news,bulletins})=>({title,news,bulletins}))};
  assert.doesNotMatch(JSON.stringify(published),/课堂|教学|原型|故事线|先看预期|科技之外|参与者需要/);
  assert.ok(Buffer.byteLength(JSON.stringify(s,null,2))<60000,'The exported default must fit its own import limit');
});

test('legacy single-news scenarios remain valid and are normalized without mutation',()=>{
  const s=structuredClone(defaultScenario);
  delete s.notice;
  for(const r of s.rounds){delete r.bulletins;delete r.references;}
  const before=JSON.stringify(s),normalized=validateScenario(s);
  assert.equal(JSON.stringify(s),before);
  assert.equal(normalized.notice,'');
  for(const r of normalized.rounds){assert.deepEqual(r.bulletins,[]);assert.deepEqual(r.references,[]);}
  const input=structuredClone(defaultScenario);
  input.rounds[0].bulletins[0].symbols=['YH01','YH01'];
  input.rounds[0].bulletins[0].notes='DO NOT COPY INTO THE PUBLIC ITEM';
  const output=validateScenario(input);
  assert.deepEqual(output.rounds[0].bulletins[0].symbols,['YH01']);
  assert.ok(!('notes' in output.rounds[0].bulletins[0]));
});

test('malformed daily messages and unsafe source links cannot enter a saved scenario',()=>{
  const changes=[
    s=>s.rounds[0].bulletins='not an array',
    s=>s.rounds[0].bulletins=Array(6).fill(s.rounds[0].bulletins[0]),
    s=>s.rounds[0].bulletins[0].symbols=['UNKNOWN'],
    s=>s.rounds[0].bulletins[0].text='',
    s=>s.rounds[0].bulletins[0].text='x'.repeat(281),
    s=>s.rounds[0].bulletins[0].symbols=null,
    s=>s.rounds[0].references=[{title:'bad',url:'javascript:alert(1)'}],
    s=>s.rounds[0].references=[{title:'bad',url:'https://user:secret@example.com/'}],
    s=>s.rounds[0].references=[{title:'bad',url:'http://example.com/'}],
    s=>s.rounds[0].references=[null],
    s=>s.notice='x'.repeat(241)
  ];
  for(const change of changes){const s=structuredClone(defaultScenario);change(s);assert.throws(()=>validateScenario(s));}
});
