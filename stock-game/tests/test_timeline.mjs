import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultScenario, validateScenario, realizePrices } from '../src/scenario.js';
import { nextStage, controlTransition, publicTiming, quoteRound } from '../src/timeline.js';
const scenario=()=>{const s=validateScenario(structuredClone(defaultScenario));s.mode="auto";s.uncertaintyBps=300;for(const r of s.rounds)r.briefingSeconds=15;return s;};
const state=changes=>({scenario:scenario(),phase:'waiting',round_index:0,deadline:null,remaining:null,resume_phase:null,...changes});
const apply=(s,action,now)=>({...s,...controlTransition(s,action,now)});

test('legacy scenarios remain manual and input validation bounds the full schedule',()=>{
  const old=structuredClone(defaultScenario);delete old.mode;delete old.uncertaintyBps;
  for(const r of old.rounds)for(const key of ['durationSeconds','briefingSeconds','pauseAfter','notes','newsTiming'])delete r[key];
  const normalized=validateScenario(old);
  assert.equal(normalized.mode,'manual');assert.equal(normalized.rounds[0].durationSeconds,180);
  assert.equal(normalized.uncertaintyBps,0);assert.equal(normalized.rounds[0].newsTiming,'together');
  assert.equal(old.rounds[0].durationSeconds,undefined);
  for(const [key,value] of [['durationSeconds',14],['durationSeconds',7201],['briefingSeconds',-1],['briefingSeconds',121],['pauseAfter','yes'],['notes','x'.repeat(601)]]){
    const input=scenario();input.rounds[0][key]=value;assert.throws(()=>validateScenario(input));
  }
});
test('automatic phases use original deadlines when catching up after no traffic',()=>{
  let s=apply(state(),'start',1000);
  const firstDeadline=s.deadline;
  s={...s,...nextStage(s,firstDeadline)};
  assert.equal(s.round_index,1);assert.equal(s.phase,'briefing');assert.equal(s.deadline,firstDeadline+15000);
  s={...s,...nextStage(s,s.deadline)};
  assert.equal(s.phase,'open');assert.equal(s.deadline,firstDeadline+195000);
  let transitions=2;
  while(s.phase!=='ended'){s={...s,...nextStage(s,s.deadline)};transitions++;assert.ok(transitions<42);}
  assert.equal(s.round_index,s.scenario.rounds.length-1);assert.equal(s.deadline,null);
});
test('pause freezes remaining time and resumes the original stage',()=>{
  let s=apply(state(),'start',1000);
  const deadline=s.deadline;
  s=apply(s,'pause',11000);assert.equal(s.remaining,deadline-11000);assert.equal(s.deadline,null);
  s=apply(s,'resume',1000000);assert.equal(s.phase,'open');assert.equal(s.deadline,1000000+deadline-11000);
  s={...s,...nextStage(s,s.deadline)};
  s=apply(s,'pause',s.deadline-7000);assert.equal(s.resume_phase,'briefing');
  s=apply(s,'resume',2000000);assert.equal(s.phase,'briefing');assert.equal(s.deadline,2007000);
});
test('discussion checkpoints stop catch-up until the teacher continues',()=>{
  let s=apply(state(),'start',1000);s.scenario.rounds[0].pauseAfter=true;
  s={...s,...nextStage(s,s.deadline)};assert.equal(s.phase,'paused');assert.equal(s.resume_phase,'advance');
  s=apply(s,'resume',9000000);assert.equal(s.round_index,1);assert.equal(s.phase,'briefing');assert.equal(s.deadline,9015000);
  s={...s,phase:'open',round_index:s.scenario.rounds.length-1};s.scenario.rounds.at(-1).pauseAfter=true;
  s={...s,...nextStage(s,1000)};s=apply(s,'resume',5000);assert.equal(s.phase,'ended');
});
test('teacher overrides shift the next stage from now and extend a paused timer',()=>{
  let s=apply(state(),'start',1000);s=apply(s,'advance',5000);
  assert.equal(s.round_index,1);assert.equal(s.deadline,20000);
  s=apply(s,'advance',6000);assert.equal(s.phase,'open');assert.equal(s.deadline,186000);
  s=apply(s,'extend',7000);assert.equal(s.deadline,246000);
  s=apply(s,'pause',8000);const remaining=s.remaining;s=apply(s,'extend',9000);assert.equal(s.remaining,remaining+60000);
  s=apply(s,'next',10000);assert.equal(s.phase,'paused');assert.equal(s.round_index,2);assert.equal(s.remaining,180000);
});
test('manual mode keeps existing pause, next and resume behavior without a deadline',()=>{
  let s=state();s.scenario.mode='manual';s=apply(s,'start',1000);assert.equal(s.deadline,null);
  s=apply(s,'pause',5000);s=apply(s,'next',6000);s=apply(s,'resume',7000);
  assert.equal(s.phase,'open');assert.equal(s.round_index,1);assert.equal(s.deadline,null);
  s=apply(s,'advance',8000);assert.equal(s.phase,'briefing');assert.equal(s.round_index,2);
});
test('closed markets reject every control and public timing reveals no future content',()=>{
  const s=state({phase:'ended'});
  for(const action of ['start','resume','pause','extend','next','advance','end'])assert.throws(()=>controlTransition(s,action,1000));
  assert.deepEqual(Object.keys(publicTiming(s,1000)).sort(),['automatic','deadline','discussion','held','remainingMs','serverNow']);
});


