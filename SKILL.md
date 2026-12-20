---
name: h5-local-mirror
description: H5 小游戏本地副本调试工具包。把网页 H5 游戏（含被防盗链/平台壳包着的页面）镜像到本地 127.0.0.1 静态服务，用 CDP 做执行 JS、点击、拖拽、截图、读/写 localStorage 存档的本地调试，可离线使用。用户要求“本地起 H5 游戏副本”“本地调试网页小游戏”“用 CDP 操作 H5 游戏/读存档”时使用。
---

# h5-local-mirror — H5 小游戏本地副本调试

版本 0.2.0。

## 适用场景

- 网页 H5 游戏（Cocos 等引擎）被平台外壳（iframe、登录、广告）包着，想在本地干净环境里调试、自动化、做数值/存档研究
- 无网环境下重放已缓存的游戏副本（整包离线）
- 原站存档藏在日常浏览器 profile 里（没开 CDP），需要抽出来注入本地副本
- 智能体（Agent）需要“看画面 → 点击 → 截图 → 读存档”的闭环工具

## 目录

- `tools/local_proxy.js` — 本地静态副本代理（本地有就返回，没有就回源并落盘）
- `tools/_cdp.js` — CDP 公共库（内部用）
- `tools/cdp_eval.js` — 在页面 / 指定 frame 里执行 JS
- `tools/cdp_input.js` — 发 isTrusted 鼠标点击 / 拖拽
- `tools/cdp_shot.js` — 截图 PNG
- `tools/cdp_reload.js` — 重载页面
- `tools/save_io.js` — localStorage 存档 dump / inject
- `probes/*.js` — 用 `cdp_eval.js --file` 注入的小探针（frames / layer / clear_save）
- `scripts/sanitize_check.js` — 推仓库前脱敏扫描
- `scripts/extract_ls_leveldb.py` — 从浏览器 `Local Storage/leveldb` 离线抽 localStorage（按 origin 列 / 导出）
- `scripts/prefetch_cocos.py` — 按 Cocos Creator 2.x bundle config 全量预取 import / native 资源
- `docs/SOP.md` — 完整流程与已知坑

## 前置

- Node.js ≥ 22（内置 WebSocket，无需 npm install）
- Chrome / Edge（支持 `--remote-debugging-port`）
- Python ≥ 3.8（只跑 `tools/` 不需要；`scripts/*.py` 用到，无第三方依赖）
- 默认 CDP 端口 9222，可用环境变量 `H5LM_CDP_PORT` 改；单条指令超时默认 20s，可用 `H5LM_CDP_TIMEOUT_MS` 改

## 步骤

### 1. 起本地副本服务

```powershell
node tools/local_proxy.js --port=8099 --remote=https://<cdn-base>/<path>/ --referer=https://<page-url>/ --mirror=./mirror --entry=gameIndex.html
```

- `--entry` 填**游戏本体入口**（常见 `gameIndex.html`），不要填平台外壳 `index.html`。
- 自检：`Invoke-RestMethod http://127.0.0.1:8099/__stat` 应返回 `{port, mirror, files, bytes, hit, miss, fail}`。

### 2. 起带 CDP 的浏览器并打开本地入口

```powershell
msedge --remote-debugging-port=9222 --user-data-dir=<profile-dir> http://127.0.0.1:8099/gameIndex.html
```

### 3. 通道自检三行

```powershell
node tools/cdp_eval.js --page=127.0.0.1:8099 --file probes/frames_check.js
node tools/cdp_eval.js --page=127.0.0.1:8099 --file probes/layer_check.js
node tools/save_io.js --page=127.0.0.1:8099 --dump=./save_dump.txt
```

期望：frames 两次取值在涨；点击点第一层是 CANVAS；dump 返回 chars / sha256。
三条全过才算通道可用（`docs/SOP.md` §3 有完整判据）。

### 4. 日常操作

- 执行 JS：`node tools/cdp_eval.js --page=127.0.0.1:8099 --file <脚本>.js`
- 点击 / 拖拽：`node tools/cdp_input.js --click=246,837 --page=127.0.0.1:8099`；`node tools/cdp_input.js --drag=188,600,300,400 --page=127.0.0.1:8099`
- 截图：`node tools/cdp_shot.js shot.png --page=127.0.0.1:8099`
- 重载：`node tools/cdp_reload.js --page=127.0.0.1:8099`
- 存档：`--dump=<文件>` / `--inject=<文件>`；**键名因游戏而异**，先用 `node tools/cdp_eval.js --page=127.0.0.1:8099 "Object.keys(localStorage)"` 查，再 `--key=<键名>`
- 清档：`node tools/cdp_eval.js --page=127.0.0.1:8099 --file probes/clear_save.js`

### 5. 可选：抽原站存档 / 全量预取 / 离线

- 原站存档（日常浏览器 profile，没开 CDP）：
  - `python scripts/extract_ls_leveldb.py --dir "<profile>/Local Storage/leveldb" --list`
  - `python scripts/extract_ls_leveldb.py --dir "<profile>/Local Storage/leveldb" --origin https://<origin> --keys k1,k2 --out ./save_from_profile`
  - 原站存档的 origin 常是游戏 iframe 自己的源（子域），不是平台主站；导出文件可直接 `save_io.js --inject=`。
- 全量预取（Cocos 2.x）：`python scripts/prefetch_cocos.py --mirror ./mirror --base http://127.0.0.1:8099/`（`--dry-run` 先看数量）
- 离线：`node tools/local_proxy.js --no-fetch --port=8099 --mirror=./mirror --entry=gameIndex.html`；测试浏览器断网参数见 `docs/SOP.md` §9。

## 硬规则（踩过坑）

- 参数一律 `--key=value` 等号形式；空格分隔会静默 no-op。
- 入口选游戏本体 `gameIndex.html`，不是平台外壳 `index.html`。
- 坐标必须算、不许目测；换算公式见 `docs/SOP.md` §4。
- localStorage 按 origin 隔离：换端口 = 换一份存档；键名也因游戏而异。
- 平台层（登录 / 广告 / 健康系统 / 分享 / 跨域壳脚本）在本地副本里**不存在**，离线必然不可用，属预期；别拿本地副本判平台层问题。页面里写死的跨域壳脚本 local_proxy 不代理、不改写。
- 想离线：先在线走一遍 +（可选）全量预取，再 `--no-fetch`；缺的资源 404 并写 `proxy_miss.log`。
- 游戏资源只缓存在你本机 `mirror/`（已 gitignore）；不要把 `mirror/` 提交或转发出去。
- 推仓库前跑 `node scripts/sanitize_check.js`，必须 PASS。