# GitHub Pages 部署（方案 A：Pages 前端 + Mac mini 后端）

目标：把「画猜局」手机端/大屏端静态页面免费托管到 GitHub Pages，后端（Node + Socket.IO）继续跑在 Mac mini 上，通过花生壳 / Cloudflare 隧道对外提供 HTTPS/WSS。

- 前端地址：`https://westsongoogle.github.io/huacaiju/`（仓库名 `huacaiju`，以实际用户名为准）
- 后端地址：`https://你的隧道域名`（花生壳 HTTPS 映射或 Cloudflare 隧道，**必须是 HTTPS**）
- 项目已内置 GitHub Actions 工作流：`.github/workflows/deploy-pages.yml`

> 提醒：github.io 在中国大陆访问不稳定，且不能备案；这套只适合作品集 demo / 朋友测试。正式上线 / 微信小游戏仍建议走「自有域名备案 + 境内云服务器」。

---

## 一、先准备后端（Mac mini + 隧道）

1. Mac mini 启动游戏服务（监听 3000）：
   ```bash
   cd 画猜局
   npm run build && npm start
   ```
2. 用任意一种 HTTPS 隧道把 `http://localhost:3000` 映射为 `https://...` 地址：ngrok 免费隧道（`ngrok http 3000` → `https://xxxx.ngrok-free.dev`）、花生壳 HTTPS 映射（`https://xxxx.goho.co`）或 Cloudflare 隧道。步骤见 `docs/外网访问与内网穿透.md`。
3. 验证后端可被外网访问：打开 `https://你的隧道域名/api/health`，应返回 `{"ok":true,...}`（用浏览器直接打开 ngrok 根地址时若见到 ngrok 提示页，点 Visit Site 即可，不影响前端连接）。
4. 确认隧道是 **HTTPS/WSS**：GitHub Pages 页面是 HTTPS，Socket.IO 会自动连 `wss://你的隧道域名`；ngrok / 花生壳 HTTPS 映射 / Cloudflare 隧道都支持 WebSocket。

> 建议用固定地址（花生壳 HTTPS 映射的壳域名、ngrok 保留域名，或 Cloudflare 命名隧道 + 自己的域名）。临时隧道每次重启地址都会变，变了要回来改 GitHub 变量并重新部署。

---

## 二、创建 GitHub 仓库并开启 Pages

1. 在 GitHub 新建**公开仓库** `huacaiju`（免费账号的 GitHub Pages 需要公开仓库）。
2. 把 `画猜局` 目录推送到仓库 `main` 分支（如果还不是 git 仓库）：
   ```bash
   cd 画猜局
   git init
   git add .
   git commit -m "feat: 画猜局 MVP + GitHub Pages 部署"
   git branch -M main
   git remote add origin https://github.com/westsongoogle/huacaiju.git
   git push -u origin main
   ```
3. 仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。
4. 仓库 **Settings → Secrets and variables → Actions → Variables → New repository variable**：
   - Name：`VITE_SERVER_URL`
   - Value：`https://xxxx.goho.co`（只填协议 + 域名，不带结尾 `/`、不要带 `/huacaiju/` 路径）
   - 可选：如果仓库名不是 `huacaiju`，再加一个变量 `VITE_BASE` = `/你的仓库名/`（默认 `/huacaiju/`）。
5. 推送代码（或手动触发）：仓库 **Actions → Deploy web to GitHub Pages → Run workflow**。工作流会：
   - 安装依赖
   - 用 `VITE_BASE=/huacaiju/`、`VITE_ROUTER_MODE=hash`、`VITE_SERVER_URL=变量值` 构建 `web/dist`
   - 发布到 GitHub Pages（地址在 Actions 的 deploy 步骤里，通常是 `https://westsongoogle.github.io/huacaiju/`）

如果没填 `VITE_SERVER_URL`，工作流会直接报错提醒，避免部署一个连不上后端的页面。

---

## 三、验证

1. 打开 `https://westsongoogle.github.io/huacaiju/`，应看到「画猜局」首页（带样式、头像、字体正常）。
2. 填写昵称 → 开一局 → 进入大厅；邀请链接/二维码应是：
   ```
   https://westsongoogle.github.io/huacaiju/#/r/房间号
   ```
   （Pages 使用 hash 路由，`#` 后面的部分不会发给服务器，刷新/扫码都不会 404。）
3. 另一台手机打开该链接 → 进房 → 开局 → 画一笔，确认两边同步；大屏入口在：
   ```
   https://westsongoogle.github.io/huacaiju/#/screen/房间号
   ```
