/**
 * Webフォントを「このサイトで使う文字だけ」に削って、自サイトから配信する。
 *
 * Google Fonts をそのまま読むと、日本語フォントは1ページで100個以上・1MB超のファイルになり、
 * スマホの回線では写真の読み込みと取り合いになって表示が遅くなる。
 * そこで、ビルドのたびに元のフォント（google/fonts の固定版）から必要な文字だけを切り出す。
 *
 *   よく使う文字（font-usage.json に記録）… 1書体1ファイルにまとめ、最初に読む
 *   それ以外のサイト内の文字 …………………… 小分けにして、その文字が画面に出たときだけ読む
 *
 * 文言を変えて新しい漢字が増えても、ビルドし直せば自動で含まれる（表示が崩れることはない）。
 * よく使う文字の記録を更新したいときは scripts/measure-font-usage.mjs を実行する（README 参照）。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// 元フォントの取得先（google/fonts の固定コミット）と、改ざん・取り違え防止のハッシュ
const GF_COMMIT = '38f49ace70adb7c6cfa5953562eba3fd59a01cb7';
const SOURCES = {
  'ShipporiMincho-Regular.ttf':  ['ofl/shipporimincho/ShipporiMincho-Regular.ttf', '769b5269f0f9bc6534b352c0e6bd856a566e03ff788f107191c2d835863570b2'],
  'ShipporiMincho-Medium.ttf':   ['ofl/shipporimincho/ShipporiMincho-Medium.ttf', '700e505afc4cded2338eba29478a041e04c1c2ea5114fbb3e0b04e76c302c5d8'],
  'ShipporiMincho-SemiBold.ttf': ['ofl/shipporimincho/ShipporiMincho-SemiBold.ttf', 'bc7925544894a91466449adb73c6d943f50c3e53eb1c74d0673fe2dbafcd4d2d'],
  'ShipporiMincho-Bold.ttf':     ['ofl/shipporimincho/ShipporiMincho-Bold.ttf', '63bc4eddc74793f671c3ab827c5175e773ffbe569d0bf50ee65375ea9e3bc286'],
  'ZenKakuGothicNew-Regular.ttf': ['ofl/zenkakugothicnew/ZenKakuGothicNew-Regular.ttf', 'b840cd07a67d89cacca44249ae49aa99ee7640eb5ce623be8d8983d6aabac801'],
  'ZenKakuGothicNew-Bold.ttf':    ['ofl/zenkakugothicnew/ZenKakuGothicNew-Bold.ttf', '0081cedabc4921982fcd061f845a005664ac7fb642af2dd34b4007bc63ccd235'],
  'CormorantGaramond[wght].ttf':        ['ofl/cormorantgaramond/CormorantGaramond%5Bwght%5D.ttf', 'b20b7d9626dd956b2c5e558692ad328b1f19e3275e2782db4fa07670d83f35e0'],
  'CormorantGaramond-Italic[wght].ttf': ['ofl/cormorantgaramond/CormorantGaramond-Italic%5Bwght%5D.ttf', '0f48ea6abb2084537854f7174c470991a463b13036309e3b50a81511611c530d'],
  'JetBrainsMono[wght].ttf': ['ofl/jetbrainsmono/JetBrainsMono%5Bwght%5D.ttf', '48715a42ec242c21e9f02692891e147d022299a52e48d5e413e1a942193ffeda'],
};
const LICENSES = {
  'ShipporiMincho-OFL.txt': 'ofl/shipporimincho/OFL.txt',
  'ZenKakuGothicNew-OFL.txt': 'ofl/zenkakugothicnew/OFL.txt',
  'CormorantGaramond-OFL.txt': 'ofl/cormorantgaramond/OFL.txt',
  'JetBrainsMono-OFL.txt': 'ofl/jetbrainsmono/OFL.txt',
};

// 配信する書体。太さ・スタイルの組み合わせは、これまで Google Fonts で読んでいたものと同じにしてある
// （CSS の太さの当てはめで、Zen Kaku の 600 は 700 に、JetBrains Mono の 700 は 600 になる。従来どおり）
const FACES = [
  { id: 'mincho-400', family: 'Shippori Mincho', weight: 400, style: 'normal', file: 'ShipporiMincho-Regular.ttf' },
  { id: 'mincho-500', family: 'Shippori Mincho', weight: 500, style: 'normal', file: 'ShipporiMincho-Medium.ttf' },
  { id: 'mincho-600', family: 'Shippori Mincho', weight: 600, style: 'normal', file: 'ShipporiMincho-SemiBold.ttf' },
  { id: 'mincho-700', family: 'Shippori Mincho', weight: 700, style: 'normal', file: 'ShipporiMincho-Bold.ttf' },
  { id: 'zen-400', family: 'Zen Kaku Gothic New', weight: 400, style: 'normal', file: 'ZenKakuGothicNew-Regular.ttf' },
  { id: 'zen-700', family: 'Zen Kaku Gothic New', weight: 700, style: 'normal', file: 'ZenKakuGothicNew-Bold.ttf' },
  { id: 'cormorant-400', family: 'Cormorant Garamond', weight: 400, style: 'normal', file: 'CormorantGaramond[wght].ttf', axes: { wght: 400 } },
  { id: 'cormorant-400i', family: 'Cormorant Garamond', weight: 400, style: 'italic', file: 'CormorantGaramond-Italic[wght].ttf', axes: { wght: 400 } },
  { id: 'mono-400', family: 'JetBrains Mono', weight: 400, style: 'normal', file: 'JetBrainsMono[wght].ttf', axes: { wght: 400 } },
  { id: 'mono-600', family: 'JetBrains Mono', weight: 600, style: 'normal', file: 'JetBrainsMono[wght].ttf', axes: { wght: 600 } },
];

// 残す OpenType 機能。harfbuzz（hb-subset）の既定の一覧と同じで、Google Fonts が配信しているものとも一致する。
// 「palt」（かな・約物の詰め）はここに含まれない。サイトの CSS は palt を指定しているが、
// Google Fonts 経由では効いていなかったため、残すと見出しの「」などが詰まって見た目が変わってしまう。
const KEEP_FEATURES = ['abvf', 'abvm', 'abvs', 'akhn', 'blwf', 'blwm', 'blws', 'calt', 'ccmp', 'cfar', 'cjct', 'clig', 'cswh', 'curs',
  'dist', 'dnom', 'dtls', 'fin2', 'fin3', 'fina', 'flac', 'frac', 'half', 'haln', 'init', 'isol', 'jalt', 'kern', 'liga', 'ljmo',
  'lnum', 'locl', 'ltra', 'ltrm', 'mark', 'med2', 'medi', 'mkmk', 'mset', 'nukt', 'numr', 'pnum', 'pref', 'pres', 'pstf', 'psts',
  'rand', 'rclt', 'rkrf', 'rlig', 'rphf', 'rtla', 'rtlm', 'rvrn', 'tjmo', 'tnum', 'valt', 'vatu', 'vchw', 'vert', 'vjmo', 'vkrn',
  'vpal', 'vrt2', 'vrtr'];

// 最初の表示で使う書体（ページ上部の見出しと本文）。<link rel="preload"> で先に読み始める
const PRELOAD = ['mincho-600', 'zen-400'];
// 予備ファイル1つあたりの文字数
const CHUNK = 120;

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function fetchSource(cacheDir, name, path) {
  const dest = join(cacheDir, name);
  if (!existsSync(dest)) {
    const url = `https://raw.githubusercontent.com/google/fonts/${GF_COMMIT}/${path}`;
    console.log(`fonts: 元フォントを取得 ${name}`);
    // curl はプロキシ設定（HTTPS_PROXY）をそのまま使えるので、社内回線や CI でも通る
    execFileSync('curl', ['-sSfL', '--retry', '3', '-o', dest, url], { stdio: 'inherit' });
  }
  return dest;
}

function loadSource(cacheDir, name) {
  const [path, hash] = SOURCES[name];
  const file = fetchSource(cacheDir, name, path);
  const buf = readFileSync(file);
  if (sha256(buf) !== hash) throw new Error(`fonts: ${name} の中身が想定と違います（.font-cache を消して再実行してください）`);
  return buf;
}

// フォントに入っている文字の一覧（cmap）
function cmapOf(fontkit, buf) {
  const f = fontkit.create(buf);
  return new Set(f.characterSet);
}

// CSS の太さの当てはめ（CSS Fonts Level 4 の手順）で、指定された太さに使われる書体を選ぶ
function matchFace(faces, family, weight, style) {
  let cands = faces.filter((f) => f.family === family && f.style === style);
  if (!cands.length) cands = faces.filter((f) => f.family === family && f.style === 'normal'); // 斜体が無ければ通常体を傾けて使う
  if (!cands.length) return null;
  const ws = cands.map((f) => f.weight);
  let pick;
  const up = (from) => ws.filter((w) => w >= from).sort((a, b) => a - b)[0];
  const down = (from) => ws.filter((w) => w <= from).sort((a, b) => b - a)[0];
  if (weight >= 400 && weight <= 500) pick = [up(weight) <= 500 ? up(weight) : undefined, down(weight), up(weight)].find((w) => w !== undefined);
  else if (weight < 400) pick = down(weight) ?? up(weight);
  else pick = up(weight) ?? down(weight);
  return cands.find((f) => f.weight === pick);
}

// 連続する文字コードをまとめて unicode-range の書式にする
function unicodeRange(cps) {
  const s = [...cps].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    const hex = (n) => n.toString(16).toUpperCase();
    out.push(i === j ? `U+${hex(s[i])}` : `U+${hex(s[i])}-${hex(s[j])}`);
    i = j;
  }
  return out.join(',');
}

/**
 * @param {object} o
 * @param {string} o.root        リポジトリのルート
 * @param {string} o.outDir      出力先（dist/assets/fonts）
 * @param {string} o.publicPath  公開URLでのパス（/assets/fonts）
 * @param {string} o.universe    サイトに出てくる可能性のある文字（index.html などの全文）
 */
