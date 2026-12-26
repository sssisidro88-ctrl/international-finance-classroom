# 国际金融 · 课堂账号版（带教师后台终端）

> 这是原【在线 AI 刷题室】的**带服务端账号版**：保留 102 题刷题、错题本、收藏、统计、AI 联网搜题，并新增 20 个统一编号的学生账号 `Fin001`–`Fin020`、1 个学生端测试账号、登录门禁、在线人数限制、强制下线和教师后台。

## 🌐 在线地址（已部署）

- **学生登录入口**：<https://intl-finance-classroom.onrender.com/>
- **教师后台终端**：<https://intl-finance-classroom.onrender.com/admin.html>
- **网络安全后台（仅管理员）**：<https://intl-finance-classroom.onrender.com/security.html>
- **健康检查**：<https://intl-finance-classroom.onrender.com/healthz>

线上运行环境：**Render Free Web Service（新加坡，Node 22）+ Neon Free PostgreSQL（新加坡）**，均免费且无需信用卡。公开代码仓库：<https://github.com/sssisidro88-ctrl/international-finance-classroom>。

## 为什么不是改 GitHub Pages？

GitHub Pages 只能托管静态文件，没有服务器端会话、数据库或访问控制。把账号密码和“在线人数”判断写在前端，任何学生都能绕过或看到；因此**真实的登录与后台必须运行 Node 服务端**。原公开 GitHub Pages 在线版保持原样；本目录是独立的全栈版本，可部署到任何支持 Node.js 的主机。

## 已生成凭据（请当心保管）

位置：本机 `全栈刷题室/private/`

- **`账号密码.csv`**：20 个学生账号和随机密码（UTF-8 带 BOM，可用 Excel 打开）。账号统一为 **`Fin001`–`Fin020`**，与学生01…学生20一一对应；密码仍是原先各自不同的12位随机密码，没有重置或改弱。
- **`管理员账号.txt`**：教师后台入口和管理员账号密码。
- **`测试账号.txt`**：学生端测试账号；目前为 `admin001`（密码见文件）。它只是 **learner 角色**，不能登录教师后台。该测试账号计入账号总数，也占用同时在线的名额，可在后台随时停用。

**注意：**

- `private/` 和 `data/` 已加入 `.gitignore`，**不要上传、不要截图发给学生**；
- `data/store.json` 里只有加盐 `scrypt` 哈希，不保存明文密码；
- 如果误删了凭据，可在本目录运行 `node setup.js --force` 重新生成全部账号（旧密码立即失效，学习记录清零）；
- 学生账号采用统一编号 `Fin001`–`Fin020`（`Fin` + 三位数字，F 大写，区分大小写）；密码为 12 位随机字母数字（去掉易混淆字符），管理员密码 24 位。以后运行 `node setup.js --force` 也会按此编号生成。

## 本地启动（开发/备用）

本机回环地址（需要本地服务运行时才可访问）：

- <http://127.0.0.1:3000/>
- <http://127.0.0.1:3000/admin.html>

本地可以用文件模式启动；要连接线上同一个Neon数据库做维护，设置 `$env:DATABASE_URL=(Get-Content private\neon-database-url.txt -Raw).Trim()` 即可（连接串是机密）。

```powershell
# 首次或重置账号时才运行：
& 'C:\Users\沈懿清\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe' setup.js

# 启动服务：
$env:PORT='3000'; $env:HOST='127.0.0.1'
& 'C:\Users\沈懿清\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe' server.js
```

也可以双击 `启动课堂版.bat`。该服务只绑定本机回环地址 `127.0.0.1`；要给学生远程使用，需要下文所述HTTPS部署。

## 学生端

- 访问任意受保护页面（例如 `/`、`/index.html`、`/app.js`）未登录会被 302 到 `/login.html`；
- 账号密码由老师分发，没有公开注册入口；
- 登录成功后设置 `fin_sid` 会话 Cookie：`HttpOnly`、`SameSite=Strict`，HTTPS 下自动加 `Secure`；
- **同一账号只允许一台设备在线**：再次登录会挤掉旧设备；
- 原有 102 题、10 模块、即时判分、解析、错题本、收藏、统计、进度保存、AI 搜题全部保留；
- 顶部会显示学生姓名、退出按钮；登录页和页脚明确告知“学习进度、答题统计与 AI 使用次数会同步给任课老师”；
- 浏览器每 8 秒向 `/api/heartbeat` 发一次心跳，并带上学习进度快照（只读本机 localStorage 的刷题状态计算得到）；
- 不会上传 DeepSeek API Key；AI 搜索成功回答时只记录提问次数、时间、问题文本。

