# AI 搜题直连 DeepSeek 官方 API｜验收记录

日期：2026-12-26  
代码提交：`b6cf936 Switch AI search to direct DeepSeek official API`

## 变更结论

- AI 搜题现在由浏览器直接请求 **`https://api.deepseek.com/chat/completions`**，不再请求 OpenRouter，也不需要 OpenRouter Key。
- 旧版 OpenRouter 的配置与 Key 存在浏览器旧键名下；新版启动时主动删除这些键，新的 DeepSeek 配置/Key 使用独立键名，旧 OpenRouter Key 不会被误发给 DeepSeek。
- 默认模型 `deepseek-flash`；可选 `deepseek-v4-pro`。均为 DeepSeek 官方文档当前列出的模型名。
- 联网搜索改为 DeepSeek 官方服务端工具：请求里声明 `tools: [{ type: "deepseek_web_search" }]`，仅 `deepseek-flash` 支持并显示联网开关；V4 Pro 会自动禁用并关闭联网。
- 请求显式设置 `thinking: { type: "disabled" }` 的快速模式、`stream: false`；没有 OpenRouter 的 `plugins`、`HTTP-Referer`、`X-Title` 等字段。
- 引用来源继续从响应的 `message.annotations.url_citation` 提取并显示在“参考来源”；token 用量从 `usage.total_tokens` 显示（DeepSeek 不返回 OpenRouter 的 `usage.cost`）。
- “测试连接”改为 `GET https://api.deepseek.com/models`，只用 Key 获取模型列表，不消耗对话 token。
- Key 仍只存浏览器 `sessionStorage`/`localStorage`；课堂服务器、Neon、GitHub 不接收 Key。仍然不读取、不上传 OpenRouter 或 DeepSeek 的 Key。

官方依据（2026-12-26核验）：
- <https://api-docs.deepseek.com/>：base_url、当前模型名、Chat Completions 调用格式。
- <https://api-docs.deepseek.com/guides/web_tools/>：Chat Completions 的 `deepseek_web_search` 声明格式、`message.annotations` 引用格式、`thinking` 设置。
- <https://api-docs.deepseek.com/quick_start/pricing/>：当前模型为 `deepseek-flash` / `deepseek-v4-pro`，旧 `deepseek-chat` 已弃用。

## 浏览器兼容性实测（真实 DeepSeek 官方端点）

使用正式站点 Origin `https://intl-finance-classroom.onrender.com`：

1. `OPTIONS https://api.deepseek.com/chat/completions`，预检请求方法 POST、请求头 `authorization,content-type` → **200**；返回 `access-control-allow-origin` 为正式站点 Origin，`access-control-allow-headers: authorization,content-type`。
2. 携带伪造的无效 Key POST Chat Completions → 官方返回 **401**、JSON `authentication_error`，同时带允许正式站点 Origin 的 CORS 响应头。说明浏览器直连路径和错误格式正确；未使用或打印任何真实 API Key。
3. `OPTIONS https://api.deepseek.com/models`（GET + authorization）→ **200**；无效 Key GET → 401 + CORS。可用于“测试连接”。

## 本地浏览器界面验收（Microsoft Edge）

用本地隔离文件模式服务、学生 `Fin001` 登录，仅查看界面，没有填写真实 Key：

- 首页 AI 入口文案变为“直连 DeepSeek 官方 API”。
- AI 搜题页显示“AI SEARCH · POWERED BY DEEPSEEK”、“尚未配置 DeepSeek Key”、联网搜索开关和 DeepSeek 账户计费提示。
- 设置弹窗显示 DeepSeek API Key 输入框、DeepSeek 开放平台创建 Key 的链接、模型下拉（默认 DeepSeek V4.1 Flash）、官方模型说明、测试连接/清除 Key 等控件；不再有 OpenRouter、Gemini/GPT 列表或 OpenRouter 每轮搜索结果条数。

截图（私有，不进入公开仓库）：
- `private/预览截图/DeepSeek直连_首页入口.webp`
- `private/预览截图/DeepSeek直连_AI搜题页.webp`
- `private/预览截图/DeepSeek直连_设置弹窗.webp`

## 静态/语法检查

- `public/app.js`、`public/classroom-client.js`、`public/admin.js`、`server.js` 全部通过 `node --check`。
- 静态契约检查全部通过：DeepSeek官方chat/models端点、模型名、`thinking.disabled`、`deepseek_web_search`工具、无OpenRouter端点/`plugins`/`maxResults`、新Key存储键、旧Key清理列表、界面文案同步。

## 正式部署验收

- Render提交 `b6cf936`：部署成功，日志 `International Finance Classroom server listening ... (storage=Neon PostgreSQL)`、`Loaded 21 learner accounts; maxOnline=20`、`Your service is live`。
- 正式公网 `/healthz` → 200，`storage: postgres`。
- 未登录 `/app.js` → 302；以 `Fin001` 登录后获取到的正式 `/app.js`：含 `https://api.deepseek.com/chat/completions`、`https://api.deepseek.com/models`、`deepseek_web_search`、新存储键、旧Key清理列表；不再含 OpenRouter API 地址或插件调用。
- 线上静态后台提示也已改为 DeepSeek Key。

## 未完成/需要用户验证的一项

没有用户本人的真实 DeepSeek API Key，因此没有进行会产生 DeepSeek 费用的成功对话与真实联网回答测试。需要在网站“AI 搜题 → 设置”填入自己的 DeepSeek Key，点“测试连接”确认可用，再实际提问一次；如果出现 HTTP 400/402/429 等，将页面报错文字反馈后继续核对。
