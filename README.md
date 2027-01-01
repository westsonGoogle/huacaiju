# 画猜局 · 面对面你画我猜

> **今晚开个画猜局。** 一台手机建房，朋友扫码就进；轮流画、抢着猜，不用下载、不用注册。
> 同一 Wi-Fi 局域网可离线运行，也能部署到公网服务器；同一套房间系统可直接投到大屏（电视/电脑/投影）。

![画猜局首页](docs/screenshots/00-home-desktop.png)

| 选词 / 画板 | 大屏实时同步 | 本局战报（可保存分享） |
|---|---|---|
| ![手机画板](docs/screenshots/09b-drawing-drawer-drawn.png) | ![大屏作画](docs/screenshots/11b-screen-drawing.png) | ![战报](docs/screenshots/19-poster.png) |

更多截图在 `docs/screenshots/`（首页、加入页、大厅、选词、作画、抢答、揭晓、结算、大屏端、战报图）。

---

## 一、现在能玩什么（MVP 已实现）

- **建房 / 扫码进房**：4 位房间号（只用 1–9，好念不打岔）+ 二维码 + 复制邀请链接；昵称 + emoji 头像，无需注册
- **2–16 人实时对局**：房主可设 **每回合 45/60/90 秒**、**每人画 1/2/3 轮**、**难度 简单/普通/困难/混合**
- **词库控制**：25 个分类可多选（只玩热梗/动漫/食物…）；**房间自定义词库**（大厅所有人可加，最多 10 个、每个最多 6 字、仅本房间生效、优先出题，拦截公共词重复与敏感词，房主可删）
- **9 种玩法模式**（房主大厅单选）：
  - 标准 / 一笔画（只能落笔一次，+20）/ 三笔画（最多 3 笔，可撤销，+10）/ 限色（只用 3 色，+5）/ 镜像画（画布左右翻转、反着画，+10）/ 盲画（画手前段看不到画布、最后 10 秒揭晓，+15）
  - 接力画（至少 3 人，2–3 人一组、每人 10 秒自动交棒，接力画手不能猜/不能解锁提示；3 人按 2+1 分组）
  - 卧底模式（至少 3 人，每回合随机一名猜词者当卧底：能看到答案但不能直接猜中，可用错误猜测带偏；没人猜中卧底 +80，回合结束揭晓）
  - 红蓝对抗（至少 4 人，随机分成红蓝两队、轮流派画手，队伍总分决胜）
- **完整回合流程**：画手 3 选 1（可「换一批」1 次，15 秒不选自动选第一个）→ 限时作画 → 其他人打字抢答 → 揭晓 → 下一位
- **现场互动**：画布快捷表情（😂👏❓🔥😵💩）实时飘字，大屏同步；每回合结算时给画作投一票（最搞笑 / 最抽象 / 最想收藏），结算自动评出对应画作称号
- **画板**：8 色、3 档笔粗、橡皮、撤销、清空；笔画实时同步给所有玩家和大屏；断线重连自动回放快照
- **计分**：第一个猜中：`100 + 剩余秒数 × 2`；画手：`60 + 剩余秒数 × 1`；超时无人猜中双方不得分
- **结算**：领奖台/红蓝队总分、称号（画猜之王 / 读心术大师 / 神笔马良 / 灵魂画手，另按本局情况评出潜伏大师、最搞笑画作、最抽象画作、最想收藏画作）、完整排名、**灵魂画廊**（点开看大图，支持 **▶ 重放笔迹** 动画回放）
- **我的画猜档案**：本机记录对局数、胜场、胜率、最高分、猜中/画中次数和 8 个称号的收集次数（只存当前浏览器）
- **一键保存战报图**：PNG 长图，含排名、称号、两幅画作、房间号和二维码
- **大屏模式** `/screen`：大画布 + 计时环 + 实时比分 + 现场弹幕 + 扫码牌；结算页展示领奖台与全部画作
- **弱网 / 掉线兜底**：画手掉线暂停并保留剩余时间，20 秒不回来自动跳过；房主掉线自动移交；中途可进「旁观席」，下一局自动上场
- **看广告换提示（H5 模拟广告）**：猜词者猜不出来时可**主动**点「看广告解锁提示」；完整看完 5 秒模拟激励视频后，解锁本回合**全房间公开**的「拼音首字母」提示（如「坐井观天」→ `Z J G T`，不直接给答案）；提前跳过不发奖、画手/旁观者不能解锁、每回合仅 1 次；大屏同步显示。广告层在 `web/src/lib/ads.ts`，移植微信小游戏时替换为 `wx.createRewardedVideoAd` 适配器即可，详见 `docs/看广告换提示.md`
- **词库**：1374 个原创词，25 个分类（动物/植物/食物/生活用品/服饰/家居/数码家电/学习用品/乐器/玩具/运动/交通/自然/动作/活动/职业/动漫/人物/成语/故事/网络热梗/地点/地标/游乐/医疗用品），三档难度 + 别名判定
  - 难度选词：简单=仅常见词；普通=简单+进阶；困难=只出烧脑词（成语/故事/热梗/冷门词）；混合=全部随机
  - 题库校验：`npm run check:words`（查重词、别名冲突、分类合法性、各难度池数量）