## 教师后台终端

地址：<http://127.0.0.1:3000/admin.html>，使用 `private/管理员账号.txt` 登录（独立 `fin_admin_sid` 会话，不与学生会话混用）。

后台功能：

- **当前在线人数 / 上限 / 启用账号数 / 有学习记录人数 / 平均正确率**；
- **同时在线上限控制**：可设置 0–20，设 0 即暂停新登录。达到上限后新账号登录返回 403 `ONLINE_LIMIT`；已在线学生不受影响直到主动下线/被踢；
- **单个强制下线**：立即注销该学生服务端会话，下一次心跳会自动回登录页；
- **全部强制下线**：一键让所有在线学生退出；
- **停用 / 重新启用账号**：停用立即踢下线并禁止再登录；启用恢复登录；
- **修改学生密码**：点击学生行的“改密”，两次输入新密码（至少 6 位）后保存。旧密码立即失效，该学生当前登录被强制下线；做题进度、错题、AI 记录全部保留。新密码只以 scrypt 哈希写入，不显示在列表/导出中；
- **修改教师后台自己的密码**：点击顶部“改后台密码”，需输入当前管理员密码并两次输入新密码（至少 8 位）。保存后**全部后台会话退出**，需要用新密码重新登录；学生账号不受影响；
- **每 4 秒自动刷新**学生表格：姓名、账号、在线状态、当前页面（例如“答题中 · 随机练手感 · 10 题 01/10”）、已练题数、作答次数、正确率、错题数、AI 提问次数、最近活跃；
- **学生详情抽屉**：题库覆盖进度、10 个模块逐一进度/正确率、5 种题型进度、在线/离线、当前页面、最近心跳、本次登录开始时间、上次登录、登录次数、最近 IP、浏览器设备字符串、AI 成功回答次数、最近 AI 时间与最近一次提问内容；
- **筛选与搜索**：全部 / 在线 / 离线 / 已停用；按姓名或账号搜索；
- **导出 CSV**：导出当前全部学生的状态与统计。

在线状态口径：最近 75 秒内收到过有效心跳算“在线”；心跳间隔 8 秒，页面隐藏时浏览器可能降频，但 75 秒窗口能容忍常见节流。会话空闲 30 分钟过期、最长 12 小时；服务重启会让所有登录会话失效（学习记录仍保留）。

## 网络安全后台（仅管理员）

地址：<https://intl-finance-classroom.onrender.com/security.html>，或在教学后台顶部点击“网络安全”进入。与教学后台共用教师管理员账号与 `fin_admin_sid` HttpOnly 会话，不设学生入口；`/api/admin/security/overview` 必须管理员登录，普通学生会话返回401。页面本身不含数据。

展示内容：

- **实时安全态势**：当前在线学生/出口IP、近15分钟页面与API请求量、异常响应、认证失败/拒绝/限流、跨站写请求拦截次数；最近30分钟每分钟请求柱状图。
- **当前在线会话**：学生姓名/账号、出口IP、设备摘要、会话开始、最近心跳、当前页面；设备摘要从 User-Agent 解析操作系统、手机型号标识、浏览器/微信内置浏览器。
- **出口IP活动**：本次服务运行期间的请求数、错误/拦截数、安全事件数、关联的成功认证账号、首次/最近访问、最后方法/路径/状态。
- **账号网络档案**：全部学生的最近登录IP、最近活跃IP、最近活跃时间、登录次数、设备摘要，以及每个账号最近5个不同出口IP（首次/最近时间、设备标识）。
- **地区分布（仅统计）**：经管理员授权，将公开可路由IP通过HTTPS交给 **FreeIPAPI**，获取国家/省州/城市/ASN的粗粒度估算；按正式学生（20个学生账号，不含测试账号/管理员）最近一次出口IP聚合“地区学生账号数/当前在线/关联请求/城市TOP”，并在IP与账号行标出估算地区。缓存30天、最多500个IP，后台顺序查询至少间隔1.25秒（48次/分钟，低于FreeIPAPI免费60次/分钟限制）；第三方限流会冷却约65秒，失败缓存15分钟后自动重试。本地、内网、CGNAT/保留IP不发送。界面明确标注“第三方估算·仅统计”，不用于自动封禁或身份认定；结果可能定位到运营商节点或相邻城市，使用VPN/代理时显示出口地区而非真实所在地；悬停账号地区可看ASN/机构帮助辨别。
- **安全信号**：同IP多次认证失败、触发限流、跨站写请求被拦截、同出口IP出现多个学生账号、学习账号出口IP变化。共享IP也会因运营商CGNAT/校园网络出现，标记为提醒而非攻击结论。
- **安全审计事件**：只追加式时间线（最多300条，新事件自动淘汰旧事件），记录学生/管理员登录成功与失败、被拒、退出、IP变化、重设密码、改后台密码、启停/下线学生、调整在线上限、跨站拦截等；支持按级别/关键词筛选和导出CSV。
- 管理员可修改自己的后台密码；安全页“退出后台”会注销当前管理员会话，教学后台与安全后台使用同一管理员会话。

