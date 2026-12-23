# 系统结构

## 总览

```mermaid
flowchart TB
  V["访客：浏览器 / 桌面版"]
  V -->|网页| P["GitHub Pages<br>molastria.com 静态网站"]
  V -->|登录、托管 AI| W["Cloudflare Worker<br>api.molastria.com"]
  V -->|付款| SC["Stripe 结账页"]
  V -->|桌面版更新| R["GitHub Releases"]
  V -->|访客自己的 key| AI["DeepSeek / Meta Muse / 其他兼容服务商（论文工坊、逐步解谱讲解也直接问）"]
  V -->|预印本雷达| CR["Crossref · DataCite · arXiv"]
  V -->|按需载入：实验室、Meta 页、查看器、绘制器、复习卡片、代码台、公式题、小宠物、AI 助手、化学机器学习、从一个分子开始| JS["jsDelivr，备用 unpkg（RDKit.js、3Dmol.js、Kekule.js、ts-fsrs、Pyodide、OpenChemLib、MathLive、Compute Engine、Mol*、three.js、pdf.js、Chemiscope）"]
  V -->|结构馆、3D 查看器| PDB["RCSB PDB（files.rcsb.org）"]
  V -->|Meta 页：fairchem 版本| GH["GitHub API · Hugging Face API"]
  W --> D1["Cloudflare D1"]
  V -->|讨论室：WebSocket| W
  W -->|讨论室| DO["Durable Object ChatHub<br>房间、消息、昵称（自带 SQLite）"]
  W -->|只读查订阅| SA["Stripe API"]
  W -->|验证码、每周精选邮件| RS["Resend"]
  W -->|每周精选取论文| CR
  W -->|站点 key| DS["DeepSeek API"]
  V -->|用 Google 登录（跳转）| G["Google 账号（OpenID Connect）"]
  W -->|用 code 换 ID token| G
  W -->|在线模型 /uma/*、/v1/*| T["Cloudflare Tunnel → 站长电脑 tools/uma-server"]
  PB["Porkbun 域名"] --> DNS["Cloudflare DNS"]
```