- **零外网依赖**：字体、二维码、脚本全部本地打包；同 Wi-Fi 下不需要互联网
- **对局落盘（可选）**：每局结束追加一行到 `data/games.jsonl`，给后续运营数据用

---

## 二、快速开始

环境要求：Node.js ≥ 20（开发用 24），npm ≥ 10。

```bash
cd 画猜局
npm install
```

### 1）局域网 / 离线模式（推荐现场用）

```bash
npm run build     # 构建手机端 + 大屏端 H5 到 web/dist
npm start         # 默认 0.0.0.0:3000，终端会打印局域网地址
```

启动后终端会打印类似：

```
🎨 画猜局 server  http://localhost:3000
📱 局域网访问     http://192.168.x.x:3000
```

- 在电脑浏览器打开 `http://localhost:3000` 建房；大厅二维码会自动换成 **局域网 IP**，同一个 Wi-Fi 下的手机扫码即可进房
- 大屏：点大厅里的「打开大屏模式」，或电视/电脑浏览器打开 `http://<电脑IP>:3000/screen`，输入 4 位房间号
- 断网也能玩（首次安装依赖除外；构建完成后整套服务都在本机运行）

> 手机打不开二维码里的地址？检查电脑与手机是否在同一 Wi-Fi、电脑防火墙是否放行 3000 端口；多网卡环境用 `LAN_HOST=192.168.x.x` 指定二维码里使用的 IP。

### 2）开发模式（改代码实时生效）

```bash
npm run dev       # 同时起 server(3001) + vite(5173)
```

打开 `http://localhost:5173`。Vite 已监听 `0.0.0.0`，二维码会自动使用局域网 IP + 5173 端口；接口与 WebSocket 由 Vite 代理到 3001。

### 3）公网部署

```bash
PUBLIC_URL=https://game.example.com PORT=3000 npm start
```

- `PUBLIC_URL` 用于生成二维码/邀请链接（不设置则用当前访问地址）
- 前面挂 Nginx / Caddy 做 HTTPS 即可；Nginx 记得给 `/socket.io/` 加 WebSocket 升级头（见下文）
- 公网 H5 需要域名 ICP 备案（面向中国大陆用户时）；截图里的 `huacaiju.com` 还没注册，部署前先拿下
- 结果日志默认写到 `data/games.jsonl`，可用 `DATA_DIR` 改

### 4）Docker

```bash
docker compose up -d --build
# 打开 http://localhost:3000
```

> 容器内看到的网卡 IP 是容器地址；局域网现场用 Docker 时请设置 `LAN_HOST=<宿主机局域网IP>`（或 Linux 下 `network_mode: host`），公网部署设置 `PUBLIC_URL`。

> **微信云托管 / 域名与备案**：能不能用免费域名、云托管怎么部署、成本多少，见 `docs/微信云托管部署.md`（结论：免费域名不能正式绑云托管；建议 30 元 `.cn` + 现有服务器备案）。

### 5）GitHub Pages 前端 + 自建后端（方案 A）

前端静态页面部署到 GitHub Pages，后端（Node + Socket.IO）留在 Mac mini 通过花生壳 / Cloudflare 隧道对外提供 HTTPS/WSS：

- 前端地址：`https://westsongoogle.github.io/huacaiju/`（仓库 `huacaiju`）
- 后端地址：`VITE_SERVER_URL` 仓库变量（例如 `https://xxxx.goho.co`，必须 HTTPS）
- 页面使用 hash 路由：邀请链接形如 `https://westsongoogle.github.io/huacaiju/#/r/房间号`
- 仓库已内置 `.github/workflows/deploy-pages.yml`：Settings → Pages → Source 选 GitHub Actions，添加 `VITE_SERVER_URL` 变量后推送 `main` 即自动构建发布

完整步骤、验证清单、限制和本地演练命令见 **`docs/GitHub-Pages部署.md`**。

---

