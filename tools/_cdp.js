// _cdp.js — 公共库：连 CDP、按 URL 子串找 page、发鼠标事件（CLI 工具内部用，不需要直接调用）
const http = require('http');

const PORT = Number(process.env.H5LM_CDP_PORT || 9222);

function getJSON(url) {
  return new Promise((res, rej) => {
    http.get(url, r => { let b = ''; r.on('data', d => (b += d)); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); })
      .on('error', rej);
  });
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.handlers = [];
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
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
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('timeout: ' + method)); }
      }, 20000);
    });
  }
  on(fn) { this.handlers.push(fn); }
  close() { try { this.ws.close(); } catch (e) {} }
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