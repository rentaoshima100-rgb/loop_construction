#!/bin/sh
# さくらのサーバー側で1時間ごとに動く、自動反映スクリプト（CRON から実行）
#
#   GitHub の sakura-live ブランチ（ビルド済みの公開用ファイル）に新しい版があれば、取りに行って www に反映する。
#   - 中身を検査し、1つでもおかしければ何も変えずに終わる
#   - サーバーにあるファイルは消さない（追加と上書きだけ）。asiakouryujigyou などの別フォルダには触らない
#   - パスワードや鍵は使わない（公開リポジトリを読むだけ）
#
# 置き場所: /home/kabuloop/www/_deploy/pull.sh（.htaccess で外からは見えない）
# 記録:     /home/kabuloop/deploy/log.txt
# このファイルを直したときは、さくらのファイルマネージャーで上書きする（自動では更新されない）
set -u
umask 022
PATH=/usr/local/bin:/usr/bin:/bin; export PATH
REPO=rentaoshima100-rgb/loop_construction
BRANCH=sakura-live
WWW="${LOOP_WWW:-$HOME/www}"
WORK="${LOOP_WORK:-$HOME/deploy}"

mkdir -p "$WORK" || exit 1
LOG="$WORK/log.txt"
say() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >> "$LOG"; }
stop() { say "中止: $*（サイトは変更していません）"; exit 1; }

# 二重に動かないようにする（前回が途中で落ちて残った場合は、2時間で解除）
LOCK="$WORK/lock"
[ -d "$LOCK" ] && [ -n "$(find "$LOCK" -prune -mmin +120 2>/dev/null)" ] && rmdir "$LOCK"
mkdir "$LOCK" 2>/dev/null || exit 0
trap 'rm -rf "$WORK/tmp"; rmdir "$LOCK" 2>/dev/null' EXIT
trap 'exit 1' HUP INT TERM

get() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL --retry 2 --connect-timeout 20 --max-time 300 -o "$2" "$1"
  else fetch -q -T 60 -o "$2" "$1"; fi
}

# 新しい版があるか
rm -rf "$WORK/tmp"; mkdir -p "$WORK/tmp/new" || exit 1
get "https://raw.githubusercontent.com/$REPO/$BRANCH/version.txt" "$WORK/tmp/version.txt" || stop "GitHub から版の情報を取れませんでした"
[ -f "$WORK/current.txt" ] && cmp -s "$WORK/tmp/version.txt" "$WORK/current.txt" && exit 0

# 取得して展開
get "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" "$WORK/tmp/site.tar.gz" || stop "ファイルを取れませんでした"
tar -xzf "$WORK/tmp/site.tar.gz" -C "$WORK/tmp/new" --strip-components 1 || stop "ファイルを展開できませんでした"
NEW="$WORK/tmp/new"

# 検査
[ -z "$(find "$NEW" ! -type f ! -type d)" ] || stop "通常のファイル以外が含まれています"
for f in index.html company/index.html business/index.html works/index.html news/index.html recruit/index.html privacy/index.html 404.html; do
  tail -c 200 "$NEW/$f" 2>/dev/null | grep -q '</html>' || stop "$f が欠けています"
done
[ -s "$NEW/.htaccess" ] && [ -s "$NEW/version.txt" ] && [ -s "$NEW/MANIFEST" ] || stop "必要なファイルがありません"
(cd "$NEW" && find . -type f ! -name MANIFEST | LC_ALL=C sort | xargs cksum) > "$WORK/tmp/check.txt"
cmp -s "$WORK/tmp/check.txt" "$NEW/MANIFEST" || stop "ファイルの中身が一致しません"
rm -f "$NEW/MANIFEST"
[ ! -e "$NEW/_deploy" ] && [ ! -e "$NEW/_old_site_2017" ] && [ ! -e "$NEW/asiakouryujigyou" ] || stop "触ってはいけないフォルダが含まれています"
chmod -R u=rwX,go=rX "$NEW"

# 反映。中身が変わったものだけ、1つずつ置き換える。画像・JS を先、ページを後にして、途中でも表示が崩れないようにする
put() {
  if cmp -s "$NEW/$1" "$WWW/$1"; then return 0; fi
  mkdir -p "$(dirname "$WWW/$1")" && cp -p "$NEW/$1" "$WWW/$1.deploytmp" && mv -f "$WWW/$1.deploytmp" "$WWW/$1" || return 1
  echo "$1" >> "$WORK/tmp/changed.txt"
}
: > "$WORK/tmp/changed.txt"
(cd "$NEW" && find assets -type f; cd "$NEW" && find . -type f ! -path './assets/*' ! -name version.txt | sed 's|^\./||') > "$WORK/tmp/files.txt"
echo version.txt >> "$WORK/tmp/files.txt"
while IFS= read -r f; do
  put "$f" || { say "失敗: $f を書き込めませんでした（次回やり直します）"; exit 1; }
done < "$WORK/tmp/files.txt"

cp "$NEW/version.txt" "$WORK/current.txt"
say "反映しました: $(tr '\n' ' ' < "$NEW/version.txt")/ 変更 $(wc -l < "$WORK/tmp/changed.txt" | tr -d ' ') ファイル"
tail -n 500 "$LOG" > "$WORK/tmp/log" && cat "$WORK/tmp/log" > "$LOG"
exit 0
