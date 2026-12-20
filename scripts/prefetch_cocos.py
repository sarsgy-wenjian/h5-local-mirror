#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
prefetch_cocos.py — 按 Cocos Creator（2.x）bundle config 全量枚举并预取游戏的 import / native 资源，
把 mirror/ 一次补齐，实现完整离线。

为什么需要它：local_proxy.js 是「玩到哪补到哪」——只有页面实际请求过的资源才会落盘。
想离线完整游玩，或把 mirror/ 拷到别的机器离线跑，就得把 config 里登记的资源都预取一遍。

用法（先起好 local_proxy.js，在线模式，让它回源落盘）：
  python scripts/prefetch_cocos.py --mirror <镜像目录> --base http://127.0.0.1:8099/
  # 只枚举、不抓取（核对数量用）：
  python scripts/prefetch_cocos.py --mirror <镜像目录> --dry-run
  # 抓取失败清单（默认写到当前目录 prefetch_fail.txt）：
  python scripts/prefetch_cocos.py --mirror <镜像目录> --fail-out ./prefetch_fail.txt

原理
----
mirror/assets/<bundle>/config.*.json 里有两张表（还有 uuids 数组当索引）：
  - versions.import：元素成对 [name, ver]。name 是 pack 名（在 packs 里）或 uuids 下标；
      文件名 = assets/<bundle>/import/<fn 前2位>/<fn>.<ver>.json
  - versions.native：元素成对 [uuid 下标, ver]；
      文件名 = assets/<bundle>/native/<uuid 前2位>/<uuid>.<ver>.<ext>
  压缩 UUID：22 字符 base64，前 2 字符保留，之后每 2 字符 → 3 个 hex，凑 32 hex 后按 8-4-4-4-12 加连字符。
  native 的扩展名按 paths/types 里的资源类型猜（Texture2D → jpg/png，AudioClip → mp3 ...），逐个候选试。
  config 里可能有源站本来就 404 的死引用——失败记进 --fail-out，不算脚本错误。
  （以上规则在实测游戏上对已缓存文件做过 100% 命中校验。）
