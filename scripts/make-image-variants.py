#!/usr/bin/env python3
"""
大きい写真から、画面の幅に合わせて出し分けるための小さい版を作る。

  元画像（JPG）→ assets/〇〇.webp（最大1280px） / 〇〇-960.webp / 〇〇-640.webp

ページ側は、ビルド時にこの3つを見つけて srcset（画面幅に応じた出し分け）を付ける。
スマホでは 960px 版、パソコンでは表示サイズに合う版が読まれる。

使い方（Pillow が必要: pip install Pillow）:
  python3 scripts/make-image-variants.py 元画像.jpg assets/biz/renovation-scaffold.webp [元画像2.jpg 出力2.webp ...]

新しく大きい写真を追加するときは、このスクリプトで作ってから index.html で参照する。

元の写真が小さい（幅 1000px 未満）ときは、先に2倍に拡大してから渡すと、スマホでの粗さが目立たなくなる。
office-meeting・new-construction-formwork・pub-sumieoka-2 は、OpenCV の EDSR（細部を描き足さず、
輪郭とブロックノイズを整える方式。顔立ちは変わらない）で2倍にし、画質82で保存した。
（幅 1000px 以下の写真は小さい版を作らず、そのまま WebP にするだけで十分）
"""
import sys
from pathlib import Path
from PIL import Image, ImageOps

QUALITY = 75   # 2倍に拡大して見比べても元画像との差がほぼ分からない値
WIDTHS = (640, 960)
MAX = 1280


def save(im, w, dest):
    if im.width > w:
        im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    im.save(dest, 'WEBP', quality=QUALITY, method=6)
    return dest.stat().st_size // 1024, im.width


def main(pairs):
    for src, out in pairs:
        im = ImageOps.exif_transpose(Image.open(src)).convert('RGB')
        out = Path(out)
        kb, w = save(im, MAX, out)
        print(f'{out}  {w}px {kb}KB')
        if im.width > 1000:
            for vw in WIDTHS:
                dest = out.with_name(f'{out.stem}-{vw}.webp')
                kb, w = save(im, vw, dest)
                print(f'{dest}  {w}px {kb}KB')


if __name__ == '__main__':
    args = sys.argv[1:]
    if not args or len(args) % 2:
        sys.exit(__doc__)
    main(list(zip(args[0::2], args[1::2])))
