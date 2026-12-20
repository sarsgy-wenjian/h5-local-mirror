# h5-local-mirror SOP — 本地副本通道完整流程

适用：网页 H5 小游戏的本地副本调试（Cocos 引擎经验为主，其他引擎思路通用）。

## 0 前置

- Node.js ≥ 22（内置 WebSocket / fetch，无需 npm install）
- Chrome / Edge
- Python ≥ 3.8（只有 `scripts/*.py` 用到；无第三方依赖，snappy 解压有内置纯 Python 回退）
- 默认 CDP 端口 9222；可用环境变量 `H5LM_CDP_PORT` 改成别的端口；单条 CDP 指令超时默认 20s，可用 `H5LM_CDP_TIMEOUT_MS` 调

## 1 起本地副本服务

```powershell
node tools/local_proxy.js --port=8099 --remote=https://<cdn-base>/<path>/ --referer=https://<page-url>/ --mirror=./mirror --entry=gameIndex.html
```

- 代理逻辑：**本地有就返回，没有就带 Referer 回源、落盘、再返回**。不必预先知道资源清单，玩到哪补到哪。
- 回源失败写 `tools/proxy_miss.log`（无伤大雅，例如 favicon）。
- 统计：`Invoke-RestMethod http://127.0.0.1:8099/__stat` → `{port, mirror, files, bytes, hit, miss, fail}`。
- 源站有 Referer 白名单时（直开 URL 得到错误页、带 Referer 就正常），`--referer` 必须填对。
- 离线：加 `--no-fetch`，只读本地镜像。已缓存多少就能跑多远。

### 1.1 入口选游戏本体，不选外壳

平台页常是「外壳套外壳」：外层页面是平台壳（平台按钮、公告、统计脚本），再 iframe 进壳页，壳页再 load 游戏本体。判断与做法：

- 打开入口看标题：出现 `Cocos Creator | <项目名>` 这类引擎标题、`typeof cc === 'object'` 的才是游戏本体；外壳页通常是平台 DOM 覆盖层（登录/广告/按钮），没有 canvas 或 canvas 被压住。
- 常见本体入口就叫 `gameIndex.html`（与外壳 `index.html` 同目录或子目录）。
- `--entry=gameIndex.html`，浏览器直接开 `http://127.0.0.1:8099/gameIndex.html`。
- 本体的资源引用全是相对路径（`assets/...`）；入口填错时 `__stat` 的 miss 多、页面全是平台 DOM。

### 1.2 跨域壳层脚本不归代理管

游戏本体 HTML 里可能以**绝对地址**挂着外部域名的壳脚本（平台 SDK 接口、统计、跨域 CDN 上的 `api.js` 之类）：

- local_proxy 只镜像同源相对路径，不代理、不改写这些绝对 URL。
- 在线时它们会真去外网加载（可能因源域不符、`document.domain` 赋值等报错）；离线时直接加载失败。
- 若游戏代码先做存在性判断（如 `window.hasOwnProperty('h5api')`）再走内置分支，就不受影响；**强依赖壳 API 的游戏，本地副本代替不了平台层**——这是预期边界，不是代理 bug。按「平台层不可用」记录即可。

## 2 起带 CDP 的浏览器

```powershell
msedge --remote-debugging-port=9222 --user-data-dir=<profile-dir> http://127.0.0.1:8099/gameIndex.html
```

独立 `--user-data-dir`（profile）好处：不动日常浏览器；localStorage 分源存放；随时可扔。
确认端口活着：`(Invoke-RestMethod http://127.0.0.1:9222/json/version).Browser`

> 日常浏览器 profile 默认没开 CDP，那里的原站存档用 §5.1 离线抽；不要拿它当本地副本 profile（会互相锁文件）。

## 3 通道自检三行（每次开测前）

```powershell
node tools/cdp_eval.js --page=127.0.0.1:8099 --file probes/frames_check.js
node tools/cdp_eval.js --page=127.0.0.1:8099 --file probes/layer_check.js
node tools/save_io.js --page=127.0.0.1:8099 --dump=./save_dump.txt
```

判据：

| 判据 | 期望 |
|---|---|
| `frames` | 两次调用在持续增长（不是 0） |
| `elementFromPoint(点击点)` 第一层 | `CANVAS#GameCanvas` |
| `save_io --dump` | 能取到值，给出 chars / sha256 |

补充：`hasCC=true`、`document.visibilityState='visible'`、`paused=false`。

## 4 输入与坐标换算（Cocos）

点击坐标必须算，不许目测：

```
cssX = worldX * scaleX + viewportRect.x
cssY = (winSize.height - worldY) * scaleY + viewportRect.y
```

