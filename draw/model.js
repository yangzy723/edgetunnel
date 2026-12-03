export const DRAW_DEFAULTS = {activityEnabled:true, grandChanceBps:200, showQuantity:false, gifts:[
  {id:'grand',weight:200,name:'神秘大奖',note:'限量一份，惊喜现场揭晓',icon:'grand',quantity:1,unit:'份',enabled:true},
  {id:'small',weight:9800,name:'神秘小奖',note:'一份心意，等你开启',icon:'gift',quantity:1,unit:'份',enabled:true}
]};

export function validateDrawConfig(value) {
  if (!value || typeof value.activityEnabled !== 'boolean') throw Error('活动设置格式有误');
  const chance=value.grandChanceBps===undefined?200:value.grandChanceBps;
  if(!Number.isInteger(chance) || chance<0 || chance>10000) throw Error('大奖概率应在 0%–100% 之间，最多保留两位小数');
  return {...DRAW_DEFAULTS,activityEnabled:value.activityEnabled,grandChanceBps:chance,
    gifts:DRAW_DEFAULTS.gifts.map((gift,i)=>({...gift,weight:i?10000-chance:chance}))};
}

// randomIndex returns an unbiased integer in [0, 10000).
// Global availability is checked atomically when the result is persisted.
export function pickDrawGift(config,randomIndex) {
  return config.gifts[randomIndex(10000)<config.grandChanceBps?0:1];
}
