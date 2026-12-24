---
name: verify-first-slice
description: >
  最初の1本を手元のVoidと使い捨てD1で確かめる手順。
  first sliceの実装や検査を変えたPRを出す前に、X01・X02と公演カタログの
  CX-01・CX-02をPlaywrightで通し、X03の証跡を残すときに使う。
  Cloudflareのアカウントと本番へは接続しない。
---

# 最初の1本を手元で確かめる

この手順は、手元のVoidと使い捨てD1だけで、招待から2人目の参加、公演、申込、Push送信に加えて、ツアーと2公演の確定、公演変更の印、セトリの貼り付けを確かめる。Cloudflareのアカウント、本番、結合検証、AWS、Neon、実際のPush配信先には接続しない。

## 確かめる観点

| 観点ID | この手順での確かめ方 |
|---|---|
| X01 | `tests/e2e/first-slice/two-user.spec.ts`の1件目。2つのbrowser contextで、オーナーの登録、招待、2人目の参加、公演、申込、受取済み、オーナーの読み取り、入り直しを通す |
| CX-01 | 同じファイルの2件目。オーナーがツアーと2公演を確定し、2人目が画面から会場を直す。オーナーのホームと一覧に「変更あり」が出て、2人目には出ず、オーナーが公演の画面を開くと消える |
| CX-02 | 同じファイルの3件目。2人目がセトリを貼って保存し、オーナーが同じ曲名・順序・メモを見る |
| X02 | 同じファイルの4件目。同じブラウザで利用者を替え、Bの端末にだけ結果発表を送る。手元の受け手で回数と本文を確かめる |
| X03 | この手順どおりに起動、試験、後片づけを行い、使った観点と結果を`node_modules/.cache/first-slice-verify/`に残す |

先に`pnpm test:integration`を通す。Voidのhandler、手元D1、Cron、WebPushをブラウザなしで確かめ、E2Eが落ちたときに層を分ける。統合試験とE2Eは同時に動かさない。どちらも`.void/dev-trigger-token`と`.void/local-d1.json`を使うため、片方が終わってから次を始める。

## グッズを手で確かめる

この節は、グッズリストの画面を人が触って確かめる順番である。Cloudflareのアカウント、本番、結合検証へ接続する手順ではない。本番でだけ確かめるiPhoneの項目は、次の「本番で人が確かめる項目」に分ける。

確かめる前に、2人が入ったグループ、ツアーに紐づく公演1つ、複数の品目が写った公式一覧のスクショ1枚を用意する。1人目をA、2人目をBとする。

手元で確かめるときは、統合試験とE2Eが動いていないことを確かめてから、`node tests/support/first-slice/void-server.ts`を実行する。`YOIN_E2E_LISTENING_ON_PORT=<ポート>`が出たら、`http://localhost:<ポート>`をブラウザで開く。使い捨ての秘密の値、手元D1、手元R2は起動側が用意する。はじめの登録の合言葉は`node_modules/.cache/void-e2e-server.json`の`setupPassphrase`をその端末でだけ読み、ログやPRに写さない。Aを最初のオーナーとして登録し、AのグループへBを招待して参加させる。Aがツアーと公演を作る。2人の操作は、2つのブラウザか2つのプロファイルを使う。試験データを手でSQLへ入れない。終わったら`Ctrl+C`で開発サーバーを止める。起動側が使い捨てD1とサーバー情報を片づける。Cloudflareのアカウントと本番へは接続しない。

