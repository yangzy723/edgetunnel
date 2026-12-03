import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DRAW_DEFAULTS,validateDrawConfig,pickDrawGift} from '../model.js';

test('exactly two percent of initial tickets select the grand prize',()=>{
  const counts={};
  for(let ticket=0;ticket<10000;ticket++) {
    const gift=pickDrawGift(DRAW_DEFAULTS,total=>{assert.equal(total,10000);return ticket;});
    counts[gift.id]=(counts[gift.id]||0)+1;
  }
  assert.deepEqual(counts,{grand:200,small:9800});
});
test('the activity switch cannot change prize names, odds or quantities',()=>{
  const config=structuredClone(DRAW_DEFAULTS);
  config.activityEnabled=false;config.showQuantity=true;
  config.gifts[0].name='Something else';config.gifts[0].weight=100;
  config.gifts[0].enabled=false;
  const output=validateDrawConfig(config);
  assert.equal(output.activityEnabled,false);
  assert.equal(output.showQuantity,false);
  assert.deepEqual(output.gifts,DRAW_DEFAULTS.gifts);
  output.gifts[0].name='Mutable output';
  assert.equal(DRAW_DEFAULTS.gifts[0].name,'神秘大奖');
});
test('old product pools become mystery awards while retaining the activity switch',()=>{
  const legacy={activityEnabled:false,showQuantity:true,gifts:[{id:'book',name:'Old product',weight:30}]};
  assert.deepEqual(validateDrawConfig(legacy),{...DRAW_DEFAULTS,activityEnabled:false});
  for(const invalid of [null,{}, {activityEnabled:'true'}])assert.throws(()=>validateDrawConfig(invalid));
});
test('configurable probability supports hundredths and exact zero and one-hundred percent',()=>{
  for(const chance of [0,1,375,5000,10000]) {
    const config=validateDrawConfig({activityEnabled:true,grandChanceBps:chance});
    let grand=0;
    for(let n=0;n<10000;n++)if(pickDrawGift(config,()=>n).id==='grand')grand++;
    assert.equal(grand,chance);
    assert.equal(config.gifts[0].weight+config.gifts[1].weight,10000);
  }
  for(const invalid of [-1,10001,1.5,null,'200',NaN])assert.throws(()=>validateDrawConfig({activityEnabled:true,grandChanceBps:invalid}));
});