"""
import argparse
import glob
import json
import os
import queue
import sys
import threading
import time
import urllib.error
import urllib.request

B64_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
HEX = "0123456789abcdef"


def decode_uuid(b64):
    """把 22 字符压缩 UUID 还原成 8-4-4-4-12 标准 UUID；长度不对就原样返回。"""
    if len(b64) != 22:
        return b64
    out = [b64[0], b64[1]]
    for i in range(2, 22, 2):
        lhs = B64_KEYS.index(b64[i])
        rhs = B64_KEYS.index(b64[i + 1])
        out.append(HEX[lhs >> 2])
        out.append(HEX[((lhs & 3) << 2) | (rhs >> 4)])
        out.append(HEX[rhs & 0xF])
    h = "".join(out)
    return "%s-%s-%s-%s-%s" % (h[:8], h[8:12], h[12:16], h[16:20], h[20:])


def ext_order(rtype):
    if rtype == "cc.Texture2D":
        return ["jpg", "png"]
    if rtype == "cc.AudioClip":
        return ["mp3"]
    if rtype == "cc.TextAsset":
        return ["txt", "json"]
    return ["png", "jpg", "mp3", "plist", "json", "txt"]


def build_tasks(mirror):
    """返回 [(primary_rel, [candidate_rel, ...]), ...]"""
    tasks = []
    assets = os.path.join(mirror, "assets")
    if not os.path.isdir(assets):
        raise SystemExit("找不到 %s —— --mirror 应指向含 assets/ 的镜像目录" % assets)
    for bundle in sorted(os.listdir(assets)):
        cfgs = sorted(glob.glob(os.path.join(assets, bundle, "config.*.json")))
        if not cfgs:
            continue
        with open(cfgs[0], encoding="utf-8") as f:
            j = json.load(f)
        uuids = j.get("uuids") or []
        packs = j.get("packs") or {}
        types = j.get("types") or []
        paths = j.get("paths") or {}
        ut = {}
        for k, v in paths.items():
            try:
                ti = v[1]
                ut[decode_uuid(uuids[int(k)])] = types[ti] if ti < len(types) else None
            except Exception:
                pass
        imp = (j.get("versions") or {}).get("import") or []
        for i in range(0, len(imp), 2):
            name, ver = imp[i], imp[i + 1]
            if isinstance(name, str) and name in packs:
                fn = name
            else:
                fn = decode_uuid(uuids[int(name)])
            rel = "assets/%s/import/%s/%s.%s.json" % (bundle, fn[:2], fn, ver)
            tasks.append((rel, [rel]))
        nat = (j.get("versions") or {}).get("native") or []
        for i in range(0, len(nat), 2):
            idx, ver = nat[i], nat[i + 1]
            u = decode_uuid(uuids[int(idx)])
            exts = ext_order(ut.get(u))
            cands = ["assets/%s/native/%s/%s.%s.%s" % (bundle, u[:2], u, ver, e) for e in exts]
            tasks.append((cands[0], cands))
    return tasks


def fetch(base, rel, timeout, ua):
    try:
        req = urllib.request.Request(base + rel, headers={"User-Agent": ua})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            r.read()
            return r.status
    except urllib.error.HTTPError as e:
        return e.code
    except Exception:
        return -1


def main():
    ap = argparse.ArgumentParser(description="按 Cocos Creator 2.x config 全量预取 import/native 资源到本地镜像")
    ap.add_argument("--mirror", required=True, help="镜像目录（local_proxy.js --mirror 指向的那个）")
    ap.add_argument("--base", default="http://127.0.0.1:8099/", help="本地代理基址，默认 http://127.0.0.1:8099/")
    ap.add_argument("--threads", type=int, default=6, help="并发线程数，默认 6")
    ap.add_argument("--timeout", type=float, default=60.0, help="单请求超时秒数，默认 60")
    ap.add_argument("--fail-out", default="prefetch_fail.txt", help="抓取失败清单输出路径，默认 ./prefetch_fail.txt")
    ap.add_argument("--dry-run", action="store_true", help="只枚举并打印统计，不发请求")
    ap.add_argument("--ua", default="Mozilla/5.0", help="请求 User-Agent")
    a = ap.parse_args()

    mirror = os.path.abspath(a.mirror)
    base = a.base if a.base.endswith("/") else a.base + "/"
    tasks = build_tasks(mirror)

    todo = []
    for primary, cands in tasks:
        if any(os.path.exists(os.path.join(mirror, c.replace("/", os.sep))) for c in cands):
            continue
        todo.append((primary, cands))

    print("enumerated=%d  already_have=%d  todo=%d  mirror=%s" % (len(tasks), len(tasks) - len(todo), len(todo), mirror), flush=True)
    if a.dry_run or not todo:
        return

    q = queue.Queue()
    for t in todo:
        q.put(t)
    lock = threading.Lock()
    stat = {"ok": 0, "fail": 0, "done": 0}
    fails = []
    t0 = time.time()

    def worker():
        while True:
            try:
                primary, cands = q.get_nowait()
            except queue.Empty:
                return
            ok = False
            last = None
            for c in cands:
                st = fetch(base, c, a.timeout, a.ua)
                if st == 200:
                    ok = True
                    break
                last = st
            with lock:
                stat["done"] += 1
                if ok:
                    stat["ok"] += 1
                else:
                    stat["fail"] += 1
                    fails.append((primary, last))
                if stat["done"] % 200 == 0:
                    print("progress %d/%d ok=%d fail=%d elapsed=%.0fs" % (
                        stat["done"], len(todo), stat["ok"], stat["fail"], time.time() - t0), flush=True)
            q.task_done()

    ths = [threading.Thread(target=worker, daemon=True) for _ in range(max(1, a.threads))]
    for t in ths:
        t.start()
    for t in ths:
        t.join()

    print("DONE ok=%d fail=%d elapsed=%.0fs" % (stat["ok"], stat["fail"], time.time() - t0), flush=True)
    if fails:
        with open(a.fail_out, "w", encoding="utf-8") as f:
            for p, st in fails:
                f.write("%s\t%s\n" % (p, st))
        print("fails -> %s (%d)" % (os.path.abspath(a.fail_out), len(fails)))
    else:
        print("no fails")


if __name__ == "__main__":
    main()