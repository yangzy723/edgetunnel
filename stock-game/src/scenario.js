// Virtual classroom scenario. Future prices and teaching notes remain server-only.
export const defaultScenario = {
  "name": "课堂投资挑战赛",
  "mode": "manual",
  "stocks": [
    {
      "symbol": "YH01",
      "name": "云海科技",
      "sector": "人工智能",
      "color": "#5b62e8",
      "description": "为企业提供算力与智能应用服务。成长空间与技术投入并存。"
    },
    {
      "symbol": "QF02",
      "name": "清风能源",
      "sector": "清洁能源",
      "color": "#148b78",
      "description": "布局储能和风电，关注政策、原料与项目交付。"
    },
    {
      "symbol": "SM03",
      "name": "拾麦生活",
      "sector": "消费零售",
      "color": "#dc8641",
      "description": "从社区门店走向全国，经营表现与消费需求紧密相关。"
    },
    {
      "symbol": "XL04",
      "name": "星澜医药",
      "sector": "生物医药",
      "color": "#ae5c9f",
      "description": "专注创新药研发。临床进度可能带来较大的预期变化。"
    },
    {
      "symbol": "YC05",
      "name": "远川制造",
      "sector": "先进制造",
      "color": "#3b87b4",
      "description": "提供工业设备与自动化产线，订单是重要观察窗口。"
    },
    {
      "symbol": "HA06",
      "name": "海岸物流",
      "sector": "交通运输",
      "color": "#69768c",
      "description": "覆盖仓储与干线运输，业务受贸易需求和运输成本影响。"
    },
    {
      "symbol": "HZ07",
      "name": "海洲银行",
      "sector": "金融服务",
      "color": "#467e91",
      "description": "服务企业与个人客户，关注利率、贷款需求和资产质量。"
    },
    {
      "symbol": "JN08",
      "name": "佳宁食品",
      "sector": "日常消费",
      "color": "#b7934e",
      "description": "主营大众食品，需求相对稳定，也受成本和渠道影响。"
    },
    {
      "symbol": "LY09",
      "name": "凌越汽车",
      "sector": "新能源汽车",
      "color": "#7980b9",
      "description": "新能源汽车企业，新品、销量和价格竞争影响预期。"
    },
    {
      "symbol": "YX10",
      "name": "映象传媒",
      "sector": "文化传媒",
      "color": "#bd7287",
      "description": "内容与广告企业，项目表现和消费情绪影响业务。"
    }
  ],
  "rounds": [
    {
      "durationSeconds": 180,
      "briefingSeconds": 15,
      "pauseAfter": false,
      "notes": "开盘前先说明总资产、现金和手续费。请同学写下第一笔交易的理由，比较集中持仓与分散持仓的选择。",
      "title": "早间开盘",
      "news": "本场有 10 只虚拟股票，每账户初始模拟资金 100,000 元。先了解企业，再建立自己的组合。",
      "prices": [
        2400,
        1800,
        1200,
        3200,
        2000,
        1500,
        1600,
        2200,
        2800,
        1400
      ],
      "newsTiming": "before"
    },
    {
      "durationSeconds": 180,
      "briefingSeconds": 15,
      "pauseAfter": false,
      "notes": "订单带来了收入预期，但订单不等于已经实现的利润。讨论消息公布后，当前价格是否仍值得买入。",
      "title": "算力新订单",
      "news": "云海科技宣布获得大型算力项目订单；拾麦生活公布稳健的门店销售数据。",
      "prices": [
        2760,
        1830,
        1260,
        3130,
        2040,
        1510,
        1620,
        2210,
        2860,
        1420
      ],
      "newsTiming": "before"
    },
    {
      "durationSeconds": 180,
      "briefingSeconds": 15,
      "pauseAfter": false,
      "notes": "政策会影响行业预期，企业之间的受益程度也可能不同。让同学解释是否调仓，而不是只看上一轮涨幅。",
      "title": "绿色政策窗口",
      "news": "储能产业迎来政策支持。清风能源上调项目交付预期，部分资金从科技板块获利了结。",
      "prices": [
        2640,
        2160,
        1240,
        3200,
        2100,
        1540,
        1640,
        2190,
        2990,
        1380
      ],
      "newsTiming": "before"
    },
    {
      "durationSeconds": 180,
      "briefingSeconds": 15,
      "pauseAfter": false,
      "notes": "研发进展有阶段性，后续仍有不确定性。结合账户持仓，讨论单一公司风险。",
      "title": "研发与不确定性",
      "news": "星澜医药新药试验达到阶段目标。远川制造提示短期交付延迟，市场重新评估风险。",
      "prices": [
        2700,
        2090,
        1290,
        3840,
        1890,
        1560,
        1610,
        2230,
        2920,
        1450
      ],
      "newsTiming": "before"
    },
    {
      "durationSeconds": 180,
      "briefingSeconds": 15,
      "pauseAfter": false,
      "notes": "比较消费需求对零售和物流的不同影响，讨论行业联系，以及手中现金是否需要全部投入。",
      "title": "消费升温",
      "news": "假日消费数据改善，拾麦生活客流增长；海岸物流新增区域配送合作。",
      "prices": [
        2810,
        2140,
        1480,
        3690,
        1940,
        1740,
        1650,
        2390,
        2880,
        1540
      ],
      "newsTiming": "before"
    },
    {
      "title": "好消息为何没有继续上涨",
      "news": "凌越汽车新车销量增长，但未达到此前较高预期，促销费用也高于计划；部分投资者重新评估利润。",
      "prices": [
        2770,
        2120,
        1430,
        3460,
        1980,
        1700,
        1630,
        2350,
        2580,
        1510
      ],
      "notes": "区分绝对增长与超出预期。已有上涨可能提前消化了好消息。",
      "durationSeconds": 180,
      "briefingSeconds": 15,
      "newsTiming": "before",
      "pauseAfter": false
    },
    {
      "title": "利率预期调整",
      "news": "市场预期融资环境改善，但银行息差可能承压；不同公司的融资需求和受益程度并不一致。",
      "prices": [
        2890,
        2250,
        1480,
        3570,
        2070,
        1760,
        1510,
        2380,
        2700,
        1620
      ],
      "notes": "宏观变化存在多条传导路径，不要求所有股票同涨同跌。",
      "durationSeconds": 180,
      "briefingSeconds": 15,
      "newsTiming": "before",
      "pauseAfter": false
    },
    {
      "durationSeconds": 180,
      "briefingSeconds": 15,
      "pauseAfter": false,
      "notes": "收入增长和利润率可能朝不同方向变化。回看追涨或止损的理由，区分事前判断与事后解释。",
      "title": "成本与竞争",
      "news": "算力行业竞争加剧，云海科技利润率承压；原料成本回落利好清风能源和远川制造。",
      "prices": [
        2500,
        2320,
        1450,
        3780,
        2200,
        1690,
        1530,
        2410,
        2490,
        1570
      ],
      "newsTiming": "before"
    },
    {
      "title": "传闻得到澄清",
      "news": "映象传媒澄清热门合作传闻，相关项目尚未签约；佳宁食品的日常渠道销售保持平稳。",
      "prices": [
        2590,
        2220,
        1470,
        3380,
        2190,
        1710,
        1560,
        2440,
        2550,
        1330
      ],
      "notes": "区分已确认事实、预期和传闻，回看追逐热点的理由。",
      "durationSeconds": 180,
      "briefingSeconds": 15,
      "newsTiming": "before",
      "pauseAfter": false
    },
    {
      "durationSeconds": 180,
      "briefingSeconds": 15,
      "pauseAfter": false,
      "notes": "不要只看一条好消息。结合资金、持仓比例和已知信息，为最后一轮写下交易计划。",
      "title": "业绩观察",
      "news": "远川制造公布超预期订单，星澜医药提示后续研发仍需投入；市场进入最后的调整窗口。",
      "prices": [
        2620,
        2250,
        1530,
        3460,
        2460,
        1780,
        1660,
        2490,
        2650,
        1380
      ],
      "newsTiming": "before"
    },
    {
      "title": "最后的组合调整",
      "news": "云海科技披露客户集中风险，海岸物流运输成本增加；市场进入最后一轮前的组合调整。",
      "prices": [
        2570,
        2380,
        1540,
        3120,
        2370,
        1680,
        1690,
        2510,
        2740,
        1460
      ],
      "notes": "记录最后一次调仓的依据，比较收益、风险和手续费。",
      "durationSeconds": 180,
      "briefingSeconds": 15,
      "newsTiming": "before",
      "pauseAfter": false
    },
    {
      "durationSeconds": 180,
      "briefingSeconds": 15,
      "pauseAfter": false,
      "notes": "收盘后未卖出的持仓仍按最终价格估值。比较收益、手续费与持仓集中度，讨论过程而不只讨论名次。",
      "title": "收盘行情",
      "news": "本轮为最后一轮报价。比赛结束后，未卖出持仓按本轮价格计入总资产。",
      "prices": [
        2870,
        2410,
        1580,
        2980,
        2380,
        1850,
        1730,
        2550,
        2670,
        1490
      ],
      "newsTiming": "before"
    }
  ],
  "uncertaintyBps": 300
};