- 从节点 `getWorldPosition()` 拿 worldX / worldY
- `cc.view.getScaleX()` / `getViewportRect()` / `getVisibleSize()` 拿换算参数
- 算完用 `document.elementFromPoint(cssX, cssY)` 复核第一层是不是 CANVAS

### 4.1 输入命令

```powershell
node tools/cdp_input.js --click=246,837 --page=127.0.0.1:8099
node tools/cdp_input.js --drag=188,600,300,400 --steps=12 --hold=300 --page=127.0.0.1:8099
```

- 参数必须是 `--key=value` 等号形式；写成空格分隔会**静默 no-op**（不报错、不点击）。
- CDP Input 域发的是 `isTrusted=true` 的事件，与真人点击同一管线。

## 5 存档

- 存档在浏览器 `localStorage`，**按 origin 隔离**：`127.0.0.1:8099` 换端口或换 profile 就是另一份存档。
- **键名因游戏而异**：`save_io.js` 默认键 `GameSave` 只是示例。不对就先查：
  `node tools/cdp_eval.js --page=127.0.0.1:8099 "Object.keys(localStorage)"`
- 导出 / 注入：

```powershell
node tools/save_io.js --page=127.0.0.1:8099 --dump=out.txt            # 默认键 GameSave
node tools/save_io.js --page=127.0.0.1:8099 --inject=in.txt           # 注入后自己 reload
node tools/save_io.js --page=127.0.0.1:8099 --dump=out.txt --key=别的键
```

- 清档（先抽现状再销毁）：

```powershell
node tools/save_io.js --page=127.0.0.1:8099 --dump=before_clear.txt
node tools/cdp_eval.js --page=127.0.0.1:8099 --file probes/clear_save.js
node tools/cdp_reload.js --page=127.0.0.1:8099
```

- 注入后游戏一旦开打就会改写存档——别拿“注入成功”当“档没变”。核对：注入后 dump 一遍比 sha256，reload 后再 dump 一遍再比。
- 只 `removeItem` 目标键，别 `localStorage.clear()`（会把同源登录态等一起清掉）。

### 5.1 从日常浏览器 profile 抽原站存档（没开 CDP 也能抽）

```powershell
# 看有哪些 origin / 各有多少键
python scripts/extract_ls_leveldb.py --dir "<profile>/Local Storage/leveldb" --list
# 看某个 origin 下每个键的名字 / 长度 / sha256 摘要
python scripts/extract_ls_leveldb.py --dir "<profile>/Local Storage/leveldb" --list --origin https://<origin>
# 导出（--keys 省略 = 该 origin 全部键）
python scripts/extract_ls_leveldb.py --dir "<profile>/Local Storage/leveldb" --origin https://<origin> --keys k1,k2 --out ./save_from_profile
```

- `<profile>` 例：`%LOCALAPPDATA%\Microsoft\Edge\User Data\Default` 或 `%LOCALAPPDATA%\Google\Chrome\User Data\Default`，里面是 `Local Storage\leveldb`。
- **origin 别猜**：原站存档常常挂在游戏 iframe 自己的源（子域）下，不是平台主站。先 `--list` 按 chars 从大到小看，找以游戏代号命名的键（如 `<代号>_UserInfo`）。
- 浏览器占着文件读不了：把 `Local Storage\leveldb` 整个复制一份，`--dir` 指向副本（共享读复制即可）。
- 导出 UTF-8 原文 `.txt` + `_extract_meta.json`（chars / bytes / sha256 / 来源文件 / seq），可直接 `save_io.js --inject=<file> --key=<键名>`。
- 读 `.ldb`（SSTable）与 `.log`（写前日志）；同键多条取 seq 最大，删除墓碑视为已删；Chromium 的 Latin-1 / UTF-16 掩码自动解码；snappy 解压优先 `python-snappy`，没装走内置纯 Python 实现。

## 6 截图 / 重载 / 页面内执行

```powershell
node tools/cdp_shot.js shot.png --page=127.0.0.1:8099
node tools/cdp_reload.js --page=127.0.0.1:8099
node tools/cdp_eval.js --page=127.0.0.1:8099 --file my_probe.js
node tools/cdp_eval.js --page=127.0.0.1:8099 "typeof window.cc"
node tools/cdp_eval.js --list --page=127.0.0.1:8099
```

- `--file` 脚本必须是**页面内 IIFE**（`(function(){ ... })()`），可直接用页面全局与 `localStorage`。
- 不要 `node my_probe.js` 直接跑页面内脚本（会报 `localStorage is not defined`）。
- `--frame=<url 子串>` 可强制指定 iframe 上下文；默认优先含 `gameIndex.html` 的 frame，否则顶层。

## 7 全量预取（可选，Cocos Creator 2.x）

