/**
 * cdp_reload.js — 重载目标页面
 * 用法：node cdp_reload.js [--page=<url 子串>]
 */
const { connect } = require('./_cdp');

(async () => {
  const args = process.argv.slice(2);
  const pageHint = (args.find(a => a.startsWith('--page=')) || '').slice(7);
  const { cdp } = await connect(pageHint);
  console.log('reload:', JSON.stringify(await cdp.send('Page.reload', { ignoreCache: false })));
  cdp.close();
})().catch(e => { console.error('失败:', e.message); process.exit(1); });