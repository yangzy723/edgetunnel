export const DRAW_DEFAULTS = {activityEnabled:true, showQuantity:false, gifts:[
  {id:'grand',weight:2,name:'神秘大奖',note:'限量一份，惊喜现场揭晓',icon:'grand',quantity:1,unit:'份',enabled:true},
  {id:'small',weight:98,name:'神秘小奖',note:'一份心意，等你开启',icon:'gift',quantity:1,unit:'份',enabled:true}
]};

export function validateDrawConfig(value) {
  if (!value || typeof value.activityEnabled !== 'boolean') throw Error('活动设置格式有误');
  // Prize names, odds and the grand-prize limit belong to the campaign rules.
  // Old product configurations retain only their activity switch.
  return {...DRAW_DEFAULTS,activityEnabled:value.activityEnabled,gifts:DRAW_DEFAULTS.gifts.map(gift=>({...gift}))};
}

// randomIndex returns an unbiased integer in [0, 100).
// Global availability is checked atomically when the result is persisted.
export function pickDrawGift(randomIndex) {
  return DRAW_DEFAULTS.gifts[randomIndex(100)<2?0:1];
}