- **网站**是静态文件：搜索、关系网、讲解、实验室、Meta 页、雷达、量子化学计算都在访客浏览器里运行。关系网的实体与连线在打开页面时由目录快照现算（`hub/net-engine.js`，约 0.1–0.3 秒）；术语表认不出的查询记在访客浏览器的 `molastria-net-misses`（`hub/net-misses.js`），访客可以复制出来或提交 GitHub Issue；第一次记下一个词时还把这个词匿名报给账号服务一次（`POST /net/miss`，表 `net_misses` 只存词和次数，不存 IP 和账号；访客可以关掉），站长在账号页看全站排行。Meta 页的识图把图片直接发给 Meta（访客自己的 Muse key），UMA 只生成脚本，在访客自己的机器上运行。几个较大的第三方库（RDKit.js、3Dmol.js、Kekule.js、ts-fsrs、Pyodide、OpenChemLib、MathLive 和 Compute Engine、Mol*、three.js、pdf.js、Chemiscope）不进仓库，第一次用到时从 jsDelivr 按固定版本载入，载不到时页面照常能用；复习卡片的进度只存在浏览器的 `molastria-review`，研习台的 `molastria-learn` 它只读不写。
- **账号服务**只有一个 Worker，负责登录、查订阅、计次数、转发托管 AI，并按时生成和发送每周精选；还把 `/uma/*` 经 Cloudflare Tunnel 转给站长电脑上的在线模型服务（31 项模型与工具：15 个机器学习势和 1 个性质模型，即 UMA、OMol25 的 eSEN / AllScAIP、MACE、ANI-2x、AIMNet2，加上 xTB 的四种方法、材料计算用的 CHGNet、MACE-MP 和 EMT、OpenMM、quacc、phonopy、MolNexTR、DECIMER 和 DBCata；决定谁能用哪个、限次、地区限制、共享暗号）。同一个队列也开给程序：`/v1/*` 用账号页生成的 API key（D1 的 `api_keys` 表只存哈希），不查来源网站，次数算在 key 的主人头上，MACE 系列不提供。
- **桌面版**（Tauri）内置同一套网页，多了检查更新和“在本机运行 UMA”：`desktop/src-tauri/src/uma.rs` 找到访客的 Python，用编译进应用的 `uma/runner.py` 计算；页面只传经过校验的参数（SMILES、任务、模型等），日志靠轮询 `uma_poll` 取回。
- **全站搜索**在浏览器里跑：`tools/build-site-index.mjs` 从各栏目的数据文件抽出每一章、每个演示、每件工具，写成中英两份索引（`search/site-index-*.js`，各约 200 KB 压缩后），访客第一次搜的时候才下载；查找是纯函数（`search/site-search.js`），搜的词不离开浏览器。首页的“联网搜索”是另一回事，会把词发给 OpenAlex 等几家（见下表）。
- **读过的章**：每个讲解栏目各存一份进度，`start/start-core.js` 再合成一份 `molastria-read`，给“接着读”和云同步用；路线走到哪一步存 `molastria-start`。
- **从一个分子开始**（`/molecule/`）：名字先查站内核对过的名单，没有再由访客的浏览器直接问 PubChem 和 Wikidata，不经过账号服务。**计算诊所**（`/clinic/`）只在浏览器里读贴进来的输出，不上传、不保存。
- **研习台**（`/learn/`）也完全在浏览器里：页面直接调用访客选的 AI（自己的 key 发往 DeepSeek / Muse / OpenAI 兼容服务，或经账号服务的托管额度），模型只回 JSON，校验后由页面自己画；会话、知识图和改过的提示词只存在 `localStorage`，不经过账号服务。作为依据的栏目数据文件（如 `quantum/physics/qp-data.js`）用到时才加载。
- **讨论室**（`/chat/`）是全站唯一把访客写的内容公开存到服务器上的地方：浏览器开一条 WebSocket 到账号服务的 `/chat/ws`（登录令牌放在子协议里，没登录也能连上看），Worker 在 D1 里认出是谁、把邮箱对成随机代号（表 `chat_users`），再把连接交给 Durable Object `ChatHub`（`deploy/chat.js`，全站一个实例）。房间、消息、昵称、举报、禁言都存在它自己的 SQLite 里，那里没有邮箱和 IP；没人说话时它休眠。首页的卡片只读 `GET /chat/summary`（缓存 30 秒），不开连接。只有文字，页面只用 textContent 画别人写的内容。
- 网站不接触卡号；AI 对话内容不保存。

## 开放数据接口

给程序和别人的网页用的出口，全部是静态文件，不经过账号服务：

```text
各栏目的数据文件（atlas/content.js、journals-data.js、scimodels-data.js、videos-data.js、search-terms.js、i18n/en.json）
        │  tools/build-api.mjs（本地手动跑；发布时 CI 再跑一次）
        ▼
public/api/v1/*.json、openapi.json、public/llms.txt          chemdb-agent 的 catalog/resources.json（同一份目录）
        │  GitHub Pages（允许跨域读取）
        ▼
v1/molastria.mjs（JS 库：取数据、搜索）  →  api/embed.js（别人网页上的卡片）、/api/ 说明页的搜索台、任何程序
```

没有 key、没有计数、没有服务器端的搜索；要按次数分档或开放计算时再接账号服务（`docs/DECISIONS.md` 2026-11-09）。

计算不在这里：给程序用的计算接口在账号服务里（`api.molastria.com/v1`，要 API key），说明写在同一个 `/api/` 页的“计算接口”一段（`compute.js`）。三种现成的用法都只是这个接口的客户端：一个文件的 Python 客户端 `public/api/v1/molastria.py`、chemdb-agent 的 `run_calculation` 等三个 MCP 工具、说明页上的“带上 key 试一次”。

