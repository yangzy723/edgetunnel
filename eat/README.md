# 饭点事务所 · 共享奖池

手机、电脑共用的“今天吃什么”转盘。所有访问者都能添加、编辑、删除店铺，无需登录。

项目级构建、同域名部署、独立部署和上游同步统一见 [Pages 构建与部署](../pages/README.md)。Eat 的页面、接口与数据库定义维护在本目录；共用路由与适配层维护在 `pages/`。

```text
index.html   页面结构
styles.css   响应式样式
app.js       转盘、菜单编辑、同步和本地记录
api.js       共享菜单与美食记录 API，只依赖 EAT_DB
schema.sql   D1 建表 SQL
tests/       数据库、交互与性能测试
build.py     旧部署命令的兼容入口，转交根目录 build.py
```

## 配置 Cloudflare D1

1. 控制台 → 存储和数据库 → D1 SQL Database，创建 `eat-shared`（名称可自定）。
2. 在数据库 SQL 控制台执行 [schema.sql](schema.sql)。可重复执行，不清空原数据。
3. 当前 Pages 项目 → 设置 → 绑定 → 添加 D1 数据库，变量名称填 **`EAT_DB`**，选择刚创建的数据库，应用到生产环境。
4. 要管理抽奖礼品，在 Pages 的“变量和密钥”中设置 `DRAW_ADMIN_PASSWORD`（类型选密钥），参见 [Draw 配置说明](../draw/README.md)。
5. 重新部署，打开 `/eat`，顶部应显示“云端共用 · 已同步”。添加一家店，再用另一台设备验证。

预览环境建议绑定另一份测试数据库，以免预览操作改动正式菜单。数据库未绑定或未建表时会提示服务未连接，点击“同步”可查看错误并重试。

官方参考：[Pages D1 绑定](https://developers.cloudflare.com/pages/functions/bindings/)、[Pages 高级模式](https://developers.cloudflare.com/pages/functions/advanced-mode/)。

## 同步与保存约定

- 菜单、启用状态和“曾经吃过的美味”（含具体菜品、1–5 星评分与评价）保存在 D1 全设备共享；时段筛选和抽奖灵感记录属于当前设备。
- `eat_meals` 表会在首次访问 `/eat/api/meals` 时自动建立（也可手动执行 `schema.sql`），兼容已有 D1 数据库，无需手动迁移。
- 打开页面、切回页面、恢复联网时同步；页面可见时每 8 秒检查菜单、每 30 秒检查美食记录。
- 后台同步不禁用抽奖或编辑；菜单版本未变时返回 304，不传输菜单正文，也不重建转盘、列表或记录，保留列表滚动位置和键盘焦点。仍会读取 D1 校验版本，不缓存共享菜单到 CDN。
- HTML 使用构建内容生成的 ETag，浏览器再次打开时可返回 304；页面、样式或脚本变化后自动生成新标记并传回新版页面。共享菜单仍单独向 API 校验，不随页面缓存。
- 正在编辑、确认或抽奖时暂缓拉取。多人同时保存用原子版本检查避免覆盖，过期写入返回 409，保留表单供用户确认后重试。
- 已发出的后台请求如果在编辑或抽奖期间返回，会暂缓应用；保存优先取消后台读取，避免旧响应覆盖新内容。
- 云端保存失败不会显示成功；本地缓存只用于离线查看，不能冒充已共享。
- 新增美食记录的草稿使用稳定 ID；响应丢失后重试返回原记录，不重复插入。
- 老版本机菜单不会自动覆盖云端，可通过“共享本机菜单”确认迁移。
- 支持 JSON 导入导出；导入替换所有人的菜单，记录只导入本机。
- API 为公开可写接口，最多 100 家店、100000 字节请求体。使用参数化 SQL 和主库读取；同源检查不是身份认证。

## 美食与动效

支持 22 种美味标记，包括西餐牛排、意面、稀饭、早午餐、咖喱、韩餐、墨西哥菜、烘焙和海鲜。用餐时段与口味筛选一起作用于列表和转盘，筛选仍只影响当前设备。

可搜索店名、口味或备注，并按人均预算筛选。所有条件同时作用于列表和抽奖候选；选择预算上限时只纳入填写了预算的店铺。筛选摘要显示符合条件及实际参与的数量，可一键重置。添加不符合当前筛选的新店后会自动清除筛选，让新店立即可见。

抽中后可定位中奖卡片或复制店名、预算和备注。卡片按店铺 ID 更新，开关单家店时保留其余节点、滚动位置并恢复键盘焦点。连接失败显示可重试提示，保存期间锁定编辑表单，失败信息显示在弹窗内并保留草稿。

通过“添加店铺”选择美味标记，可添加稀饭、西餐等店铺。旧菜单、JSON 备份和 D1 表结构继续兼容，无需迁移数据库。

转盘使用 transform 动画，开始前才临时启用合成层提示，结束后释放；配合拨针、中心徽章摇摆、结果弹跳和中奖卡片高亮。手机彩纸减至 16 片，桌面为 28 片；系统设置“减少动态效果”时关闭装饰动画并快速揭晓。列表保留真实卡片高度，不压缩卡片或用跳过内容渲染的方式估算高度，避免滚动位置漂移；毛玻璃效果限制在主面板，手机端减少大面积模糊绘制。

## 本地检查

需要 Python 3.11+、Node.js 22+（CI 使用 24）。构建和路由测试不需要 npm 包。

```sh
python3 build.py
python3 build.py --mode standalone
node --test pages/tests/test_routes.mjs

python3 -m pip install -r pages/tests/requirements.txt
python3 -m playwright install chromium
python3 eat/tests/test_cloud.py
python3 eat/tests/test_browser.py
python3 eat/tests/test_performance.py
python3 eat/tests/test_experience.py
python3 draw/tests/test_draw.py
python3 draw/tests/test_shared.py
python3 draw/tests/test_polling.py
python3 music/tests/test_music.py
```

浏览器测试使用独立上下文，优先使用 `CHROME_BIN` 指定的浏览器，否则使用本机 Chrome 或 Playwright Chromium，不读取个人浏览器资料。数据库测试运行真实 API JavaScript，通过 SQLite 模拟 D1；不能代替 Cloudflare 上线后的验证。

仅查看布局可执行 `python3 -m http.server 8080 --bind 127.0.0.1`，打开 `http://127.0.0.1:8080/eat/`。静态预览没有云端 API，因此会显示“共享未连接”。