隐私与安全边界：

- 只记录网络与认证所需的元数据（时间、IP、User-Agent、账号名、事件类型、状态/计数）；**不记录或展示密码、密码哈希、AI Key、请求正文、答题内容或输入内容**。
- 第三方地理画像仅在管理员明确授权后启用；只发送公开IP，不附带账号名、邮箱、成绩或答题内容，第三方为 <https://freeipapi.com>。可用 Render 环境变量 `GEOIP_ENABLED=0` 随时关闭（关闭后不再发起第三方请求，已有缓存仅保留历史）。不采集设备唯一硬件标识，User-Agent可被客户端伪造，只能作为辅助线索。
- 实时流量与IP活动只在内存中，服务重启清零；近期IP记录、最多300条安全事件及 `security.geoCache` 地理缓存写入现有文件/Neon `store.security`，重启保留。
- 安全后台是管理员观测工具，不代表对 DDoS/0day 的自动防护；若怀疑管理员密码泄露，应立即在教学后台修改，会撤销全部后台会话。
- 2026-12-26 基础安全后台已部署到 Render（`a4333c0`）；地区画像升级后的最终验收见 `_qa/地理画像统计验收记录.md`。

## 安全设计

- 密码哈希：Node 内置 `crypto.scryptSync` + 每账号 16 字节随机盐 + `timingSafeEqual` 比较；
- 密码对比对不存在账号也执行 dummy scrypt，降低账号枚举风险；
- 登录/管理员登录有失败次数限流（同一 IP+账号 10 分钟内最多 12 次学生 / 8 次管理员失败尝试）；
- 会话 ID 由 `crypto.randomBytes(32)` 生成，不写进前端，仅 HttpOnly Cookie 保存；
- 状态修改 POST（心跳/AI 事件/后台控制/登出）做同源 Origin 检查；后台所有数据接口都要求管理员会话；
- 后台响应明确不包含 `passwordHash` 或明文密码；学习文案由前端用安全 DOM/转义渲染，避免把学生输入当 HTML；
- 静态文件只从 `public/` 提供，`server.js`、`lib/`、`data/`、`private/` 不在公开目录；
- DeepSeek API Key 仍只保存在学生自己的浏览器，课堂版不会读取或同步它。

## AI 搜题：直连 DeepSeek 官方 API

- 请求直接由浏览器发往 `https://api.deepseek.com/chat/completions`，**不再经过 OpenRouter**；旧版保存在浏览器里的 OpenRouter 配置与 Key 会在打开新版时清除，不会误发给 DeepSeek。
- 在“AI 搜题 → 设置”中填入自己的 DeepSeek API Key（从 <https://platform.deepseek.com/api_keys> 获取）。Key 只存在浏览器 `sessionStorage`/`localStorage`，本站服务器、Neon 和 GitHub 都收不到 Key；兼容原有的“当前标签页有效/记住 Key/显示 Key/清除 Key/测试连接”设置。
- 默认模型 `deepseek-flash`（当前由 DeepSeek-V4.1-Flash-1214 提供），快速、便宜；可选 `deepseek-v4-pro`（推理更强、费用更高）。
- “联网搜索”使用 DeepSeek 官方服务端工具 `deepseek_web_search`，不是 OpenRouter 的 `web` 插件。默认 `deepseek-flash` 支持；`deepseek-v4-pro` 不支持官方联网搜索，界面会禁用联网开关。
- 请求显式使用 `thinking: {type: "disabled"}` 的快速模式；返回的 `message.annotations` 中的 `url_citation` 会转换为页面上的“参考来源”。
- “测试连接”请求 `GET https://api.deepseek.com/models`，只验证 Key 并列出可用模型，不产生模型 token 费用。
- 2026-12-26 已部署到 Render（提交 `b6cf936`），正式页面已切换；CORS实测、界面验收和未使用真实Key的说明见 `_qa/DeepSeek直连验收记录.md`。
- 官方参考：<https://api-docs.deepseek.com/>、<https://api-docs.deepseek.com/guides/web_tools/>、<https://api-docs.deepseek.com/quick_start/pricing/>。

