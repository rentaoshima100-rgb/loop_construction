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
 *   4. 各ページの本文を、あらかじめHTMLとして書き出す（プリレンダリング）。
 *      JavaScript を実行しない検索エンジンやAIのクローラーにも本文が読めるようにする
 *   5. Webフォントを「サイトで使う文字だけ」に削って自サイトから配信する（scripts/fonts.mjs）
 *   6. 大きい写真に、画面幅に合わせた小さい版（srcset）を付ける
 *   7. sitemap.xml / robots.txt を site.config.json から生成する
 *
 * ページのタイトルや説明文、公開URLは site.config.json で管理する。
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { transform } from 'esbuild';
import { buildFonts } from './scripts/fonts.mjs';

// React は本番用の動作で読み込む（プリレンダリングで開発用の警告を出さない）
process.env.NODE_ENV = 'production';
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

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
// 写真（webp）のURLには中身のハッシュを付ける（?v=…）。写真を差し替えたとき、見る人のブラウザに
// 保存された古い写真が出続けるのを防ぐ（.htaccess で画像は1か月保存させているため）
const versioned = (url) => {
  const file = join(ROOT, url.replace(/^\//, ''));
  must(existsSync(file), `写真が見つかりません: ${url}`);
  return `${url}?v=${createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 8)}`;
};
const jsx = m[1].replace(/(["'`])assets\//g, '$1/assets/')
  .replace(/(["'`])(\/assets\/[\w\/.-]+\.webp)\1/g, (_, q, u) => q + versioned(u) + q);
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
if (existsSync(join(ROOT, '.htaccess'))) cpSync(join(ROOT, '.htaccess'), join(DIST, '.htaccess'));
writeFileSync(join(DIST, appFile), app.code);
const reactVer = JSON.parse(readFileSync(join(ROOT, 'node_modules/react/package.json'), 'utf8')).version;
const vendor = [
  ['node_modules/react/umd/react.production.min.js', `assets/vendor/react-${reactVer}.min.js`],
  ['node_modules/react-dom/umd/react-dom.production.min.js', `assets/vendor/react-dom-${reactVer}.min.js`],
];
for (const [from, to] of vendor) cpSync(join(ROOT, from), join(DIST, to));

// ── 3a. Webフォント ─────────────────────────────────────────────────
// サイトに出てくる可能性のある文字（ページの元ファイル・404ページ・設定ファイル・JS無効時の案内）
const NOSCRIPT_TEXT = 'JavaScript が無効のため、メニューやお問い合わせフォームなど一部の機能が使えません。ページの移動は次のリンクをご利用ください。トップ';
const page404 = readFileSync(join(ROOT, '404.html'), 'utf8');
const fonts = await buildFonts({
  root: ROOT, outDir: join(DIST, 'assets/fonts'), publicPath: '/assets/fonts',
  universe: src + page404 + readFileSync(join(ROOT, 'site.config.json'), 'utf8') + NOSCRIPT_TEXT,
});
// 開発用の index.html は Google Fonts を読んでいる。公開用ではそれを外して、自前のフォントに置き換える
const googleFontsRe = /<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com" \/>\n<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin \/>\n<link href="https:\/\/fonts\.googleapis\.com\/css2\?[^"]+" rel="stylesheet" \/>\n?/;
const fontPreload = fonts.preload.map((href) => `<link rel="preload" as="font" type="font/woff2" href="${href}" crossorigin />`).join('\n');
{
  must(googleFontsRe.test(page404), '404.html に Google Fonts の読み込みが見つかりません');
  writeFileSync(join(DIST, '404.html'), page404.replace(googleFontsRe, () => `<style>${fonts.css}</style>\n`));
}

// ── 3b. 写真の出し分け（srcset）の対応表 ─────────────────────────────
// 「〇〇.webp」に「〇〇-640.webp」「〇〇-960.webp」がそろっていれば、幅つきの候補として並べる
function webpWidth(file) {
  const b = readFileSync(file);
  const chunk = b.toString('ascii', 12, 16);
  if (chunk === 'VP8 ') return b.readUInt16LE(26) & 0x3fff;
  if (chunk === 'VP8L') return 1 + (((b[22] & 0x3f) << 8) | b[21]);
  if (chunk === 'VP8X') return 1 + b.readUIntLE(24, 3);
  throw new Error('WebP の幅が読めません: ' + file);
}
const imgVariants = {};
{
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
  for (const file of walk(join(DIST, 'assets'))) {
    const m = file.match(/^(.*)-640\.webp$/);
    if (!m) continue;
    const baseFile = `${m[1]}.webp`, mid = `${m[1]}-960.webp`;
    if (!existsSync(baseFile) || !existsSync(mid)) continue;
    const url = (f) => versioned('/' + f.slice(DIST.length + 1).split('\\').join('/'));
    imgVariants[url(baseFile)] = `${url(file)} 640w, ${url(mid)} 960w, ${url(baseFile)} ${webpWidth(baseFile)}w`;
  }
}
// 下層ページ上部の写真の sizes（index.html の IMG_SIZES.hero と同じ値。先読みと実際の表示で違う版を読まないように）
const HERO_SIZES = '(max-width: 1040px) 66vw, 45vw';

// ── 4. ページごとのHTMLを作る ────────────────────────────────────────
const pages = cfg.pages;
for (const p of Object.values(pages)) if (p.preloadImage) p.preloadImage = versioned(p.preloadImage);
const urlOf = (key) => origin + pages[key].path;
const clientPages = Object.fromEntries(Object.entries(pages).map(([k, p]) => [k, {
  title: p.title, description: p.description, url: urlOf(k),
}]));

// ── 4a. 本文のプリレンダリング ───────────────────────────────────────
// アプリを Node 上で1ページずつ描画し、できあがったHTMLを取り出す。
// ブラウザ専用の機能（スクロール監視など）は表示後にしか動かないので、ここでは空の代用品で足りる。
const ssrCode = (await transform(jsx, {
  loader: 'jsx', jsx: 'transform', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment',
  format: 'iife', target: ['node18'], legalComments: 'none', charset: 'utf8',
})).code;
const ssrScript = new vm.Script(ssrCode, { filename: 'app.prerender.js' });

function prerender(key) {
  const noop = () => {};
  const location = { pathname: pages[key].path, hash: '', search: '', href: urlOf(key), origin };
  const sandbox = {
    React, ReactDOM: { createRoot: () => ({ render: noop }) }, console,
    // PC幅（メニューがすべてリンクとして並ぶレイアウト）で書き出す
    innerWidth: 1440, innerHeight: 900,
    __LOOP_PATH_ROUTING__: true, __LOOP_PAGES__: clientPages, __LOOP_IMG__: imgVariants,
    location, history: { pushState: noop, replaceState: noop }, navigator: { userAgent: 'prerender' },
    addEventListener: noop, removeEventListener: noop, scrollTo: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    document: {
      getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
      addEventListener: noop, removeEventListener: noop, body: { style: {} }, documentElement: { style: {} },
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  ssrScript.runInContext(sandbox);
  must(typeof sandbox.App === 'function', 'プリレンダリング: App が見つかりません（index.html の window.App = App を確認）');
  const body = renderToStaticMarkup(React.createElement(sandbox.App))
    .replace(/ data-nq-id="[^"]*"/g, '') // 修正依頼ツール用の目印は、書き出すHTMLには不要
    // 地図の埋め込みは書き出さない（文章を含まないうえ、描き直しの前後で二重に読み込んでしまう）
    .replace(/<iframe[\s\S]*?<\/iframe>/g, '');

  // 書き出した本文の最低限の検査（空のまま公開してしまうのを防ぐ）
  const h1 = (body.match(/<h1[\s>]/g) || []).length;
  const text = body.replace(/<[^>]+>/g, '');
  must(h1 === 1, `プリレンダリング: ${key} の <h1> が ${h1} 個です（1個にしてください）`);
  must(text.length > 300, `プリレンダリング: ${key} の本文がほとんどありません（${text.length}字）`);
  if (key !== 'home') must(text.includes(pages[key].label), `プリレンダリング: ${key} の本文にページ名「${pages[key].label}」がありません`);
  return { body, chars: text.length };
}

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
    p.preloadImage ? (imgVariants[p.preloadImage]
      ? `<link rel="preload" as="image" href="${p.preloadImage}" imagesrcset="${imgVariants[p.preloadImage]}" imagesizes="${HERO_SIZES}" fetchpriority="high" />`
      : `<link rel="preload" as="image" href="${p.preloadImage}" fetchpriority="high" />`) : '',
    fontPreload,
    `<script type="application/ld+json">${JSON.stringify(ld)}</script>`,
    `<script>window.__LOOP_PATH_ROUTING__=true;window.__LOOP_PAGES__=${JSON.stringify(clientPages).replace(/</g, '\\u003c')};window.__LOOP_IMG__=${JSON.stringify(imgVariants)};</script>`,
    cfg.gaMeasurementId ? [
      `<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(cfg.gaMeasurementId)}"></script>`,
      `<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${esc(cfg.gaMeasurementId)}');</script>`,
    ].join('\n') : '',
  ].filter(Boolean).join('\n');

  // JavaScript が動かない環境では、書き出した本文をそのまま見せる（動きの初期状態＝透明・ずらしも解除）
  const noscriptCss = [
    '#root[data-prerender]{visibility:visible}',
    '.reveal{opacity:1!important;transform:none!important}',
    '.reveal-image::after{display:none!important}',
    '.reveal-image img{transform:none!important}',
    '.mask-reveal-inner{transform:none!important;opacity:1!important}',
    '.passing-txt{opacity:1!important}',
  ].join('');

  must(googleFontsRe.test(html), 'index.html に Google Fonts の読み込みが見つかりません');
  html = html.replace(googleFontsRe, '');
  html = html.replace(styleRe, () => `${extraHead}\n<style>${fonts.css}${css}</style>\n<noscript><style>${noscriptCss}</style></noscript>`);

  // JavaScript が動かない環境向けの案内（本文はそのまま表示されるので、ページの最後に添える）
  const noscript = [
    '<noscript>',
    `<div style="max-width:720px;margin:0 auto;padding:16px 20px;line-height:1.9;font-size:14px">`,
    '<p>JavaScript が無効のため、メニューやお問い合わせフォームなど一部の機能が使えません。ページの移動は次のリンクをご利用ください。</p>',
    '<ul>',
    ...Object.entries(pages).map(([k, q]) => `<li><a href="${q.path}">${esc(k === 'home' ? `${cfg.siteName} トップ` : q.label)}</a></li>`),
    '</ul>',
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
  const pre = prerender(key);
  if (p.preloadImage && imgVariants[p.preloadImage]) {
    must(pre.body.includes(`sizes="${HERO_SIZES}"`) && pre.body.toLowerCase().includes(`srcset="${imgVariants[p.preloadImage]}"`.toLowerCase()),
      `${key}: 先読みする写真（${p.preloadImage}）の srcset / sizes が、ページ上の写真と一致しません`);
  }
  must(html.includes('<div id="root"></div>'), '<div id="root"></div> が見つかりません');
  html = html.replace('<div id="root"></div>', () => `<div id="root" data-prerender>${pre.body}</div>\n${noscript}`);

  const dir = key === 'home' ? DIST : join(DIST, p.path.replace(/^\/|\/$/g, ''));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
  return [html.length, pre.chars];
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
console.log(`build: fonts ${fonts.files}ファイル（最初に読む分 ${kb(fonts.hotBytes)}） / 出し分けする写真 ${Object.keys(imgVariants).length}枚`);
console.log('build: pages ' + sizes.map(([k, [n, chars]]) => `${k} ${kb(n)}（本文${chars}字）`).join(', '));
console.log('build: dist/ に出力しました');
