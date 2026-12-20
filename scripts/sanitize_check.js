#!/usr/bin/env node
/**
 * sanitize_check.js — 推仓库前的脱敏自检
 * 用法：node scripts/sanitize_check.js [仓库根目录]
 *
 * 扫描仓库内所有文本文件，命中任一敏感黑名单即 FAIL（exit 1）。
 * 黑名单字符串用字符码/拆分拼接构造，避免本文件自己命中。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const fromCodes = (...codes) => String.fromCharCode(...codes);
const joinChars = (...chars) => chars.join('');

const BANNED = [
  { name: 'platform-name', text: joinChars('4', '3', '9', '9') },
  { name: 'game-id', text: joinChars('2', '3', '7', '9', '4', '9') },
  { name: 'cdn-host', text: joinChars('s', 'x', 'i', 'a', 'o') },
  { name: 'client-name', text: joinChars('d', 'o', 'u', 'b', 'a', 'o') },
  { name: 'local-user', text: joinChars('n', 'e', 'w', 'u', 's', 'e', 'r') },
  { name: 'hostname', text: joinChars('N', 'C', 'R', 'H', 'A', 'P', 'D') },
  { name: 'desktop-prefix', text: joinChars('D', 'E', 'S', 'K', 'T', 'O', 'P', '-') },
  { name: 'game-name-a', text: fromCodes(0x5f39, 0x6307) },
  { name: 'game-name-b', text: fromCodes(0x6307, 0x5f39) },
  { name: 'save-fingerprint', text: joinChars('G', 'a', 'm', 'e', 'S', 'a', 'v', 'e', '_', '2', '0', '2', '6') }
];

const BANNED_REGEX = [
  { name: 'drive-path', re: /\b[A-Za-z]:[\\/]/ }
];

const SKIP_DIRS = new Set(['.git', 'node_modules', 'mirror']);

function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = path.join(dir, name);
    const st = fs.lstatSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (st.isFile()) out.push(p);
  }
}

const files = [];
walk(ROOT, files);

let scanned = 0, skipped = 0, hitCount = 0;

for (const file of files) {
  const buf = fs.readFileSync(file);
  if (buf.includes(0)) { skipped++; continue; }
  const text = buf.toString('utf8');
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const b of BANNED) {
      if (line.includes(b.text)) {
        hitCount++;
        console.log(`HIT [${b.name}] ${path.relative(ROOT, file)}:${i + 1}: ${line.slice(0, 160)}`);
      }
    }
    for (const r of BANNED_REGEX) {
      if (r.re.test(line)) {
        hitCount++;
        console.log(`HIT [${r.name}] ${path.relative(ROOT, file)}:${i + 1}: ${line.slice(0, 160)}`);
      }
    }
  });
  scanned++;
}

console.log(`scanned ${scanned} text files (${skipped} binary skipped), hits=${hitCount}`);
if (hitCount > 0) { console.log('FAIL'); process.exit(1); }
console.log('PASS');
process.exit(0);