1. Aが公演の画面からグッズを開き、「品目を追加」で公式一覧のスクショを選ぶ。枠をドラッグし、四隅のつまみで大きさを変えて1品目だけを囲み、品名と価格を入れ、登録先は「ツアー」を選んで確定する。「同じスクショで次を切り抜く」から2品目目を切り抜き、同じく登録先は「ツアー」を選んで確定する。グッズリストに2件とも、切り抜いた写真つきで出ることを確かめる。
2. Aが写真を付けずに品名と価格だけを入れ、登録先を「この公演」に変えて確定する。グッズリストで「この公演」を選び、写真の代わりに品名の頭文字の絵が出ることを確かめる。
3. Bがグッズリストを開き、1件目に欲しい数2点、2件目に欲しい数1点を入れる。両方で購入担当をAにする。品目の詳しい画面を閉じたあと、リストで欲しい数の合計と担当が見えることを確かめる。
4. Aが買う物を開く。品目ごとの数と金額、頼んだ人ごとの数を確かめる。上の「売り切れを除いた合計」と「全品の合計」が、入れた数と価格どおりに出ることを確かめる。
5. Aが2件目に「売り切れ」を付ける。「売り切れを除いた合計」から2件目の金額が抜け、「全品の合計」は変わらないことを確かめる。1件目に「買えた」を付ける。
6. Bが頼んだ物を開く。自分が頼んだ品目だけが出ること、担当のA、「買えた」「売り切れ」の印、合計が出ることを確かめる。
7. Aが公演の編集画面を開く。グッズが残っているので消せない理由が出て、「公演を削除」が出ないことを確かめる。理由は「公演限定グッズが1件、中身のあるグッズリストが1件」であることを確かめる。
8. 画像の停止中だけ、グッズリスト、買う物、頼んだ物を開き、「今月は画像を表示できません」が出て、写真が表示されないことを確かめる。停止中でないときは、この項目を未確認のまま残す。停止状態を作るために本番やCloudflareのアカウントへ接続しない。

## 本番で人が確かめる項目

最初の1本のAH-01とAH-02は、この手順の自動確認では動かさない。大関さんが本番で確かめる項目として残す。Devinやほかのエージェントは、この項目のために本番やCloudflareのアカウントへ接続しない。

### AH-01

- 確かめること: iPhoneのホーム画面のyoinで、過去の公演に「行った」を押すと、ホームの棚に半券が出る
- 要るデータ: 過去の日付の公演1つ
- 誰が作るか: 大関さん
- 期待結果: 棚の先頭に半券が出る。記録が無ければ「記録を書く」が出る
- 要件: AC-07

### AH-02

- 確かめること: 2つ目のアカウントを同行者に入れて保存すると、もう一方の公演の画面に知らせが出て、押すと参戦ができる
- 要るデータ: 2人が入ったグループの、今日か過去の公演1つ
- 誰が作るか: 大関さん（2人目として操作）
- 期待結果: 1人目の保存後に2人目へ知らせが出る。押すと2人目の参戦ができ、人数が増える
- 要件: AC-08

グッズのAH-01〜AH-03（`docs/tests/merch.md`）も、この手順の自動確認では動かさない。大関さんがiPhoneのホーム画面のyoinで本番を触って確かめる。Devinやほかのエージェントは、この項目のために本番やCloudflareのアカウントへ接続しない。

### グッズのAH-01

- 確かめること: iPhoneのホーム画面のyoinで、公式のグッズ一覧のスクショから品目を切り抜いて確定する
- 要るデータ: ツアーのある公演1つと、グッズ一覧のスクショ1枚
- 誰が作るか: 大関さん
- 手順: 大関さんが公演の画面からグッズを開き、「品目を追加」でスクショを選ぶ。指で枠を動かし、四隅のつまみで大きさを変えて品目を囲み、品名と価格を入れて確定する。
- 期待結果: グッズリストに写真つきで出る。指で枠を動かし、四隅で大きさを変えられる
- 要件: AC-07

### グッズのAH-02

