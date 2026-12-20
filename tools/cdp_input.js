/**
 * cdp_input.js — 通过 CDP Input 域发真实鼠标事件（isTrusted=true，与真人点击同管线）
 * 用法：
 *   node cdp_input.js --click=261,745 [--page=127.0.0.1:8099]
 *   node cdp_input.js --drag=188,600,300,400 [--steps=12] [--hold=300] [--page=127.0.0.1:8099]
 *
 * 注意：参数必须写成 --key=value 等号形式；空格分隔会静默 no-op。
 */
const { connect, sleep } = require('./_cdp');

(async () => {
  const args = process.argv.slice(2);
  const arg = k => { const a = args.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
  const num = k => { const v = arg(k); return v === null ? null : Number(v); };
  const clickArg = arg('click'), dragArg = arg('drag');
  const pageHint = arg('page') || '';
  const steps = num('steps') || 12, hold = num('hold') || 300;

  const { cdp } = await connect(pageHint);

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