4. 结束时「保存战报图」里的二维码会指向 `https://westsongoogle.github.io/huacaiju/#/`。

---

## 四、常见问题

| 现象 | 原因 / 处理 |
|---|---|
| `https://westsongoogle.github.io/huacaiju/` 打开是 **404** | Pages 还没成功部署。看仓库 **Actions → Deploy web to GitHub Pages** 最新一次运行：如果是红叉且提示「请先在仓库 Settings → … 添加 VITE_SERVER_URL」，说明还没加变量；加完变量后点 **Run workflow** 重跑。还要确认 **Settings → Pages → Source = GitHub Actions** |
| 工作流提示 `VITE_SERVER_URL 必须以 https:// 开头` | 变量填成了 `http://` 或多了路径。改成 `https://xxxx.ngrok-free.dev` 这种纯协议+域名 |
| 页面能打开，但一直进不了房 | 先在手机浏览器打开 `https://你的后端域名/api/health`，能返回 JSON 才算后端通；再看 Mac mini 上 `npm start` 和 ngrok/隧道进程是否还在。ngrok 路径变化后要更新变量并重跑工作流 |
| 用 ngrok 当后端 | 前端已内置对 ngrok 的兼容（优先 WebSocket；polling 自动带 `ngrok-skip-browser-warning` 头），无需手动配置 |
| 改了代码推送后没更新 | Actions 里看最新运行是否成功；同一次提交只触发一次，失败重跑用 Run workflow |

## 五、改了后端地址怎么办

临时隧道换了域名时：仓库 **Settings → Variables → 修改 `VITE_SERVER_URL`** → **Actions → Deploy web to GitHub Pages → Run workflow** 重新构建即可，不需要改代码。

---

## 六、本地演练（不推 GitHub 也能验证 Pages 构建）

```bash
cd 画猜局
# 终端 A：后端
PORT=3010 npm start

# 终端 B：按 Pages 方式构建（输出到 web/dist-pages，不覆盖普通构建）
VITE_SERVER_URL=http://localhost:3010 npm run build:pages
cd web && VITE_BASE=/huacaiju/ npx vite preview --outDir dist-pages --port 4174
# 打开 http://localhost:4174/huacaiju/ （hash 路由）
```

本项目已用该方式跑通完整 UI 走查（3 手机页 + 1 大屏页对局、跨域 Socket.IO、hash 路由、二维码/战报），再切回正常构建：

```bash
npm run build          # 恢复普通构建（history 路由，同源后端）
```

---

## 七、它改了什么（原理）

| 位置 | 改动 |
|---|---|
| `web/vite.config.ts` | 读取 `VITE_BASE` 作为 `base`（Pages 子路径 `/huacaiju/`） |
| `web/src/router.ts` | `VITE_ROUTER_MODE=hash` 时使用 hash 路由 `#/room/1234`，避免静态托管刷新 404 |
| `web/src/lib/socket.ts` | `VITE_SERVER_URL` 存在时连接外部后端（`https://...` 自动走 `wss`），否则同源 |
| `web/src/lib/publicOrigin.ts` | 跨域部署时跳过 `/api/config`；`joinUrl()` / `homeUrl()` 自动带 `base` 与 `#` |
| `web/src/components/LobbyPanel.vue` | 大屏链接用 `router.resolve()` 生成，兼容 base/hash |
| `web/src/views/ScreenView.vue` | 大屏房间号改为从路由参数读取，兼容 hash 路由 |
| `server/src/index.ts` | `/api/*` 允许跨域读取（只读接口），Socket.IO 原本已允许跨域 |
| `.github/workflows/deploy-pages.yml` | GitHub Actions 构建并发布 Pages，校验 `VITE_SERVER_URL` 为 https |

---

## 八、限制与注意

- **后端必须一直在线**：Mac mini 不睡眠、`npm start` 和花生壳客户端/隧道都要运行；隧道断了页面能打开但进不了房。
- **HTTPS 强制**：Pages 是 HTTPS，后端必须是 HTTPS/WSS；不能填 `http://` 或局域网 IP。
- **免费账号 Pages 需公开仓库**；代码公开前确认没有密钥/隐私信息（本项目后端地址本来就是公开的）。
- **不是境内正式服务**：github.io 不能 ICP 备案，不能配进微信小游戏后台；大陆访问可能慢/断。
- **二维码/邀请链接是 hash 形式**（`/#/r/1234`），比 `https://域名/r/1234` 长一点，但静态托管最稳。
- 后端 CORS 目前对 Socket.IO 放开（`origin: true`），是给这套 Pages 跨域用的；公开运营前应收紧到具体域名。
