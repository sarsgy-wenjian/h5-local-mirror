#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
extract_ls_leveldb.py — 从 Chromium 内核浏览器（Chrome / Edge）的
`Local Storage/leveldb` 目录离线解析 localStorage 键值。

为什么需要它：日常在用的浏览器 profile 默认没开 --remote-debugging-port，
没法用 CDP（save_io.js）去读它的 localStorage；但数据就落在 leveldb 里。
原站存档往往就在这里，可以解出来、再注入本地副本继续用。

用法
----
  # 1) 看这个 leveldb 里有哪些 origin、各有多少键
  python scripts/extract_ls_leveldb.py --dir "<leveldb 目录>" --list

  # 2) 看某个 origin 下每个键的名字 / 长度 / 摘要
  python scripts/extract_ls_leveldb.py --dir "<leveldb 目录>" --list --origin https://example.com

  # 3) 导出某个 origin 下的键（不带 --keys = 该 origin 全部键）
  python scripts/extract_ls_leveldb.py --dir "<leveldb 目录>" --origin https://example.com --keys save1,save2 --out ./save_from_profile

`<leveldb 目录>` 通常是：
  %LOCALAPPDATA%\\Microsoft\\Edge\\User Data\\Default\\Local Storage\\leveldb   （Edge）
  %LOCALAPPDATA%\\Google\\Chrome\\User Data\\Default\\Local Storage\\leveldb   （Chrome）
（若浏览器占着文件读不了，先把整个目录复制一份再指过来；本脚本只读不写源目录。）

实现要点（Chromium leveldb 存储格式）
--------------------------------------
- 数据文件：*.ldb（SSTable，可能 snappy 压缩）与 *.log（写前日志 WriteBatch）
- user key：`_` + origin + 0x00 + <编码掩码字节> + 键名
    掩码 0x01 → Latin-1 单字节；0x00 → UTF-16LE
