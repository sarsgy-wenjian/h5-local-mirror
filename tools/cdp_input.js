/**
 * cdp_input.js — 通过 CDP Input 域发真实鼠标事件（isTrusted=true，与真人点击同管线）
 * 用法：
 *   node cdp_input.js --click=261,745 [--page=127.0.0.1:8099]
 *   node cdp_input.js --drag=188,600,300,400 [--steps=12] [--hold=300] [--page=127.0.0.1:8099]
 *
 * 注意：参数必须写成 --key=value 等号形式；空格分隔会静默 no-op。
 */
const http = require('http');

const CDP_PORT = Number(process.env.H5LM_CDP_PORT || 9222);

function getJSON(url) {
  return new Promise((res, rej) => {
    http.get(url, r => { let b = ''; r.on('data', d => (b += d)); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
      }
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('timeout: ' + method)); } }, 20000);
    });
  }
  close() { try { this.ws.close(); } catch (e) {} }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const args = process.argv.slice(2);
  const arg = k => { const a = args.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
  const num = k => { const v = arg(k); return v === null ? null : Number(v); };
  const clickArg = arg('click'), dragArg = arg('drag');
  const pageHint = arg('page') || '';
  const steps = num('steps') || 12, hold = num('hold') || 300;

  const targets = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/list`);
  const pages = targets.filter(t => t.type === 'page' && !String(t.url).startsWith('devtools://'));
  const page = pageHint ? pages.find(t => t.url.includes(pageHint)) : pages[0];
  if (!page) { console.error('没有可用 page（先确认浏览器以 --remote-debugging-port 启动并打开了目标页）'); process.exit(1); }
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Page.enable');

  const M = (type, x, y, extra) => cdp.send('Input.dispatchMouseEvent', Object.assign({ type, x, y, button: 'left', clickCount: 1, modifiers: 0, pointerType: 'mouse' }, extra || {}));

  if (clickArg) {
    const [x, y] = clickArg.split(',').map(Number);
    await M('mouseMoved', x, y);
    await M('mousePressed', x, y, { buttons: 1 });
    await sleep(60);
    await M('mouseReleased', x, y, { buttons: 0 });
    console.log(JSON.stringify({ ok: true, click: [x, y] }));
  } else if (dragArg) {
    const [x1, y1, x2, y2] = dragArg.split(',').map(Number);
    await M('mouseMoved', x1, y1);
    await M('mousePressed', x1, y1, { buttons: 1 });
    await sleep(80);
    for (let i = 1; i <= steps; i++) {
      const x = Math.round(x1 + (x2 - x1) * i / steps), y = Math.round(y1 + (y2 - y1) * i / steps);
      await M('mouseMoved', x, y, { buttons: 1 });
      await sleep(16);
    }
    await sleep(hold);
    await M('mouseReleased', x2, y2, { buttons: 0 });
    console.log(JSON.stringify({ ok: true, drag: [x1, y1, x2, y2], steps, hold }));
  } else {
    console.log('no-op: 传 --click=x,y 或 --drag=x1,y1,x2,y2');
  }
  cdp.close();
})().catch(e => { console.error('失败:', e.message); process.exit(1); });