```text
程序（带 Authorization: Bearer mola_…）  →  账号服务 /v1/*：查 key（api_keys，只存哈希）、挡住 MACE、按账号计次
        →  和网站的 /uma/* 同一段代码  →  Cloudflare Tunnel  →  站长电脑上的 tools/uma-server（RTX 2080，可能离线）
```

账号服务另外记两样东西：每次用 key 提交记一行 `api_jobs`（模型、计算种类、花费、时间，不存分子，留 30 天），账号页的用量面板读它；每 15 分钟的定时任务探测一次站长电脑，累加进 `status` 表的 `uptime` 一行，`GET /v1/status`（不要 key）和说明页的 7 天在线率读它。

## 付款和登录

```mermaid
sequenceDiagram
  participant B as 浏览器
  participant S as Stripe
  participant W as 账号服务
  participant R as Resend
  Note over B,R: 付款后自动登录
  B->>S: 打开付款链接并付款
  S-->>B: 跳回 success.html?session_id=…
  B->>W: POST /auth/checkout
  W->>S: 读取订单和订阅
  W-->>B: 登录令牌（90 天）
  Note over B,R: 免费账号、换设备，或用 VIP 卡开通
  B->>W: POST /auth/start（任何邮箱，可带 VIP 卡号）
  W->>R: 发 6 位验证码
  R-->>B: 验证码邮件（10 分钟有效）
  B->>W: POST /auth/verify（此时才兑换 VIP 卡）
  W->>S: 有没有有效订阅？
  W-->>B: 登录令牌
```

用 Google 登录走另一条路：账号页跳到账号服务 `GET /auth/google/start`（PKCE、state、nonce）→ Google → `GET /auth/google/callback`，账号服务用 code 向 Google 换 ID token、核对邮箱已验证，再带一个一次性交接码（D1 `handoffs`，只存哈希，两分钟内有效）回到账号页，页面 `POST /auth/google/finish` 换成普通的登录令牌。账号仍按邮箱认，和验证码登录是同一个账号（`docs/DECISIONS.md` 2026-11-22，RUNBOOK“用 Google 登录”）。

一个邮箱的权限按这个顺序判断（`access()`）：自己的 Stripe 订阅 → `grants` 里的站长 → 兑换过的 VIP 卡 → 别人课题组的席位 → 免费账号。免费账号的托管 AI 每 24 小时 `FREE_DAILY_ASKS`（5）次，记在 `throttle` 表（`aifree:` 和短调用的 `aifree-aux:`），计法和 Pro 相同；Pro 记在 `usage` 表，按月。

## 托管 AI 怎么计次

| 请求 | 计几次 |
| --- | --- |
| 普通问答（输入 ≤ 12,000 字，输出上限 ≤ 4,096 token） | 1 |
| 更长的输入或更高的输出上限（如 AI 实验室一轮，输出上限 12,000） | 按比例向上取整 |
| `deepseek-v4-pro` | 以上再乘 3 |
| 短调用（输出上限 ≤ 400 且输入 ≤ 2,000 字） | 单独计数，额度是正式问答的 2 倍；模型倍数同样适用 |
| 输入超过 48,000 字，或含非文字内容 | 拒绝，不计 |
| 上游失败 | 退回 |

每席每月 300 次（`MONTHLY_ASKS`）。这些规则在 `deploy/account-worker.js`，倍数在 `wrangler.toml` 的 `HOSTED_MODEL_WEIGHTS`。

## 每周精选怎么运行

代码在 `deploy/digest.js`，定时任务写在 `wrangler.toml`。

| 步骤 | 什么时候 | 做什么 |
| --- | --- | --- |
| 生成 | 周一 12:00–20:00（UTC）每小时试一次，本周已有就跳过 | 从 Crossref（ChemRxiv、JCTC、JCP、PCCP、JPCL）和 DataCite（arXiv physics.chem-ph）取新论文，`deepseek-flash` 选题并写中英解读；失败时存不带解读的列表 |
| 发送 | 每 15 分钟 | 给还没收到本周这一期的订阅者发最多 5 封，每天最多 80 封；免费账号也发 |

