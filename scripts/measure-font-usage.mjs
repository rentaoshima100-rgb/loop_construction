/**
 * 「よく使う文字」の記録（font-usage.json）を作り直す。
 *
 * 公開用ビルド（dist/）をブラウザで開き、全ページを上から下までスクロールして、
 * どの文字が、どのフォント指定・太さ・スタイルで表示されているかを集計する。
 * お問い合わせフォームとスマホのメニューを開いた状態も含める。
 *
 * 使い方（Playwright と Chrome が必要）:
 *   npm run build
 *   npx --yes http-server dist -p 8778 -s &      # または python3 -m http.server 8778 -d dist
 *   node scripts/measure-font-usage.mjs http://127.0.0.1:8778/
 *   npm run build                                # 記録を反映してビルドし直す
 *
 * 記録が古くても表示は崩れない（記録に無い文字は、予備のファイルから読まれる）。
 * 大きく文言を変えたときに実行すると、最初に読むファイルがまとまって少し速くなる。
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch {
  ({ chromium } = createRequire('/opt/npm-tools/node_modules/')('playwright'));
}

const base = process.argv[2] || 'http://127.0.0.1:8778/';
const routes = ['', 'company/', 'business/', 'works/', 'news/', 'recruit/', 'privacy/', '404.html'];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ['--no-sandbox'],
});

const collect = (page) => page.evaluate(() => {
  const out = {};
  const add = (el, text) => {
    const cs = getComputedStyle(el);
    const stack = cs.fontFamily.replace(/["']/g, '').replace(/\s*,\s*/g, ',');
    const key = `${stack}|${cs.fontWeight}|${cs.fontStyle}`;
    out[key] = (out[key] || '') + text + (cs.textTransform === 'uppercase' ? text.toUpperCase() : '');
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) if (n.nodeValue.trim()) add(n.parentElement, n.nodeValue);
  for (const el of document.querySelectorAll('input,textarea,select,option,button')) {
    const t = (el.placeholder || '') + (el.value || '') + (el.textContent || '');
    if (t.trim()) add(el, t);
  }
  for (const el of document.querySelectorAll('*')) for (const ps of ['::before', '::after']) {
    const c = getComputedStyle(el, ps).content;
    if (c && /^".*"$/.test(c)) add(el, c.slice(1, -1));
  }
  return out;
});

const acc = {};
const merge = (o) => { for (const [k, v] of Object.entries(o)) acc[k] = (acc[k] || '') + v; };
for (const width of [390, 1440]) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 800, hasTouch: width < 800 });
  const page = await ctx.newPage();
  for (const r of routes) {
    await page.goto(base + r, { waitUntil: 'networkidle' });
    for (let y = 0; y < 20000; y += 700) { await page.evaluate((y) => scrollTo(0, y), y); await page.waitForTimeout(40); }
    merge(await collect(page));
    if (r === '') {
      const inquiry = await page.$('text=お問い合わせ');
      if (inquiry) { await inquiry.click().catch(() => {}); await page.waitForTimeout(800); merge(await collect(page)); await page.keyboard.press('Escape'); }
      if (width < 800) {
        const menu = await page.$('button[aria-label*="メニュー"]');
        if (menu) { await menu.click().catch(() => {}); await page.waitForTimeout(600); merge(await collect(page)); }
      }
    }
  }
  await ctx.close();
}
await browser.close();

const usage = {};
for (const [k, v] of Object.entries(acc).sort()) {
  const chars = [...new Set([...v])].filter((c) => c.trim()).sort().join('');
  if (chars) usage[k] = chars;
}
writeFileSync(new URL('../font-usage.json', import.meta.url), JSON.stringify({
  note: 'scripts/measure-font-usage.mjs で作成。ページに表示された文字を、フォント指定・太さ・スタイルごとに記録したもの',
  measured: new Date().toISOString().slice(0, 10),
  usage,
}, null, 2) + '\n');
console.log('font-usage.json を更新しました:', Object.keys(usage).length, '種類');
