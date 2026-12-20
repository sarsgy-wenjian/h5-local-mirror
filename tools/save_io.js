/**
 * save_io.js — 页面 localStorage 存档的原样读写（不经命令行搬运字符串，避免截断）
 * 用法：
 *   node save_io.js --page=127.0.0.1:8099 --dump=out.txt
 *   node save_io.js --page=127.0.0.1:8099 --inject=in.txt
 * 选项：
 *   --key=<name>   localStorage 键名，默认 GameSave
 * 说明：只做 localStorage[key] 原样读写，不解释内容；注入后需自行 reload。
 */
const fs = require('fs');
const crypto = require('crypto');
const { connect, sleep } = require('./_cdp');

(async () => {
  const args = process.argv.slice(2);
  const arg = k => { const a = args.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
  const pageHint = arg('page') || '';
  const dumpPath = arg('dump');
  const injectPath = arg('inject');
  const key = arg('key') || 'GameSave';

  const { cdp } = await connect(pageHint);

  const contexts = [];
  cdp.on(m => { if (m.method === 'Runtime.executionContextCreated') contexts.push(m.params.context); });
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  const tree = await cdp.send('Page.getFrameTree');
  await sleep(1200);

  const frames = [];
  (function walk(f) { frames.push({ id: f.frame.id, url: f.frame.url }); (f.childFrames || []).forEach(walk); })(tree.frameTree);
  const topId = tree.frameTree.frame.id;
  const gameFrame = frames.find(f => /gameIndex\.html/.test(f.url)) || frames.find(f => f.id === topId);
  const cands = contexts.filter(c => c.auxData && c.auxData.isDefault && (!gameFrame || c.auxData.frameId === gameFrame.id));
  const ctx = cands[0] || contexts.find(c => c.auxData && c.auxData.isDefault);
  if (!ctx) { console.error('找不到执行上下文'); process.exit(1); }

  const evalExpr = async (expr) => {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, contextId: ctx.id, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('页面内异常: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };

  const keyJson = JSON.stringify(key);

  if (dumpPath) {
    const raw = await evalExpr(`localStorage.getItem(${keyJson}) || ''`);
    fs.writeFileSync(dumpPath, raw, 'utf8');
    const buf = fs.readFileSync(dumpPath);
    console.log(JSON.stringify({
      mode: 'dump', key, file: dumpPath, chars: raw.length, bytes: buf.length,
      sha256: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16),
      head: raw.slice(0, 12)
    }, null, 1));
  } else if (injectPath) {
    const raw = fs.readFileSync(injectPath, 'utf8').trim();
    const before = await evalExpr(`(localStorage.getItem(${keyJson})||'').length`);
    await evalExpr(`localStorage.setItem(${keyJson}, ${JSON.stringify(raw)})`);
    const after = await evalExpr(`(localStorage.getItem(${keyJson})||'').length`);
    console.log(JSON.stringify({
      mode: 'inject', key, file: injectPath, srcChars: raw.length, before, after,
      match: after === raw.length
    }, null, 1));
  } else {
    console.log('用法: --dump=<file> 或 --inject=<file> [--key=GameSave]');
  }
  cdp.close();
})().catch(e => { console.error('失败:', e.message); process.exit(1); });