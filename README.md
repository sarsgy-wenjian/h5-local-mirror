# h5-local-mirror

把网页 H5 小游戏镜像到本地 `127.0.0.1`，用 CDP 做本地调试（执行 JS / 点击 / 拖拽 / 截图 / 存档读写）的工具包 + 智能体技能包。

## 它解决什么问题

- 网页 H5 游戏常被平台外壳包着（iframe、登录、广告遮罩）：真鼠标点不到 canvas，iframe 里动画帧被冻结。本地副本通道把**游戏本体**镜像到本地静态服务——无遮罩、真帧率、点击直达 canvas。
- 源站有防盗链（Referer 白名单）也不怕：回源时带上 `--referer` 即可，本地有就返回，没有就回源、落盘、再返回。
- 首次联网访问后会逐步缓存到本机 `mirror/`，之后可加 `--no-fetch` **离线**重放。

## 仓库不含游戏资源

本仓库**只有工具与文档**，不含任何游戏美术 / 代码 / 存档。游戏文件只在你本机 `mirror/` 目录里（已在 `.gitignore` 里排除）。请只用于你有权调试的游戏，不要把抓取到的游戏资源再分发。

## 结构

```
h5-local-mirror/
├─ SKILL.md                  智能体技能说明（给 LLM Agent 看）
├─ README.md
├─ LICENSE
├─ docs/SOP.md               完整流程 + 已知坑 + 坐标换算
├─ tools/
│  ├─ local_proxy.js         本地静态副本代理（参数化）
│  ├─ _cdp.js                CDP 公共库
│  ├─ cdp_eval.js            页面内执行 JS（支持 iframe 上下文）
│  ├─ cdp_input.js           真鼠标 click / drag（isTrusted）
│  ├─ cdp_shot.js            截图 PNG
│  ├─ cdp_reload.js          重载页面
│  └─ save_io.js             localStorage 存档 dump / inject
├─ probes/
│  ├─ frames_check.js        帧率/场景探针
│  ├─ layer_check.js         点击层归属探针
│  └─ clear_save.js          清档探针
└─ scripts/
   └─ sanitize_check.js      推仓库前脱敏扫描
```

## 快速开始

环境：Node.js ≥ 22（自带 WebSocket，无需 npm install）；Chrome / Edge。

```powershell
# 1) 起本地副本服务（--remote 填资源基址，--referer 填来源页地址）
node tools/local_proxy.js --port=8099 --remote=https://<cdn-base>/<path>/ --referer=https://<page-url>/ --mirror=./mirror --entry=gameIndex.html

# 2) 另开一个带 CDP 调试端口的浏览器，打开本地入口
msedge --remote-debugging-port=9222 --user-data-dir=<profile-dir> http://127.0.0.1:8099/gameIndex.html

# 3) 通道自检三行
node tools/cdp_eval.js --page=127.0.0.1:8099 --file probes/frames_check.js
node tools/cdp_eval.js --page=127.0.0.1:8099 --file probes/layer_check.js
node tools/save_io.js --page=127.0.0.1:8099 --dump=./save_dump.txt
```

## 常用命令

| 目的 | 命令 |
|---|---|
| 看缓存统计 | `Invoke-RestMethod http://127.0.0.1:8099/__stat` |
| 执行页面内 JS | `node tools/cdp_eval.js --page=127.0.0.1:8099 --file <脚本>.js` |
| 列出 page / frame / 上下文 | `node tools/cdp_eval.js --list --page=127.0.0.1:8099` |
| 点击 | `node tools/cdp_input.js --click=246,837 --page=127.0.0.1:8099` |
| 拖拽 | `node tools/cdp_input.js --drag=188,600,300,400 --steps=12 --hold=300 --page=127.0.0.1:8099` |
| 截图 | `node tools/cdp_shot.js shot.png --page=127.0.0.1:8099` |
| 重载 | `node tools/cdp_reload.js --page=127.0.0.1:8099` |
| 存档导出 | `node tools/save_io.js --page=127.0.0.1:8099 --dump=save.txt` |
| 存档注入 | `node tools/save_io.js --page=127.0.0.1:8099 --inject=save.txt`（注入后 reload） |
| 离线起服务 | `node tools/local_proxy.js --no-fetch --port=8099 --mirror=./mirror --entry=gameIndex.html` |
| 推前脱敏扫描 | `node scripts/sanitize_check.js` |

## local_proxy.js 参数

| 参数 | 默认 | 说明 |
|---|---|---|
| `--port` | 8099 | 只监听 127.0.0.1 |
| `--mirror` | `<包目录>/mirror` | 本地镜像目录 |
| `--remote` | — | 回源基址，必须以 `/` 结尾（`--no-fetch` 时可不填） |
| `--referer` | — | 回源 Referer（源站有白名单时必填） |
| `--entry` | `index.html` | 访问 `/` 或目录时返回的入口文件 |
| `--no-fetch` | 关 | 纯离线：只读本地镜像，缺失直接 404 |
| `--ua` | Chrome UA | 回源 User-Agent |

端点：`GET /__stat` → `{port, mirror, files, bytes, hit, miss, fail}`。

## 使用边界

- 仅供学习、调试、研究；仅用于你有权调试的游戏。
- 本仓库不附带、也不建议分发任何游戏资源；`mirror/` 不入库。
- 本地副本里没有平台层（登录、广告、健康系统、分享），平台层问题请回原站验证。

## 许可

MIT，见 [LICENSE](./LICENSE)。