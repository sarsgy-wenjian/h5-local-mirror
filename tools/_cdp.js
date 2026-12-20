// _cdp.js — 公共库：连 CDP、按 URL 子串找 page、发指令（CLI 工具内部用，不需要直接调用）
const http = require('http');

const PORT = Number(process.env.H5LM_CDP_PORT || 9222);
const CALL_TIMEOUT_MS = Number(process.env.H5LM_CDP_TIMEOUT_MS || 20000);

function getJSON(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, r => {
      let b = '';
      r.on('data', d => (b += d));
      r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
    });
    req.on('error', rej);
    req.setTimeout(CALL_TIMEOUT_MS, () => req.destroy(new Error('timeout: GET ' + url)));
  });
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.handlers = [];
    this.closed = false;
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = () => rej(new Error('WebSocket 连接失败: ' + wsUrl));
    });
    this.ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
      } else if (m.method) {
        this.handlers.forEach(h => h(m));
      }
    };
    // 连接断开：所有在途请求立刻失败，不要干等到超时
    this.ws.onclose = () => { this.closed = true; this._rejectAll(new Error('WebSocket 已关闭')); };
  }
  _rejectAll(err) {
    const all = [...this.pending.values()];
    this.pending.clear();
    all.forEach(p => p.reject(err));
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('WebSocket 已关闭'));
      // 超时计时器必须在响应 / 报错 / 断开时 clearTimeout：
      // 否则它会拖住 Node 事件循环，进程干完活还要空等满 20s 才退出。
      const timer = setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('timeout: ' + method)); }
      }, CALL_TIMEOUT_MS);
      const done = fn => v => { clearTimeout(timer); fn(v); };
      this.pending.set(id, { resolve: done(resolve), reject: done(reject) });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (e) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(e);
      }
    });
  }
  on(fn) { this.handlers.push(fn); }
  close() {
    this.closed = true;
    try { this.ws.close(); } catch (e) {}
    this._rejectAll(new Error('WebSocket 已关闭'));
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// 找 page：给了 hint 就按 URL 子串匹配；没给就取第一个非 devtools 页
async function findPage(hint) {
  const list = await getJSON(`http://127.0.0.1:${PORT}/json/list`);
  const pages = (list || []).filter(t => t.type === 'page' && !String(t.url).startsWith('devtools://'));
  if (!pages.length) throw new Error(`CDP 端口 ${PORT} 上没有可用 page 目标（浏览器是否用 --remote-debugging-port=${PORT} 启动？）`);
  if (hint) {
    const p = pages.find(t => String(t.url).includes(hint));
    if (!p) throw new Error(`找不到 URL 含 "${hint}" 的页面；现有：${pages.map(x => x.url).join(' | ')}`);
    return p;
  }
  return pages[0];
}

async function connect(hint) {
  const page = await findPage(hint);
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.ready;
  return { cdp, page };
}

module.exports = { CDP, getJSON, findPage, connect, sleep, PORT };