完整一期和点评公开（`GET /digest/preview`，精选页和价格页显示）；订阅邮件要登录（免费账号即可）。邮件里的退订链接带每人一个的随机令牌，退订时删除订阅和发送记录。

## 账号服务接口

`deploy/account-worker.js` 开头有完整列表。所有接口返回 JSON，登录后带 `Authorization: Bearer <令牌>`。

## 数据库（D1）

结构见 `deploy/schema.sql`。

| 表 | 内容 |
| --- | --- |
| `sessions` | 登录令牌的哈希 |
| `accounts` | 从 Stripe 查到的订阅摘要（缓存，每 6 小时复核） |
| `codes` | 验证码的哈希，以及待兑换的 VIP 卡 |
| `members` | 课题组成员 |
| `grants` | 站长 |
| `cards` | VIP 卡和兑换记录 |
| `usage` | 每人每月的 AI 次数 |
| `throttle` | 频率限制计数 |
| `digests` | 每周精选的内容，每周一条 |
| `digest_subs` | 订阅者：邮箱、退订令牌、语言 |
| `digest_sends` | 哪一期发给了谁，用来分批和续发 |
| `sync_items` | 云同步：每个账号的学习记录和收藏，一份 localStorage 存档一行（原文照存，带账号内递增的版本号） |
| `net_misses` | 网状查询里术语表认不出的词：词、报过几次、最近的全文命中数、第一次和最近一次的时间；没有 IP 和账号，最多 3000 行 |
| `chat_users` | 讨论室：账号的邮箱对成一个 12 位的随机代号；只有这张表知道代号是谁。消息、昵称、房间不在 D1，在 Durable Object `ChatHub` 自己的 SQLite 里（只认代号） |
| `api_keys` | 给程序用的 API key：只存 SHA-256 和开头几位，撤销就是删掉这一行 |
| `api_jobs` | 用 API key 提交的计算：哪个 key、模型、计算种类、花费、时间；不记分子，留 30 天 |
| `status` | 服务状态：每 15 分钟探测站长电脑的结果（`uptime` 一行，留 35 天），`/v1/status` 读它 |
| `signups` | 每个账号第一次登录的时间（站长账号页的“增长”） |
| `handoffs` | 用 Google 登录的一次性交接码（只存哈希，两分钟内有效） |

## 数据和密钥放在哪

| 位置 | 内容 |
| --- | --- |
| Worker 密钥 | `STRIPE_KEY`（只读受限密钥）、`RESEND_API_KEY`、`DEEPSEEK_API_KEY`、`UMA_SERVER_SECRET`（和站长电脑的共享暗号；可选 `UMA_ACCESS_ID` / `UMA_ACCESS_SECRET`，Cloudflare Access 的服务令牌）、`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`（用 Google 登录） |
| GitHub 仓库密钥 | `TAURI_SIGNING_PRIVATE_KEY`（桌面版更新签名） |
| 站长的电脑 | 同一把签名私钥 `~/.tauri/molastria-updater.key`，wrangler 登录凭据 |
| 访客浏览器 | 访客自己的 AI key（勾选“记住”才保存）、登录令牌、雷达的主题和收藏、语言和背景偏好 |

## 用到的服务和费用

价格是 2026-10-29 在各服务商官网查到的（Porkbun 来自第三方价格追踪），会变。

