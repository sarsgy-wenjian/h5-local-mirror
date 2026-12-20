# h5-local-mirror

把网页 H5 小游戏镜像到本地 `127.0.0.1`，用 CDP 做本地调试（执行 JS / 点击 / 拖拽 / 截图 / 存档读写）的工具包 + 智能体技能包。当前版本 **0.2.0**（见 [CHANGELOG.md](./CHANGELOG.md)）。

## 它解决什么问题

- 网页 H5 游戏常被平台外壳包着（iframe、登录、广告遮罩）：真鼠标点不到 canvas，iframe 里动画帧被冻结。本地副本通道把**游戏本体**镜像到本地静态服务——无遮罩、真帧率、点击直达 canvas。
- 源站有防盗链（Referer 白名单）也不怕：回源时带上 `--referer` 即可，本地有就返回，没有就回源、落盘、再返回。
- 首次联网访问后会逐步缓存到本机 `mirror/`，之后可加 `--no-fetch` **离线**重放；想一次补全，用 `scripts/prefetch_cocos.py` 按引擎配置全量预取。
- 原站存档在没开 CDP 的日常浏览器 profile 里？用 `scripts/extract_ls_leveldb.py` 从 `Local Storage/leveldb` 解出来，再注入本地副本（`save_io.js`）。

## 仓库不含游戏资源

本仓库**只有工具与文档**，不含任何游戏美术 / 代码 / 存档。游戏文件只在你本机 `mirror/` 目录里（已在 `.gitignore` 里排除）。请只用于你有权调试的游戏，不要把抓取到的游戏资源再分发。

## 结构

```
h5-local-mirror/
├─ SKILL.md                  智能体技能说明（给 LLM Agent 看）
├─ README.md
├─ CHANGELOG.md
├─ LICENSE
├─ docs/SOP.md               完整流程 + 已知坑 + 坐标换算 + 离线复现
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
   ├─ sanitize_check.js      推仓库前脱敏扫描
   ├─ extract_ls_leveldb.py  从浏览器 Local Storage/leveldb 离线抽 localStorage（零第三方依赖）
   └─ prefetch_cocos.py      按 Cocos Creator 2.x bundle config 全量预取 import/native
```

## 快速开始

环境：Node.js ≥ 22（自带 WebSocket，无需 npm install）；Chrome / Edge。`scripts/*.py` 需要 Python ≥ 3.8，无第三方依赖。

```powershell
# 1) 起本地副本服务（--remote 填资源基址，--referer 填来源页地址，--entry 填游戏本体入口）
node tools/local_proxy.js --port=8099 --remote=https://<cdn-base>/<path>/ --referer=https://<page-url>/ --mirror=./mirror --entry=gameIndex.html

# 2) 另开一个带 CDP 调试端口的浏览器，打开本地入口
msedge --remote-debugging-port=9222 --user-data-dir=<profile-dir> http://127.0.0.1:8099/gameIndex.html

# 3) 通道自检三行
node tools/cdp_eval.js --page=127.0.0.1:8099 --file probes/frames_check.js
node tools/cdp_eval.js --page=127.0.0.1:8099 --file probes/layer_check.js
node tools/save_io.js --page=127.0.0.1:8099 --dump=./save_dump.txt
```

> **入口选游戏本体，不要选平台外壳。** 平台页的 iframe 里常有一层外壳 `index.html`，真正入口往往是同目录的 `gameIndex.html`（打开后标题带引擎名，`typeof cc === 'object'`）。详见 `docs/SOP.md` §1.1。

## 常用命令

