# 部署与复现：GitHub Pages 演示 / 后端接入

## 在线演示

🌐 **https://whaoxm.github.io/cpa-xingtu/**

默认 GitHub Actions 构建仍是 **`VITE_API_MODE=mock`**：演示站使用 `public/fixtures/` 与前端本地数据，**不请求 CPA-Agent 后端**。这不是平台账号、真实简历处理或岗位匹配的部署。

若仓库变量 `CPA_BACKEND_API_BASE_URL` 配置为真实后端的绝对 HTTPS origin，Pages 构建会切换到 `VITE_API_MODE=http` 并将所有真实 API 请求发往该 origin。这个变量只配置前端 API 地址，**不会部署 Flask、数据库、Redis、Neo4j 或 Celery**；未配置时继续构建离线演示。

| 角色 | 用户名 | 密码 |
|------|--------|------|
| 学生 | `student001` | `123456` |
| 管理员 | `admin001` | `123456` |

登录页会显示「演示数据 · 无需后端」标记。

## ✅ 已配置

1. `vite.config.ts` — 应用来源用 `base: '/'`；旧 Pages 项目 URL 由站点定向到公开入口
2. `.env.production` — 普通应用构建使用同源 HTTP
3. `.github/workflows/deploy.yml` — Pages 工作流仍显式选择 Mock 或独立 HTTP 后端，并按锁构建所需 Web 资产；不代表正式工作台已发布
4. `public/fixtures/` — 全站演示 JSON
5. `public/404.html` — SPA 刷新回跳；应恢复原路径、查询参数及锚点

## 启用 GitHub Pages

1. 在本仓库的 GitHub **Settings → Pages** 中打开 Pages 设置
2. **Source** 选 **GitHub Actions**
3. 推送 `main`，确认 `.github/workflows/deploy.yml` 的 build 和 deploy 均成功，再访问页面；Actions 绿灯不代替页面登录和深链接刷新检查

## 本地预览（纯 Mock）

```bash
# 在 cpa-xingtu 仓库根目录；Node ^20.19.0 || >=22.12.0
npm ci
npm run dev:mock          # 开发态，mode=demo
# 或构建后预览（与 Pages 同为 production + mock）
npm run preview:demo
```

不要用 `npm run dev` 验证离线演示：它读取 `.env.development`，默认 HTTP 模式。若本机存在 `.env.local`，它也可能覆盖模式；在本地构建前确认 `VITE_API_MODE=mock`。Pages CI 没有后端地址时会使用 Mock。

## 本机真实后端联调（不部署到 Pages）

```powershell
# 先按 CPA-Agent 主仓库 DEPLOY.md 完成数据库、迁移、Flask；
# 异步任务还需 cpa.pipeline worker 与 Beat
Copy-Item .env.backend-dev.example .env.backend-dev
npm run dev:backend
# http://127.0.0.1:5174
```

此模式使用正式账号的 CSRF、Cookie、注册/登录与 owner 范围数据；演示账号 `student001/admin001` 不适用。先检查 `http://127.0.0.1:5174/health`，再检查未登录受保护 API 为 401、登录后 `/api/auth/me` 为本人 ID。真实任务须查看后端最终状态，不以页面动画或 HTTP 200 代替。尚未接线的页面可能仍展示 Mock；详见 [README.md](README.md)。

## 原版 Agent 工作台：默认构建和同源服务

以下命令生成**普通的应用部署产物**并可在本机测试，不发布到外部站点。先按 [README](README.md#本地运行)准备锁定的 Harness 源码及上游构建输入；本机可复用干净、已构建的锁定 checkout。

```powershell
npm run build
# 先确认此地址是可验收的隔离 CPA 后端，未确认不要对真实账号/库写入
$env:VITE_API_PROXY_TARGET = 'http://127.0.0.1:5001'
npm run preview -- --host 127.0.0.1 --port 4174 --strictPort
# 入口：http://127.0.0.1:4174/app/student/ai-assistant
```

- 输出为站点的 `dist/`；其中 `harness-workbench/` 只包含清单内资产，没有旧 Agent 页面或模式切换。原路由名、登录、学生守卫与业务资料交接仍由站点负责。
- 发布时，同一个 HTTPS origin 同时提供站点、`/harness-workbench/` 和经代理的 `/api`。`/app/…` 刷新回到站点入口；工作台目录的缺失资产返回 404，不落入 SPA fallback；工作台仅允许同源嵌入，不缓存过时入口；`/api` 保留 Cookie、CSRF、Content-Type 和可信代理协议。对 `text/event-stream` 保持流式传送，不缓冲、不等待整包、不中断正常心跳后续帧（后端发送 `X-Accel-Buffering: no`）。静态 Pages 和外部 API origin 本身不满足这一契约。
- 新环境需要启用同一版统一会话 API、真实 Harness worker、模型和语音依赖。发布前从实际目标验证登录回跳、原生资产、真实答复和事件流、读回及权威状态。本仓未持有已验证的正式同源代理配置，不能把本机预览或 Pages 绿灯等同发布完成。

## Pages 接入独立后端

1. 先把 CPA-Agent 后端部署到可公开访问的 HTTPS 地址，并验证 `/health`、账号登录和首页所需 API。
2. 在 GitHub 仓库 **Settings → Secrets and variables → Actions → Variables** 新增 `CPA_BACKEND_API_BASE_URL`，值为后端 origin（例如 `https://api.example.com`，不要带账号、密码或访问令牌）。下一次 Pages 构建会自动切换为 HTTP 模式；删除该变量即可恢复 Mock。
3. 后端必须只允许实际前端 origin，并正确配置带凭据 CORS、CSRF、HTTPS 与安全 Cookie。当前默认 session cookie 为 `SameSite=Lax`；如果前后端不属于同一站点，浏览器的跨站 Cookie 策略会阻止登录态，单改前端 API 地址不能解决。生产环境优先使用同站点自定义域名/API 反向代理，并完成真实浏览器登录、刷新和 owner 隔离验收。
4. 这只切换前端构建模式，不代表后端已部署、数据库已迁移或异步 worker 已运行。后端部署与数据迁移须另行按 CPA-Agent 主仓库运行手册完成。

## 注意事项

- Mock 模式下写操作（收藏、进度、消息已读）不落库，刷新后恢复 fixture
- 正常应用来源的 `/app/...` 必须恢复路径和查询参数；旧 Pages 项目域按站点声明先跳公开入口，不能用于证明同源工作台深链
- 详细 fixture 说明见 `public/fixtures/README.md`
- 静态 Pages 无法承载 Flask、MySQL、Redis、Neo4j 或 Celery；需要真实服务时单独部署后端并完成安全、数据和任务验收
