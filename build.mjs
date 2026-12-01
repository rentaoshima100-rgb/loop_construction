#!/usr/bin/env node
/**
 * 公開用ファイル（dist/）を作るビルド
 *
 *   node build.mjs          → dist/ に公開用一式を出力
 *
 * index.html は「開発用の元ファイル」。ブラウザで直接開けば、これまでどおり動く
 * （ブラウザ内で JSX を変換し、#company のようなハッシュでページを切り替える）。
 * 公開用は、表示速度と検索エンジン対策のために、ここで次の加工をする。
 *
 *   1. JSX をあらかじめ JavaScript に変換・圧縮する（ブラウザ内での変換をやめる）
 *   2. React を自サイトから配信する（外部CDNに頼らない）
 *   3. ページごとに実URLのHTMLを出力する（/company/ など）。
 *      title・description・canonical・OGP・構造化データをページ別に入れる
 *   4. sitemap.xml / robots.txt を site.config.json から生成する
 *
 * ページのタイトルや説明文、公開URLは site.config.json で管理する。
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { transform } from 'esbuild';

const ROOT = new URL('.', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const cfg = JSON.parse(readFileSync(join(ROOT, 'site.config.json'), 'utf8'));
const origin = cfg.origin.replace(/\/$/, '');
const src = readFileSync(join(ROOT, 'index.html'), 'utf8');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const must = (cond, msg) => { if (!cond) { console.error('build: ' + msg); process.exit(1); } };

// ── 1. アプリ本体（JSX）を取り出して変換 ──────────────────────────────
const babelRe = /<script type="text\/babel"[^>]*>([\s\S]*?)<\/script>/;
const m = src.match(babelRe);
must(m, 'index.html に <script type="text/babel"> が見つかりません');
// 画像などのパスを、どの階層のページからでも読めるよう / 始まりにする
const jsx = m[1].replace(/(["'`])assets\//g, '$1/assets/');
const app = await transform(jsx, {
  loader: 'jsx', jsx: 'transform', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment',
  format: 'iife', minify: true, target: ['es2019'], legalComments: 'none', charset: 'utf8',
});
const appHash = createHash('sha256').update(app.code).digest('hex').slice(0, 10);
const appFile = `assets/app.${appHash}.js`;

// ── 2. CSS を圧縮（HTML内に入れたまま） ──────────────────────────────
const styleRe = /<style>([\s\S]*?)<\/style>/;
const sm = src.match(styleRe);
must(sm, 'index.html に <style> が見つかりません');
const css = (await transform(sm[1], { loader: 'css', minify: true, charset: 'utf8' })).code.trim();

// ── 3. 出力先を用意し、静的ファイルをコピー ───────────────────────────
rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, 'assets/vendor'), { recursive: true });
cpSync(join(ROOT, 'assets'), join(DIST, 'assets'), { recursive: true });
for (const f of ['.htaccess', '404.html']) {
  if (existsSync(join(ROOT, f))) cpSync(join(ROOT, f), join(DIST, f));
}
writeFileSync(join(DIST, appFile), app.code);
const reactVer = JSON.parse(readFileSync(join(ROOT, 'node_modules/react/package.json'), 'utf8')).version;
const vendor = [
  ['node_modules/react/umd/react.production.min.js', `assets/vendor/react-${reactVer}.min.js`],
  ['node_modules/react-dom/umd/react-dom.production.min.js', `assets/vendor/react-dom-${reactVer}.min.js`],
];
for (const [from, to] of vendor) cpSync(join(ROOT, from), join(DIST, to));

// ── 4. ページごとのHTMLを作る ────────────────────────────────────────
const pages = cfg.pages;
const urlOf = (key) => origin + pages[key].path;
const clientPages = Object.fromEntries(Object.entries(pages).map(([k, p]) => [k, {
  title: p.title, description: p.description, url: urlOf(k),
}]));

// 元の <head> から、ページ別に差し替える部分を置き換える
function setTag(html, re, replacement, what) {
  must(re.test(html), `<head> に ${what} が見つかりません`);
  return html.replace(re, replacement);
}

function buildPage(key) {
  const p = pages[key];
  const url = urlOf(key);
  let html = src;

  html = setTag(html, /<title>[\s\S]*?<\/title>/, `<title>${esc(p.title)}</title>`, 'title');
  html = setTag(html, /<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${esc(p.description)}" />`, 'description');
  html = setTag(html, /<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${url}" />`, 'canonical');
  html = setTag(html, /<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${url}" />`, 'og:url');
  html = setTag(html, /<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${esc(p.title)}" />`, 'og:title');
  html = setTag(html, /<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="${esc(p.description)}" />`, 'og:description');
  html = setTag(html, /<meta name="twitter:title" content="[^"]*" \/>/, `<meta name="twitter:title" content="${esc(p.title)}" />`, 'twitter:title');
  html = setTag(html, /<meta name="twitter:description" content="[^"]*" \/>/, `<meta name="twitter:description" content="${esc(p.description)}" />`, 'twitter:description');

  // <head> 内の相対パス（favicon など）を / 始まりに
  html = html.replace(/(href|src)="assets\//g, '$1="/assets/');

  // 構造化データ: トップは WebSite、下層はパンくず
  const ld = key === 'home'
    ? {
        '@context': 'https://schema.org', '@type': 'WebSite', '@id': `${origin}/#website`,
        url: `${origin}/`, name: cfg.siteName, inLanguage: 'ja',
        publisher: { '@id': `${origin}/#organization` },
      }
    : {
        '@context': 'https://schema.org', '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: pages.home.label, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: p.label, item: url },
        ],
      };

  const extraHead = [
    `<meta name="theme-color" content="${cfg.themeColor}" />`,
    cfg.googleSiteVerification ? `<meta name="google-site-verification" content="${esc(cfg.googleSiteVerification)}" />` : '',
    // そのページで最初に大きく表示される写真は、先に読み込みを始める
    p.preloadImage ? `<link rel="preload" as="image" href="${p.preloadImage}" fetchpriority="high" />` : '',
    `<script type="application/ld+json">${JSON.stringify(ld)}</script>`,
    `<script>window.__LOOP_PATH_ROUTING__=true;window.__LOOP_PAGES__=${JSON.stringify(clientPages).replace(/</g, '\\u003c')};</script>`,
    cfg.gaMeasurementId ? [
      `<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(cfg.gaMeasurementId)}"></script>`,
      `<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${esc(cfg.gaMeasurementId)}');</script>`,
    ].join('\n') : '',
  ].filter(Boolean).join('\n');

  html = html.replace(styleRe, () => `${extraHead}\n<style>${css}</style>`);

  // JavaScript が動かない環境・クローラー向けの最低限の案内（ページ一覧と連絡先）
  const noscript = [
    '<noscript>',
    `<div style="max-width:720px;margin:0 auto;padding:40px 20px;line-height:1.9">`,
    `<p><strong>${esc(cfg.siteName)}</strong></p>`,
    `<p>${esc(p.description)}</p>`,
    '<ul>',
    ...Object.entries(pages).map(([k, q]) => `<li><a href="${q.path}">${esc(k === 'home' ? `${cfg.siteName} トップ` : q.label)}</a></li>`),
    '</ul>',
    '<p>このサイトをご覧いただくには、JavaScript を有効にしてください。</p>',
    '</div>',
    '</noscript>',
  ].join('\n');

  // 外部CDNの React・Babel と、ブラウザ内変換用のスクリプトを、変換済みのものに置き換える
  html = html.replace(/<script src="https:\/\/unpkg\.com\/[^"]+"[^>]*><\/script>\n?/g, '');
  must(!/unpkg\.com/.test(html), 'unpkg の読み込みが残っています');
  html = html.replace(babelRe, () => [
    ...vendor.map(([, to]) => `<script src="/${to}" defer></script>`),
    `<script src="/${appFile}" defer></script>`,
  ].join('\n'));
  html = html.replace('<div id="root"></div>', () => `<div id="root"></div>\n${noscript}`);
  must(html.includes(noscript), '<div id="root"></div> が見つかりません');

  const dir = key === 'home' ? DIST : join(DIST, p.path.replace(/^\/|\/$/g, ''));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
  return html.length;
}

const sizes = Object.keys(pages).map((k) => [k, buildPage(k)]);

// ── 5. sitemap.xml / robots.txt ─────────────────────────────────────
const today = new Date().toISOString().slice(0, 10);
const sitemap = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...Object.keys(pages).map((k) => [
    '  <url>',
    `    <loc>${urlOf(k)}</loc>`,
    `    <lastmod>${today}</lastmod>`,
    `    <priority>${pages[k].priority || '0.5'}</priority>`,
    '  </url>',
  ].join('\n')),
  '</urlset>',
  '',
].join('\n');
writeFileSync(join(DIST, 'sitemap.xml'), sitemap);
writeFileSync(join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`);

const kb = (n) => (n / 1024).toFixed(1) + 'KB';
console.log(`build: ${appFile} ${kb(app.code.length)} / css ${kb(css.length)}`);
console.log('build: pages ' + sizes.map(([k, n]) => `${k} ${kb(n)}`).join(', '));
console.log('build: dist/ に出力しました');
