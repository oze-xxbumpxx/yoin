# 決定の台帳

<!-- このファイルは node .claude/scripts/decision-register.mjs build で作る。手で直さず、出典（ADRと論点の記録）を直してから作り直す。 -->

大関さんが決めたことと、AIが推奨で仮に決めたことの一覧。決める範囲と使い方は[大関さんが決めること](../agents/human-decisions.md)にある。

番号は出典へのリンクで、論点の記録は`<機能名>/<論点のid>`、ADRは`ADR-0008/3`の形。ADRの選んだ案と推奨と同じかは、ADRの本文と論点の記録にある。

## 大関さんの決定（118件）

| 番号 | 領域 | 決めたこと | 選んだ案 | 推奨と同じか | 決めた日 |
| --- | --- | --- | --- | --- | --- |
| [ADR-0001/1](ADR-0001-bounded-contexts.md) | 設計判断 | 6つの文脈に分ける。MVP2で1つ足す |  |  | 2026-11-05 |
| [ADR-0001/2](ADR-0001-bounded-contexts.md) | 設計判断 | 文脈どうしの関係 |  |  | 2026-11-05 |
| [ADR-0001/3](ADR-0001-bounded-contexts.md) | 設計判断 | 文脈をまたぐ処理は、1つの処理が順に呼ぶ |  |  | 2026-11-05 |
| [ADR-0002/2](ADR-0002-schema-and-functions.md) | 設計判断 | 外部キーは、動きを決めて張る |  |  | 2026-11-12 |
| [ADR-0002/4](ADR-0002-schema-and-functions.md) | 設計判断 | ほかの文脈がメンバーを指すときは、ユーザーIDとグループIDで持つ |  |  | 2026-11-12 |
| [ADR-0002/6](ADR-0002-schema-and-functions.md) | 設計判断 | 解散、退会、メンバーを外す・抜けるは、途中から再開できるように作る |  |  | 2026-11-12 |
| [ADR-0002/7](ADR-0002-schema-and-functions.md) | 設計判断 | コードの置き場所 |  |  | 2026-11-12 |
| [ADR-0003/1](ADR-0003-layers-in-contexts.md) | 設計判断 | 文脈ごとに層の数を変える |  |  | 2026-11-17 |
| [ADR-0003/2](ADR-0003-layers-in-contexts.md) | 設計判断 | 依存の向きを1つにする |  |  | 2026-11-17 |
| [ADR-0003/3](ADR-0003-layers-in-contexts.md) | 設計判断 | トランザクションは入口で1つ開いて渡す |  |  | 2026-11-17 |
| [ADR-0003/4](ADR-0003-layers-in-contexts.md) | 設計判断 | 取り消せない外部の操作は、コミットのあとに行う |  |  | 2026-11-17 |
| [ADR-0003/5](ADR-0003-layers-in-contexts.md) | 設計判断 | 境目を機械で確かめる |  |  | 2026-11-17 |
| [ADR-0004/1](ADR-0004-dev-tools.md) | 設計判断 | 言語は、LambdaもPWAもTypeScriptにする |  |  | 2026-11-21 |
| [ADR-0004/2](ADR-0004-dev-tools.md) | 設計判断 | DBの読み書きはDrizzle ORMにする（一部はADR-0008で置き換え） |  |  | 2026-11-21 |
| [ADR-0004/6](ADR-0004-dev-tools.md) | 設計判断 | 文脈の境目は、ESLintのプラグインで検査する |  |  | 2026-11-21 |
| [ADR-0004/7](ADR-0004-dev-tools.md) | 設計判断 | PWAはReactとViteで作る（一部はADR-0008で置き換え） |  |  | 2026-11-21 |
| [ADR-0004/8](ADR-0004-dev-tools.md) | 設計判断 | そのほかの道具（一部はADR-0008で置き換え） |  |  | 2026-11-21 |
| [ADR-0005/1](ADR-0005-api-conventions.md) | 設計判断 | 工程5で、画面の一覧と移り方、画面ごとに呼ぶAPIまで決める |  |  | 2026-11-21 |
| [ADR-0005/2](ADR-0005-api-conventions.md) | 設計判断 | グループの中の資源は、パスの先頭にグループIDを置く |  |  | 2026-11-21 |
| [ADR-0005/3](ADR-0005-api-conventions.md) | 設計判断 | 作成は画面がUUIDv7のIDを作って送り、2回目は1回目の結果を返す |  |  | 2026-11-21 |
| [ADR-0005/4](ADR-0005-api-conventions.md) | 設計判断 | エラーはRFC 9457の形に`code`を足して返す |  |  | 2026-11-21 |
| [ADR-0005/5](ADR-0005-api-conventions.md) | 設計判断 | そのほかの決まり |  |  | 2026-11-21 |
| [ADR-0006/6](ADR-0006-region-and-cost.md) | 設計判断 | API Gatewayのステージの流量の上限を、毎秒20回、瞬間40回にする |  |  | 2026-11-22 |
| [ADR-0006/7](ADR-0006-region-and-cost.md) | 設計判断 | 要求の数が増えたら、CloudWatchのアラームで1時間以内に知らせる |  |  | 2026-11-22 |
| [ADR-0008/1](ADR-0008-cloudflare.md) | 設計判断 | 画面・API・DB・画像・リマインド・ログインを、すべてCloudflareに置く |  |  | 2026-11-27 |
| [ADR-0008/2](ADR-0008-cloudflare.md) | 設計判断 | 費用は0円にし、Workersの無料プランで動かす |  |  | 2026-11-27 |
| [ADR-0008/3](ADR-0008-cloudflare.md) | 設計判断 | バックエンドはVoidで組み、配置は`void deploy`にする |  |  | 2026-11-27 |
| [ADR-0008/4](ADR-0008-cloudflare.md) | 設計判断 | リマインドは、1分ごとのCronでD1を見て送る |  |  | 2026-11-27 |
| [ADR-0008/5](ADR-0008-cloudflare.md) | 設計判断 | ログインはVoidのBetter Authで、パスキーにする |  |  | 2026-11-27 |
| [ADR-0008/6](ADR-0008-cloudflare.md) | 設計判断 | D1の書き込みは、先に読んでから、条件を付けた`batch()`でまとめて流す |  |  | 2026-11-27 |
| [api-design/scope](../discussions/api-design.md) | 設計判断 | 工程5で、APIのほかに画面の一覧と移り方まで決めるか | B）画面の一覧と移り方、画面ごとに呼ぶAPIまで決める。見た目（色・配置）は最初の1本で決める | 同じ | 2026-11-21 |
| [api-design/contract-source](../discussions/api-design.md) | 設計判断 | APIの定義を、どこに書くか | C）Zodのスキーマだけにし、画面はHonoの`hc`で型を受け取る。OpenAPIは作らない | 違う | 2026-11-21 |
| [api-design/path-shape](../discussions/api-design.md) | 設計判断 | パスに、グループIDを入れるか | A）`/groups/{groupId}/concerts/{concertId}`のように、資源ごとのパスの先頭にグループIDを入れる | 同じ | 2026-11-21 |
| [api-design/idempotency](../discussions/api-design.md) | 設計判断 | 通信が切れて同じ作成を2回送ったとき、どう扱うか | A）作成では、画面がUUIDv7のIDを作って送る。同じIDの行が同じグループにあり、中身も同じなら、1回目の結果を返す。中身が違えば断る | 同じ | 2026-11-21 |
| [api-design/error-shape](../discussions/api-design.md) | 設計判断 | エラーを、どの形で返すか | A）RFC 9457（`application/problem+json`）の形にし、`code`（`not_found`、`invalid_input`、`stale_version`、`group_closing`など）と、入力の誤りなら欄ごとの理由を足す | 同じ | 2026-11-21 |
| [api-design/pagination](../discussions/api-design.md) | 設計判断 | 一覧のAPIで、ページを分けるか | A）MVP1では分けない。公演と参戦の一覧は年で絞れるようにする | 同じ | 2026-11-21 |
| [api-design/concurrency](../discussions/api-design.md) | アプリの決まり | 同時に直したときの上書きを、セトリ以外でも防ぐか | A）セトリだけ防ぐ（今の決まりのまま）。ほかは後から保存したほうが残る | 同じ | 2026-11-21 |
| [api-design/api-origin](../discussions/api-design.md) | 設計判断 | APIのURLを、画面と同じドメインにそろえるか | A）今の構成のまま、端末はAPI GatewayのURLへ直接送る。CORSは画面のドメインだけ許す | 同じ | 2026-11-21 |
| [api-design/invite-auth](../discussions/api-design.md) | 設計判断 | 招待を見るAPIを、ログインの前に開けるか | A）すべてのパスでJWTを求める。招待の2本だけ、`users`の行が無いJWTも受ける | 同じ | 2026-11-21 |
| [api-design/first-owner](../discussions/api-design.md) | 設計判断 | 最初のオーナーを、どう作るか | A）デプロイの流れで流す初期データの手順で作る。CognitoのユーザーとDBの行、最初のグループを、設定に書いたメールアドレスから作る | 同じ | 2026-11-21 |
| [api-design/invite-token](../discussions/api-design.md) | 設計判断 | 招待リンクのトークンを、どこで作るか | A）サーバーが、SSMに置く秘密の値とリンクのIDからHMAC-SHA256で作る | 同じ | 2026-11-21 |
| [cloudflare-migration/cf-cost](../discussions/cloudflare-migration.md) | 設計判断 | 費用は、月5ドルの有料プランまで払ってよいか | B）0円で動かす（Cloudflareの無料プラン） | 違う | 2026-11-27 |
| [cloudflare-migration/cf-scope](../discussions/cloudflare-migration.md) | 設計判断 | どこまでCloudflareに移し、DBをどうするか | B）DBもD1に替えて、全部Cloudflareにする | 違う | 2026-11-27 |
| [cloudflare-migration/cf-auth](../discussions/cloudflare-migration.md) | 設計判断 | ログインを何で作るか | A）Better Auth（TypeScriptの認証ライブラリ）をWorkersで動かし、メールのコードでログインする。メールはCloudflareのEmail Serviceで送る。Voidを使うなら、Voidに入っているBetter Authにメールのコードの機能を足す | Better Authは同じ。ログインの方法は、無料プランにしたあとに出し直した決定カードの推奨（パスキー）と同じ | 2026-11-27 |
| [cloudflare-migration/cf-reminder](../discussions/cloudflare-migration.md) | 設計判断 | リマインドを、何で時刻に起動するか | C）Cronで1分ごとにD1を見て、送信時刻の来たリマインドを送る | 同じ | 2026-11-27 |
| [cloudflare-migration/cf-backend](../discussions/cloudflare-migration.md) | 設計判断 | バックエンドをVoidで組むか | A）Voidで組む。APIはVoidの`routes/`にHonoの書き方で置き、画面はいまのReact＋Viteを「SPA＋API」の形で載せる。D1とDrizzle、ログイン（Better Auth）、Cron、R2、メール、配置はVoidのものを使う | 同じ | 2026-11-27 |
| [cloudflare-migration/cf-iac](../discussions/cloudflare-migration.md) | 設計判断 | 定義とデプロイを、どのCLIでするか | A）Voidの`void deploy`に任せる（中でcfを使う）。Voidを使うときだけ選べる | 同じ | 2026-11-27 |
| [cloudflare-migration/cf-inflight](../discussions/cloudflare-migration.md) | 設計判断 | 決めるまで、進んでいる実装をどうするか | A）AWSかPostgresに関わるPR #91（環境と監視）・#92（DB変更の仕組み）と、Issue #48・#50・#73・#79は止める。画面の共通部分（#93）は基盤に関わらないので続ける | 同じ | 2026-11-27 |
| [cloudflare-migration/cf-record](../discussions/cloudflare-migration.md) | 設計判断 | 決めたことを、どこに書くか | A）ClaudeがADR-0008を新しく書き、ADR-0004・0006・0007と`docs/architecture.md`に「ADR-0008で置き換えた」と追記するPRを出す。AGENTS.mdと「コマンドの範囲」に、Cloudflareの本番と結合検証につながない決まりを足すのは別のPRにする。要件定義書と設計書の直しはClaude、実装計画・試験計画の直しはDevinへのIssueにする | 同じ | 2026-11-27 |
| [cloudflare-migration/cf-write-rules](../discussions/cloudflare-migration.md) | 設計判断 | D1で、グループの書き込みの決まりをどう守るか | A）先に読んで判断し、書き込みは`batch()`でまとめて流す。各文に「グループが有効」「申込がまだその状態」などの条件を付け、条件が外れて1件も変わらなければ、まとめて取り消して断る | 同じ | 2026-11-27 |
| [cloudflare-migration/cf-redo-scope](../discussions/cloudflare-migration.md) | 設計判断 | アーキテクチャ設計から、どこまでやり直すか | A）アーキテクチャ（`docs/architecture.md`）を書き直し、ADR-0008にまとめる。データモデルはD1で変わるところ（型、書き込みの順番、スキーマの分け方。SQLiteにはスキーマが無いので表の名前の頭に文脈の名前を付ける）だけ直す。PR/FAQ、用語集、文脈、ユーザーストーリー、API設計（Hono）はそのまま使う | 同じ | 2026-11-27 |
| [code-layers/layers-per-context](../discussions/code-layers.md) | 設計判断 | 文脈の中を、いくつの層に分けるか | A）コアの3文脈は3層（domain・application・infrastructure）、ほかの3文脈は2層（application・infrastructure） | 同じ | 2026-11-17 |
| [codex-review/codex-scope](../discussions/codex-review.md) | 設計判断 | Codexにレビューのどこまでを任せるか | A）今のGitHubのCodexのレビューを続け、抜けている「Devinが直したあとの見直し」を手順に足す | 同じ | 2026-11-26 |
| [codex-review/codex-rereview-trigger](../discussions/codex-review.md) | 設計判断 | 直したあとの見直しを、誰がいつ頼むか | A）`review-devin-pr`で、Devinの直しを確かめるround 1以降の最初に、Claude Codeが`@codex review`をコメントする。Claude Codeが自分で出したPRは今どおり | 同じ | 2026-11-26 |
| [codex-review/claude-auto-scope](../discussions/codex-review.md) | 設計判断 | 自動で動くClaudeのレビューに、どこまでさせるか | A）今のworkflowを広げ、`review-devin-pr`の1回のレビュー（`REVIEW.md`・設計書・試験計画との突き合わせ、`must`と`nit`の投稿）までをGitHub Actionsでする。完了の印とマージ判断の取りまとめは、今どおりClaude Codeが確かめてから出す | 同じ | 2026-11-26 |
| [codex-review/claude-auto-trigger](../discussions/codex-review.md) | 設計判断 | 自動のClaudeのレビューを、いつ動かすか | A）開いたときと、pushのたび（`synchronize`）に動かす。同じPRで前の実行が動いていたら止め、最新の版だけを見る。pushのあとは前回のレビューからの差分を見る | 同じ | 2026-11-26 |
| [dev-tools/language](../discussions/dev-tools.md) | 設計判断 | LambdaとPWAを、どの言語で書くか（一部はADR-0008で置き換え） | A）LambdaもPWAもTypeScript（Node.js） | 同じ | 2026-11-17 |
| [dev-tools/db-library](../discussions/dev-tools.md) | 設計判断 | DBを読み書きする道具に、何を使うか（一部はADR-0008で置き換え） | A）Drizzle ORM（スキーマをTypeScriptで書き、drizzle-kitでSQLのマイグレーションを作る） | 同じ | 2026-11-17 |
| [dev-tools/migration-timing](../discussions/dev-tools.md) | 設計判断 | マイグレーションを、デプロイのどこで流すか（一部はADR-0008で置き換え） | A）GitHub Actionsのデプロイの仕事で、先にマイグレーションを流し、続けてIaCでLambdaを更新する | 同じ | 2026-11-17 |
| [dev-tools/migration-order](../discussions/dev-tools.md) | 設計判断 | 古い時刻のマイグレーションが飛ばされるのを、どう防ぐか（一部はADR-0008で置き換え） | B）PRのマージの前に`main`の上でマイグレーションを作り直し、PRのCIとデプロイの手順2で時刻の並びを確かめる | 同じ | 2026-11-21 |
| [dev-tools/neon-connection](../discussions/dev-tools.md) | 設計判断 | LambdaからNeonへ、どの方式でつなぐか（一部はADR-0008で置き換え） | A）Neonのサーバーレスドライバー（`@neondatabase/serverless`）のPoolを、WebSocketでつなぐ | 同じ | 2026-11-17 |
| [dev-tools/iac-tool](../discussions/dev-tools.md) | 設計判断 | IaCの道具に、何を使うか（一部はADR-0008で置き換え） | C）Terraform | 違う | 2026-11-17 |
| [dev-tools/boundary-check](../discussions/dev-tools.md) | 設計判断 | 文脈の境目の検査に、何を使うか（一部はADR-0008で置き換え） | A）ESLintのプラグイン（eslint-plugin-boundaries） | 同じ | 2026-11-17 |
| [dev-tools/web-framework](../discussions/dev-tools.md) | 設計判断 | PWAの画面を、何で作るか（一部はADR-0008で置き換え） | A）React＋Vite（PWAのService Workerはvite-plugin-pwaで作る） | 同じ | 2026-11-17 |
| [dev-tools/small-tools](../discussions/dev-tools.md) | 設計判断 | 細かい道具を、推奨のまま決めてよいか（一部はADR-0008で置き換え） | A）pnpm（workspace）、Vitest、Playwright、ESLintとPrettier、GitHub Actions、LambdaはNode.jsのLTSのうちLambdaで使える最新のもの | 同じ | 2026-11-17 |
| [dev-tools/ssm-in-terraform](../discussions/dev-tools.md) | 設計判断 | Neonの接続文字列を入れるSSMの置き場所を、Terraformで作るか（一部はADR-0008で置き換え） | A）Terraformでは作らない | 同じ | 2026-11-17 |
| [dev-tools/production-deploy-serialization](../discussions/dev-tools.md) | 設計判断 | 古い本番の承認待ちをどう扱うか（一部はADR-0008で置き換え） | B）本番の変更を1本ずつ進め、古い承認待ちはオーナーが断る。 | 同じ | 2026-11-24 |
| [dev-tools/terraform-bootstrap-state](../discussions/dev-tools.md) |  | 初回用Terraformの状態をどこに置くか（一部はADR-0008で置き換え） | 初回用Terraformの状態は手元で作り、作成したS3の別のキーへ`terraform init -migrate-state`で移す。 |  | 2026-11-24 |
| [dev-tools/foundation-issue-planning-order](../discussions/dev-tools.md) |  | 土台のIssueをいつ作るか（一部はADR-0008で置き換え） | 実装計画と試験計画を先に書き、マージ後に計画から土台のIssueを作り直す。 |  | 2026-11-24 |
| [first-slice-cloudflare/fs-env](../discussions/first-slice-cloudflare.md) | 設計判断 | 結合検証と本番を分けるか | A）本番だけにする。PRごとにCIと手元のD1で確かめ、iPhoneへの通知は本番で確かめる | 同じ | 2026-11-28 |
| [first-slice-cloudflare/fs-domain](../discussions/first-slice-cloudflare.md) | 設計判断 | あとで替えられないドメインをどれにするか | A）`workers.dev`の名前を使う（例: `yoin.<アカウントの名前>.workers.dev`） | 同じ | 2026-11-28 |
| [first-slice-cloudflare/fs-owner-setup](../discussions/first-slice-cloudflare.md) | アプリの決まり | 最初のオーナーをどう作るか | A）大関さんがsecretに置いた合言葉で、はじめの画面から1回だけ登録できるようにする | 同じ | 2026-11-28 |
| [first-slice-cloudflare/fs-recover](../discussions/first-slice-cloudflare.md) | アプリの決まり | パスキーの端末をすべてなくした人をどう戻すか | A）オーナーがS-21（メンバーと招待）から「戻すリンク」を出し、本人が新しいパスキーを登録する。古いパスキーは消す | 同じ | 2026-11-28 |
| [first-slice-cloudflare/fs-failed-notice](../discussions/first-slice-cloudflare.md) | アプリの決まり | 送れなかったリマインドを誰に知らせるか | A）本人にだけ、ホームの帯とS-23の「送れなかった」の印で知らせる | 同じ | 2026-11-28 |
| [first-slice-cloudflare/fs-held](../discussions/first-slice-cloudflare.md) | 画面の体験 | DBを戻したあと止めたリマインドを、オーナーがどこで決めるか | A）オーナーの画面に、止めたリマインドの一覧と「送る」「送らない」のボタンを出す。止めたものが無いときは出さない | 同じ | 2026-11-28 |
| [first-slice/scope](../discussions/first-slice.md) | 設計判断 | 最初の1本で、どのストーリーまで作るか（一部はfirst-slice-cloudflareで置き換え） | A）流れに要るものだけ作る。招待リンクの発行と参加（G-01・G-02）、単発の公演を下書きから確定（C-02・C-03）、公演を見る（C-07）、申込の登録と状態を進める（T-01・T-02）、3種類のリマインド（T-03）、通知先の登録・届かない帯・通知から申込を開く（N-01〜N-03） | 同じ | 2026-11-23 |
| [first-slice/login](../discussions/first-slice.md) | 画面の体験 | ログインの方式と、ログインの画面をどこに置くか（一部はfirst-slice-cloudflareで置き換え） | B）メールに届くコード。ログインの画面はyoinの中に自分で作る | 同じ | 2026-11-22 |
| [first-slice/environments](../discussions/first-slice.md) | 設計判断 | 結合検証の環境を、本番と別に作るか（一部はfirst-slice-cloudflareで置き換え） | A）結合検証と本番の2つを、同じTerraformで作る。マージしたらまず結合検証に出し、確かめてから本番に出す。NeonはDBのプロジェクトを分ける | 同じ | 2026-11-22 |
| [first-slice/iphone-onboarding-order](../discussions/first-slice.md) | 画面の体験 | iPhoneで、登録とホーム画面への追加をどの順に案内するか（一部はfirst-slice-cloudflareで置き換え） | A）Safariで招待リンクを開き、ログインして参加まで済ませる。そのあと「ホーム画面に追加して、そこから開いてください」と案内し、ホーム画面から開いたらもう一度ログインして通知を許可する | 同じ | 2026-11-22 |
| [first-slice/push-content](../discussions/first-slice.md) | 画面の体験 | ロック画面のリマインドに、公演名と受付名を出すか（一部はfirst-slice-cloudflareで置き換え） | A）公演名・受付名・期限を出す（例「入金期限は明日21:00 / 〇〇ツアー 東京公演 FC先行」） | 同じ | 2026-11-22 |
| [first-slice/visual-mood](../discussions/first-slice.md) | 画面の体験 | 画面の雰囲気と色の方向をどれにするか（一部はfirst-slice-cloudflareで置き換え） | 今の音楽系のアプリを参考に、詳しく分析してから決める | 違う | 2026-11-22 |
| [first-slice/dark-mode](../discussions/first-slice.md) | 画面の体験 | 暗い表示（ダークモード）をどう扱うか（一部はfirst-slice-cloudflareで置き換え） | A）端末の設定に合わせ、明るい表示と暗い表示の両方を作る | 同じ | 2026-11-22 |
| [first-slice/font](../discussions/first-slice.md) | 画面の体験 | 書体をどうするか（一部はfirst-slice-cloudflareで置き換え） | 市場分析を優先して決める | 違う | 2026-11-22 |
| [first-slice/ui-toolkit](../discussions/first-slice.md) | 設計判断 | 画面の部品を何で作るか（一部はfirst-slice-cloudflareで置き換え） | A）Tailwind CSSとshadcn/ui。ダイアログ・選択・日時の入力などの部品の元のコードをリポジトリに写して、色と形を直して使う | 同じ | 2026-11-22 |
| [first-slice/pwa-icon](../discussions/first-slice.md) | 画面の体験 | ホーム画面のアイコンと名前をどうするか（一部はfirst-slice-cloudflareで置き換え） | Claude Designで決める | 違う | 2026-11-22 |
| [first-slice/reminder-reschedule-rollback](../discussions/first-slice.md) | 設計判断 | 送信時刻の変更でDBを保存できなかったとき、元の予約を残すか（一部はfirst-slice-cloudflareで置き換え） | A）新しい送信予約と見張りを先に別名で作り、DBで有効な予約を切り替えたあとに古い組を消す |  |  |
| [first-slice/payment-reminder-near-deadline](../discussions/first-slice.md) | 設計判断 | 締切直前の入金通知を作るか（一部はfirst-slice-cloudflareで置き換え） | 予約が入金締切に間に合わないときは通知を作らない。締切の1分前を切って保存した人は、通知が無くても締切を知っているため。 |  |  |
| [first-slice/reminder-dlq-manual-recovery](../discussions/first-slice.md) | 設計判断 | 失敗キューから通知を手で復旧するか（一部はfirst-slice-cloudflareで置き換え） | 手動復旧の手順は作らない。キューに入ったらアラームのメールで知らせ、メッセージは4日で自動的に消える。通知はキューから送り直さず、オーナーが必要なら本人に伝える。 |  |  |
| [first-slice/delete-missing-contract](../discussions/first-slice.md) | 設計判断 | 削除対象が存在しないとき、どちらの応答にそろえるか（一部はfirst-slice-cloudflareで置き換え） | B）行が無い場合は404とし、E-07を削除にも適用する。 |  |  |
| [first-slice/cognito-mail-delivery](../discussions/first-slice.md) | 設計判断 | メールのコードを送る仕組みをどれにするか（一部はfirst-slice-cloudflareで置き換え） | A）メールOTPを維持し、Cognito EssentialsからシンガポールのAmazon SESで送る |  |  |
| [first-slice/ses-visible-from-reply](../discussions/first-slice.md) | 設計判断 | 認証メールにどのアドレスを表示し返信を受けるか（一部はfirst-slice-cloudflareで置き換え） | B）yoin専用に使えるアドレスをFrom・返信先・問い合わせ先にそろえる |  |  |
| [first-slice/prod-before-erasure](../discussions/first-slice.md) | 設計判断 | 退会機能がない期間に本番で誰が参加するか（一部はfirst-slice-cloudflareで置き換え） | A）2人目での確認は結合検証に限り、退会手段がそろうまで本番に実在する2人目を招かない |  |  |
| [first-slice/cognito-waf-budget](../discussions/first-slice.md) | 設計判断 | 認証メールの追加制限に固定費をかけるか（一部はfirst-slice-cloudflareで置き換え） | B）追加の月額を掛けず、招待ごとの登録開始数の上限とSESの送信数のアラームで始める |  |  |
| [first-slice/invite-max-expiry](../discussions/first-slice.md) | 設計判断 | 招待リンクは最長何日使えるか（一部はfirst-slice-cloudflareで置き換え） | 発行時点より後で最長7日。24時間から延ばす。 |  |  |
| [first-slice/invite-validation-data](../discussions/first-slice.md) | 設計判断 | 登録前Lambdaに招待トークンをどう渡すか（一部はfirst-slice-cloudflareで置き換え） | 招待トークンを暗号化せず、`ValidationData`で生のトークンを渡す。登録前LambdaがDBのハッシュと照合し、イベントの中身はログに書かない。 |  |  |
| [first-slice/who-writes](../discussions/first-slice.md) | 設計判断 | 要件定義書から先を、誰が書くか（一部はfirst-slice-cloudflareで置き換え） | 要件定義書まではClaudeが書き、設計書・実装計画・試験計画・実装はDevinが書く（2026-11-23に変えた。2026-11-22の答えはB） | 違う | 2026-11-22 |
| [first-slice/visual-mood-2](../discussions/first-slice.md) | 画面の体験 | 画面の基本の明るさと雰囲気をどれにするか（一部はfirst-slice-cloudflareで置き換え） | Spotifyのようなデザインにしたい（暗い地が基本） | 違う（暗い地が基本という点は推奨のAと同じ） | 2026-11-22 |
| [first-slice/spotify-borrow](../discussions/first-slice.md) | 画面の体験 | Spotifyのどこまでを借りるか（一部はfirst-slice-cloudflareで置き換え） | A）骨組みと質感を借りる。ほぼ黒の無彩色の地、明るさの段で重ねる面、丸いボタン、詰めた一覧、上の絞り込み、下のタブ。差し色・書体・アイコンはyoinのものにする | 同じ | 2026-11-22 |
| [first-slice/color-source](../discussions/first-slice.md) | 画面の体験 | 画面の色を何から出すか（一部はfirst-slice-cloudflareで置き換え） | A）アーティストごとに色を1つ決め、公演のカードと公演の画面の上のグラデーションに使う。色はアーティストの名前から自動で決め、あとで選び直せる | 同じ | 2026-11-22 |
| [first-slice/accent-color-3](../discussions/first-slice.md) | 画面の体験 | 差し色をどの色にするか（Spotifyに寄せたあと）（一部はfirst-slice-cloudflareで置き換え） | A）琥珀（#F5B83D前後） | 同じ | 2026-11-22 |
| [first-slice/bottom-nav](../discussions/first-slice.md) | 画面の体験 | 画面の下に何を置くか（一部はfirst-slice-cloudflareで置き換え） | A）下にタブを3つ（ホーム・公演・自分）。その上に、Spotifyの再生中の帯の代わりに「次の期限」の帯を出す（例「入金期限 あす21:00 FC先行」）。押すと申込を開く | 同じ | 2026-11-22 |
| [first-slice/font-3](../discussions/first-slice.md) | 画面の体験 | 英数字の書体をどれにするか（Spotifyに寄せたあと）（一部はfirst-slice-cloudflareで置き換え） | A）Figtree（Circularに近い、丸みのある幾何学的な書体） | 同じ | 2026-11-22 |
| [first-slice/my-tab](../discussions/first-slice.md) | 画面の体験 | 「自分」タブの行き先（一部はfirst-slice-cloudflareで置き換え） | A）「自分」タブは、自分の設定（S-22）の一部を開く。表示名、通知先の一覧（S-23。外すボタンは無し）、ログアウトだけを置く | 同じ | 2026-11-23 |
| [first-slice/ticket-text-contrast](../discussions/first-slice.md) | 画面の体験 | 券の文字を読みやすくするには（一部はfirst-slice-cloudflareで置き換え） | A）背景はそのまま、文字を白か黒に切り替える | 同じ | 2026-11-23 |
| [first-slice/entry-number](../discussions/first-slice.md) | アプリの決まり | 券面に整理番号を出すか（一部はfirst-slice-cloudflareで置き換え） | B）申込に「座席・整理番号」の欄を1つ足す（null可、自由に書く） | 同じ | 2026-11-23 |
| [first-slice/light-colors](../discussions/first-slice.md) | 画面の体験 | 明るい表示の色をこの組にするか（一部はfirst-slice-cloudflareで置き換え） | A）温かい白の地（#F7F5F1）と、濃くした琥珀の文字（#9A6200） | 同じ | 2026-11-23 |
| [human-decisions/hd-scope](../discussions/human-decisions.md) | 設計判断 | 人が決める範囲をどう書くか | A）発表の5つの領域をyoinの言葉で書き、領域ごとに「AIが出すもの」「大関さんが決めるもの」と例を付ける | 同じ | 2026-11-30 |
| [human-decisions/hd-register](../discussions/human-decisions.md) | 設計判断 | 決めたことをどこに固めるか | A）決定の台帳（`docs/decisions/register.md`）を1本作り、ADRと論点の記録の決定からスクリプトで作る。大関さんの決定とAIの仮決定を別の段に分け、決定ごとに番号を振る | 同じ | 2026-11-30 |
| [human-decisions/hd-during](../discussions/human-decisions.md) | 設計判断 | 実装の途中で、設計書に無い判断が出たらどうするか | C）決める範囲のうち戻しにくい判断（DB、認可、データを消す処理、リマインド、費用、秘密の値）は、Aのとおり止まって聞く。ほかはBのとおり仮に決めてPRに書く | 同じ | 2026-11-30 |
| [human-decisions/hd-review](../discussions/human-decisions.md) | 設計判断 | レビューで、決めたことと差分をどう突き合わせるか | A）PRの雛形に「関わる決定」（台帳の番号）と「新しく決めたこと」の欄を足す。`REVIEW.md`に、台帳の決定と食い違う差分は`must`、「新しく決めたこと」が空でないPRは「必ず見る」に入れる、の2行を足す | 同じ | 2026-11-30 |
| [verification-loop/verify-skill](../discussions/verification-loop.md) | 設計判断 | 動いているアプリを操作して確かめるスキルを、いつ作るか | A）最初の1本の実装計画に、アプリを起動してE2Eの流れを操作するスキルを作るタスクを入れる。Devinが作り、Claude CodeとDevinの両方がPRの前に使う | 同じ | 2026-11-18 |
| [verification-loop/property-tests](../discussions/verification-loop.md) | 設計判断 | 性質で確かめる試験（fast-check）を道具に入れるか | A）ADR-0004にfast-check（Vitestで動く）を足し、試験計画の観点に「決して破れない決まり・2回流しても同じ」を足す。対象はコアの文脈とリマインドに絞る | 同じ | 2026-11-18 |
| [verification-loop/review-focus](../discussions/verification-loop.md) | 設計判断 | レビューの重ね方を、人数を増やすのでなく1つの重点の文書で整えるか | A）顔ぶれは今のままにし、リポジトリの直下にREVIEW.mdを置いて、AGENTS.mdの「必ず見る」の中身と、差分で当たったら確かめる項目の一覧をそこにまとめる。Codex・`reviewer`・`review-devin-pr`がそれを読む。委譲の記録で、誰の指摘が採用されたかを数え、3回続けて新しい指摘を出さないレビュアーは外す案を出す | 同じ | 2026-11-18 |
| [verification-loop/flaky-tests](../discussions/verification-loop.md) | アプリの決まり | 不安定な試験を、原因が分からないとき消してよいか | A）再実行・待ち時間の追加・スキップは禁止のまま。原因を調べても分からなければ、その試験を消してよい。消すときは理由と、何を確かめなくなったかをIssueに残し、PRの「必ず見る」に入れる | 同じ | 2026-11-18 |
| [verification-loop/escalate-after-three](../discussions/verification-loop.md) | 設計判断 | 直しても落ちる検査を、何回で人に渡すか | A）同じ検査が3回直しても落ちたら止めて、大関さんに渡す。Claude CodeとDevinの両方に当てる | 同じ | 2026-11-18 |
| [verification-loop/diff-checklist](../discussions/verification-loop.md) | 設計判断 | 差分の中身で当てる確かめる項目の一覧を作るか | A）既にある事例から10個前後の項目で始め、REVIEW.mdに置く。見逃しが出たら1行足す | 同じ | 2026-11-18 |
| [verification-loop/checks-out-of-reach](../discussions/verification-loop.md) | 設計判断 | 変更が、自分を判定する検査を書き換えられないようにするか | A）REVIEW.md・CIのワークフロー・試験計画の観点を変えるときは、アプリの変更と別のPRにする。アプリのPRがこれらを変えていたら、`review-devin-pr`で`must`にする。DevinのPRで既存の試験のassertを弱めたら「必ず見る」に入れる | 同じ | 2026-11-18 |
| [verification-loop/fix-dod-commands](../discussions/verification-loop.md) | 設計判断 | 完了条件の文書に残っている、yoinに無い品質コマンドを直すか | 直す。`docs/claude-code/definition-of-done.md`の「実在する品質コマンド」の表は配布元の`npm run lint`などのままで、AGENTS.mdの「品質コマンド: まだ無い」と食い違っている。表をunknownにそろえ、ADR-0004の承認後に実際のコマンドへ書き換える |  | 2026-11-17 |