- value：<编码掩码字节> + 值（同上：0x01 Latin-1 / 0x00 UTF-16LE）
- 同一键有多条记录取序号（seq）最大的一条；seq 最大的那条是删除墓碑则视为已删
- 解 snappy：优先用 python-snappy；没装则用内置纯 Python 实现（零依赖）
"""
import argparse
import datetime
import hashlib
import json
import os
import struct
import sys

MAGIC = b"\x57\xfb\x80\x8b\x24\x75\x47\xdb"  # LevelDB SSTable footer magic
LOG_BLOCK_SIZE = 32768
LOG_HEADER_SIZE = 7


# ---------------------------------------------------------------- varint / snappy

def read_varint(b, pos):
    result = 0
    shift = 0
    while True:
        c = b[pos]
        pos += 1
        result |= (c & 0x7F) << shift
        if not (c & 0x80):
            break
        shift += 7
    return result, pos


def snappy_decompress(data):
    """纯 Python 解 snappy 原始块格式（无外部依赖的回退实现）。"""
    pos = 0
    ulen, pos = read_varint(data, pos)
    out = bytearray()
    n = len(data)
    while pos < n:
        tag = data[pos]
        pos += 1
        tt = tag & 3
        if tt == 0:  # literal
            ln = tag >> 2
            if ln < 60:
                ln += 1
            else:
                extra = ln - 59  # 1..4 字节长度
                ln = int.from_bytes(data[pos:pos + extra], "little") + 1
                pos += extra
            out += data[pos:pos + ln]
            pos += ln
        else:  # copy
            if tt == 1:
                ln = ((tag >> 2) & 7) + 4
                off = ((tag >> 5) << 8) | data[pos]
                pos += 1
            elif tt == 2:
                ln = (tag >> 2) + 1
                off = int.from_bytes(data[pos:pos + 2], "little")
                pos += 2
            else:
                ln = (tag >> 2) + 1
                off = int.from_bytes(data[pos:pos + 4], "little")
                pos += 4
            if off <= 0 or off > len(out):
                raise ValueError("snappy: bad copy offset")
            start = len(out) - off
            for i in range(ln):
                out.append(out[start + i])
    if len(out) != ulen:
        raise ValueError("snappy: length mismatch %d != %d" % (len(out), ulen))
    return bytes(out)


_snappy_mod = "unset"


def _snappy_uncompress(block):
    global _snappy_mod
    if _snappy_mod == "unset":
        try:
            import snappy as _s
            _snappy_mod = _s
        except Exception:
            _snappy_mod = None
    if _snappy_mod is not None:
        return _snappy_mod.uncompress(block)
    return snappy_decompress(block)


# ---------------------------------------------------------------- SSTable (.ldb)

def read_block(data, offset, size):
    block = data[offset:offset + size]
    ctype = data[offset + size]
    if ctype == 0:
        return block
    if ctype == 1:
        return _snappy_uncompress(block)
    raise ValueError("unsupported block compression type %d" % ctype)


def parse_block(block):
    """返回 [(key, value), ...]；key 为带 8 字节尾部的 internal key。"""
    n = len(block)
    num_restarts = struct.unpack("<I", block[n - 4:n])[0]
    limit = n - 4 - 4 * num_restarts
    pos = 0
    prev = b""
    out = []
    while pos < limit:
        shared, pos = read_varint(block, pos)
        non_shared, pos = read_varint(block, pos)
        vlen, pos = read_varint(block, pos)
        key_delta = block[pos:pos + non_shared]
        pos += non_shared
        val = block[pos:pos + vlen]
        pos += vlen
        key = prev[:shared] + key_delta if shared else key_delta
        prev = key
        out.append((key, val))
    return out


def split_internal_key(ikey):
    """internal key = user_key + 8 字节 (seq << 8 | type)。"""
    if len(ikey) < 8:
        return None
    tag = int.from_bytes(ikey[-8:], "little")
    return ikey[:-8], tag >> 8, tag & 0xFF


def read_table(path):
    """读一个 .ldb：返回 [(user_key, seq, vtype, value), ...]。"""
    with open(path, "rb") as f:
        data = f.read()
    if len(data) < 48:
        return []
    footer = data[-48:]
    if footer[40:48] != MAGIC:
        raise ValueError("bad SSTable magic")
    pos = 0
    _, pos = read_varint(footer, pos)   # metaindex offset
    _, pos = read_varint(footer, pos)   # metaindex size
    idx_off, pos = read_varint(footer, pos)
    idx_size, pos = read_varint(footer, pos)
    idx_entries = parse_block(read_block(data, idx_off, idx_size))
    out = []
    for _, handle in idx_entries:
        p = 0
        off, p = read_varint(handle, p)
        sz, p = read_varint(handle, p)
        for ikey, val in parse_block(read_block(data, off, sz)):
            sp = split_internal_key(ikey)
            if sp:
                out.append((sp[0], sp[1], sp[2], val))
    return out


# ---------------------------------------------------------------- write-ahead log (.log)

def _read_log_records(data):
    """把 .log 拆成一条条完整 WriteBatch 记录（支持跨 32KB 块的分片）。"""
    records = []
    pending = None
    for off in range(0, len(data), LOG_BLOCK_SIZE):
        blk = data[off:off + LOG_BLOCK_SIZE]
        pos = 0
        while pos + LOG_HEADER_SIZE <= len(blk):
            _, length, rtype = struct.unpack("<IHB", blk[pos:pos + LOG_HEADER_SIZE])
            if rtype == 0 and length == 0:
                break
            payload = blk[pos + LOG_HEADER_SIZE:pos + LOG_HEADER_SIZE + length]
            if rtype == 1:      # FULL
                records.append(payload)
                pending = None
            elif rtype == 2:    # FIRST
                pending = payload
            elif rtype == 3:    # MIDDLE
                if pending is not None:
                    pending += payload
            elif rtype == 4:    # LAST
                if pending is not None:
                    records.append(pending + payload)
                pending = None
            pos += LOG_HEADER_SIZE + length
    return records


def _parse_write_batch(rec):
    """WriteBatch: seq(8) + count(4) + [tag(1) + varint keylen + key + (varint vallen + val)?]*"""
    if len(rec) < 12:
        return []
    seq, count = struct.unpack("<QI", rec[:12])
    pos = 12
    out = []
    for _ in range(count):
        if pos >= len(rec):
            break
        tag = rec[pos]
        pos += 1
        klen, pos = read_varint(rec, pos)
        key = rec[pos:pos + klen]
        pos += klen
        val = b""
        if tag == 1:
            vlen, pos = read_varint(rec, pos)
            val = rec[pos:pos + vlen]
            pos += vlen
        out.append((key, seq, tag, val))
        seq += 1
    return out


def read_log(path):
    with open(path, "rb") as f:
        data = f.read()
    out = []
    for rec in _read_log_records(data):
        try:
            out.extend(_parse_write_batch(rec))
        except Exception:
            continue
    return out


# ---------------------------------------------------------------- 合并 + 过滤

def collect(dirpath):
    """扫描目录，返回 {user_key: (seq, vtype, value, src_file)}（同键取最大 seq）。"""
    rows = {}
    for fn in sorted(os.listdir(dirpath)):
        p = os.path.join(dirpath, fn)
        if not os.path.isfile(p):
            continue
        low = fn.lower()
        try:
            if low.endswith(".ldb") or low.endswith(".sst"):
                ents = read_table(p)
            elif low.endswith(".log"):
                ents = read_log(p)
            else:
                continue
        except Exception as e:
            print("skip %s: %s" % (fn, e), file=sys.stderr)
            continue
        for ukey, seq, vtype, val in ents:
            prev = rows.get(ukey)
            if prev is None or seq > prev[0]:
                rows[ukey] = (seq, vtype, val, fn)
    return rows


def decode_masked(raw):
    """按 Chromium 的编码掩码解码：0x00 UTF-16LE，0x01 Latin-1。"""
    if not raw:
        return ""
    mask = raw[0]
    body = raw[1:]
    if mask == 0:
        return body.decode("utf-16-le", "replace")
    if mask == 1:
        return body.decode("latin-1")
    return raw.decode("utf-8", "replace")


def parse_origin(ukey):
    """user key = _ + origin + 0x00 + <掩码> + 键名。返回 (origin, name) 或 None。"""
    if not ukey.startswith(b"_"):
        return None
    i = ukey.find(b"\x00")
    if i < 0:
        return None
    try:
        origin = ukey[1:i].decode("utf-8")
    except UnicodeDecodeError:
        return None
    try:
        name = decode_masked(ukey[i + 1:])
    except Exception:
        return None
    return origin, name


def ls_entries(rows, origin=None):
    """取出（未被删除的）localStorage 条目：[(origin, name, seq, text, src)]"""
    out = []
    for ukey, (seq, vtype, val, src) in rows.items():
        if vtype != 1:  # 删除墓碑
            continue
        parsed = parse_origin(ukey)
        if not parsed:
            continue
        o, name = parsed
        if origin and o != origin:
            continue
        out.append((o, name, seq, decode_masked(val), src))
    out.sort(key=lambda x: (x[0], x[1]))
    return out


def safe_filename(name):
    keep = "".join(c if (c.isalnum() or c in "._-") else "_" for c in name)
    return (keep or "key")[:120]


def main():
    ap = argparse.ArgumentParser(description="从浏览器 Local Storage/leveldb 离线解析 localStorage 键值")
    ap.add_argument("--dir", required=True, help="leveldb 目录（.../Local Storage/leveldb 或其副本）")
    ap.add_argument("--list", action="store_true", help="只列出 origin / 键信息，不导出")
    ap.add_argument("--origin", default=None, help="只处理该 origin（原样字符串，如 https://example.com）")
    ap.add_argument("--keys", default=None, help="逗号分隔的键名；省略 = 该 origin 全部键")
    ap.add_argument("--out", default=None, help="导出目录（非 --list 时必填）")
    a = ap.parse_args()

    if not os.path.isdir(a.dir):
        print("目录不存在: %s" % a.dir, file=sys.stderr)
        sys.exit(1)
    if not a.list and not a.out:
        print("导出模式需要 --out=<目录>（或改用 --list 只看不导出）", file=sys.stderr)
        sys.exit(1)

    rows = collect(a.dir)
    entries = ls_entries(rows, a.origin)

    if a.list:
        if not a.origin:
            stat = {}
            for o, name, seq, text, src in entries:
                s = stat.setdefault(o, [0, 0])
                s[0] += 1
                s[1] += len(text)
            print("origin\tkeys\tchars")
            for o in sorted(stat, key=lambda x: -stat[x][1]):
                print("%s\t%d\t%d" % (o, stat[o][0], stat[o][1]))
            print("-- 共 %d 个 origin / %d 个键；用 --origin=<origin> 可看具体键名" % (len(stat), len(entries)))
        else:
            print("origin=%s  keys=%d" % (a.origin, len(entries)))
            for o, name, seq, text, src in entries:
                sha = hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]
                head = text[:48].replace("\n", " ").replace("\r", " ")
                print("  %-36s chars=%-6d sha256=%s  from=%s  head=%s" % (name[:36], len(text), sha, src, head))
        return

    if a.keys is not None:
        want = [k.strip() for k in a.keys.split(",") if k.strip()]
        by_name = {name: (o, name, seq, text, src) for o, name, seq, text, src in entries}
        missing = [k for k in want if k not in by_name]
        entries = [by_name[k] for k in want if k in by_name]
        if missing:
            print("找不到这些键（该 origin 下）：%s" % ", ".join(missing), file=sys.stderr)
    else:
        want = None

    if not entries:
        print("没有可导出的键。先跑 --list 看有哪些 origin / 键名。", file=sys.stderr)
        sys.exit(1)

    os.makedirs(a.out, exist_ok=True)
    meta = {
        "origin": a.origin,
        "source": os.path.abspath(a.dir),
        "extracted_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "keys": {},
    }
    for o, name, seq, text, src in entries:
        fn = safe_filename(name) + ".txt"
        dst = os.path.join(a.out, fn)
        with open(dst, "wb") as f:
            f.write(text.encode("utf-8"))
        raw = open(dst, "rb").read()
        sha = hashlib.sha256(raw).hexdigest()
        meta["keys"][name] = {
            "file": fn,
            "chars": len(text),
            "bytes": len(raw),
            "sha256": sha,
            "origin": o,
            "from_file": src,
            "seq": seq,
        }
        print("%s  chars=%d  bytes=%d  sha256=%s  -> %s" % (name, len(text), len(raw), sha[:16], dst))
    mp = os.path.join(a.out, "_extract_meta.json")
    with open(mp, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    print("meta -> %s (%d bytes)" % (mp, os.path.getsize(mp)))


if __name__ == "__main__":
    main()