| 服务 | 用途 | 费用 |
| --- | --- | --- |
| Porkbun | 域名 | 约 US$11/年 |
| Stripe | 收款 | 2.9% + C$0.30；境外卡 +0.8%；换汇 +2%；订阅 +0.7% |
| DeepSeek | 托管 AI、每周精选、补译 | 按 token；flash 每百万 $0.30 / $1.20（高峰，非高峰减半） |
| Cloudflare Workers | 账号服务 | 免费：每天 10 万次请求；超出后 Workers Paid US$5/月起 |
| Cloudflare D1 | 数据库 | 免费：每天读 500 万行、写 10 万行，5 GB |
| Cloudflare Durable Objects | 讨论室（一个 SQLite 存储的对象，WebSocket Hibernation） | 免费：每天 10 万次请求（收到的 WebSocket 帧 20 条算 1 次）、读 500 万行、写 10 万行，5 GB；超出后讨论室当天出错，Workers Paid US$5/月起 |
| Cloudflare DNS | 解析 | 免费 |
| Resend | 验证码和每周精选邮件 | 免费：每天 100 封、每月 3000 封；超出后 Pro US$20/月 |
| GitHub Pages | 网站 | 免费：1 GB，带宽软上限 100 GB/月 |
| GitHub Actions、Releases | 构建、发布 | 公开仓库免费 |
| Crossref、DataCite、arXiv、jsDelivr（备用 unpkg，见 `viewer/cdn-load.js`）、RCSB PDB、OpenAlex、Wikipedia、Wikidata、PubChem、GitHub API、Hugging Face API、PyPI、OSV、Software Heritage、Semantic Scholar、Open Library | 数据和 CDN（后面这些由访客的浏览器直接问：联网搜索、从一个分子开始、书架、论文工坊、代码台的软件体检和化学信息学、文献抽取） | 免费 |
| Google Cloud（OAuth 客户端） | 用 Google 登录（`/auth/google/*`） | 免费 |
| Cloudflare Tunnel | 把站长电脑上的在线模型服务（`tools/uma-server`）接到账号服务，不开入站端口 | 免费 |
| Google Cloud（站长自己的 L4 虚拟机） | AI 实验室的批量 UMA / MACE-OFF23 计算，不对外服务（`tools/cloud/`） | 按开机时长计费，算完自动关机，最长 2 小时 |

每周精选每周调用一次 `deepseek-flash`（最多 3,000 token 输出），费用不到一分钱量级；主要限制是 Resend 的每日封数。

## 自动运行的东西

| 工作流 | 什么时候 | 做什么 |
| --- | --- | --- |
| `.github/workflows/pages.yml` | 推到 `main` | 测试、生成 SEO 页、发布网站 |
| `.github/workflows/desktop.yml` | 推 `desktop-v*` 标签 | 构建 Win/Mac，签名，发布 Release 和 `latest.json` |
| `.github/workflows/refresh-data.yml` | 每周四 13:00（UTC），也可手动运行 | 爬取各来源（含 ChemRxiv）、统一合并目录；`tools/check-catalogue.mjs` 检查条数、来源、ID 和快照一致性；再核对训练页的模型（`tools/train-models.mjs`）、导入 OpenChemIndex 的每周快照（`maintenance/import_openchemindex.py` 写 `catalog-meta.json`、`catalog-search.json` 和详情分片），有变化就提交并触发网站发布 |
| `.github/workflows/atlas-sync.yml` | 每 30 分钟（23、53 分），图谱仓库推送后也会派发，也可手动运行 | 研究图谱仓库 main 有新提交时重新复制 `public/research-atlas/app/`，浏览器检查后提交并触发网站发布 |
| `.github/workflows/handbook.yml` | 改了讲解手册正文或 `tools/handbook-calcs.py` 的 PR 和推送，也可手动运行（勾 solid 加算硅能带） | 用 PySCF 重算第 12–16 类五章的算例并对照章里的数字 |
| `.github/workflows/codeql.yml` | 推到 `main`、PR、每周三 20:15（UTC） | GitHub CodeQL 代码扫描 |
| `.github/workflows/health.yml` | 每周一，以及推到 `main` 时 | 浏览器端到端测试；定时运行时还检查线上。失败时 GitHub 发邮件 |
| Worker 定时任务（`wrangler.toml`） | 周一 12:00–20:00（UTC）每小时；每 15 分钟 | 生成每周精选；探测站长电脑在不在线（累加进 `status` 表的 `uptime`，每天第一次探测时删掉 30 天前的 `api_jobs`）；发送每周精选；讨论室有举报没处理时给站长发提醒（12 小时最多一封），清掉过期的讨论室连接计数 |