```powershell
python scripts/prefetch_cocos.py --mirror ./mirror --base http://127.0.0.1:8099/ --dry-run   # 先看枚举数（enumerated / already_have / todo）
python scripts/prefetch_cocos.py --mirror ./mirror --base http://127.0.0.1:8099/             # 通过在线代理回源落盘
```

- 「玩到哪补到哪」只覆盖实际走过的路径；要完整离线、或把 `mirror/` 拷给别人复用，就跑全量预取。
- 枚举规则：读 `mirror/assets/<bundle>/config.*.json`；`versions.import` → `import/<前2位>/<文件名>.<ver>.json`；`versions.native` → `native/<前2位>/<uuid>.<ver>.<ext>`；压缩 UUID（22 字符 base64）解成 32 hex；native 扩展名按资源类型依次试候选。对已缓存文件做过 100% 命中校验。
- 失败的写 `--fail-out`（默认 `./prefetch_fail.txt`）：多数是 config 里残留、源站本来就 404 的死引用（直连源站也是 404），不影响其它资源。
- 实测参考：某 Cocos 2.x 解谜游戏，只玩到第一章落盘 27.9MB；全量预取后 5850 文件 / 344.7MiB（十进制 361.4MB，与页面自述的资源总量对上），其中 63 条死引用 404。

## 8 已知坑速查

| 现象 | 真因 | 处置 |
|---|---|---|
| `cc is not defined` | 取了错误的执行上下文 | 用 `--list` 看 frame，`--frame=` 指定（默认已优先 gameIndex.html） |
| 点击无效、无报错 | 参数写成空格分隔 | 改 `--key=value` 等号形式 |
| 点击落到别的东西上 | 页面被 DOM 层盖住 | 先跑 `layer_check.js` 看 `elementsFromPoint` |
| `frames` 恒为 0 | 页面在后台 / 被遮罩不可见 → 浏览器停 rAF | 窗口前置（不要最小化）；本地副本无遮罩 |
| 打开入口全是平台 DOM / 平台按钮 | `--entry` 填成了平台外壳 `index.html` | 改指游戏本体入口（常见 `gameIndex.html`），见 §1.1 |
| 存档读不到或全是旧的 | localStorage 按 origin 隔离 | 换端口/换 profile 就是换存档；先 `--dump` 核对 |
| 存档 dump 为空 | 键名不是默认的 `GameSave` | `Object.keys(localStorage)` 查真实键名，`--key=` 指定 |
| 回源 404 一堆 | 没有带 Referer，或源站有白名单 | 确认 `--referer` 与原站一致 |
| `h5api` 之类的壳 API 在本地源抛 `RangeError` | 壳层脚本在非原站域自递归 | 属壳层行为，不是游戏缺陷；调用点自行 catch |
| 离线后报错找不到壳 API（如 `h5api`） | 跨域壳脚本加载失败，且游戏没做存在性判断 | 平台层依赖，本地副本补不了（§1.2） |
| 平台层（登录/广告/健康系统/分享）行为异常 | 本地副本里根本没有平台层 | 回原站验证，别在本地副本上下结论（离线不可用属预期） |

## 9 离线使用（含断网复现）

1. 在线把要用的路径走一遍（资源落 `mirror/`）；要完整离线先跑 §7 全量预取。
2. 停掉在线代理，换 `--no-fetch` 起同一份镜像：
   `node tools/local_proxy.js --no-fetch --port=8099 --mirror=./mirror --entry=gameIndex.html`
3. 给测试浏览器单独断网（死代理 + 屏蔽外网 DNS，只放行 127.0.0.1；**不需要管理员权限，不影响本机其它浏览器和整机联网**）：

```powershell
msedge --remote-debugging-port=9222 --user-data-dir=<profile-dir> --proxy-server=http://127.0.0.1:9 --proxy-bypass-list="127.0.0.1;localhost" --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1" http://127.0.0.1:8099/gameIndex.html
```

4. 验证断网生效（在测试页里用 `cdp_eval.js` 执行）：
   - `fetch('https://<任意外站>').then(r=>'OK '+r.status).catch(e=>'FAIL')` → `FAIL`
   - `fetch('http://127.0.0.1:8099/__stat').then(r=>r.status)` → `200`
5. 判读：`/__stat` 的 `miss` / `fail` 不再涨 = 离线用到的资源都在镜像里；缺什么看 `tools/proxy_miss.log`。
6. 平台层（登录、广告、健康系统、分享、壳 API）离线不可用属预期——它们要么需要联网、要么要平台权限。实测反馈也正是这一条：除广告等联网功能外全部可玩。
7. `mirror/` 整个目录可拷贝到别的机器复用（注意仅限自用，别分发）。

## 10 推仓库前

```powershell
node scripts/sanitize_check.js
```

必须 `PASS`（没扫到本机路径 / 用户名 / 具体游戏相关信息）。