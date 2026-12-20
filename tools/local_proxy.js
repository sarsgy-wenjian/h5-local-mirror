#!/usr/bin/env node
/**
 * local_proxy.js — H5 游戏本地副本代理（本地有就返回，本地没有就回源抓取并落盘）
 *
 * 用法：
 *   node local_proxy.js --remote=https://<cdn-base>/<path>/ --referer=https://<game-page>/ --port=8099
 *   node local_proxy.js --no-fetch --port=8099 --mirror=./mirror --entry=gameIndex.html
 *
 * 参数：
 *   --port       本地监听端口，默认 8099（只绑 127.0.0.1）
 *   --mirror     镜像目录，默认 <本脚本目录>/../mirror
 *   --remote     回源基址，必须以 / 结尾
 *   --referer    回源请求头 Referer（源站有防盗链白名单时必填）
 *   --entry      访问 / 或目录时返回的入口文件，默认 index.html
 *   --no-fetch   纯离线模式：只读本地镜像，不联网回源
 *   --ua         回源 User-Agent
 *
 * 端点：
 *   GET /__stat  返回缓存统计 { port, mirror, files, bytes, hit, miss, fail }
 *
 * 行为：
 *   1) 命中本地镜像 → 直接返回，hit++
 *   2) 未命中 →（非 --no-fetch 时）带 Referer 回源，成功则落盘到镜像目录后返回
 *   3) 回源失败或 --no-fetch → 404，并记入同目录 proxy_miss.log
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const arg = (k) => {
  const hit = args.find(a => a.startsWith('--' + k + '='));
  return hit ? hit.slice(k.length + 3) : null;
};
const hasFlag = (k) => args.includes('--' + k);

const PORT = arg('port') ? parseInt(arg('port'), 10) : 8099;
const MIRROR = path.resolve(arg('mirror') || path.join(__dirname, '..', 'mirror'));
const REMOTE_RAW = arg('remote');
const REMOTE = REMOTE_RAW ? REMOTE_RAW.replace(/\/?$/, '/') : '';
const REFERER = arg('referer') || '';
const ENTRY = (arg('entry') || 'index.html').replace(/^\/+/, '');
const NO_FETCH = hasFlag('no-fetch');
const UA = arg('ua') || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

if (!NO_FETCH && !REMOTE) {
  console.error('缺少 --remote=<回源基址>（或改用 --no-fetch 纯离线运行）');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  '.mp4': 'video/mp4', '.ttf': 'font/ttf', '.fnt': 'text/plain; charset=utf-8',
  '.xml': 'text/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.plist': 'text/plain; charset=utf-8',
  '.bin': 'application/octet-stream', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.atlas': 'text/plain; charset=utf-8'
};

let stat = { hit: 0, miss: 0, fail: 0, bytes: 0 };

function fetchRemote(rel) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      const encoded = rel.split('/').map(s => encodeURIComponent(s)).join('/');
      target = new URL(encoded, REMOTE);
    } catch (e) { return reject(e); }
    const mod = target.protocol === 'http:' ? http : https;
    const headers = { 'User-Agent': UA, 'Accept': '*/*', 'Accept-Language': 'zh-CN,zh;q=0.9' };
    if (REFERER) headers.Referer = REFERER;
    const req = mod.get(target, { headers, timeout: 30000 }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const chunks = [];
      res.on('data', d => chunks.push(d));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    return res.end('400 bad request');
  }

  let rel = pathname.replace(/^\/+/, '');
  if (rel === '' || rel.endsWith('/')) rel = rel + ENTRY;

  if (rel === '__stat') {
    let files = 0, bytes = 0;
    (function walk(d) {
      if (!fs.existsSync(d)) return;
      for (const f of fs.readdirSync(d)) {
        const p = path.join(d, f);
        let st;
        try { st = fs.statSync(p); } catch (e) { continue; }
        if (st.isDirectory()) walk(p); else { files++; bytes += st.size; }
      }
    })(MIRROR);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ port: PORT, mirror: MIRROR, files, bytes, hit: stat.hit, miss: stat.miss, fail: stat.fail }, null, 1));
  }

  const local = path.resolve(MIRROR, rel);
  if (local !== MIRROR && !local.startsWith(MIRROR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    return res.end('403 forbidden');
  }
  const ext = path.extname(local).toLowerCase();

  function serve(buf) {
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': buf.length,
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(buf);
  }

  if (fs.existsSync(local) && fs.statSync(local).isFile()) {
    stat.hit++;
    return serve(fs.readFileSync(local));
  }

  stat.miss++;
  if (NO_FETCH) {
    stat.fail++;
    fs.appendFileSync(path.join(__dirname, 'proxy_miss.log'), `${new Date().toISOString()}\t${rel}\tno-fetch\n`);
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('404 (no-fetch) ' + rel);
  }

  try {
    const buf = await fetchRemote(rel);
    fs.mkdirSync(path.dirname(local), { recursive: true });
    fs.writeFileSync(local, buf);
    stat.bytes += buf.length;
    console.log(`[FETCH] ${rel}  ${buf.length} B`);
    return serve(buf);
  } catch (e) {
    stat.fail++;
    fs.appendFileSync(path.join(__dirname, 'proxy_miss.log'), `${new Date().toISOString()}\t${rel}\t${e.message}\n`);
    console.log(`[FAIL ] ${rel}  ${e.message}`);
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('404 ' + e.message);
  }
});

server.on('error', (e) => {
  console.error('listen failed: ' + e.message);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`local_proxy listening http://127.0.0.1:${PORT}/ -> ${MIRROR}`);
  console.log(`entry: http://127.0.0.1:${PORT}/${ENTRY}`);
  if (NO_FETCH) console.log('mode: no-fetch (offline)');
});