export async function buildFonts({ root, outDir, publicPath, universe }) {
  const subsetFont = (await import('subset-font')).default;
  const fontkit = require('fontkit');
  const cacheDir = join(root, '.font-cache');
  mkdirSync(join(cacheDir, 'out'), { recursive: true });
  mkdirSync(outDir, { recursive: true });

  const usage = JSON.parse(readFileSync(join(root, 'font-usage.json'), 'utf8')).usage;

  // 元フォントの読み込み（同じファイルを2書体で使う場合があるので名前ごとに1回）
  const bufs = {};
  for (const f of FACES) bufs[f.file] ??= loadSource(cacheDir, f.file);
  const cmaps = {};
  for (const f of FACES) cmaps[f.id] = cmapOf(fontkit, bufs[f.file]);

  // ── よく使う文字：計測結果（フォント指定・太さ・スタイルごとの文字）を、実際に描かれる書体へ振り分ける
  const hot = Object.fromEntries(FACES.map((f) => [f.id, new Set()]));
  for (const [key, chars] of Object.entries(usage)) {
    const [stack, weight, style] = key.split('|');
    const families = stack.split(',').map((s) => s.trim());
    for (const ch of chars) {
      const cp = ch.codePointAt(0);
      for (const fam of families) {
        const face = matchFace(FACES, fam, Number(weight), style);
        if (face && cmaps[face.id].has(cp)) { hot[face.id].add(cp); break; }
      }
    }
  }

  // ── サイト内のすべての文字（予備）：英数字・記号・かなは常に含める
  const base = [];
  for (let c = 0x20; c <= 0x7e; c++) base.push(c);
  for (let c = 0x3000; c <= 0x30ff; c++) base.push(c); // 和文の句読点・かぎ括弧・ひらがな・カタカナ
  for (let c = 0xff01; c <= 0xff5e; c++) base.push(c); // 全角英数・記号
  base.push(0xa0, 0xa9, 0xd7, 0x2010, 0x2013, 0x2014, 0x2015, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2025, 0x2026, 0x2192, 0x203b);
  const all = new Set(base);
  for (const ch of universe) { const cp = ch.codePointAt(0); if (cp >= 0x20) all.add(cp); }

  const rules = [];
  const preload = [];
  let hotBytes = 0, files = 0;

  async function emit(face, cps, tag) {
    if (!cps.size) return null;
    const text = String.fromCodePoint(...[...cps].sort((a, b) => a - b));
    // 同じ元フォント・同じ文字なら前回の結果を使う（ビルドを速くする）
    const key = sha256(`v2|${SOURCES[face.file][1]}|${JSON.stringify(face.axes || {})}|${text}`).slice(0, 16);
    const cached = join(cacheDir, 'out', `${key}.woff2`);
    let out;
    if (existsSync(cached)) out = readFileSync(cached);
    else {
      out = await subsetFont(bufs[face.file], text, { targetFormat: 'woff2', keepFeatures: KEEP_FEATURES, ...(face.axes ? { variationAxes: face.axes } : {}) });
      writeFileSync(cached, out);
    }
    const name = `${face.id}-${tag}.${sha256(out).slice(0, 10)}.woff2`;
    writeFileSync(join(outDir, name), out);
    files++;
    rules.push(`@font-face{font-family:"${face.family}";font-style:${face.style};font-weight:${face.weight};font-display:swap;` +
      `src:url(${publicPath}/${name}) format("woff2");unicode-range:${unicodeRange(cps)}}`);
    return { name, bytes: out.length };
  }

  for (const face of FACES) {
    const cmap = cmaps[face.id];
    // 空白（半角・ノーブレーク・全角）は記録に残らないが、どの文章にも出てくるので必ず最初のファイルに入れる
    const h = new Set([...hot[face.id], 0x20, 0xa0, 0x3000].filter((cp) => cmap.has(cp)));
    const r = await emit(face, h, 'main');
    if (r) { hotBytes += r.bytes; if (PRELOAD.includes(face.id)) preload.push(`${publicPath}/${r.name}`); }
    // 予備：よく使う文字以外を、文字コード順に小分けにする
    const rest = [...all].filter((cp) => cmap.has(cp) && !h.has(cp)).sort((a, b) => a - b);
    for (let i = 0; i < rest.length; i += CHUNK) await emit(face, new Set(rest.slice(i, i + CHUNK)), `x${i / CHUNK + 1}`);
  }

  // ライセンス（SIL Open Font License）を同梱する
  mkdirSync(join(outDir, 'licenses'), { recursive: true });
  for (const [name, path] of Object.entries(LICENSES)) {
    const dest = join(cacheDir, name);
    if (!existsSync(dest)) execFileSync('curl', ['-sSfL', '--retry', '3', '-o', dest, `https://raw.githubusercontent.com/google/fonts/${GF_COMMIT}/${path}`]);
    copyFileSync(dest, join(outDir, 'licenses', name));
  }

  // 指定された文字のうち、どのフォントにも無いもの（記号など）は、端末のフォントで表示される
  return { css: rules.join(''), preload, files, hotBytes };
}