## AIの仮決定（9件）

大関さんが異議なしで承認するか、PRのマージで決定に移るまで、決まったこととして扱わない。

| 番号 | 領域 | 決めたこと | 選んだ案 | 推奨と同じか | 決めた日 |
| --- | --- | --- | --- | --- | --- |
| [codex-review/codex-limit](../discussions/codex-review.md) | 設計判断 | 回数の上限に当たったときにどうするか | A）Codexが上限の返事を返したら、大関さんに一言知らせる。L0 / L1のPRはClaude Codeと`reviewer`のレビューで進める。L2 / L3のPRは、`AGENTS.md`の決まりどおり、上限が戻ってから`@codex review`を頼み直し、それまでマージの判断に渡さない | （推奨で仮に決めた） |  |
| [first-slice/onboarding-skip](../discussions/first-slice.md) | 画面の体験 | 初回の案内を、飛ばして先に進めるか（一部はfirst-slice-cloudflareで置き換え） | A）飛ばせる。通知先が無いあいだは、グループのホームに帯を出し続ける（N-02） | （推奨で仮に決めた） |  |
| [first-slice/session-length](../discussions/first-slice.md) | アプリの決まり | ログインをどれだけ続けるか（一部はfirst-slice-cloudflareで置き換え） | A）365日 | （推奨で仮に決めた） |  |
| [first-slice/ui-tone](../discussions/first-slice.md) | 画面の体験 | 画面の文言を、です・ます調にするか（一部はfirst-slice-cloudflareで置き換え） | A）案内や結果の文はです・ます調、ボタンは短い動詞（「保存」「参加する」） | （推奨で仮に決めた） |  |
| [first-slice/push-verification](../discussions/first-slice.md) | 設計判断 | 結合検証の環境で、iPhoneに届くことを誰がどう確かめるか（一部はfirst-slice-cloudflareで置き換え） | A）大関さんが、ホーム画面に追加したiPhoneで、結果発表日時を数分後にした申込と、入金期限をその日の数時間後にした申込を作り、届くこと・押して申込が開くことを見る。入金の通知は、前日20時を過ぎてから登録すると送信の決まり（期限前なら1分後に予約）で1分後に届く。もう1人分は、2つ目の端末かパソコンのブラウザで招待から登録する | （推奨で仮に決めた） |  |
| [first-slice/erasure-done-status](../discussions/first-slice.md) | 設計判断 | 解散・退会の記録の状態から`done`を消すか（一部はfirst-slice-cloudflareで置き換え） | A）`status`を`running`と`failed`だけにし、一意の決まりも「`status`が`done`でないもの」の条件を外して、すべての行で一意にする | （推奨で仮に決めた） |  |
| [first-slice/routing-data-tools](../discussions/first-slice.md) |  | 画面の移り方とデータの取り方の道具を何にするか（一部はfirst-slice-cloudflareで置き換え） | A）React RouterとTanStack Queryを使う | （推奨で仮に決めた） |  |
| [human-decisions/hd-tacit](../discussions/human-decisions.md) | 設計判断 | 大関さんの好みをリポジトリに書くか | A）問いはボードの形、色を使う、短い段落、返事は日本語、の4つを`ask-questions`と`.claude/rules/writing-style.md`に書く。PR #132のマージのあとに、別のPRで足す | （推奨で仮に決めた） |  |
| [human-decisions/hd-redraw](../discussions/human-decisions.md) | 設計判断 | 人が決める範囲を、いつ引き直すか | A）日曜レトロ（`sprint-review`）で、台帳の「推奨と同じか」とスワイプの差し戻しを領域ごとに数える。推奨どおりが続く領域は確認をスワイプに下げ、外れが多い領域はボードに上げる案を出す | （推奨で仮に決めた） |  |

