# 开盘时刻 · 模拟投资挑战

适合几十人、一天现场活动的初版。主办方编排虚拟股票与新闻，以轮次推进市场；参与者用独立参与码登录，按本轮固定价格买卖。

这是独立 Cloudflare Workers 应用。它有自己的 Wrangler 配置、Durable Object 和数据库，不修改仓库原有的代理、eat、draw、music 页面，也不会随原有 Pages 构建自动上线。

## 已完成

- 参与者：参与码登录 / 换设备恢复、股票搜索和排序、轮次走势图 / 历史报价、整数股买卖、持仓、个人成交记录、排行榜。
- 主持人：密码登录、批量生成并下载参与码、开赛 / 暂停 / 发布下一轮 / 开放交易 / 封盘、JSON 剧本编辑与导入、排名及成交 CSV 导出、操作记录。
- 大屏：`/#screen` 展示已发布行情、新闻和前十名。
- 同步：WebSocket 通知后获取最新状态，断线重连和回到前台时重新同步。
- 账务：整数分记账；资金、持仓、成交记录原子更新；相同订单重试不重复成交；价格版本校验。

页面采用行情表、价格走势、买卖委托的交易终端布局，资产区显示资金、盈亏与排名。红色表示上涨 / 买入，绿色表示下跌 / 卖出。走势与最高最低价只取已经发布的轮次数据，不生成虚构的盘口、成交量或 K 线。

## 本地运行

需要 Node.js 22+。

```sh
cd stock-game
npm ci
cp .dev.vars.example .dev.vars
# 编辑 .dev.vars，把 STOCK_ADMIN_PASSWORD 改成自己的本地密码。
npm run dev
```

打开 `http://127.0.0.1:8790`，主持人入口为 `/#admin`。

首次使用流程：

1. 主持人登录，检查内置的 6 只虚拟股票和 8 轮行情；必要时导入自己的剧本。
2. 生成参与码，立即下载 CSV，再按一人一码发放。参与码相当于账户钥匙，请私下发放，不要投屏。
3. 参与者输入参与码和昵称。登录会话由 HttpOnly Cookie 保持，资金与持仓保存在服务端。
4. 主持人开始比赛。切换行情时，依次操作“暂停交易 → 发布下一轮 → 开放本轮交易”。
5. 暂停后结束比赛，导出成绩。封盘不可撤销，请先确认当前轮次。

参与码原文只在生成时返回；服务端仅保存哈希，不能找回原码。刷新页面会丢失尚未下载的参与码，请生成后立即保存。原码可用于另一设备登录同一账户，无法同时生成另一份初始资金。

## 部署到 Cloudflare

使用 **Workers**，不是直接把目录上传到 Pages。SQLite-backed Durable Object 由迁移自动创建，不需要手动建 D1 或 KV。

```sh
cd stock-game
npm ci
npx wrangler login
npx wrangler secret put STOCK_ADMIN_PASSWORD
npm run deploy
```

部署完成后使用命令输出的 Workers 地址。也可以在该 Worker 的域名设置里绑定独立子域名。密码只放在 Worker 的机密中；不要写入前端、`wrangler.jsonc` 或 Git。`.dev.vars`、本地数据库、测试截图和依赖都已忽略。

也可以在 Cloudflare 网页中打开 `opening-bell` Worker → 设置 → 变量和密钥，添加类型为“密钥 / Secret”、名称为 `STOCK_ADMIN_PASSWORD` 的项目，值填写主持人密码，保存并部署。它属于股票应用，不会继承现有 Pages 项目的 `ADMIN` 或 `DRAW_ADMIN_PASSWORD`。如果此前按旧说明设置了 `ADMIN_PASSWORD`，请把同一个值配置到 `STOCK_ADMIN_PASSWORD`，新版只读取新名称。

`wrangler.jsonc` 中：

- `name` 是独立 Worker 名称，上线前可改成自己的名称。
- `CONTEST_ID` 是本次比赛的数据标识。**重新部署相同 ID 会保留原比赛**，不会重新发放资金。
- 新活动请换一个 `CONTEST_ID` 后部署。旧比赛仍保存在其 Durable Object 中；切回旧 ID 可恢复访问。初版一个 Worker 同时展示一场比赛。

当前实现每场最多生成 200 个名额，适合本次几十人的活动。上线后请先用实际网络和几台手机彩排，确认账号、同步和主持人操作。

## 比赛规则

初始资金每人 ¥100,000；买卖整数股；成交金额按本轮价格计算。手续费为成交金额的 0.1%，四舍五入到分，最低 ¥0.01。无借款、做空、限价挂单、撮合或库存限制。

总资产 = 现金 + 当前价格下的持仓市值。收益率 = 总资产 / 初始资金 − 1。实际发生的手续费已经从现金扣除；未卖出持仓不预扣未来卖出手续费。结束时按最后发布的价格估值，不强制卖出。总资产相同的参与者并列。

比赛结束后，新参与者无法入场，已有账户可继续查看成绩。主持人操作和行情版本由服务端验证；提交时行情已变化的委托会被拒绝，参与者确认最新价格后重新提交。

## 自定义剧本

控制台下载当前剧本作为模板。`stocks` 包含 2–12 只股票，`rounds` 包含 2–20 轮。每轮 `prices` 按 `stocks` 顺序填写，单位为整数分。

```json
{
  "name": "我的现场投资挑战",
  "stocks": [
    { "symbol": "AA01", "name": "青禾科技", "sector": "科技", "color": "#5564e7", "description": "一家虚拟公司。" },
    { "symbol": "BB02", "name": "海湾能源", "sector": "能源", "color": "#148b78", "description": "另一家虚拟公司。" }
  ],
  "rounds": [
    { "title": "开盘", "news": "市场开始交易。", "prices": [1000, 2000] },
    { "title": "新消息", "news": "新订单带来新的预期。", "prices": [1200, 1900] }
  ]
}
```

只允许开赛前保存剧本。内置剧本用于彩排，正式活动建议导入自编剧本。参与者接口不会返回未来轮次的价格与新闻。主持人密码拥有查看完整剧本和操作比赛的权限，应仅交给工作人员。

## 结构与验证

```text
public/           无前端框架、无外部字体或图表依赖
src/scenario.js   服务端默认剧本与输入校验
src/worker.js     路由、会话、SQLite 账本与 WebSocket
tests/           隔离的真实 Worker API / 浏览器测试
```

每场比赛一个 SQLite-backed Durable Object，作为唯一账本；没有 D1/KV 双写。资金和交易均使用同步事务，不跨异步请求读改写。实时通道只广播刷新通知，不发送账户信息；账户持仓和流水需要自己的会话，主持人导出除外。

```sh
npm run check
npm test
python3 -m pip install -r tests/requirements.txt
python3 -m playwright install chromium
npm run test:browser
```

测试自动启动临时 Worker 并清理，不会操作本地日常预览的比赛数据。macOS 优先使用已安装 Chrome；也可用 `CHROME_BIN` 指定浏览器路径。浏览器截图输出到忽略的 `test-output/`。

初版没有多赛事选择、参与码补发、自动计时、撮合交易和账户删除后台。比赛数据保存在 Cloudflare，CSV 方便另外留档；本地 Wrangler 数据不会随部署自动上传。