- 確かめること: 2つ目のアカウントで欲しい数を入れ、1つ目を担当にして「売り切れ」を付けると、2つ目の頼んだ物に印が出る
- 要るデータ: 2人が入ったグループの公演1つ
- 誰が作るか: 大関さん（2人目として操作）
- 手順: 大関さんがiPhoneで2つ目のアカウントに入り、グッズリストで欲しい数を入れて1つ目のアカウントを購入担当にする。1つ目のアカウントに入り直し、買う物でその品目に「売り切れ」を付ける。2つ目のアカウントに入り直し、頼んだ物を開く。
- 期待結果: 2つ目の頼んだ物に「売り切れ」が出る
- 要件: AC-08

### グッズのAH-03

- 確かめること: iPhoneで撮った写真（HEIC）を選んでも、切り抜いて上げられる
- 要るデータ: iPhoneのカメラで撮った写真1枚
- 誰が作るか: 大関さん
- 手順: 大関さんがiPhoneのホーム画面のyoinで品目の追加を開き、撮った写真を選ぶ。指で枠を動かして切り抜き、品名と価格を入れて確定する。
- 期待結果: 読めない写真のエラーが出ず、切り抜いて確定できる。グッズリストに写真が出る
- 要件: AC-09

## 試験データの用意

試験データを手でSQLへ入れない。既存の起動側と試験が、実行ごとに空の使い捨てD1へ用意する。

| データ | 用意する場所 |
|---|---|
| 本体D1と送信記録用D1のmigration | `scripts/test-integration.ts`と`tests/support/first-slice/void-server.ts`が、起動時に両方の手元D1へ適用する |
| 統合試験のユーザー、購読、予約 | `tests/integration/d1.test.ts`が使い捨てD1へ挿入する |
| オーナーA、メンバーB、共有グループ、公演、申込 | X01が画面操作で作る。試験用の合言葉と秘密の値は`void-server.ts`が実行ごとに生成する |
| ツアー、2公演、変更後の会場、貼り付けたセトリ | CX-01とCX-02が画面操作で作る |
| Bの通知先と結果発表の予約 | X02が画面操作で作る。購読の`endpoint`だけを、使い捨てD1の中で手元のPush受け手へ向け直す |
| 仮の認証器 | Chromiumのcontextごとに`WebAuthn.addVirtualAuthenticator`で作る。製品コードには入らない |

`.void/dev-trigger-token`と`node_modules/.cache/void-e2e-server.json`の中身をログやPRに書かない。`void-e2e-server.json`にはその回だけの合言葉が入り、正常終了では自動で消える。

## 起動と停止の仕組み

E2Eの起動コマンドは`node tests/support/first-slice/void-server.ts`である。通常は直接実行せず、`playwright.config.ts`の`webServer`からPlaywrightに起動させる。単独で起動すると、後続のE2Eが同じサーバー情報ファイルを使って競合する。

グッズを手で確かめるために単独で起動したときは、`Ctrl+C`で止め、サーバー情報ファイルが消えたことを確かめてからE2Eを始める。

`void-server.ts`は次を行う。

1. `node_modules/.cache/void-e2e-d1-*`に使い捨てD1を作る。
2. Voidの開発サーバーをlocalhostだけで起動する。
3. 両方の手元D1にmigrationを適用する。
4. 終了時に開発サーバー、使い捨てD1、サーバー情報ファイルを片づけ、`.void/local-d1.json`を元に戻す。

`pnpm test:integration`も同じように使い捨てD1を作る。起動コマンドは`node scripts/test-integration.ts`で、package.jsonのscriptから呼ぶ。こちらも直接サーバーを起動したままにしない。

## 実行する

リポジトリのルートで実行する。初回と依存を更新したあとは、依存とブラウザを用意する。

```bash
pnpm install --frozen-lockfile
mkdir -p node_modules/.cache/void-tmp node_modules/.cache/first-slice-verify node_modules/.cache/ms-playwright
export TMPDIR="$(pwd -P)/node_modules/.cache/void-tmp"
export CLOUDFLARE_CF_FETCH_ENABLED=false
export CF_SEND_TELEMETRY=false
export WRANGLER_SEND_METRICS=false
export VOID_REMOTE=0
export PLAYWRIGHT_BROWSERS_PATH="$(pwd -P)/node_modules/.cache/ms-playwright"
pnpm exec playwright install chromium
```

