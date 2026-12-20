/**
 * cdp_eval.js — 通过 CDP 在页面里执行 JS（可指定 iframe 上下文）
 *
 * 用法：
 *   node cdp_eval.js --list
 *   node cdp_eval.js --file probes/frames_check.js --page=127.0.0.1:8099
 *   node cdp_eval.js "typeof cc" --page=127.0.0.1:8099
 *
 * 选项：
 *   --list            列出页面 / 框架 / 执行上下文
 *   --file <path>     在目标 frame 里执行文件内容（页面内 IIFE）
 *   --page=<substr>   按 URL 子串选 page；不给则取第一个 page
 *   --frame=<substr>  按 URL 子串选 frame；默认优先含 gameIndex.html 的 frame，否则顶层
 * 依赖：Node 22 自带 WebSocket，无需 npm 安装
 */
const fs = require('fs');
const { connect, sleep } = require('./_cdp');

(async () => {
  const args = process.argv.slice(2);
  const listOnly = args.includes('--list');
  const fileIdx = args.indexOf('--file');
  const pageHint = (args.find(a => a.startsWith('--page=')) || '').slice(7);
  const frameHint = (args.find(a => a.startsWith('--frame=')) || '').slice(8);

  let expr = '';
  if (fileIdx >= 0) expr = fs.readFileSync(args[fileIdx + 1], 'utf8');
  else if (!listOnly) expr = args.filter((a, i) => !a.startsWith('--') && i !== fileIdx + 1).join(' ');

  const { cdp, page } = await connect(pageHint);

  const contexts = [];
  cdp.on(m => {
    if (m.method === 'Runtime.executionContextCreated') contexts.push(m.params.context);
  });

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  const tree = await cdp.send('Page.getFrameTree');
  await sleep(1200);

  const frames = [];
  (function walk(f) {
    frames.push({ id: f.frame.id, url: f.frame.url, name: f.frame.name });
    (f.childFrames || []).forEach(walk);
  })(tree.frameTree);

  if (listOnly) {
    console.log('=== 页面 ===\n' + page.url);
    console.log('\n=== 框架 ===');
    frames.forEach(f => console.log(`  ${f.id.slice(0, 8)}  ${f.url || '(空)'}`));
    console.log('\n=== 执行上下文 ===');
    contexts.forEach(c => {
      console.log(`  ctx=${c.id} default=${c.auxData && c.auxData.isDefault} frame=${(c.auxData && c.auxData.frameId || '').slice(0, 8)} ${c.origin}`);
    });
    cdp.close();
    return;
  }

  // 选目标 frame：--frame 指定 > 含 gameIndex.html 的 frame > 顶层
  const topId = tree.frameTree.frame.id;
  let gameFrame = null;
  if (frameHint) gameFrame = frames.find(f => (f.url || '').includes(frameHint));
  if (!gameFrame) gameFrame = frames.find(f => /gameIndex\.html/.test(f.url)) || frames.find(f => f.id === topId);

  const cands = contexts.filter(c => c.auxData && c.auxData.isDefault && (!gameFrame || c.auxData.frameId === gameFrame.id));
  const ctx = cands[0] || contexts.find(c => c.auxData && c.auxData.isDefault);
  if (!ctx) { console.error('找不到可用执行上下文；先跑 --list 看结构'); process.exit(1); }

  const r = await cdp.send('Runtime.evaluate', {
    expression: expr,
    contextId: ctx.id,
    returnByValue: true,
    awaitPromise: true,
    allowUnsafeEvalBlockedByCSP: true,
    userGesture: true
  });

  if (r.exceptionDetails) {
    console.error('EXCEPTION:', JSON.stringify(r.exceptionDetails, null, 2).slice(0, 3000));
  } else {
    const v = r.result && r.result.value;
    console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  }
  cdp.close();
})().catch(e => { console.error('失败:', e.message); process.exit(1); });