## 三、环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `3000` | 服务端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `PUBLIC_URL` | 空 | 对外访问地址（如 `https://game.example.com`），决定二维码/邀请链接的域名 |
| `LAN_HOST` | 自动探测 | 覆盖局域网模式下二维码使用的 IP（多网卡 / Docker 用） |
| `DATA_DIR` | `./data` | 对局结果 JSONL 落盘目录 |
| `VITE_PUBLIC_URL` | 空 | 仅构建期生效，强制指定二维码/邀请链接的域名（只填 `scheme://host[:port]`，不带子路径） |
| `VITE_SERVER_URL` | 空 | 仅构建期生效，前端连接的外部后端地址（如 `https://xxxx.goho.co`）；不设则同源。GitHub Pages 部署必填 |
| `VITE_BASE` | `/` | 仅构建期生效，站点子路径；GitHub Pages 仓库 `huacaiju` 用 `/huacaiju/` |
| `VITE_ROUTER_MODE` | history | 仅构建期生效；`hash` 用于 GitHub Pages（`/#/room/1234`），默认 history |

---

## 四、玩法与计分

1. 房主开一局 → 其他人扫码/输房间号进房（2 人即可开局，最多 16 人）
2. 系统打乱顺序，每人轮流当画手；按设置轮转 1–3 轮
3. 轮到画手：3 个候选词任选 1 个（可换一批 1 次；15 秒不选自动选第一个）
4. 画手用手指作画，**不能写字/数字、不能说话或比口型**；其他人可口头喊，也可在自己手机上打字抢答
5. **第一个猜中**（答案或别名，忽略空格与标点）立刻结束本回合：
   - 猜中者：`100 + 剩余秒数 × 2`
   - 画手：`60 + 剩余秒数 × 1`
   - 超时无人猜中：双方不得分，公开答案
6. 全部回合结束后结算：
   - **画猜之王**：总分第一
   - **读心术大师**：猜中次数最多（平手比平均猜中速度）
   - **神笔马良**：画手得分最高
   - **灵魂画手**：最难被猜中的画手（没被猜中的回合数、平均猜中耗时综合）
7. 房主可以「再来一局」（同设置立刻开新局）或「回到房间」（改设置/等人）；所有人可保存战报图

---

## 五、项目结构

```
画猜局/
├── shared/                 # 前后端共享
│   ├── types.ts            # 协议与状态类型
│   ├── constants.ts        # 时长、颜色、头像、上限等
│   └── words.ts            # 1374 词原创词库（25 个分类、三档难度、别名）
├── server/
│   └── src/
│       ├── index.ts        # Express + Socket.IO + 静态托管 + /api/config
│       ├── roomManager.ts  # 房间/回合状态机、计分、暂停重连、9 种模式、自定义词、投票、表情、落盘、提示
│       └── hint.ts         # 拼音首字母提示生成（pinyin-pro）
├── web/
│   ├── index.html
│   ├── vite.config.ts
│   └── src/
│       ├── views/          # Home（含我的画猜档案）/ Join / Room / Screen
│       ├── components/     # LobbyPanel、PlayPanel、ResultsPanel、DrawingCanvas、ReplayCanvas、QrPanel、RewardAdHost、TimerRing …
│       ├── lib/            # socket、profile（凭证+档案统计）、poster（战报图）、render（笔画回放/镜像）、publicOrigin、ads（激励广告适配层）
│       └── styles/main.css
├── scripts/
│   ├── check-words.ts      # 词库校验（重词/别名冲突/分类/难度池/提示校验）
│   ├── simulate.ts         # 无头对局模拟（3 客户端完整跑一局）
│   ├── simulate-edge.ts    # 掉线暂停/重连/旁观/跳过/回大厅
│   ├── simulate-fixes.ts   # 大屏切房隔离、困难词池、旁观者接任房主等回归
│   ├── simulate-hint.ts    # 看广告解锁提示的服务端回归
│   ├── simulate-features.ts # 分类/自定义词/表情/变体/接力/卧底/投票/红蓝对抗回归
│   ├── ui-check.mjs        # Playwright + 系统 Chrome 真实 UI 走查 + 截图
│   ├── ui-hint-check.mjs   # 模拟广告 → 解锁提示的 UI 走查
│   ├── ui-features-check.mjs # 档案/大厅自定义词/表情/投票/回放/结算的 UI 走查
│   └── ui-modes-check.mjs  # 一笔画/限色/镜像/盲画/接力/卧底/红蓝对抗 UI 走查
├── docs/                   # 既有方案文档 + screenshots 实机截图
├── Dockerfile / docker-compose.yml
└── README.md
```

### 实时协议一览（Socket.IO）

| 方向 | 事件 | 说明 |
|---|---|---|
| C→S | `room:create` / `room:join` / `room:rejoin` / `room:leave` | 建房、加入、重连、离开（均带 ack） |
| C→S | `screen:join` | 大屏端只读订阅 |
| C→S | `room:config` / `game:start` / `game:choose` / `game:reroll` / `game:restart` | 大厅配置、开局、选词、换词、再来一局/回大厅（房主权限） |
| C→S | `draw:op`（start/points/end/undo/clear） | 画手笔画；服务端校验后转发，不传图片 |
| C→S | `guess` | 抢答；ack 返回是否正确与得分 |
| S→C | `room:state` | 按玩家裁剪的状态快照（别人的题面/候选词不可见） |
| S→C | `draw:op` / `feed:new` | 增量笔画、抢答弹幕 |
| S→C | `room:closed` | 房间解散/超时 |

