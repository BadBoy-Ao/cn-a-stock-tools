# cn-a-stock-tools

一个需要登录的个人工具平台。当前包含招商证券资产账本和图片编辑工具，并按模块化单体架构设计，便于后续继续增加独立工具。

公开仓库：<https://github.com/BadBoy-Ao/cn-a-stock-tools>。仓库包含项目源码和作者允许公开的个人思考与练习账本 CSV；本地 `.env`、真实密钥、运行数据库、图片文件和日志不上传。

## 当前模块

- 招商证券账本：日终资产快照、持仓、资金和交易流水、整体与证券级盈亏、资产类型和板块配比。
- CSV 导入：快照与流水先预览校验，再原子提交；存在错误行时不会部分写入。
- 图片工具：上传参考图，通过 OpenAI 兼容图片编辑接口生成结果，文件按保留周期自动清理。
- 单用户认证：所有 `/api/v1/*` 业务接口都要求有效的安全会话。

## 架构

```text
apps/web       React + Vite 的认证产品壳和各工具页面
apps/api       Fastify 模块化单体、SQLite 迁移、认证和静态文件服务
packages/domain 共享 Zod 契约、定点数转换和确定性财务计算
packages/platform 工作区、模块、导航和 API 前缀的共享注册表
backups/brokerage 作者允许公开的练习账本逻辑 CSV 备份
data           运行时数据库和图片文件，不进入 Git
```

新增工具时应声明稳定模块 ID、导航入口、前端路由、`/api/v1` 后端前缀、认证要求、追加式迁移和测试。模块之间通过共享包协作，不直接读取其他模块的存储实现。

## 财务口径

所有金额以分为单位存储，数量和价格使用 4 位缩放整数，避免浮点累计误差。

```text
整体区间盈亏 = 期末总资产 - 期初总资产 - 入金 + 出金
证券区间盈亏 = 期末市值 - 期初市值 - 买入 + 卖出 + 分红/利息 - 手续费 - 税费
当前浮动盈亏 = 当前市值 - 当前成本
```

整体收益率使用 Modified Dietz，对区间内入金和出金按发生日期加权。入金和出金是外部现金流，不属于投资盈亏；买入和卖出是资产配置变化，不作为收入或支出。

证券数量变化但缺少关联买卖流水时，证券级结果标记为 `estimated`。边界快照不足时标记为 `insufficient`，不会伪装成精确结果。

## 本地运行

要求 Node.js 22.18 或更高版本，因为后端使用 `node:sqlite`，构建工具也要求较新的 Node.js。

在仓库根目录安装依赖并创建唯一的环境配置文件：

```bash
git clone https://github.com/BadBoy-Ao/cn-a-stock-tools.git
cd cn-a-stock-tools
npm install
cp .env.example .env
# 编辑根目录 .env，至少设置 APP_USERNAME、APP_PASSWORD 和 SESSION_SECRET
# 首次运行时，可将仓库中的练习账本恢复到空数据库
npm run data:restore
npm run dev
```

希望从空白账本开始时可跳过 `data:restore`。已有账本时不要执行恢复命令；恢复会拒绝覆盖已有快照或流水的数据库。

`npm run dev` 是推荐的开发启动方式，会同时启动 API 和 Web，并由 API 显式读取仓库根目录的 `.env`。不要把配置文件放到 `apps/api`；通过 shell 显式设置的环境变量会优先于 `.env`。修改账号、密码或会话密钥后，需要重启开发进程。

开发模式在当前终端前台运行，按 `Ctrl+C` 会同时停止 Web 和 API。它适合修改代码和查看实时编译信息，不建议作为长期后台服务。

开发地址：

- Web（登录入口）：`http://localhost:5173`
- API：`http://localhost:3017`

登录时使用根目录 `.env` 中的 `APP_USERNAME` 和 `APP_PASSWORD`。开发环境缺少相应配置时，用户名默认是 `ayf`，密码默认是 `change-me-now`；使用默认密码时 API 会在控制台输出警告。

遇到“用户名或密码错误”时：