`TMPDIR`とブラウザの置き場をクローン内にしている。Void、wrangler、Miniflareへ外部取得と利用状況の送信を止める環境変数を渡している。これらの値は、試験を動かすたびに同じシェルへ入れる。依存とブラウザの取得だけパッケージの取得先を使い、試験の実行はlocalhostだけを使う。

統合試験を先に実行する。

```bash
export YOIN_VERIFY_RUN_ID="$(date +%Y%m%d-%H%M%S)"
bash -o pipefail -c 'pnpm test:integration 2>&1 | tee "node_modules/.cache/first-slice-verify/${YOIN_VERIFY_RUN_ID}-integration.log"'
```

終了コード0と、Vitestの`Tests 3 passed`を期待する。失敗したらE2Eへ進まず、ログでAPI、D1、Cron、Pushのどこで止まったかを確かめる。

続けて2人のE2Eを実行する。このコマンドがVoidの開発サーバーの起動、試験、停止までを行う。

```bash
bash -o pipefail -c 'pnpm exec playwright test tests/e2e/first-slice/two-user.spec.ts 2>&1 | tee "node_modules/.cache/first-slice-verify/${YOIN_VERIFY_RUN_ID}-e2e.log"'
```

終了コード0と、Playwrightの`4 passed`を期待する。`X01`、`CX-01`、`CX-02`、`X02`のすべてが通ったことをログで確かめる。

## 後片づけを確かめる

正常終了では、後片づけは`void-server.ts`と`test-integration.ts`が行う。次の確認コマンドが終了コード0なら、使い捨てD1とサーバー情報ファイルは残っていない。結果は後片づけのログに残す。

```bash
bash -o pipefail -c '{
  test ! -e node_modules/.cache/void-e2e-server.json &&
  test -z "$(find node_modules/.cache -maxdepth 1 -name "void-e2e-d1-*" -print -quit)" &&
  test -z "$(find node_modules/.cache -maxdepth 1 -name "void-integration-d1-*" -print -quit)" &&
  test -z "$(find node_modules/.cache -maxdepth 1 -name "d1-integration-*" -print -quit)" &&
  echo "cleanup checks: ok"
} 2>&1 | tee "node_modules/.cache/first-slice-verify/${YOIN_VERIFY_RUN_ID}-cleanup.log"'
```

中断したときは、実行中の試験が残っていないことを確かめてから、次で使い捨てのD1とサーバー情報だけを消す。

```bash
find node_modules/.cache -maxdepth 1 -type d \( -name 'void-e2e-d1-*' -o -name 'void-integration-d1-*' -o -name 'd1-integration-*' \) -exec rm -rf {} +
rm -f node_modules/.cache/void-e2e-server.json
```

`.void/local-d1.json`は起動側が元に戻すので手で直さない。`test-results/`、`node_modules/.cache/first-slice-verify/`、`node_modules/.cache/ms-playwright/`はGitへ入れない。

## 結果を残す場所

実行ログは`node_modules/.cache/first-slice-verify/<実行時刻>-integration.log`、`node_modules/.cache/first-slice-verify/<実行時刻>-e2e.log`、`node_modules/.cache/first-slice-verify/<実行時刻>-cleanup.log`に残る。Playwrightが失敗したときのtraceと画面の証跡は`test-results/`に残る。成功時は`4 passed`を含むE2Eのログが主な証跡である。

PRや作業報告には、実行したコマンド、終了コード、観点ID、ログの要約を写す。ログの中身を丸ごと公開する前に、合言葉や`dev-trigger`の値が出ていないことを確かめる。秘密の値、名前、メールアドレス、通知の本文は書かない。
