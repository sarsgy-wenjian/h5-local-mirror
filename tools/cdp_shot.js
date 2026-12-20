/**
 * cdp_shot.js — 截当前页面截图（PNG）
 * 用法：
 *   node cdp_shot.js shot.png [--page=<url 子串>]
 *   node cdp_shot.js --out=shot.png --page=127.0.0.1:8099
 */
const fs = require('fs');
const path = require('path');
const { connect } = require('./_cdp');

(async () => {
  const args = process.argv.slice(2);
  const outArg = args.find(a => a.startsWith('--out='));
  const pageArg = args.find(a => a.startsWith('--page='));
  const positional = args.filter(a => !a.startsWith('--'));
  const outFile = outArg ? outArg.slice(6) : (positional[0] || 'shot.png');
  const pageHint = pageArg ? pageArg.slice(7) : (positional[1] || '');

  const { cdp } = await connect(pageHint);
  await cdp.send('Page.enable');
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  if (shot && shot.data) {
    const buf = Buffer.from(shot.data, 'base64');
    fs.writeFileSync(path.resolve(outFile), buf);
    console.log('saved:', path.resolve(outFile), buf.length, 'bytes');
  } else {
    console.log('shot failed:', JSON.stringify(shot).slice(0, 300));
  }
  cdp.close();
})().catch(e => { console.error('失败:', e.message); process.exit(1); });