1. 确认浏览器访问的是 `http://localhost:5173`，并检查终端中的 `[api]` 启动日志。
2. 确认根目录 `.env` 已设置 `APP_USERNAME`、`APP_PASSWORD` 和至少 32 个字符的 `SESSION_SECRET`。
3. 保存 `.env` 后停止并重新运行 `npm run dev`，环境变量不会在运行中自动刷新。

生产模式由 Fastify 直接提供构建后的 React 应用：

```bash
npm run build
npm start
```

`npm start` 同样读取仓库根目录的 `.env`。生产环境必须设置非空的 `APP_PASSWORD`，并使用至少 32 个字符的随机 `SESSION_SECRET`。可以用以下命令生成：

```bash
openssl rand -hex 32
```

### 后台运行与日常运维

长期运行时使用项目提供的服务命令，不需要手工拼接 `nohup`、查找子进程或记录 PID：

```bash
npm run service:start        # 自动生产构建，然后后台启动
npm run service:status       # 查看运行状态、PID 和日志路径
npm run service:restart      # 修改代码或 .env 后，构建并重启
npm run service:stop         # 向整个服务进程组发送 SIGTERM
```

后台生产服务由 API 直接提供构建后的 Web，默认访问地址是 `http://localhost:3017`。退出 SSH 或关闭启动终端不会停止服务，但服务器重启后不会自动启动；需要开机自启时应配置 systemd。

当前运行日志写入 `logs/app.log`，每次启动或重启时，上一轮日志会保存为 `logs/app.previous.log`：

```bash
npm run service:logs         # 显示最近 100 行并持续追踪
npm run service:logs:recent  # 只显示最近 100 行后退出
tail -n 100 logs/app.previous.log
```

运行 `npm run service:logs` 时按 `Ctrl+C` 只会退出日志追踪，不会停止后台服务。也可以直接检查健康状态：

```bash
curl -sS http://127.0.0.1:3017/api/health
```

如果服务以前不是通过 `service:*` 命令启动，可先查看进程组，再使用实际 PGID 优雅停止；不要直接复制示例占位符：

```bash
ps -eo pid,ppid,pgid,cmd | rg 'npm run dev|npm start|tsx src/index.ts'
kill -TERM -- -<实际PGID>
```

主要环境变量见 [.env.example](.env.example)：

- `APP_USERNAME`、`APP_PASSWORD`：单用户登录凭据。
- `SESSION_SECRET`：会话加密密钥，不得提交到 Git。
- `SESSION_SECURE`：仅通过 HTTPS 访问时设为 `true`。
- `DATA_DIR`、`DB_PATH`：运行时数据目录和 SQLite 路径；相对路径以仓库根目录为基准。
- `OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_IMAGE_MODEL`：图片工具服务端配置。
- `RETENTION_DAYS`、`CLEANUP_INTERVAL_MS`：图片保留和清理周期。

## Git 数据备份与迁移

运行中的 `data/app.sqlite`、WAL、共享内存文件和图片历史不会进入 Git。这些文件包含进程状态或大体积二进制内容，不适合作为服务器迁移格式。作者允许公开的练习账本会导出为可审查、可校验的逻辑备份，并随源码保存在本仓库：

```text
backups/brokerage/snapshots.csv  快照、持仓和证券分类
backups/brokerage/ledger.csv     资金、交易流水和关联证券元数据
backups/brokerage/manifest.json  格式版本、迁移版本、行数和 SHA-256
```

常用命令：

```bash
npm run data:export   # 从 DB_PATH 一致性读取并更新备份
npm run data:verify   # 校验哈希、行数和 CSV 业务契约
npm run data:restore  # 迁移当前 schema 后恢复到空的 DB_PATH；首次恢复须使用空数据库
npm run hooks:install # 为现有 Git 工作区启用 .githooks/pre-commit
```

`npm install` 会自动尝试安装 hook。提交前 hook 使用 `--if-present` 导出并暂存三份备份文件；如果本机没有 `DB_PATH`，它只校验仓库中已有备份，不会生成空文件覆盖数据。恢复命令拒绝覆盖已经含有招商证券快照或流水的数据库，并在一项写入失败时回滚整个恢复事务。