## 文件结构

```
全栈刷题室/
├─ server.js                # 零依赖 Node HTTP 服务：认证、会话、限流、后台 API、静态服务
├─ setup.js                 # 生成20个账号+管理员+哈希存储+教师凭据
├─ lib/auth.js              # scrypt 哈希、随机密码/用户名生成
├─ package.json             # npm start / npm run setup
├─ public/                  # 登录后才能访问的网页 / 登录页 / 后台页
│  ├─ index.html, app.js, styles.css, questions.js, favicon.svg
│  ├─ classroom-client.js   # 用户栏、心跳、进度快照、AI 事件桥接
│  ├─ classroom.css
│  ├─ login.html/css/js
│  ├─ admin.html/css/js
│  └─ security.html/css/js # 仅管理员：安全态势、在线会话、IP/账号档案、审计事件
├─ data/store.json          # 哈希账号、设置、学习统计（gitignore）
├─ private/                 # 明文学生/管理员凭据（gitignore，绝不公开）
└─ _qa/                     # API测试脚本、报告、浏览器验收记录
```

## 已验证

### API 自动化测试：106 项全部通过（本地）

本地文件模式 `node _qa/test_api.mjs`（需本地服务在3000端口、使用隔离的初始哈希种子；测试后恢复种子）：**106/106**。覆盖`Fin001`–`Fin020`命名、旧随机用户名失效、自动迁移不改变密码哈希/进度、改密功能，以及网络安全后台：未授权/普通学生不能读取安全数据、管理员可读、在线会话IP/设备、30分钟流量桶、失败登录/跨站拦截/管理操作审计、同IP多账号提醒、授权第三方地理画像的HTTPS/统计标识/内网IP不外发、响应无明文凭据与哈希。此前基础回归也曾在正式Render线上全部通过，并确认HTTPS下会话Cookie带`Secure`、SameSite=Strict、HttpOnly。

覆盖：

- 未登录访问 `/`、`/app.js` 被重定向到登录页；未授权 `/api/me`、`/api/admin/overview` 返回 401；
- 错误密码 401；正确学生登录发放 HttpOnly + SameSite=Strict Cookie；响应不含密码/哈希；
- 跨站 Origin 的写请求被 403 拒绝；
- 心跳同步进度与当前页面，后台能准确看到“已练12题、正确率81%、当前在随机练手感03/10、国收模块5/10”等；
- AI事件记录次数和最近提问；后台不泄漏任何密码；
- 上限设为1后第二人登录被403拒绝；踢下线后旧会话失效且名额释放；
- 同账号重登挤掉旧设备、在线人数不重复计算；
- 停用立即踢下线并禁止登录；重新启用恢复；
- 上限设为0暂停新登录；全部强制下线；恢复上限20；上限超出范围被拒；
- 管理员退出后后台接口失效。

完整结果：`_qa/API测试报告.json`。

**Neon 持久化验证**：在真实Neon上运行完整测试产生学习记录后，停止 Node 进程并重新启动，直接从 PostgreSQL 读回：学生01 `answered=12`、正确率81%、AI提问1次、最近问题“BSI 和 LSI 有什么区别？”等记录仍在；确认数据不依赖Render/Render本地磁盘。测试后数据库已重置为干净初始状态。

**Render部署记录**：首次部署时 Node 默认绑定 `127.0.0.1:10000` 导致 Render 端口扫描失败（`No open ports detected on 0.0.0.0`）；已改为在Render环境自动绑定 `0.0.0.0` 并手动重新部署，正式公网 `/healthz` 返回 `{"ok":true,"service":"international-finance-classroom","storage":"postgres"}`，部署状态 `Deploy succeeded | Live`。

**改密功能线上验收（2026-12-26）**：提交 `d7be7c4` 已部署到Render并 `Deploy succeeded | Live`。真实浏览器界面验收确认顶部“改后台密码”与学生行“改密”弹窗正常。正式Render/Neon上对 `admin001` 做了可逆改密：**专项23/23通过**（旧会话立即失效、旧密码401、新密码200、进度保留、后台无哈希泄漏），验收后已恢复为 `123456`；管理员原密码哈希未改变。本地完整套件还实际走通教师改自己密码→全部后台会话失效→新密码登录→改回原密码。详细记录见 `_qa/改密功能验收记录.md`。