export function validateScenario(value) {
  const fail = () => { throw new Error("剧本格式不正确：需要 2–12 只股票、2–20 轮行情，价格使用整数分。"); };
  if (!value || typeof value.name !== "string" || !value.name.trim() || value.name.length > 60) fail();
  if (!Array.isArray(value.stocks) || value.stocks.length < 2 || value.stocks.length > 12) fail();
  const mode = value.mode ?? "manual";
  if (!["manual", "auto"].includes(mode)) fail();
  const uncertaintyBps=value.uncertaintyBps??0;
  if(!Number.isInteger(uncertaintyBps)||uncertaintyBps<0||uncertaintyBps>500)throw new Error("不确定性幅度须为 0–5%。");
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
    const durationSeconds = r.durationSeconds ?? 180, briefingSeconds = r.briefingSeconds ?? 15;
    const notes = r.notes ?? "", pauseAfter = r.pauseAfter ?? false, newsTiming=r.newsTiming??"together";
    if(!["before","together"].includes(newsTiming))fail();
    if (!Number.isInteger(durationSeconds) || durationSeconds < 15 || durationSeconds > 7200 ||
      !Number.isInteger(briefingSeconds) || briefingSeconds < 0 || briefingSeconds > 120 ||
      typeof notes !== "string" || notes.length > 600 || typeof pauseAfter !== "boolean") {
      throw new Error("每轮交易时长须为 15–7200 秒，阅读时间须为 0–120 秒；教学备注最多 600 字。");
    }
    return { title: r.title.trim(), news: r.news, prices: [...r.prices], durationSeconds, briefingSeconds, newsTiming, pauseAfter, notes };
  });
  return { name: value.name.trim(), mode, uncertaintyBps, stocks, rounds };
}

// Draw once per competition; only the winning start transaction persists results.
export function realizePrices(scenario, nextUint32=()=>crypto.getRandomValues(new Uint32Array(1))[0]) {
  const amplitude=scenario.uncertaintyBps,span=amplitude*2+1,limit=Math.floor(4294967296/span)*span;
  return scenario.rounds.map((r,round)=>r.prices.map(price=>{
    if(!round||!amplitude)return price;
    let value;do{value=nextUint32();}while(value>=limit);
    return Math.max(1,Math.min(10000000,Math.round(price*(10000+value%span-amplitude)/10000)));
  }));
}