| 目的 | 命令 |
|---|---|
| 看缓存统计 | `Invoke-RestMethod http://127.0.0.1:8099/__stat` |
| 执行页面内 JS | `node tools/cdp_eval.js --page=127.0.0.1:8099 --file <脚本>.js` |
| 列出 page / frame / 上下文 | `node tools/cdp_eval.js --list --page=127.0.0.1:8099` |
| 查 localStorage 里有哪些键 | `node tools/cdp_eval.js --page=127.0.0.1:8099 "Object.keys(localStorage)"` |
| 点击 | `node tools/cdp_input.js --click=246,837 --page=127.0.0.1:8099` |
| 拖拽 | `node tools/cdp_input.js --drag=188,600,300,400 --steps=12 --hold=300 --page=127.0.0.1:8099` |
| 截图 | `node tools/cdp_shot.js shot.png --page=127.0.0.1:8099` |
| 重载 | `node tools/cdp_reload.js --page=127.0.0.1:8099` |
| 存档导出 | `node tools/save_io.js --page=127.0.0.1:8099 --dump=save.txt --key=<键名>` |
| 存档注入 | `node tools/save_io.js --page=127.0.0.1:8099 --inject=save.txt --key=<键名>`（注入后 reload） |
| 从浏览器 profile 抽原站存档 | `python scripts/extract_ls_leveldb.py --dir "<profile>/Local Storage/leveldb" --list` |
| 全量预取（Cocos 2.x） | `python scripts/prefetch_cocos.py --mirror ./mirror --base http://127.0.0.1:8099/` |
| 离线起服务 | `node tools/local_proxy.js --no-fetch --port=8099 --mirror=./mirror --entry=gameIndex.html` |
| 推前脱敏扫描 | `node scripts/sanitize_check.js` |

## local_proxy.js 参数

| 参数 | 默认 | 说明 |
|---|---|---|
| `--port` | 8099 | 只监听 127.0.0.1 |
| `--mirror` | `<包目录>/mirror` | 本地镜像目录 |
| `--remote` | — | 回源基址，必须以 `/` 结尾（`--no-fetch` 时可不填） |
| `--referer` | — | 回源 Referer（源站有白名单时必填） |
| `--entry` | `index.html` | 访问 `/` 或目录时返回的入口文件（填游戏本体入口） |
| `--no-fetch` | 关 | 纯离线：只读本地镜像，缺失直接 404 |
| `--ua` | Chrome UA | 回源 User-Agent |

端点：`GET /__stat` → `{port, mirror, files, bytes, hit, miss, fail}`。

## 存档怎么搬

- 本地副本的存档在 `127.0.0.1:8099` 这个源下；**换端口或换 profile 就是另一份存档**。先 `--dump` 确认当前档，再谈注入。
- 键名因游戏而异：`save_io.js` 默认 `--key=GameSave` 只是示例，不对就先用 `Object.keys(localStorage)` 查（上表有命令），再用 `--key=` 指定。
- 原站存档（没开 CDP 的日常浏览器里）：先 `--list` 看 origin 与键名，再按需导出：

```powershell
python scripts/extract_ls_leveldb.py --dir "<profile>/Local Storage/leveldb" --list
python scripts/extract_ls_leveldb.py --dir "<profile>/Local Storage/leveldb" --list --origin https://<origin>
python scripts/extract_ls_leveldb.py --dir "<profile>/Local Storage/leveldb" --origin https://<origin> --keys k1,k2 --out ./save_from_profile
```

  要点：原站存档的 origin 常常是游戏 iframe 自己的源（子域），不是平台主站；profile 被浏览器占着读不了时，把 `Local Storage\leveldb` 整个复制一份再指 `--dir`。导出的是 UTF-8 原文 `.txt` + `_extract_meta.json`，可直接给 `save_io.js --inject=`。

## 离线

1. 在线把游戏走一遍（资源缓存到 `mirror/`）；要完整离线就再跑 `python scripts/prefetch_cocos.py --mirror ./mirror`（`--dry-run` 可先看总数）。“玩到哪补到哪”只覆盖实际访问过的路径，后面章节的资源不会自己出现。
2. 停掉在线代理，换 `--no-fetch` 起同一份 `mirror/`；给测试浏览器加死代理 + 屏蔽外网 DNS（只放行 127.0.0.1；不用管理员权限，不影响本机其它浏览器）：

```powershell
msedge --remote-debugging-port=9222 --user-data-dir=<profile-dir> --proxy-server=http://127.0.0.1:9 --proxy-bypass-list="127.0.0.1;localhost" --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1" http://127.0.0.1:8099/gameIndex.html
```

3. 判读：`/__stat` 的 `miss` / `fail` 不再涨 = 离线用到的资源都在镜像里；缺什么看 `tools/proxy_miss.log`。

## 使用边界

- 仅供学习、调试、研究；仅用于你有权调试的游戏。
- 本仓库不附带、也不建议分发任何游戏资源；`mirror/` 不入库。
- 本地副本里没有平台层（登录、广告、健康系统、分享、壳 API）：这些功能要么需要联网、要么需要平台权限，离线必然不可用——属预期，不是工具缺陷；平台层问题请回原站验证。

## 许可

MIT，见 [LICENSE](./LICENSE)。