**学生用户名迁移（2026-12-26）**：提交 `8abec5e` 已部署并 `Live`；线上Neon的20个学生用户名已全部改为 `Fin001`–`Fin020`，原随机密码哈希、学习进度、启用状态与管理员配置全部保留；`admin001` 不受影响。旧的随机用户名已失效。详细记录见 `_qa/用户名迁移记录.md`。

### 真实浏览器验收（Chrome）

1. 未登录访问 `/` 自动跳转到课堂登录页；手机宽度 502px 下登录页排版正常；
2. 用生成的学生账号真实登录，顶部出现“01 学生01 退出”；首页、AI入口、102题、原功能正常；
3. 点击“快速刷10题”并答对“官方资本流动”一题，红色/绿色反馈与解析正常；约1秒后服务端记录 `answered=1 attempts=1 correct=1 accuracy=100`，模块“国际资本流动 1/10”；
4. 新标签打开教师后台，初始不再误报过期；管理员凭据登录成功；
5. 桌面宽度1366px下后台终端排版完整：在线1/20、启用20、有记录1人、平均正确率100%；学生01行显示“在线 / 答题中 / 随机练手感 · 10题 01/10 / 1/102 / 作答1次 / 100%”；
6. 点“详情”打开学生抽屉：题库进度、模块掌握度、题型进度、在线信息、设备等显示正常；
7. 在后台将同时在线上限从20改为2，点击“应用上限”后界面即时显示 `1/2 上限，还可登录1人` 并提示已应用；
8. 检验管理员独立会话、学生会话互不干扰；各操作后自动轮询继续。

截图保存在 `private/预览截图/`（与凭据一样不公开）：学生登录页、登录后首页、答题反馈、后台终端桌面/手机、学生详情抽屉、上限调为2。

> 说明：真实可用 AI 回答需要在浏览器设置中填入学生/教师自己的 DeepSeek API Key。课堂版只上报 AI 成功回答次数与问题文本，不读取、不上传 Key。

## 线上部署与运维说明

**Render**：

- 服务名 `intl-finance-classroom`，仓库 `sssisidro88-ctrl/international-finance-classroom` 的 `main` 分支，公开Git仓库URL部署；套餐 Free（$0，0.1 CPU / 512 MB），区域 Singapore；
- Build Command `npm install`，Start Command `npm start`，`NODE_VERSION=22`；
- 环境变量：`TRUST_PROXY=1`、`NODE_VERSION=22`，以及机密 `DATABASE_URL`（只保存在 Render 环境变量与本机 `private/neon-database-url.txt`，不在代码仓库）；
- 免费实例闲置约15分钟后自动休眠，下一次访问需几十秒冷启动；上课期间学生每8秒心跳会保持活跃，但平台仍可能随时重启实例。
- 服务重启/休眠后内存会话清空，学生需要重新登录；**学习记录、账号、设置存在 Neon，不丢失**。
- 手工部署入口：Render Dashboard → 该服务 → Manual Deploy → Deploy latest commit。本次修复绑定后已手工部署成功。

**Neon**：

- Free PostgreSQL 项目 `international-finance-classroom`，区域 AWS Asia Pacific 1（Singapore），库 `neondb`；
- 仅一张表 `classroom_state(id=1, data jsonb, updated_at timestamptz)` 保存完整哈希化课堂状态。启动时从数据库读取；不存在时用本地hash-only store初始化。学生心跳/学习更新合并后写回数据库，重要操作立即写入；进程退出时尽量flush；
- 本地维护脚本：`node _qa/db_tools.mjs status` 可查看持久化状态摘要；`node _qa/db_tools.mjs reset` 可将线上Neon恢复为干净初始学生状态（需本机 `private/neon-database-url.txt` 和干净的 `data/store.json`；执行后应重启Render服务，避免旧的进程内存覆盖）。

**免费额度注意**：Render Free 每月750实例小时，单服务足够；Neon Free 每月100 CU小时/项目、1GB存储，20人小班使用量很小。若以后使用量或平台政策变化，以Render/Neon控制台账单为准。

**安全**：`private/`（学生/管理员明文凭据、Neon连接串）与 `data/` 均在 `.gitignore` 中，**不在GitHub公开仓库**；源码压缩包也不包含它们。请不要把 `private/` 中的文件发到公开群或提交 Git。

## 重置

```powershell
# 重置全部账号密码和学习记录（管理员凭据也重生成）：
node setup.js --force
# 然后重启服务
npm start
```

当前账号：20 个学生 `Fin001`–`Fin020`（与原来的学生01–学生20、随机密码和学习进度一一对应）＋1 个学生端测试账号 `admin001`，全部启用，`maxOnline=20`；线上Neon保留了实际使用产生的学习记录。
