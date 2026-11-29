// All amounts are integer cents. This module is server-only: future prices never reach participants.
export const defaultScenario = {
  name: "模拟股票交易比赛",
  stocks: [
    { symbol: "YH01", name: "云海科技", sector: "人工智能", color: "#5b62e8", description: "为企业提供算力与智能应用服务。成长空间与技术投入并存。" },
    { symbol: "QF02", name: "清风能源", sector: "清洁能源", color: "#148b78", description: "布局储能和风电，关注政策、原料与项目交付。" },
    { symbol: "SM03", name: "拾麦生活", sector: "消费零售", color: "#dc8641", description: "从社区门店走向全国，经营表现与消费需求紧密相关。" },
    { symbol: "XL04", name: "星澜医药", sector: "生物医药", color: "#ae5c9f", description: "专注创新药研发。临床进度可能带来较大的预期变化。" },
    { symbol: "YC05", name: "远川制造", sector: "先进制造", color: "#3b87b4", description: "提供工业设备与自动化产线，订单是重要观察窗口。" },
    { symbol: "HA06", name: "海岸物流", sector: "交通运输", color: "#69768c", description: "覆盖仓储与干线运输，业务受贸易需求和运输成本影响。" }
  ],
  rounds: [
    { title: "早间开盘", news: "本场共 6 只股票，每账户初始资金 100,000 元。首轮按开赛价交易。", prices: [2400, 1800, 1200, 3200, 2000, 1500] },
    { title: "算力新订单", news: "云海科技宣布获得大型算力项目订单；拾麦生活公布稳健的门店销售数据。", prices: [2760, 1830, 1260, 3130, 2040, 1510] },
    { title: "绿色政策窗口", news: "储能产业迎来政策支持。清风能源上调项目交付预期，部分资金从科技板块获利了结。", prices: [2640, 2160, 1240, 3200, 2100, 1540] },
    { title: "研发与不确定性", news: "星澜医药新药试验达到阶段目标。远川制造提示短期交付延迟，市场重新评估风险。", prices: [2700, 2090, 1290, 3840, 1890, 1560] },
    { title: "消费升温", news: "假日消费数据改善，拾麦生活客流增长；海岸物流新增区域配送合作。", prices: [2810, 2140, 1480, 3690, 1940, 1740] },
    { title: "成本与竞争", news: "算力行业竞争加剧，云海科技利润率承压；原料成本回落利好清风能源和远川制造。", prices: [2500, 2320, 1450, 3780, 2200, 1690] },
    { title: "业绩观察", news: "远川制造公布超预期订单，星澜医药提示后续研发仍需投入；市场进入最后的调整窗口。", prices: [2620, 2250, 1530, 3460, 2460, 1780] },
    { title: "收盘行情", news: "本轮为最后一轮报价。比赛结束后，未卖出持仓按本轮价格计入总资产。", prices: [2870, 2410, 1580, 3620, 2380, 1850] }
  ]
};

export function validateScenario(value) {
  const fail = () => { throw new Error("剧本格式不正确：需要 2–12 只股票、2–20 轮行情，价格使用整数分。"); };
  if (!value || typeof value.name !== "string" || !value.name.trim() || value.name.length > 60) fail();
  if (!Array.isArray(value.stocks) || value.stocks.length < 2 || value.stocks.length > 12) fail();
  const seen = new Set();
  const stocks = value.stocks.map(s => {
    if (!s || !/^[A-Z0-9]{2,8}$/.test(s.symbol) || seen.has(s.symbol)) fail();
    seen.add(s.symbol);
    if (typeof s.name !== "string" || !s.name.trim() || s.name.length > 20 || typeof s.sector !== "string" || s.sector.length > 20 || typeof s.description !== "string" || s.description.length > 200 || !/^#[0-9a-f]{6}$/i.test(s.color)) fail();
    return { symbol: s.symbol, name: s.name.trim(), sector: s.sector, color: s.color, description: s.description };
  });
  if (!Array.isArray(value.rounds) || value.rounds.length < 2 || value.rounds.length > 20) fail();
  const rounds = value.rounds.map(r => {
    if (!r || typeof r.title !== "string" || !r.title.trim() || r.title.length > 40 || typeof r.news !== "string" || r.news.length > 600 || !Array.isArray(r.prices) || r.prices.length !== stocks.length || r.prices.some(p => !Number.isSafeInteger(p) || p < 1 || p > 10000000)) fail();
    return { title: r.title, news: r.news, prices: r.prices };
  });
  return { name: value.name.trim(), stocks, rounds };
}