本仓库中的 CSV 包含作者已允许公开的个人思考与练习账本数据。其他使用者应根据自己的数据决定备份是否加入 Git；提交钩子会自动导出并暂存这三份文件，使用私人账本时请先调整钩子和备份跟踪策略。`.gitignore` 不会停止跟踪已经提交的 CSV。图片生成记录和文件不在该备份范围内。

`.env`、访问令牌、API Key、运行数据库、图片、日志、依赖和构建产物，以及 `.agents/`、`.codex/`、`.impeccable/` 等本地工具状态均不进入仓库；`.env.example` 仅提供配置占位值。

## 快照 CSV

建议表头：

```csv
business_date,total_assets,cash,notes,code,name,asset_type,primary_sector,sectors,quantity,unit_price,market_value,cost_basis
2026-01-31,112000,22000,月末快照,600000,浦发银行,STOCK,银行,红利|核心仓,1000,90,90000,70000
2026-01-31,112000,22000,月末快照,510300,沪深300ETF,ETF,宽基指数,指数,5000,4,20000,18500
```

规则：

- 同一 `business_date` 的多行会合并为一份快照，总资产、现金和备注应保持一致。
- `asset_type` 支持 `STOCK`、`ETF`、`FUND`。
- `sectors` 使用 `|` 或 `;` 分隔，`primary_sector` 是主要归集板块。
- 没有持仓时可保留一行账户数据并将 `code` 留空。

也支持对应中文列名，例如 `日期`、`总资产`、`现金`、`证券代码`、`证券名称`、`资产类型`、`板块`、`数量`、`价格`、`市值`、`成本`。

## 流水 CSV

建议表头：

```csv
business_date,type,code,amount,quantity,unit_price,fee,tax,note
2026-01-15,DEPOSIT,,5000,,,,,追加资金
2026-01-20,BUY,600000,8000,100,80,5,0,增持
2026-01-28,DIVIDEND,600000,120,,,,,现金分红
```

`type` 支持：

- `DEPOSIT`、`WITHDRAWAL`：外部入金和出金。
- `BUY`、`SELL`：证券买卖。
- `DIVIDEND`、`INTEREST`：投资收入。
- `FEE`、`TAX`：独立费用或税费。
- `ADJUSTMENT`：仅用于明确的账务调整。

金额统一填写正数，由 `type` 决定方向。买卖的 `amount` 填不含手续费和税费的成交金额，额外成本分别填入 `fee` 和 `tax`，避免重复扣减。关联证券前，应先通过快照建立该证券代码。

## API

- `GET|POST|DELETE /api/v1/auth/session`：读取、创建和销毁登录会话。
- `GET|POST /api/v1/brokerage/snapshots`：快照列表与保存。
- `GET /api/v1/brokerage/snapshots/:businessDate`：单日快照和持仓。
- `GET|POST /api/v1/brokerage/ledger`：流水列表与保存。
- `DELETE /api/v1/brokerage/ledger/:id`：删除流水。
- `GET /api/v1/brokerage/analytics`：区间盈亏与配比分析。
- `POST /api/v1/brokerage/imports`：CSV 预览或提交。
- `POST /api/v1/image-studio/generate`：图片编辑。
- `GET /api/v1/image-studio/files/:fileName`：读取生成图片。
- `GET /api/v1/modules`：读取工作区和模块层级注册表。

## Cloudflare Tunnel

先完成生产构建，并为公网访问启用安全 Cookie：

```bash
TRUST_PROXY=true SESSION_SECURE=true npm start
```

另一个终端启动 Tunnel：

```bash
cloudflared tunnel --url http://127.0.0.1:3017
```

只共享 Cloudflare 输出的 HTTPS 地址。关闭 `cloudflared` 即关闭临时公网入口。长期使用应配置固定 Tunnel、访问策略、备份和密钥轮换，而不是依赖 Quick Tunnel。

## 验证

```bash
npm run typecheck
npm test
npm run build
npm run data:verify
```

测试覆盖定点数转换、整体盈亏、Modified Dietz、证券级精确度、登录隔离、工作区注册表、快照和流水分析、CSV 错误时的原子性，以及备份导出、校验、空库恢复、分析等价性和提交前自动暂存。