test('holding an automatic schedule keeps trading open and survives news-first reading',()=>{
  let s=apply(state(),'start',1000);s=apply(s,'hold',5000);
  assert.equal(s.phase,'open');assert.equal(s.deadline,null);assert.equal(s.remaining,176000);
  s=apply(s,'next',6000);assert.equal(s.phase,'briefing');assert.equal(quoteRound(s),0);
  s={...s,...nextStage(s,s.deadline)};assert.equal(s.phase,'open');assert.equal(s.deadline,null);assert.equal(s.resume_phase,'hold');assert.equal(quoteRound(s),1);
  s=apply(s,'continue',100000);assert.equal(s.deadline,280000);
});
test('news-first hides the upcoming price; legacy simultaneous events retain their behavior',()=>{
  const s=state({phase:'briefing',round_index:1});assert.equal(quoteRound(s),0);
  assert.throws(()=>controlTransition(s,'end',1000));
  const paused={...s,phase:'paused',resume_phase:'briefing'};assert.equal(quoteRound(paused),0);
  assert.throws(()=>controlTransition(paused,'end',1000));
  s.scenario.rounds[1].newsTiming='together';assert.equal(quoteRound(s),1);
  s.phase='ended';assert.equal(quoteRound(s),1);
});
test('uncertainty is bounded, leaves opening prices alone, and never mutates the plan',()=>{
  const s=scenario(),plan=JSON.stringify(s);let tick=0;
  const low=realizePrices(s,()=>0),high=realizePrices(s,()=>600);
  assert.deepEqual(low[0],s.rounds[0].prices);assert.deepEqual(high[0],s.rounds[0].prices);
  for(let r=1;r<s.rounds.length;r++)for(let i=0;i<s.stocks.length;i++){
    assert.equal(low[r][i],Math.round(s.rounds[r].prices[i]*.97));
    assert.equal(high[r][i],Math.round(s.rounds[r].prices[i]*1.03));
  }
  assert.equal(JSON.stringify(s),plan);
  s.uncertaintyBps=0;assert.deepEqual(realizePrices(s),s.rounds.map(r=>r.prices));
  s.uncertaintyBps=300;
  assert.deepEqual(realizePrices(s,()=>tick++%2?300:4294967295),s.rounds.map(r=>r.prices));
});