## 置き換えた決定（35件）

あとの決定で置き換えたもの。いまの実装の根拠にしない。

| 番号 | 決めたこと | 選んだ案 | 置き換えた先 |
| --- | --- | --- | --- |
| [ADR-0002/1](ADR-0002-schema-and-functions.md) | Neonの1つのデータベースに、文脈ごとのスキーマを作る |  | ADR-0008 |
| [ADR-0002/3](ADR-0002-schema-and-functions.md) | 書き込みは、グループの文脈のロックを通す |  | ADR-0008 |
| [ADR-0002/5](ADR-0002-schema-and-functions.md) | Lambdaの関数は3つにする |  | ADR-0008 |
| [ADR-0004/3](ADR-0004-dev-tools.md) | マイグレーションは、GitHub Actionsのデプロイで先に流す |  | ADR-0008 |
| [ADR-0004/4](ADR-0004-dev-tools.md) | LambdaからNeonへは、サーバーレスドライバーのPoolでつなぐ |  | ADR-0008 |
| [ADR-0004/5](ADR-0004-dev-tools.md) | IaCはTerraformにする |  | ADR-0008 |
| [ADR-0006/1](ADR-0006-region-and-cost.md) | AWSの資源もNeonも、シンガポールに置く |  | ADR-0008 |
| [ADR-0006/2](ADR-0006-region-and-cost.md) | Terraformの状態ファイルのバケットも、シンガポールに置く |  | ADR-0008 |
| [ADR-0006/3](ADR-0006-region-and-cost.md) | DBを過去の時点に戻せる期間は、Neonの無料プランの6時間にする |  | ADR-0008 |
| [ADR-0006/4](ADR-0006-region-and-cost.md) | AWSアカウントは新しく作り、最初から有料プランにする |  | ADR-0008 |
| [ADR-0006/5](ADR-0006-region-and-cost.md) | 費用はAWS Budgetsのメールで見張り、Neonの使った量は週に1回見る |  | ADR-0008 |
| [aws-architecture/lambda-on-demand](../discussions/aws-architecture.md) | Lambdaを呼ばれたときだけ動かし、Neonにはそのたびにつなぐか | A）Lambdaは呼ばれたときだけ動き、Neonにはそのたびにつなぐ | ADR-0008 |
| [aws-architecture/lambda-outside-vpc](../discussions/aws-architecture.md) | LambdaをVPCの外に置き、NATゲートウェイを置かないか | A）VPCの外に置く | ADR-0008 |
| [aws-architecture/frontend-hosting](../discussions/aws-architecture.md) | 画面のファイルをCloudFront + S3に置くか | A）CloudFront + S3 | ADR-0008 |
| [aws-architecture/image-presigned-url](../discussions/aws-architecture.md) | グッズの画像を、署名付きURLで端末とS3が直接やりとりするか | A）署名付きURL。apiがメンバーかを確かめてから、アップロード用と取得用を短い有効期限で出す | ADR-0008 |
| [aws-architecture/secrets-store](../discussions/aws-architecture.md) | Neonの接続文字列とWeb Pushの鍵を、SSM Parameter Store（SecureString）に置くか | A）SSM Parameter Store（SecureString） | ADR-0008 |
| [aws-architecture/aws-region](../discussions/aws-architecture.md) | AWSのリージョンを東京（ap-northeast-1）にするか | A）東京（ap-northeast-1） | ADR-0008 |
| [aws-architecture/log-retention](../discussions/aws-architecture.md) | CloudWatch Logsの保存期間を何日にするか | B）7日 | ADR-0008 |
| [aws-architecture/presigned-get-after-leave](../discussions/aws-architecture.md) | グループを抜けた人が、手元に残った画像の取得用URLで画像を見られる時間をどうするか | A）取得用URLの期限を5分にし、その間は見られる例外として認める | ADR-0008 |
| [aws-architecture/late-upload-after-erasure](../discussions/aws-architecture.md) | 解散や削除のあとに、遅れて届いたアップロードで画像が残らないようにする方法 | A）一時置き場に上げ、APIがグループの状態を確かめてから本来の場所にコピーして確定する | ADR-0008 |
| [aws-architecture/failure-alerts](../discussions/aws-architecture.md) | リマインドの送信や削除の処理が失敗したことを、どう知るか | A）Schedulerが起動できなかったときと、Lambdaが失敗したときの送り先を同じSQSにし、CloudWatchのアラームからメールで知らせる。古くなった再試行は捨てる | ADR-0008 |
| [aws-architecture/declarative-web-push](../discussions/aws-architecture.md) | 通知の中身を、Declarative Web Pushの形にするか | A）送る中身をDeclarative Web Pushの形にし、Service Workerは対応していない環境のために残す。Service Workerは同じ中身を読んで表示する | ADR-0008 |
| [aws-architecture/powertools](../discussions/aws-architecture.md) | Powertools for AWS Lambdaを、どこまで使うか | A）Loggerだけ使う。二重送信は、今のデータモデルどおりNeonで防ぐ | ADR-0008 |
| [aws-architecture/step-functions](../discussions/aws-architecture.md) | 解散・退会の片づけを、Step Functionsで動かすか | A）使わない。今の`erasure-worker`と再開の予約で動かす | ADR-0008 |
| [aws-emulator/emulator-choice](../discussions/aws-emulator.md) | AWSのエミュレータに、どれを使うか | A）AWSが公開したAWS Emulatorを使う（2026-11-11公開、CC0、無料、アカウント不要）。起動のときに利用状況の送信を止める | ADR-0008 |
| [aws-emulator/emulator-scope](../discussions/aws-emulator.md) | エミュレータで、何を確かめるか | A）AWSにつなぐ部品の結合試験だけに使う。Schedulerの予約の作成・世代の切り替え・取り消し、SQSの失敗キュー、S3の署名付きURL、SSMの読み取り、SchedulerからLambdaが起動されること。CIではPostgresのコンテナと並べて動かす | ADR-0008 |
| [aws-emulator/emulator-rollout](../discussions/aws-emulator.md) | 決めたことを、どこに書くか | A）ClaudeがADR-0004への追記と、AGENTS.mdの「コマンドの範囲」への1行（エミュレータは利用状況の送信を止めて起動する。LocalStackなら認証の通信を足す）をPRにする。試験計画と実装計画の直しは、ClaudeがIssueにしてDevinに渡す。CIのタスクより先に入れる | ADR-0008 |
| [cost-and-region/region](../discussions/cost-and-region.md) | AWSとNeonを、どのリージョンに置くか | A）AWSもシンガポール（ap-southeast-1）に置く | ADR-0008 |
| [cost-and-region/backup-retention](../discussions/cost-and-region.md) | DBを過去の時点に戻せる期間を、どれだけにするか | A）Neonの無料プランのまま、6時間 | ADR-0008 |
| [cost-and-region/aws-plan](../discussions/cost-and-region.md) | AWSアカウントを、無料プランと有料プランのどちらで作るか | A）最初から有料プランで作り、AWS Budgetsで月5ドルを超えそうなときにメールで知らせる | ADR-0008 |
| [cost-and-region/cost-alerts](../discussions/cost-and-region.md) | 費用と計算時間の見張りをどうするか | A）AWS Budgetsで月の予算を1つ作り、実績と予測の両方でメールを送る。Neonは使った量を月に1回コンソールで見る（のちにneon-usage-watchで週1回に決めた） | ADR-0008 |
| [cost-and-region/api-throttle](../discussions/cost-and-region.md) | API Gatewayの流量の上限をいくつにするか | A）ステージの既定を、毎秒20回、瞬間40回にする | ADR-0008 |
| [cost-and-region/state-bucket-region](../discussions/cost-and-region.md) | Terraformの状態ファイルのバケットを、どのリージョンに置くか | A）ほかのAWSの資源と同じリージョンに置く | ADR-0008 |
| [cost-and-region/request-alarm](../discussions/cost-and-region.md) | 要求の数が急に増えたことに、どう気づくか | B）API Gatewayの要求の数とLambdaの起動の数（リージョンの合計）に、1時間ごとのCloudWatchのアラームを置く | ADR-0008 |
| [cost-and-region/neon-usage-watch](../discussions/cost-and-region.md) | Neonの無料の計算時間を超えそうなとき、どう備えるか | A）無料で始め、使った量を週に1回コンソールで見て、半分を超えたらLaunchプランに移す | ADR-0008 |
