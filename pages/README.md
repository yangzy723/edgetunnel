# Pages 构建与部署

本仓库在同一个 Cloudflare Pages 项目中发布上游管理服务，以及 Eat、抽奖、听歌识曲、模拟股市。所有页面统一从仓库根目录构建：

```sh
python3 build.py
```

## Cloudflare 设置

在现有 Pages 项目中设置，继续使用 GitHub 自动部署：

| 设置 | 值 |
|---|---|
| 生产分支 | `main` |
| 框架预设 | None / 无 |
| 根目录 | 留空（仓库根目录） |
| 构建命令 | `python3 build.py` |
| 构建输出目录 | `dist/combined` |

旧命令 `python3 eat/build.py` 保留为兼容入口，参数和产物相同，方便已有项目平滑切换。构建逻辑只维护在根目录 `build.py`。

各模块的运行时配置如下；生产、预览环境分别配置，修改绑定或密钥后重新部署。

| 模块 | 入口 | 绑定与密钥 | 详细说明 |
|---|---|---|---|
| 上游管理服务 | `/admin` 等上游原路径 | 原有 `KV`、`ADMIN` 等配置 | [上游 README](../README.md) |
| Eat | `/eat/` | `EAT_DB`（D1），首次部署执行 `eat/schema.sql` | [Eat](../eat/README.md) |
| 抽奖 | `/draw/` | `DRAW_DB` 或复用 `EAT_DB`；`DRAW_ADMIN_PASSWORD` | [抽奖](../draw/README.md) |
| 听歌识曲 | `/music/` | 静态音频，无需数据库 | [音乐](../music/README.md) |
| 模拟股市 | `/stock/` | `STOCK_DB`（D1）；`STOCK_ADMIN_PASSWORD` | [股市](../stock-game/README.md) |

抽奖和股市首次访问时自动建表。密钥仅供服务端读取，不写入构建产物。保留现有自定义域名、KV 和已配置的数据库。

## 目录与构建职责

```text
build.py                    项目唯一总构建入口，Python 标准库即可运行
pages/
  router.js                 自有页面与 API 路由、静态资源转发
  combined.js               组合适配层，其余请求交给上游
  check_upstream.py         上游文件兼容性检查，不修改代码或 Git 历史
  tests/                    整站构建与路由回归、统一浏览器测试依赖
eat/                        Eat 页面、API、数据库和交互测试
draw/                       抽奖页面、API、礼品素材和测试
music/                      音乐模板、播放器、音频和模块打包逻辑
stock-game/                 股市页面、API、剧本和测试
dist/combined/              默认部署产物，不提交 Git
dist/standalone/            不含上游服务的独立部署产物
```

根目录 `_worker.js`、`wrangler.toml` 和 `.github/workflows/sync.yml` 保持上游原样。总构建将上游文件逐字节复制为 `upstream.js`，通过 ES module 组合，不替换上游源码。原 Request、env、ctx、WebSocket、其他事件处理器和命名导出均保留。

生成的 `_worker.js/` 模块目录使用 `eat-*`、`draw-*`、`stock-*` 命名。Eat 和 Draw 的样式、脚本内联为页面模块；抽奖图片和音乐资源采用内容哈希文件名与长期缓存；股市脚本、样式作为独立静态资源发布。音乐和抽奖图片通过 `_routes.json` 直接走 Pages 静态托管。

`music/build.py` 是总构建调用的音乐模块打包器；`music/prepare.py` 只负责更新可公开发布的音频副本，不在远程构建中处理原件。股市的 `wrangler.jsonc` 和 `src/worker.js` 只用于本地预览，生产部署使用总构建产物。

## 以增量方式添加页面

上游已有文件保持原样，扩展功能只新增文件。以后增加页面时：

1. 将页面、素材、API 与测试放入独立业务目录。
2. 在根目录 `build.py` 添加打包步骤，在 `pages/router.js` 注册明确的页面和 API 路径。
3. 为服务端配置使用独立名称和表前缀，例如 `STOCK_DB`、`STOCK_ADMIN_PASSWORD`、`stock_`，避免与上游配置冲突。
4. 在 `pages/` 或对应业务目录补充测试和说明，保留不匹配请求、原有通道与上游事件处理器的委托行为。

无需将页面、导航或脚本注入上游 `_worker.js`，也无需修改上游 README、Wrangler 配置或同步工作流。页面默认通过自己的路径访问。总构建与适配层是 fork 自有代码，可以随新增模块调整。

## 构建模式

```sh
# 包含原有管理服务和全部页面。
python3 build.py

# 仅包含自有页面与 API，根路径跳转到 /eat。
python3 build.py --mode standalone

# 自定义输出目录。
python3 build.py --out /tmp/edgetunnel-pages
```

独立模式无需根目录的上游 `_worker.js`；迁移到其他仓库时，保留根目录 `build.py` 和 `pages/`、`eat/`、`draw/`、`music/`、`stock-game/` 的布局。所有模式都需要已提交的音乐发布副本。部署哪个产物，就将 Pages 输出目录设为对应目录，并配置所需模块的运行时绑定。

## 检查与上游更新

构建仅依赖 Python 标准库；路由测试需要 Node.js 22+。浏览器测试共用 `pages/tests/requirements.txt` 中固定版本的 Playwright，真实 D1 测试另外使用股市模块的 Wrangler 依赖。

```sh
python3 build.py
python3 build.py --mode standalone
node --test pages/tests/test_routes.mjs draw/tests/test_weights.mjs

# 各模块浏览器测试共用的依赖。
python3 -m pip install -r pages/tests/requirements.txt
python3 -m playwright install chromium
```

[Pages checks](../.github/workflows/pages-checks.yml) 验证两种构建、上游隔离、Eat、抽奖和音乐页面；[Stock game](../.github/workflows/stock-game.yml) 使用真实 Pages 构建与隔离 D1 验证交易和浏览器交互。公共构建或路由变化会触发两组检查。

[Upstream compatibility](../.github/workflows/upstream-compatibility.yml) 在 push、PR 和上游自动同步后检查：与已合入的上游版本相比，所有上游已有文件都必须保持原样；新增业务文件不受限制。检查包含已提交、暂存和工作区的修改，也会发现上游文件被删除或改名。若远端有尚未合入的新提交，会另外提示更新数量，不把上游的新版本误判为 fork 改动。

正常合并上游，保留 fork 提交：

```sh
# 已存在 upstream 时无需重复添加，先用 git remote -v 检查。
git remote add upstream https://github.com/cmliu/edgetunnel.git
git switch main
git pull --ff-only origin main
git fetch upstream main
git merge --no-edit upstream/main
python3 pages/check_upstream.py
python3 build.py
node --test pages/tests/test_routes.mjs draw/tests/test_weights.mjs
git push origin main
```

检查工具只读取本地 Git 引用，不联网、不执行合并。运行前应先 `git fetch upstream main`。原有 Upstream Sync 工作流继续保留；同步成功后，兼容性、Pages 和股市检查都会校验最新 `main`，覆盖自动同步推送不触发普通 push 工作流的情况。

合并前先提交或保存本地修改，使用正常 merge 保留扩展提交。若上游未来新增同名路径或改变 Worker 导出接口，仍需人工检查冲突和适配；文件隔离用于减少同步改动，不能替代构建与运行测试。
