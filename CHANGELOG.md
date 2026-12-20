# 更新记录

## 0.2.0 — 2026-12-20

- **修复**：`tools/_cdp.js` 每次 `send()` 的超时计时器在响应返回后没有 `clearTimeout`，导致每个 CLI 工具干完活还要空等约 20 秒进程才退出（批量调用被拖慢 10 倍以上）。现在响应、报错、连接断开都会立刻清掉计时器，并把在途请求立即拒掉；`cdp_input.js` 去掉重复的 CDP 类，统一走 `_cdp.js`。实测单次调用回到 0.3～1.5 秒（其中 1.2 秒是 `cdp_eval`/`save_io` 等执行上下文的固定等待）。
- **新增** `scripts/extract_ls_leveldb.py`：离线解析浏览器 `Local Storage/leveldb`（`.ldb` SSTable + `.log` 写前日志），按 origin 列键 / 导出，解决“日常浏览器没开 CDP，原站存档怎么抽”；内置纯 Python snappy 解码回退，零第三方依赖。
- **新增** `scripts/prefetch_cocos.py`：按 Cocos Creator 2.x bundle config 全量枚举并预取 import / native 资源（“玩到哪补到哪”只覆盖走过的路径，完整离线要先全量预取）。
- **文档**：补充入口选择（游戏本体 `gameIndex.html`，不是外壳 `index.html`）、`--key` 因游戏而异、跨域壳层脚本不随镜像代理、离线复现的浏览器隔离参数、抽档与预取用法。
- **离线全流程实测**：某 Cocos 2.x 解谜类 HTML5 游戏，全量镜像 5850 文件 / 344.7 MiB（与页面自述资源总量对得上）；注入原站存档后，在“死代理 + 外网 DNS 全屏蔽、只放行 127.0.0.1”的浏览器窗口里，从标题画面正常玩到第一章玩法场景；广告等需要联网 / 平台权限的功能不可用属预期。

## 0.1.0 — 2026-12-20

- 首个版本：`local_proxy.js`、`_cdp.js`、`cdp_eval.js`、`cdp_input.js`、`cdp_shot.js`、`cdp_reload.js`、`save_io.js`、`probes/*`、`scripts/sanitize_check.js`、README、docs/SOP.md、SKILL.md。