**状态裁剪**：选词阶段只有画手能收到 `choices`；作画阶段只有画手能收到 `word`，其他人只拿到 `{分类, 字数}`；`roundEnd` 才公开。重连时用服务端快照恢复画板。

**画板同步**：归一化坐标（0–1）、约 45ms 批量发送、单笔最多 3000 点、单回合最多 500 笔；重连/新加入用 `strokes` 快照整幅回放。

---

## 六、测试

```bash
# 终端 A：起一个测试端口
PORT=3010 npm start

# 终端 B：
npm run check:words                              # 词库校验（不依赖服务）
SIM_URL=http://localhost:3010 npm run sim        # 3 客户端完整对局（选词→画→猜→结算→重连→再来一局）
SIM_URL=http://localhost:3010 npm run sim:edge   # 画手掉线暂停/重连、旁观者、20s 跳过、回大厅（约 30s）
SIM_URL=http://localhost:3010 npm run sim:fixes  # 大屏切房/困难词池/非法建房/旁观者房主回归
SIM_URL=http://localhost:3010 npm run sim:hint   # 看广告解锁提示（身份/阶段/同步/重置）回归
SIM_URL=http://localhost:3010 npm run sim:features # 分类/自定义词/表情/变体/接力/卧底/投票/红蓝对抗（约 1 分钟）

# 需要本机装有 Google Chrome：
UI_URL=http://localhost:3010 npm run ui:check     # 4 个浏览器页真实走完一局并输出 docs/screenshots/*.png
UI_URL=http://localhost:3010 npm run ui:hint      # 模拟广告 → 拼音首字母提示的 UI 走查（约 15s）
UI_URL=http://localhost:3010 npm run ui:features  # 档案/自定义词/表情/投票/回放/结算的 UI 走查（约 1 分钟）
UI_URL=http://localhost:3010 npm run ui:modes     # 一笔画/限色/镜像/盲画/接力/卧底/红蓝对抗 UI 走查（约 2–4 分钟）

npm run typecheck                                 # 服务端 tsc + 前端 vue-tsc
```

最近一次结果：`check-words.ts` ✅（1374 词 / 25 分类）、`simulate.ts` ✅、`simulate-edge.ts` ✅、`simulate-fixes.ts` ✅、`simulate-hint.ts` ✅、`simulate-features.ts` ✅、`ui-check.mjs` ✅、`ui-hint-check.mjs` ✅、`ui-features-check.mjs` ✅、`ui-modes-check.mjs` ✅（0 浏览器报错）。

---

## 七、自定义

- **加词 / 改词**：编辑 `shared/words.ts`，格式 `w('词', '分类', 难度 1|2|3, '别名1', '别名2')`；分类必须是 `WORD_CATEGORIES` 中已有分类，改完先跑 `npm run check:words` 确认没有重词/别名冲突，再重启服务
- **改时长/颜色/头像/上限**：`shared/constants.ts`（`CHOOSE_MS`、`ROUND_END_MS`、`DRAWER_GRACE_MS`、`COLORS`、`AVATARS`、`MAX_PLAYERS` 等）
- **改品牌色/字体**：`web/src/styles/main.css` 顶部 CSS 变量；显示字体在 `web/src/main.ts` 引入的 `@fontsource/zcool-kuaile`（OFL 协议、本地打包）
- **应用图标**：`web/public/favicon.svg`
- **广告 / 提示**：当前提示固定为「拼音首字母」（`server/src/hint.ts`）；H5 广告是 `web/src/lib/ads.ts` 里的模拟激励广告，接真实小游戏广告时替换 `rewardedAd` 适配器即可（`docs/看广告换提示.md`）
- **新玩法（v2）**：分类/自定义词、表情互动、9 种模式、卧底、接力、投票、回放、个人档案的规则与实现见 `docs/新玩法说明.md`

---

## 八、还没做的（按运营方案排期）

- 微信小游戏 / 抖音小游戏原生适配与资质提审（当前是 H5，可先在微信/抖音内置浏览器直接打开）
- 账号体系、头像昵称审核后台、房间管理后台、对局数据看板
- 每日一画 / 单人 AI 猜画（小红书小工具）、每周主题词包运营位
- 谁是卧底 / 传话画模式（房间引擎可复用）
- 音频音效、BGM、更多皮肤、房主踢人、公开匹配、语音
- 内存态房间在服务重启后不保留；单进程承载，规模化时再接 Redis adapter 与持久化

---

*画猜局 · 今晚开个画猜局 · 详细方案见 `docs/传播运营方案.md`、`docs/品牌命名与查重.md`、`docs/启动费用清单.md`*
