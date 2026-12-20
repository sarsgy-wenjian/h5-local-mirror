# h5-local-mirror SOP — 本地副本通道完整流程

适用：网页 H5 小游戏的本地副本调试（Cocos 引擎经验为主，其他引擎思路通用）。

## 0 前置

- Node.js ≥ 22（内置 WebSocket / fetch，无需 npm install）
- Chrome / Edge
- 默认 CDP 端口 9222；可用环境变量 `H5LM_CDP_PORT` 改成别的端口

## 1 起本地副本服务

```powershell
node tools/local_proxy.js --port=8099 --remote=https://<cdn-base>/<path>/ --referer=https://<page-url>/ --mirror=./mirror --entry=gameIndex.html
```

- 代理逻辑：**本地有就返回，没有就带 Referer 回源、落盘、再返回**。不必预先知道资源清单，玩到哪补到哪。
- 回源失败写 `tools/proxy_miss.log`（无伤大雅，例如 favicon）。
- 统计：`Invoke-RestMethod http://127.0.0.1:8099/__stat` → `{port, mirror, files, bytes, hit, miss, fail}`。
- 源站有 Referer 白名单时（直开 URL 得到错误页、带 Referer 就正常），`--referer` 必须填对。
- 离线：加 `--no-fetch`，只读本地镜像。已缓存多少就能跑多远。

## 2 起带 CDP 的浏览器

```powershell
msedge --remote-debugging-port=9222 --user-data-dir=<profile-dir> http://127.0.0.1:8099/gameIndex.html
```

独立 `--user-data-dir`（profile）好处：不动日常浏览器；localStorage 分源存放；随时可扔。
确认端口活着：`(Invoke-RestMethod http://127.0.0.1:9222/json/version).Browser`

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

- 注入后游戏一旦开打就会改写存档——别拿“注入成功”当“档没变”。
- 只 `removeItem` 目标键，别 `localStorage.clear()`（会把同源登录态等一起清掉）。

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

## 7 已知坑速查

| 现象 | 真因 | 处置 |
|---|---|---|
| `cc is not defined` | 取了错误的执行上下文 | 用 `--list` 看 frame，`--frame=` 指定（默认已优先 gameIndex.html） |
| 点击无效、无报错 | 参数写成空格分隔 | 改 `--key=value` 等号形式 |
| 点击落到别的东西上 | 页面被 DOM 层盖住 | 先跑 `layer_check.js` 看 `elementsFromPoint` |
| `frames` 恒为 0 | 页面在后台 / 被遮罩不可见 → 浏览器停 rAF | 窗口前置（不要最小化）；本地副本无遮罩 |
| 存档读不到或全是旧的 | localStorage 按 origin 隔离 | 换端口/换 profile 就是换存档；先 `--dump` 核对 |
| 回源 404 一堆 | 没有带 Referer，或源站有白名单 | 确认 `--referer` 与原站一致 |
| `h5api` 之类的壳 API 在本地源抛 `RangeError` | 壳层脚本在非原站域自递归 | 属壳层行为，不是游戏缺陷；调用点自行 catch |
| 平台层（登录/广告/健康系统/分享）行为异常 | 本地副本里根本没有平台层 | 回原站验证，别在本地副本上下结论 |

## 8 离线使用

1. 在线把要用的路径都走一遍（资源会落 `mirror/`）。
2. 断网后：`node tools/local_proxy.js --no-fetch --port=8099 --mirror=./mirror --entry=gameIndex.html`
3. 缺什么看 `tools/proxy_miss.log`（每次 404 都会记一条）。
4. `mirror/` 整个目录可拷贝到别的机器复用（注意仅限自用，别分发）。

## 9 推仓库前

```powershell
node scripts/sanitize_check.js
```

必须 `PASS`（没扫到本机路径 / 用户名的 / 具体游戏相关信息）。