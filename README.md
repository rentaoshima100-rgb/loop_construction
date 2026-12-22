# 株式会社ループ コーポレートサイト

公開先: https://kabuloop.sakura.ne.jp/ （さくらのレンタルサーバ）

## ファイルの役割

| ファイル | 役割 |
| --- | --- |
| `index.html` | サイト本体（開発用の元ファイル）。文言・デザインの修正はここ |
| `site.config.json` | 公開URL、ページごとのタイトル・説明文、GA4 などの設定 |
| `build.mjs` | 公開用ファイル（`dist/`）を作るビルド |
| `.htaccess` | https 転送、旧HPからの転送、キャッシュ・圧縮の設定 |
| `404.html` | 存在しないページ用 |
| `assets/` | 画像 |
| `.github/workflows/deploy-sakura.yml` | main に push すると、ビルドして公開用ブランチ（sakura-live）に置く |
| `server/pull.sh` | さくら側で1時間ごとに動き、新しい版を取り込むスクリプト |

## 修正の流れ

1. `index.html` を修正する
2. 手元で確認する（下の「手元での確認」）
3. main に push する → 1時間以内に、さくらの `www` へ自動で反映される

## 手元での確認

開発中（ビルドなし）。`index.html` をそのまま表示する。ページは `#company` のようなハッシュで切り替わる。

```
python -m http.server 8777 --bind 127.0.0.1
```

公開されるものと同じ状態で確認する（`/company/` のような実URLで動く）。

```
npm install      # 初回だけ
npm run build
npm run preview  # http://127.0.0.1:8778/
```

## 公開用ビルドでしていること

- JSX をあらかじめ JavaScript に変換・圧縮（ブラウザ内での変換をやめ、表示を速くする）
- React を自サイトから配信（外部CDNに頼らない）
- ページごとのHTMLを出力（`/`、`/company/`、`/business/`、`/works/`、`/news/`、`/recruit/`、`/privacy/`）。
  title・description・canonical・OGP・構造化データをページ別に入れる
- 各ページの本文をあらかじめHTMLとして書き出す（プリレンダリング）。
  JavaScript を実行しない検索エンジンやAIのクローラーにも本文が読める。
  書き出した本文は、ブラウザが画面幅に合わせて描き直すまで隠してある（`#root[data-prerender]`）。
  `<h1>` が1個でない・本文が空、といった場合はビルドがエラーで止まる
- Webフォントを「サイトで使う文字だけ」に削って自サイトから配信（`scripts/fonts.mjs`）。
  Google Fonts のままだと日本語フォントが1ページで100ファイル超・1MB超になり、スマホで写真の表示が遅れるため。
  元フォントは google/fonts の固定版を初回ビルド時に `.font-cache/` へ取得する（以降は再利用）。
  文言を変えて新しい漢字が増えても、ビルドし直せば自動で含まれる。
  よく使う文字の記録（`font-usage.json`）は、大きく文言を変えたときに `npm run fonts:measure` で更新すると、最初に読むファイルが最適になる（古くても表示は崩れない）
- 大きい写真には 640px・960px の小さい版を付け、画面幅に合うものだけを読ませる（srcset）。
  新しく大きい写真を追加するときは `scripts/make-image-variants.py` で3サイズを作る
- `sitemap.xml`・`robots.txt` を生成

## ページを増やす・タイトルを変えるとき

`site.config.json` の `pages` を編集する。ページを増やす場合は、`index.html` の `ROUTES` と `Shell` にも同じ名前を足す。

## GA4・Search Console

`site.config.json` の次の項目に値を入れると、ビルド時に全ページへ入る（空のままなら何も入らない）。

- `gaMeasurementId`: GA4 の測定ID（`G-XXXXXXXXXX`）
- `googleSiteVerification`: Search Console の所有権確認（HTMLタグ方式）の `content` の値

## 自動反映のしくみ

1. main に push すると、GitHub Actions がビルドして、公開用ファイルを `sakura-live` ブランチに置く（1〜2分）
2. さくらのサーバーが毎時6分に `sakura-live` を見に行き、新しい版があれば検査してから `www` に反映する（CRON で `server/pull.sh` を実行）

push から公開まで最大1時間ほど。さくらの CRON は1時間に1回までのため、これより短くはできない。
急ぐときは `npm run build` の `dist/` を zip にして、さくらのファイルマネージャーで上げて解凍する。

- 今どの版が公開されているか: https://kabuloop.sakura.ne.jp/version.txt （1行目が main のコミット番号）
- 記録: サーバーの `/home/kabuloop/deploy/log.txt`。実行時のエラーは `www/_deploy/cron.txt`（外からは見えない）
- 止めるとき: さくらのコントロールパネル → スクリプト設定 → CRON設定 で停止する
- `server/pull.sh` を直したときは、ファイルマネージャーで `www/_deploy/pull.sh` を上書きする（自動では更新されない）
- GitHub からの FTP・SSH は使わない。さくらの国外IPアドレスフィルターが有効で、海外にある GitHub からの接続は拒否されるため
