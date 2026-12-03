import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DRAW_DEFAULTS,validateDrawConfig,pickDrawGift} from '../model.js';

test('exactly two of every 100 initial tickets select the grand prize',()=>{
  const counts={};
  for(let ticket=0;ticket<100;ticket++) {
    const gift=pickDrawGift(total=>{assert.equal(total,100);return ticket;});
    counts[gift.id]=(counts[gift.id]||0)+1;
  }
  assert.deepEqual(counts,{grand:2,small:98});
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
