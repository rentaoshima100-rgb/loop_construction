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
| `.github/workflows/deploy-sakura.yml` | main に push すると、ビルドしてさくらへ自動反映 |

## 修正の流れ

1. `index.html` を修正する
2. 手元で確認する（下の「手元での確認」）
3. main に push する → GitHub Actions がビルドして、さくらの `www` に反映する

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
- `sitemap.xml`・`robots.txt` を生成

## ページを増やす・タイトルを変えるとき

`site.config.json` の `pages` を編集する。ページを増やす場合は、`index.html` の `ROUTES` と `Shell` にも同じ名前を足す。

## GA4・Search Console

`site.config.json` の次の項目に値を入れると、ビルド時に全ページへ入る（空のままなら何も入らない）。

- `gaMeasurementId`: GA4 の測定ID（`G-XXXXXXXXXX`）
- `googleSiteVerification`: Search Console の所有権確認（HTMLタグ方式）の `content` の値

## 自動反映に必要な設定（初回だけ）

GitHub の Settings → Secrets and variables → Actions に登録する。

- `FTP_SERVER`: `kabuloop.sakura.ne.jp`
- `FTP_USERNAME`: `kabuloop`
- `FTP_PASSWORD`: さくらのサーバパスワード（会員メニューのパスワードとは別）

`FTP_PASSWORD` が未登録の間は、ビルドだけ行い、さくらへの反映はスキップする。
