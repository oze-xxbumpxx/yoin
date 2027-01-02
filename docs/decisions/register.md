# 決定の台帳

<!-- このファイルは node .claude/scripts/decision-register.mjs build で作る。手で直さず、出典（ADRと論点の記録）を直してから作り直す。 -->

大関さんが決めたことと、AIが推奨で仮に決めたことの一覧。決める範囲と使い方は[大関さんが決めること](../agents/human-decisions.md)にある。

番号は出典へのリンクで、論点の記録は`<機能名>/<論点のid>`、ADRは`ADR-0008/3`の形。ADRの選んだ案と推奨と同じかは、ADRの本文と論点の記録にある。

## 大関さんの決定（307件）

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
| [api-design/invite-token](../discussions/api-design.md) | 設計判断 | 招待リンクのトークンを、どこで作るか | A）サーバーが、SSMに置く秘密の値とリンクのIDからHMAC-SHA256で作る | 同じ | 2026-11-21 |
| [attendance/at-went](../discussions/attendance.md) | アプリの決まり | 公演日が過ぎて記録の無い参戦を、「行った」として扱うか | A）公演日が過ぎた参戦は「行った」とする。記録が無ければ、棚の半券に「記録を書く」の印を出す | 同じ | 2026-12-14 |
| [attendance/at-companion-attend](../discussions/attendance.md) | アプリの決まり | 同行者にメンバーを選んだとき、その人の参戦も作るか | C）作らないが、選ばれた人の公演の画面に「ゆきさんが同行者に入れました」と出し、1回押せば参戦を作れるようにする | 違う | 2026-12-14 |
| [attendance/at-ticket-link](../discussions/attendance.md) | アプリの決まり | チケットが当選したら、自動で「行く」を付けるか | A）付けない。「行く」は公演の画面で本人が押す | 同じ | 2026-12-14 |
| [attendance/at-shelf](../discussions/attendance.md) | 画面の体験 | ホームの「行った公演」の棚に、どの公演を並べるか | A）このグループの公演のうち、自分が行ったもの。「すべての半券」で、グループをまたぐ自分の参戦（S-18）へ | 同じ | 2026-12-14 |
| [attendance/at-snapshot](../discussions/attendance.md) | 設計判断 | 公演の写しを読む側を、この回で作るか | A）この回で、写しの表と、写しを読む一覧・1件・アーティストごとまで作る。写しを作る処理はグループの管理の回 | 同じ | 2026-12-14 |
| [attendance/at-record-when](../discussions/attendance.md) | アプリの決まり | 参戦記録を書けるのは、いつからか | A）公演日の当日（日本時間）から書ける。前の日までは「行く」だけ | 同じ | 2026-12-14 |
| [attendance/at-concert-day-label](../discussions/attendance.md) | アプリの決まり | 公演の当日、公演の画面のボタンを「行く」と「行った」のどちらにするか | A）開演時刻まで「行く」、開演時刻からは「行った」。開演時刻の無い公演は当日は「行く」。自分の参戦の一覧の分け方（B-03）は変えない | 同じ | 2026-12-25 |
| [attendance/at-companion-names](../discussions/attendance.md) | 画面の体験 | 同行者に、yoinを使っていない人の名前を前に書いていたら、候補に出すか | A）自分が前の記録に書いた名前を、新しい順に候補として出す | 同じ | 2026-12-14 |
| [attendance/at-member-color](../discussions/attendance.md) | 画面の体験 | メンバーの色を、この回で決めるか | A）この回で、ユーザーIDから12色の1つを決める。保存しない。グループのホームの仲間の輪も同じ色を使う | 同じ | 2026-12-14 |
| [attendance/at-cancel-confirm](../discussions/attendance.md) | 画面の体験 | 記録がある参戦を「やめる」とき、確かめるか | A）記録があるときだけ「記録も消えます」と確かめる。記録が無ければすぐやめる | 同じ | 2026-12-14 |
| [attendance/at-limits](../discussions/attendance.md) | アプリの決まり | 参戦記録の入力の上限を、いくつにするか | A）座席100字、ひとこと1000字、同行者20人、同行者の名前50字。字数はコードポイントで数える | 同じ | 2026-12-14 |
| [attendance/at-nudge](../discussions/attendance.md) | アプリの決まり | 公演のあとに、記録を書くよう知らせるか | A）通知は送らない。棚の半券の「記録を書く」の印だけで促す | 同じ | 2026-12-14 |
| [attendance/at-artist-order](../discussions/attendance.md) | 画面の体験 | アーティストごとのまとめを、どの順に並べるか | A）行った回数の多い順。同じ回数なら、最後に行った日が新しい順 | 同じ | 2026-12-14 |
| [attendance/at-concert-delete](../discussions/attendance.md) | 設計判断 | 公演を消せるかの確かめに、参戦を足す | A）参戦の`concert_id`にRESTRICTの外部キーを張り、D1に断らせる。断られたら`in_use`にし、`blockers`に参戦の数を足す | 同じ | 2026-12-14 |
| [attendance/at-invite-compute](../discussions/attendance.md) | 設計判断 | 同行者に入れられた知らせを、表に持つか、記録から計算するか | A）表を持たない。公演の参戦一覧を読むとき、ほかの人の記録の同行者に自分がいて、自分の参戦が無ければ、知らせとして返す | 同じ | 2026-12-14 |
| [attendance/screen-attendance-record](../discussions/attendance.md) | 画面の体験 | 参戦記録の画面（S-11）のデザイン | A）大関さんのデザイン（PDF）の画面を見本にする | 同じ | 2026-12-18 |
| [attendance/screen-my-attendances](../discussions/attendance.md) | 画面の体験 | 自分の参戦の画面（S-18）のデザイン | A）大関さんのデザイン（PDF）の画面を見本にする | 同じ | 2026-12-18 |
| [attendance/screen-artist-summary](../discussions/attendance.md) | 画面の体験 | アーティストごとの画面（S-19）のデザイン | A）大関さんのデザイン（PDF）の画面を見本にする | 同じ | 2026-12-18 |
| [attendance/at-ticket-color](../discussions/attendance.md) | 画面の体験 | 自分の参戦の半券を、アーティストの色で塗るか | A）色で塗る（APIに色を足す） | 同じ | 2026-12-18 |
| [attendance/at16-tab-destination](../discussions/attendance.md) | 画面の体験 | 自分の参戦とアーティストごとを開いたとき、下のタブはどのグループへ戻すか | A）移動元のグループが有効ならそこへ戻す。直リンクや移動元が無効なときはホームと同じく最初の有効な共有グループを使う。該当がなければタブを隠し、戻る操作を残す | 同じ | 2026-12-21 |
| [attendance/at-shelf-art-fade](../discussions/attendance.md) | 画面の体験 | 行った公演の絵を、日がたつほど薄くするか | A）絵のカードでも、日がたつほど絵を薄くする | 違う | 2026-12-27 |
| [cloudflare-migration/cf-cost](../discussions/cloudflare-migration.md) | 設計判断 | 費用は、月5ドルの有料プランまで払ってよいか | B）0円で動かす（Cloudflareの無料プラン）／決定の補足: （2026-11-27の夜に、Aから変えた） | 違う | 2026-11-27 |
| [cloudflare-migration/cf-scope](../discussions/cloudflare-migration.md) | 設計判断 | どこまでCloudflareに移し、DBをどうするか | B）DBもD1に替えて、全部Cloudflareにする | 違う | 2026-11-27 |
| [cloudflare-migration/cf-auth](../discussions/cloudflare-migration.md) | 設計判断 | ログインを何で作るか | A）Better Auth（TypeScriptの認証ライブラリ）をWorkersで動かし、メールのコードでログインする。メールはCloudflareのEmail Serviceで送る。Voidを使うなら、Voidに入っているBetter Authにメールのコードの機能を足す／決定の補足: ただし、メールのコードでなくパスキーでログインする（2026-11-27の夜に変えた） | Better Authは同じ。ログインの方法は、無料プランにしたあとに出し直した決定カードの推奨（パスキー）と同じ | 2026-11-27 |
| [cloudflare-migration/cf-reminder](../discussions/cloudflare-migration.md) | 設計判断 | リマインドを、何で時刻に起動するか | C）Cronで1分ごとにD1を見て、送信時刻の来たリマインドを送る | 同じ | 2026-11-27 |
| [cloudflare-migration/cf-backend](../discussions/cloudflare-migration.md) | 設計判断 | バックエンドをVoidで組むか | A）Voidで組む。APIはVoidの`routes/`にHonoの書き方で置き、画面はいまのReact＋Viteを「SPA＋API」の形で載せる。D1とDrizzle、ログイン（Better Auth）、Cron、R2、メール、配置はVoidのものを使う | 同じ | 2026-11-27 |
| [cloudflare-migration/cf-iac](../discussions/cloudflare-migration.md) | 設計判断 | 定義とデプロイを、どのCLIでするか | A）Voidの`void deploy`に任せる（中でcfを使う）。Voidを使うときだけ選べる | 同じ | 2026-11-27 |
| [cloudflare-migration/cf-inflight](../discussions/cloudflare-migration.md) | 設計判断 | 決めるまで、進んでいる実装をどうするか | A）AWSかPostgresに関わるPR #91（環境と監視）・#92（DB変更の仕組み）と、Issue #48・#50・#73・#79は止める。画面の共通部分（#93）は基盤に関わらないので続ける | 同じ | 2026-11-27 |
| [cloudflare-migration/cf-record](../discussions/cloudflare-migration.md) | 設計判断 | 決めたことを、どこに書くか | A）ClaudeがADR-0008を新しく書き、ADR-0004・0006・0007と`docs/architecture.md`に「ADR-0008で置き換えた」と追記するPRを出す。AGENTS.mdと「コマンドの範囲」に、Cloudflareの本番と結合検証につながない決まりを足すのは別のPRにする。要件定義書と設計書の直しはClaude、実装計画・試験計画の直しはDevinへのIssueにする | 同じ | 2026-11-27 |
| [cloudflare-migration/cf-write-rules](../discussions/cloudflare-migration.md) | 設計判断 | D1で、グループの書き込みの決まりをどう守るか | A）先に読んで判断し、書き込みは`batch()`でまとめて流す。各文に「グループが有効」「申込がまだその状態」などの条件を付け、条件が外れて1件も変わらなければ、まとめて取り消して断る | 同じ | 2026-11-27 |
| [cloudflare-migration/cf-redo-scope](../discussions/cloudflare-migration.md) | 設計判断 | アーキテクチャ設計から、どこまでやり直すか | A）アーキテクチャ（`docs/architecture.md`）を書き直し、ADR-0008にまとめる。データモデルはD1で変わるところ（型、書き込みの順番、スキーマの分け方。SQLiteにはスキーマが無いので表の名前の頭に文脈の名前を付ける）だけ直す。PR/FAQ、用語集、文脈、ユーザーストーリー、API設計（Hono）はそのまま使う | 同じ | 2026-11-27 |
| [code-layers/layers-per-context](../discussions/code-layers.md) | 設計判断 | 文脈の中を、いくつの層に分けるか | A）コアの3文脈は3層（domain・application・infrastructure）、ほかの3文脈は2層（application・infrastructure） | 同じ | 2026-11-17 |
| [codex-review/codex-scope](../discussions/codex-review.md) | 設計判断 | Codexにレビューのどこまでを任せるか | A）今のGitHubのCodexのレビューを続け、抜けている「Devinが直したあとの見直し」を手順に足す | 同じ | 2026-11-26 |
| [codex-review/codex-auto-review](../discussions/codex-review.md) | 設計判断 | 手でCodexを呼ばない | A）CodexはPRを自動でレビューする。誰も`@codex review`とコメントしない。Codex用のGitHubアカウントは作らない。 | 同じ | 2026-12-05 |
| [codex-review/claude-auto-scope](../discussions/codex-review.md) | 設計判断 | 自動で動くClaudeのレビューに、どこまでさせるか | A）今のworkflowを広げ、`review-devin-pr`の1回のレビュー（`REVIEW.md`・設計書・試験計画との突き合わせ、`must`と`nit`の投稿）までをGitHub Actionsでする。完了の印とマージ判断の取りまとめは、今どおりClaude Codeが確かめてから出す | 同じ | 2026-11-26 |
| [codex-review/claude-auto-trigger](../discussions/codex-review.md) | 設計判断 | 自動のClaudeのレビューを、いつ動かすか | A）開いたときと、pushのたび（`synchronize`）に動かす。同じPRで前の実行が動いていたら止め、最新の版だけを見る。pushのあとは前回のレビューからの差分を見る | 同じ | 2026-11-26 |
| [codex-review/actions-multi-review-triage](../discussions/codex-review.md) | 設計判断 | Actionsにも複数レビューの突き合わせを入れるか | A）Actionsにも同じルールを入れる | 同じ | 2026-12-02 |
| [codex-review/claude-security-disclosure](../discussions/codex-review.md) | 設計判断 | ActionsのClaudeが見つけたセキュリティの指摘を、PRにどう書くか | A）中身は書かず、「セキュリティの指摘あり、持ち主の確認待ち」とだけ公開のコメントに書く。中身は、Claude Codeが手元で同じPRを見て、プロジェクトのスレッドで大関さんに渡す | 同じ | 2026-12-02 |
| [concert-catalog/cc-delete](../discussions/concert-catalog.md) | アプリの決まり | 間違えて確定した公演や、中止になった公演を消せるようにするか | B）申込、参戦、セトリ、グッズが1つも無い公演だけ、メンバーが消せる | 同じ | 2026-12-11 |
| [concert-catalog/cc-setlist-input](../discussions/concert-catalog.md) | 画面の体験 | セトリの曲目を、どう入れるか | B）1曲ずつの欄に加えて、改行で区切った文をまとめて貼ると曲目に分ける | 同じ | 2026-12-11 |
| [concert-catalog/cc-edit-notice](../discussions/concert-catalog.md) | アプリの決まり | ほかのメンバーが公演の日時や会場を直したことを、どう知らせるか | B）公演の画面とホームの券に「変更あり」の印を出す。開いた人から消える | 違う | 2026-12-11 |
| [concert-catalog/cc-tour-input](../discussions/concert-catalog.md) | 画面の体験 | ツアーの公演を、どの形でまとめて入れるか | A）ツアーの情報の下に、公演を1行ずつ足す。行ごとに日付、会場、時刻 | 同じ | 2026-12-11 |
| [concert-catalog/cc-setlist-when](../discussions/concert-catalog.md) | アプリの決まり | セトリを、公演の前にも入れられるようにするか | A）いつでも入れられる | 同じ | 2026-12-11 |
| [concert-catalog/cc-history](../discussions/concert-catalog.md) | アプリの決まり | 公演やセトリを、誰がいつ直したかを残すか | A）残さない。セトリだけ、最後に保存した人を画面に出す | 同じ | 2026-12-11 |
| [concert-catalog/cc-notice-detail](../discussions/concert-catalog.md) | アプリの決まり | 「変更あり」の印を、どの変更で、誰に出すか | A）日付、開場・開演時刻、会場を直したときだけ印を付ける。直した本人を除く、そのときのメンバーに出し、その人が公演の画面を開いたら消える。何が変わったか（日付、時刻、会場）も出す | 同じ | 2026-12-11 |
| [concert-catalog/cc-own-group](../discussions/concert-catalog.md) | 設計判断 | 自分用グループに過去の公演を入れることを、今回に含めるか | A）今回は仲間と使うグループに過去の公演を入れるところまで。自分用グループへの登録は、グループの切り替えと一緒にグループの管理の回で作る | 同じ | 2026-12-11 |
| [concert-catalog/cc-notice-store](../discussions/concert-catalog.md) | 設計判断 | 「変更あり」の印を、どの形でDBに持つか | A）まだ見ていない人ごとに1行持つ。直したときに、本人を除くそのときのメンバーの行を足し、開いたら自分の行を消す | 同じ | 2026-12-11 |
| [concert-catalog/cc-delete-guard](../discussions/concert-catalog.md) | 設計判断 | 公演を消すとき、申込などが残っていないことを、どう確かめるか | A）DBの外部キー（RESTRICT）に任せる。消して断られたら`in_use`にする。セトリの曲目だけは、公演に従って消える作りなので、公演の文脈の確かめの文で見る | 同じ | 2026-12-11 |
| [concert-catalog/cc-edit-conflict](../discussions/concert-catalog.md) | 設計判断 | 2人が同時に公演を直したとき、どうするか | A）画面は変えた欄だけを送り、あとの保存が勝つ | 同じ | 2026-12-11 |
| [concert-catalog/cc-limits](../discussions/concert-catalog.md) | 設計判断 | 下書きの公演の数と、セトリの曲数の上限の値 | A）下書きの公演は50件まで、セトリは100曲まで。曲目は1曲1文で1回の`batch()`に入れる | 同じ | 2026-12-11 |
| [concert-catalog/cc-old-patch](../discussions/concert-catalog.md) | 設計判断 | 旧い単発の形のPATCHを、ツアー付きや複数公演の下書きへ送ったとき | A）`tour: null`で1公演の下書きにだけ受け付け、ほかは`invalid_input`にする | 同じ | 2026-12-13 |
| [concert-catalog/cc-venue-dedupe](../discussions/concert-catalog.md) | アプリの決まり | 同じ下書きの中で、同じ新しい会場を1つにまとめるか | A）同じ下書きの中で、名前・最寄り駅・メモが同じ新しい会場だけを1つにまとめる。登録済みの会場とはまとめない | 同じ | 2026-12-13 |
| [concert-catalog/cc-web-client](../discussions/concert-catalog.md) | 設計判断 | 画面からAPIを呼ぶ部品 | A）今の`registration.ts`に公演カタログの呼び出しを足し、API設計を今の形に直す | 同じ | 2026-12-13 |
| [concert-catalog/cc-in-use-copy](../discussions/concert-catalog.md) | 画面の体験 | in_useの問題応答を画面に出す文 | A）「ほかのデータが使っているため、いまは消せません。」と出す | 同じ | 2026-12-13 |
| [concert-catalog/cc-notice-bits](../discussions/concert-catalog.md) | 設計判断 | 公演を直したときの印の項目を、いつの値と比べて決めるか | A）印の項目を`batch()`の中のSQLで、今の列の値と送った値を比べて決める。印の文をUPDATEより前に置く | 同じ | 2026-12-13 |
| [concert-catalog/cc-notice-recreate](../discussions/concert-catalog.md) | 設計判断 | 消えた印を、遅れた更新が古い時刻で作り直すのを許すか | A）今回は許し、この記録に残す。気になったら別のIssueで直す | 同じ | 2026-12-13 |
| [concert-catalog/cc-draft-confirm-source](../discussions/concert-catalog.md) | 設計判断 | 下書きの確定の送り直しを、どの下書きの結果と区別するか | A）公演と品目の表に、null可の`source_draft_id`を足す。確定で作った行に下書きのIDを書き、送り直しは同じIDだけを成功にする | 同じ | 2026-12-29 |
| [dark-visibility/dsv-base](../discussions/dark-visibility.md) | 画面の体験 | 画面をどこまで明るくするか | B）暗いまま、全体を一段明るくする | 同じ | 2026-12-28 |
| [dark-visibility/dsv-focus](../discussions/dark-visibility.md) | 画面の体験 | 入力中の欄を、どう目立たせるか | B）欄を明るくして、黄色の枠と光をつけ、項目名も黄色にする | 同じ | 2026-12-28 |
| [design-fixes/past-due](../discussions/design-fixes.md) | アプリの決まり | 結果発表や入金期限の時刻を過ぎた申込を、ホームに残すか | 状態が進まなくても、公演日が終わるまで残す（2027-01-01に変更。論点の記録home-next-actionsの「overdue-rows」） | 違う | 2026-12-30 |
| [design-fixes/friends-apps](../discussions/design-fixes.md) | 画面の体験 | 仲間の申込を、ホームにも出すか | A）自分の行の下に「仲間の申込」を小さく出す | 同じ | 2026-12-30 |
| [design-fixes/pre-application](../discussions/design-fixes.md) | アプリの決まり | 申し込む前の「申込の締切」と「申し込む予定」を足すか | B）プレリリースのあとに回す。今はPRODUCT.mdを直す | 違う | 2026-12-30 |
| [design-fixes/unsaved-input](../discussions/design-fixes.md) | 画面の体験 | 書きかけの参戦記録と公演の編集を、離れても失わないようにする方法 | C）参戦記録は下書き、公演の編集は確認 | 同じ | 2026-12-30 |
| [design-fixes/accidental-tap](../discussions/design-fixes.md) | 画面の体験 | 「落選にする」「送らない」の押し間違いを、どう防ぐか | A）その場でもう一度確かめる | 同じ | 2026-12-30 |
| [design-fixes/recovery-link-name](../discussions/design-fixes.md) | 画面の体験 | 端末をなくした人に渡すリンクの呼び名を、どうそろえるか | A）画面の呼び名はそのまま、規約に「画面では再ログイン用のリンク」と添える | 同じ | 2026-12-30 |
| [design-fixes/accidental-tap-copy](../discussions/design-fixes.md) | 画面の体験 | 「落選にする」と「送らない」の確かめの文を、どう書くか | A）落選は「落選にするとあとから戻せず、まだ届いていない通知は止まります。」、通知が無ければ「落選にするとあとから戻せません。」、送らないは「「<公演>」の<人>さんの<種類>のリマインドは送られず、あとから戻せません。」にする／決定の補足: （PRのマージで確定） | 同じ | 2026-12-31 |
| [design-fixes/segmented-selected-appearance](../discussions/design-fixes.md) | 画面の体験 | 選択中の切り替えと年の印をどう見せるか | A）選択中の切り替えを上げた面の色にし、細い輪郭を付ける。地にも細い輪郭を付け、カードの中でも分かるようにする。年は未選択にも同じ大きさの札の形を付ける／決定の補足: （PRのマージで確定） | 同じ | 2026-12-31 |
| [design-fixes/join-group-name-placement](../discussions/design-fixes.md) | 画面の体験 | 招待の画面のグループ名をどこへ残すか | B）カードの行にだけ残す／決定の補足: （PRのマージで確定） | 同じ | 2026-12-31 |
| [design-fixes/attendance-draft-over-limit](../discussions/design-fixes.md) | 画面の体験 | 上限を超える値が混ざった参戦記録の書きかけを、どこまで戻すか | A）形が正しい下書きは、上限内の欄だけ戻し、超えた欄と同行者の名前だけ戻さない／決定の補足: （PRのマージで確定） | 同じ | 2027-01-01 |
| [design-layout/screen-home](../discussions/design-layout.md) | 画面の体験 | ホームの組み方 | A）次の公演、次にすることを先にし、案内の帯は下で地味にする。終わった公演に「行きましたか」の行を出す | 同じ | 2026-12-31 |
| [design-layout/screen-home-invite](../discussions/design-layout.md) | 画面の体験 | 通常時のホームの招待ボタンの位置 | A）通常時は行った公演の下に置く。公演0件のときは見本どおり「公演を追加」の下に置く／決定の補足: （PRのマージで確定） | 同じ | 2026-12-31 |
| [design-layout/screen-concert-detail](../discussions/design-layout.md) | 画面の体験 | 公演の詳細の順番 | A）公演の前は申込を上に、終わったら記録とセトリを上にする | 同じ | 2026-12-31 |
| [design-layout/screen-concert-detail-after-extras](../discussions/design-layout.md) | 画面の体験 | 公演のあとの残り部品の置き場所 | A）同行者の知らせは参戦記録の札の直前、人数と名前と参戦の丸いボタンは札の下の段に置く。グッズの入口はチケット申込の下に置き、みんなの参戦記録はグッズの入口の下に置く。みんなの一覧の見出しは、自分の札と区別するため「みんなの参戦記録」にする／決定の補足: （PRのマージで確定） | 同じ | 2026-12-31 |
| [design-layout/screen-attendance-record](../discussions/design-layout.md) | 画面の体験 | 参戦記録の画面 | A）セトリを上に出し、ひとこと、座席、同行者の順にする | 同じ | 2026-12-31 |
| [design-layout/screen-setlist](../discussions/design-layout.md) | 画面の体験 | セトリの見せ方 | A）読む表示を先に出し、「編集」で今の画面にする | 同じ | 2026-12-31 |
| [design-layout/screen-setlist-empty](../discussions/design-layout.md) | 画面の体験 | セトリが0曲のときの表示 | A）0曲のときは最初から編集の画面を出す／決定の補足: （PRのマージで確定） | 同じ | 2026-12-31 |
| [design-layout/screen-setlist-save-return](../discussions/design-layout.md) | 画面の体験 | セトリを保存したあとの戻り先 | A）1曲以上保存できたら読む表示に戻し、0曲なら編集の画面に残る。貼り付け欄に追加していない文があるときも編集の画面に残る／決定の補足: （PRのマージで確定） | 同じ | 2026-12-31 |
| [design-layout/screen-merch-item](../discussions/design-layout.md) | 画面の体験 | グッズの品目の画面 | A）数と担当だけを出し、品目の編集は「品目を編集」を押してから出す | 同じ | 2026-12-31 |
| [design-layout/screen-merch-item-edit-back](../discussions/design-layout.md) | 画面の体験 | 品目の編集から数と担当の表示へ戻る操作 | A）「品目を削除」の下に「数と担当へ戻る」を出す／決定の補足: （PRのマージで確定） | 同じ | 2026-12-31 |
| [design-layout/screen-merch-buy](../discussions/design-layout.md) | 画面の体験 | 買う物の印の付け方 | A）「買えた」と「売り切れ」の2つのボタンにし、もう一度押すと「まだ」に戻す | 同じ | 2026-12-31 |
| [dev-tools/language](../discussions/dev-tools.md) | 設計判断 | LambdaとPWAを、どの言語で書くか | A）LambdaもPWAもTypeScript（Node.js） | 同じ | 2026-11-17 |
| [dev-tools/db-library](../discussions/dev-tools.md) | 設計判断 | DBを読み書きする道具に、何を使うか | A）Drizzle ORM（スキーマをTypeScriptで書き、drizzle-kitでSQLのマイグレーションを作る） | 同じ | 2026-11-17 |
| [dev-tools/migration-order](../discussions/dev-tools.md) | 設計判断 | 古い時刻のマイグレーションが飛ばされるのを、どう防ぐか | B）PRのマージの前に`main`の上でマイグレーションを作り直し、PRのCIとデプロイの手順2で時刻の並びを確かめる | 同じ | 2026-11-21 |
| [dev-tools/boundary-check](../discussions/dev-tools.md) | 設計判断 | 文脈の境目の検査に、何を使うか | A）ESLintのプラグイン（eslint-plugin-boundaries） | 同じ | 2026-11-17 |
| [dev-tools/web-framework](../discussions/dev-tools.md) | 設計判断 | PWAの画面を、何で作るか | A）React＋Vite（PWAのService Workerはvite-plugin-pwaで作る） | 同じ | 2026-11-17 |
| [dev-tools/small-tools](../discussions/dev-tools.md) | 設計判断 | 細かい道具を、推奨のまま決めてよいか | A）pnpm（workspace）、Vitest、Playwright、ESLintとPrettier、GitHub Actions、LambdaはNode.jsのLTSのうちLambdaで使える最新のもの | 同じ | 2026-11-17 |
| [dev-tools/foundation-issue-planning-order](../discussions/dev-tools.md) |  | 土台のIssueをいつ作るか | 実装計画と試験計画を先に書き、マージ後に計画から土台のIssueを作り直す。 |  | 2026-11-24 |
| [diff-size/ds-plan](../discussions/diff-size.md) | 暗黙知 | 実装計画に、1つのタスクの大きさの目安を書くか | A）書く（新しく書く行は1タスク400行までを目安にし、ファイルを分けるだけの変更は別のタスクにする） | 同じ | 2026-12-14 |
| [diff-size/ds-remove-size-gate](../discussions/diff-size.md) | 設計判断 | 品質確認と修復の400行の上限を残すか | A）CIの`diff-size`と修復の`over-400`を外し、大きいPRでもCIと自動修復を進める | 同じ | 2026-12-14 |
| [faq/faq-place](../discussions/faq.md) | 画面の体験 | よくある質問を、アプリのどこに置くか | A）「よくある質問」の画面を足し、「自分」の「使い方」の下に行を置く | 同じ | 2026-12-29 |
| [faq/faq-entry](../discussions/faq.md) | 画面の体験 | 確かめの画面からも開けるようにするか | A）「自分」に加えて、確かめの画面にも「よくある質問を見る」を置く | 同じ | 2026-12-29 |
| [faq/screen-faq](../discussions/faq.md) | 画面の体験 | よくある質問の画面は、どう組むか | A）上に操作ごとの早見の札、下に押すと開く質問を並べる | 同じ | 2026-12-29 |
| [first-slice-cloudflare/fs-env](../discussions/first-slice-cloudflare.md) | 設計判断 | 結合検証と本番を分けるか | A）本番だけにする。PRごとにCIと手元のD1で確かめ、iPhoneへの通知は本番で確かめる | 同じ | 2026-11-28 |
| [first-slice-cloudflare/fs-domain](../discussions/first-slice-cloudflare.md) | 設計判断 | あとで替えられないドメインをどれにするか | A）`workers.dev`の名前を使う（例: `yoin.<アカウントの名前>.workers.dev`） | 同じ | 2026-11-28 |
| [first-slice-cloudflare/fs-owner-setup](../discussions/first-slice-cloudflare.md) | アプリの決まり | 最初のオーナーをどう作るか | A）大関さんがsecretに置いた合言葉で、はじめの画面から1回だけ登録できるようにする | 同じ | 2026-11-28 |
| [first-slice-cloudflare/fs-recover](../discussions/first-slice-cloudflare.md) | アプリの決まり | パスキーの端末をすべてなくした人をどう戻すか | A）オーナーがS-21（メンバーと招待）から「戻すリンク」を出し、本人が新しいパスキーを登録する。古いパスキーは消す | 同じ | 2026-11-28 |
| [first-slice-cloudflare/fs-failed-notice](../discussions/first-slice-cloudflare.md) | アプリの決まり | 送れなかったリマインドを誰に知らせるか | A）本人にだけ、ホームの帯とS-23の「送れなかった」の印で知らせる | 同じ | 2026-11-28 |
| [first-slice-cloudflare/fs-held](../discussions/first-slice-cloudflare.md) | 画面の体験 | DBを戻したあと止めたリマインドを、オーナーがどこで決めるか | A）オーナーの画面に、止めたリマインドの一覧と「送る」「送らない」のボタンを出す。止めたものが無いときは出さない | 同じ | 2026-11-28 |
| [first-slice-cloudflare/fs-device-limit](../discussions/first-slice-cloudflare.md) | アプリの決まり | 1人が登録できる通知先を何台までにするか | A）1人10台までにする。11台目の新しい`endpoint`は`invalid_input`で断る | 同じ | 2026-12-06 |
| [first-slice/scope](../discussions/first-slice.md) | 設計判断 | 最初の1本で、どのストーリーまで作るか | A）流れに要るものだけ作る。招待リンクの発行と参加（G-01・G-02）、単発の公演を下書きから確定（C-02・C-03）、公演を見る（C-07）、申込の登録と状態を進める（T-01・T-02）、3種類のリマインド（T-03）、通知先の登録・届かない帯・通知から申込を開く（N-01〜N-03） | 同じ | 2026-11-23 |
| [first-slice/iphone-onboarding-order](../discussions/first-slice.md) | 画面の体験 | iPhoneで、登録とホーム画面への追加をどの順に案内するか | A）Safariで招待リンクを開き、ログインして参加まで済ませる。そのあと「ホーム画面に追加して、そこから開いてください」と案内し、ホーム画面から開いたらもう一度ログインして通知を許可する | 同じ | 2026-11-22 |
| [first-slice/push-content](../discussions/first-slice.md) | 画面の体験 | ロック画面のリマインドに、公演名と受付名を出すか | A）公演名・受付名・期限を出す（例「入金期限は明日21:00 / 〇〇ツアー 東京公演 FC先行」） | 同じ | 2026-11-22 |
| [first-slice/dark-mode](../discussions/first-slice.md) | 画面の体験 | 暗い表示（ダークモード）をどう扱うか | A）端末の設定に合わせ、明るい表示と暗い表示の両方を作る | 同じ | 2026-11-22 |
| [first-slice/ui-toolkit](../discussions/first-slice.md) | 設計判断 | 画面の部品を何で作るか | A）Tailwind CSSとshadcn/ui。ダイアログ・選択・日時の入力などの部品の元のコードをリポジトリに写して、色と形を直して使う | 同じ | 2026-11-22 |
| [first-slice/pwa-icon](../discussions/first-slice.md) | 画面の体験 | ホーム画面のアイコンと名前をどうするか | Claude Designで決める | 違う | 2026-11-22 |
| [first-slice/payment-reminder-near-deadline](../discussions/first-slice.md) | 設計判断 | 締切直前の入金通知を作るか | 予約が入金締切に間に合わないときは通知を作らない。締切の1分前を切って保存した人は、通知が無くても締切を知っているため。 |  |  |
| [first-slice/delete-missing-contract](../discussions/first-slice.md) | 設計判断 | 削除対象が存在しないとき、どちらの応答にそろえるか | B）行が無い場合は404とし、E-07を削除にも適用する。／決定の補足: （404 `not_found`のまま。2026-11-24に再確認） |  |  |
| [first-slice/invite-max-expiry](../discussions/first-slice.md) | 設計判断 | 招待リンクは最長何日使えるか | 発行時点より後で最長7日。24時間から延ばす。 |  |  |
| [first-slice/invite-expiry-clock](../discussions/first-slice.md) | 設計判断 | 招待の期限をどちらの時計で決めるか | A）APIで日数を受け取り、サーバーの時計で期限を決める | 同じ | 2026-12-01 |
| [first-slice/invite-expiry-storage](../discussions/first-slice.md) | 設計判断 | 招待を送り直したときの判定のために何を保存するか | A）`groups_invite_links`に日数を保存する列（`expires_in_days`）を足す | 同じ | 2026-12-01 |
| [first-slice/visual-mood-2](../discussions/first-slice.md) | 画面の体験 | 画面の基本の明るさと雰囲気をどれにするか | Spotifyのようなデザインにしたい（暗い地が基本） | 違う（暗い地が基本という点は推奨のAと同じ） | 2026-11-22 |
| [first-slice/spotify-borrow](../discussions/first-slice.md) | 画面の体験 | Spotifyのどこまでを借りるか | A）骨組みと質感を借りる。ほぼ黒の無彩色の地、明るさの段で重ねる面、丸いボタン、詰めた一覧、上の絞り込み、下のタブ。差し色・書体・アイコンはyoinのものにする | 同じ | 2026-11-22 |
| [first-slice/color-source](../discussions/first-slice.md) | 画面の体験 | 画面の色を何から出すか | A）アーティストごとに色を1つ決め、公演のカードと公演の画面の上のグラデーションに使う。色はアーティストの名前から自動で決め、あとで選び直せる | 同じ | 2026-11-22 |
| [first-slice/accent-color-3](../discussions/first-slice.md) | 画面の体験 | 差し色をどの色にするか（Spotifyに寄せたあと） | A）琥珀（#F5B83D前後） | 同じ | 2026-11-22 |
| [first-slice/bottom-nav](../discussions/first-slice.md) | 画面の体験 | 画面の下に何を置くか | A）下にタブを3つ（ホーム・公演・自分）。その上に、Spotifyの再生中の帯の代わりに「次の期限」の帯を出す（例「入金期限 あす21:00 FC先行」）。押すと申込を開く | 同じ | 2026-11-22 |
| [first-slice/font-3](../discussions/first-slice.md) | 画面の体験 | 英数字の書体をどれにするか（Spotifyに寄せたあと） | A）Figtree（Circularに近い、丸みのある幾何学的な書体） | 同じ | 2026-11-22 |
| [first-slice/my-tab](../discussions/first-slice.md) | 画面の体験 | 「自分」タブの行き先 | A）「自分」タブは、自分の設定（S-22）の一部を開く。表示名、通知先の一覧（S-23。外すボタンは無し）、ログアウトだけを置く | 同じ | 2026-11-23 |
| [first-slice/ticket-text-contrast](../discussions/first-slice.md) | 画面の体験 | 券の文字を読みやすくするには | A）背景はそのまま、文字を白か黒に切り替える／決定の補足: （本体の文字は明るい端から80〜100%に収め、半券の文字は半券の単色の地の内側に置く） | 同じ | 2026-11-23 |
| [first-slice/entry-number](../discussions/first-slice.md) | アプリの決まり | 券面に整理番号を出すか | B）申込に「座席・整理番号」の欄を1つ足す（null可、自由に書く） | 同じ | 2026-11-23 |
| [first-slice/light-colors](../discussions/first-slice.md) | 画面の体験 | 明るい表示の色をこの組にするか | A）温かい白の地（#F7F5F1）と、濃くした琥珀の文字（#9A6200） | 同じ | 2026-11-23 |
| [group-management/gm-scope](../discussions/group-management.md) | 設計判断 | グループの管理の6本を、1つの要件定義書にまとめるか | A）1本にまとめ、実装計画で「作る・切り替える」「抜ける・外す」「解散」「退会」の順にタスクを分ける | 同じ | 2026-12-24 |
| [group-management/gm-owner-handover](../discussions/group-management.md) | アプリの決まり | オーナーが抜ける・退会するとき、次のオーナーを誰にするか | B）抜けるときはオーナーが選ぶ（はじめは一番前の人を選んでおく）。退会のときは自動で一番前の人 | 違う | 2026-12-24 |
| [group-management/gm-revoke-invites](../discussions/group-management.md) | セキュリティ方針 | メンバーを外したとき、出してある招待リンクも使えなくするか | A）外すときは、そのグループの招待リンクをすべて無効にする。また入れたいときは、オーナーが新しいリンクを出す | 同じ | 2026-12-24 |
| [group-management/gm-active-tickets](../discussions/group-management.md) | アプリの決まり | 外す人・抜ける人が、これからの公演のチケットを持っているとき、どうするか | A）止めない。確かめの画面に「1/18 横浜のチケット4枚の記録が消えます。ゆう、まいに渡す分を含みます」と目立たせる | 同じ | 2026-12-24 |
| [group-management/gm-confirm-strength](../discussions/group-management.md) | 画面の体験 | 消す操作の確かめを、どこまで強くするか | B）解散はグループ名、退会は「退会する」を入力してからボタンが押せる。抜ける・外すはAと同じ確かめを1回 | 同じ | 2026-12-24 |
| [group-management/gm-withdraw-reauth](../discussions/group-management.md) | セキュリティ方針 | 退会の前に、パスキーで本人をもう一度確かめるか | 削除の前に確かめの画面で確かめればよい（パスキーでは確かめない。Cと同じ中身） | 違う | 2026-12-24 |
| [group-management/gm-notify](../discussions/group-management.md) | アプリの決まり | 外されたことや解散したことを、メンバーにどう知らせるか | A）記録は残さない。開けなくなったグループを開いたら「このグループは表示できません。解散したか、メンバーから外れています」と出す | 同じ | 2026-12-24 |
| [group-management/gm-rejoin-past](../discussions/group-management.md) | アプリの決まり | 抜けたあとに入り直した人が、残っている過去の公演をもう一度登録できるか | A）2件になることを許し、本人が写しのほうを消せるようにする | 同じ | 2026-12-24 |
| [group-management/gm-open-group](../discussions/group-management.md) | 画面の体験 | アプリを開いたとき、どのグループを出すか | A）最後に選んだグループを端末に覚えて出す。そのグループに入っていなければ、一番前から入っている仲間のグループ、それも無ければ自分用グループを出す | 同じ | 2026-12-24 |
| [group-management/gm-rename](../discussions/group-management.md) | アプリの決まり | グループの名前を、あとから変えられるようにするか | B）オーナーが変えられる | 違う | 2026-12-24 |
| [group-management/gm-create-limits](../discussions/group-management.md) | アプリの決まり | グループを作るときの名前の決まりと、作れる数 | A）名前は1〜50字にし、はじめの登録のグループ名にも同じ上限を付ける。1人が作れるグループの数に上限は置かない | 同じ | 2026-12-24 |
| [group-management/gm-stuck-job](../discussions/group-management.md) | 設計判断 | 解散や退会の片づけが止まったまま進まないとき、誰が気づくか | A）ログに、ジョブの種類と段と件数だけを出す（名前やメールアドレスは出さない）。大関さんがWorkersのログで見る | 同じ | 2026-12-24 |
| [group-management/gm-personal-rename](../discussions/group-management.md) | アプリの決まり | 自分用グループの名前も変えられるようにするか | A）変えられない。自分用グループには、グループの設定の画面を出さない | 同じ | 2026-12-24 |
| [group-management/screen-group-create](../discussions/group-management.md) | 画面の体験 | グループを作るシートの補足を、どの文にするか | A）「作ったあと、招待リンクでメンバーを招待できます。」 | 同じ | 2026-12-24 |
| [group-management/screen-group-rename](../discussions/group-management.md) | 画面の体験 | グループ名を変えるシートを、この見本で作るか | A）この見本で作る | 同じ | 2026-12-24 |
| [group-management/screen-member-manage](../discussions/group-management.md) | 画面の体験 | メンバーの「管理」を押した先を、この見本で作るか | A）この見本で作る | 同じ | 2026-12-24 |
| [group-management/screen-remove-confirm](../discussions/group-management.md) | 画面の体験 | メンバーを外す確かめの画面を、この見本で作るか | A）この見本で作る | 同じ | 2026-12-24 |
| [group-management/screen-leave-confirm](../discussions/group-management.md) | 画面の体験 | グループを抜ける確かめの画面を、この見本で作るか | A）この見本で作る | 同じ | 2026-12-24 |
| [group-management/screen-disband-confirm](../discussions/group-management.md) | 画面の体験 | 解散の確かめの画面を、この見本で作るか | A）この見本で作る | 同じ | 2026-12-24 |
| [group-management/screen-withdraw-confirm](../discussions/group-management.md) | 画面の体験 | 退会の確かめと、受け付けたあとの画面を、この見本で作るか | A）この見本で作る | 同じ | 2026-12-24 |
| [group-management/screen-group-unavailable](../discussions/group-management.md) | 画面の体験 | グループが開けなくなったときの案内を、この見本で作るか | A）この見本で作る | 同じ | 2026-12-24 |
| [group-management/screen-snapshot-delete](../discussions/group-management.md) | 画面の体験 | 抜けたあとに残った参戦を消す確かめを、この見本で作るか | A）この見本で作る | 同じ | 2026-12-24 |
| [group-management/text-recovery-link](../discussions/group-management.md) | 画面の体験 | 「アカウントを戻すリンクを出す」を、どの言葉にするか | A）「再ログイン用のリンクを発行」 | 同じ | 2026-12-24 |
| [group-management/text-snapshot-delete](../discussions/group-management.md) | 画面の体験 | 「この参戦を消す」を、どの言葉にするか | A）「この公演の記録を消す」 | 同じ | 2026-12-24 |
| [group-management/gd-queue-failure](../discussions/group-management.md) | 設計判断 | 片づけの失敗を、どうやって数えるか | A）D1のジョブの行で数える。5回続けて失敗したら止め、ログに出す | 同じ | 2026-12-24 |
| [group-management/gd-restore-replay](../discussions/group-management.md) | 設計判断 | データベースを過去に戻したとき、終わっていた片づけをどうするか | A）片づけの記録を別のD1に残し、戻したあと自動でやり直す | 同じ | 2026-12-24 |
| [group-management/gd-recovery-issuer](../discussions/group-management.md) | アプリの決まり | 最初のオーナーが退会したあと、再ログイン用のリンクを誰が出せるようにするか | A）誰にも渡さない | 同じ | 2026-12-24 |
| [group-management/gp-restore-owner](../discussions/group-management.md) | 設計判断 | データベースを過去に戻したとき、オーナーが抜けた分の次のオーナーをどう決め直すか | A）退会のときと同じ順で、自動で決め直す | 同じ | 2026-12-24 |
| [group-management/gp-restore-invites](../discussions/group-management.md) | 設計判断 | データベースを過去に戻したとき、抜けたグループの招待リンクをどうするか | A）どちらでも、招待リンクを全部無効にする | 同じ | 2026-12-24 |
| [group-management/gi-reminder-scope](../discussions/group-management.md) | 設計判断 | 申込のリマインドを片づけるとき、何を渡して止めるか | A）申込のIDの並びと、取り消すか消すかの指定を渡す | 同じ | 2026-12-25 |
| [group-management/gi-snapshot-time](../discussions/group-management.md) | 設計判断 | 写しに入れる時刻を、受け付けた時刻と実行した時刻のどちらにするか | A）片づけを受け付けた時刻 | 同じ | 2026-12-25 |
| [group-management/gi-leave-overtaken](../discussions/group-management.md) | 設計判断 | 抜ける・外す片づけの途中で、解散か退会が先に終わったらどうするか | A）失敗にせず、画像の12時間後の予定だけを書いて終える | 同じ | 2026-12-25 |
| [group-management/gi-empty-prefix-progress](../discussions/group-management.md) | 設計判断 | 画像の置き場が多い退会で、どこまで調べたかをどう残すか | A）空と確かめた置き場を、12時間後の予定へ先に移して片づけの記録から外す | 同じ | 2026-12-25 |
| [group-management/gi-snapshot-delete-failure-copy](../discussions/group-management.md) | 画面の体験 | 写しの削除が404以外で失敗したとき、どう案内するか | A）「通信を確かめて、時間をおいてもう一度お試しください。」とだけ出し、確かめを開いたままにする | 同じ | 2026-12-27 |
| [group-management/gi-preview-closing](../discussions/group-management.md) | アプリの決まり | 片づけが始まったグループで、消えるものの件数を数えるか | A）409 `group_closing`で断る | 同じ | 2026-12-26 |
| [group-management/gi-create-retry-id](../discussions/group-management.md) | アプリの決まり | グループを作る送信が失敗したあと、同じ送信とみなすのはどこまでか | A）同じ名前なら同じ作成、名前を変えたら別の作成とし、シートを閉じて開き直しても切り替えの画面にいるあいだは覚える | 同じ | 2026-12-26 |
| [group-management/gi-removal-extra-rows](../discussions/group-management.md) | 画面の体験 | 外す確かめの「消えるもの」に、見本に無い種類も出すか | A）0件でないときだけ、別の行で出す | 同じ | 2026-12-27 |
| [group-management/gi-leave-draft-rows](../discussions/group-management.md) | 画面の体験 | 抜ける・解散の確かめで、下書きの件数をどう出すか | A）グッズの下書きは「頼んだグッズと下書き」に、公演やセトリの下書きは別の行に出す | 同じ | 2026-12-27 |
| [group-management/gi-leave-owner-changed](../discussions/group-management.md) | 画面の体験 | 抜ける送信が「見つからない」と返り、グループは残っているとき、どう案内するか | A）「次のオーナーの候補が変わりました。最新の候補を確かめてください。」と出し、選び直してもらう | 同じ | 2026-12-27 |
| [group-management/gi-withdraw-lost-rows](../discussions/group-management.md) | 画面の体験 | 退会の確かめで、件数をどの行に分けるか | A）「同行者として入っている記録」と「あなたに渡す予定のチケット」を別の行にする | 同じ | 2026-12-27 |
| [group-management/gi-unavailable-check](../discussions/group-management.md) | 設計判断 | グループが開けないことを、どこで確かめるか | A）グループの画面を束ねる1か所で確かめる。画面を移ったときと、APIがグループを見つからないと返したときに調べ、結果を待つあいだは今の画面を出しておく | 同じ | 2026-12-27 |
| [group-management/gi-unavailable-snapshot-link](../discussions/group-management.md) | アプリの決まり | グループを離れたあと、写しの参戦記録のURLを開けるようにするか | A）本人の写しだけは、読み取り専用で開ける | 同じ | 2026-12-27 |
| [home-next-actions/overdue-rows](../discussions/home-next-actions.md) | アプリの決まり | 期限の時刻を過ぎた申込を、いつまでホームに残すか | A）公演日が終わるまで残し、先頭に置く | 同じ | 2027-01-01 |
| [home-next-actions/others-applications](../discussions/home-next-actions.md) | 画面の体験 | 仲間の申込を、ホームに出すか | A）自分の行の下に「仲間の申込」を2件まで出す | 同じ | 2027-01-01 |
| [home-next-actions/planned-application](../discussions/home-next-actions.md) | アプリの決まり | 申し込む前の状態（締切と、誰が申し込むか）を記録できるようにするか | C）プレリリースのあとに回す | 同じ | 2027-01-01 |
| [home-next-actions/companion-row-layout](../discussions/home-next-actions.md) | 画面の体験 | 仲間の申込の行に、申込者の表示名をどう置くか | A）「次にすること」と同じ行の組み方を使い、受付名と状態のあとに表示名を続ける／決定の補足: （PRのマージで確定） | 同じ | 2027-01-02 |
| [human-decisions/hd-scope](../discussions/human-decisions.md) | 設計判断 | 人が決める範囲をどう書くか | A）発表の5つの領域をyoinの言葉で書き、領域ごとに「AIが出すもの」「大関さんが決めるもの」と例を付ける | 同じ | 2026-11-30 |
| [human-decisions/hd-register](../discussions/human-decisions.md) | 設計判断 | 決めたことをどこに固めるか | A）決定の台帳（`docs/decisions/register.md`）を1本作り、ADRと論点の記録の決定からスクリプトで作る。大関さんの決定とAIの仮決定を別の段に分け、決定ごとに番号を振る | 同じ | 2026-11-30 |
| [human-decisions/hd-during](../discussions/human-decisions.md) | 設計判断 | 実装の途中で、設計書に無い判断が出たらどうするか | C）決める範囲のうち戻しにくい判断（DB、認可、データを消す処理、リマインド、費用、秘密の値）は、Aのとおり止まって聞く。ほかはBのとおり仮に決めてPRに書く | 同じ | 2026-11-30 |
| [human-decisions/hd-review](../discussions/human-decisions.md) | 設計判断 | レビューで、決めたことと差分をどう突き合わせるか | A）PRの雛形に「関わる決定」（台帳の番号）と「新しく決めたこと」の欄を足す。`REVIEW.md`に、台帳の決定と食い違う差分は`must`、「新しく決めたこと」が空でないPRは「必ず見る」に入れる、の2行を足す | 同じ | 2026-11-30 |
| [human-decisions/hd-tacit](../discussions/human-decisions.md) | 暗黙知 | 大関さんの好みをリポジトリに書くか | A）問いはボードの形、色を使う、短い段落、返事は日本語、の4つを`ask-questions`と`.claude/rules/writing-style.md`に書く。PR #132のマージのあとに、別のPRで足す | 同じ | 2026-12-01 |
| [human-decisions/hd-redraw](../discussions/human-decisions.md) | 設計判断 | 人が決める範囲を、いつ引き直すか | A）日曜レトロ（`sprint-review`）で、台帳の「推奨と同じか」とスワイプの差し戻しを領域ごとに数える。推奨どおりが続く領域は確認をスワイプに下げ、外れが多い領域はボードに上げる案を出す | 同じ | 2026-12-01 |
| [legal-docs/address](../discussions/legal-docs.md) | セキュリティ方針 | 運営者の住所を、ポリシーに載せるか | A）氏名は載せ、住所は求められたら答える | 同じ | 2026-12-29 |
| [legal-docs/contact](../discussions/legal-docs.md) | 暗黙知 | 問い合わせの連絡先を何にするか | C）アプリには載せず、LINEなどの仲間内の連絡で受けると書く | 違う | 2026-12-29 |
| [legal-docs/consent](../discussions/legal-docs.md) | 画面の体験 | 規約とポリシーを、どこで見せて同意を取るか | A）参加の画面に一文とリンクを置き、「自分」タブからも読めるようにする | 同じ | 2026-12-29 |
| [legal-docs/liability-cap](../discussions/legal-docs.md) | 設計判断 | 軽い過失で損害が出たときの賠償に、上限を置くか | B）上限の金額は置かず、直接かつ通常の損害に限る | 違う | 2026-12-29 |
| [legal-docs/age](../discussions/legal-docs.md) | 設計判断 | 未成年の人を登録させるか | A）保護者の同意があれば登録できると書く | 同じ | 2026-12-29 |
| [legal-docs/operator-name](../discussions/legal-docs.md) | セキュリティ方針 | 運営者の氏名を、公開のリポジトリに書くか | A）本番の設定にだけ置き、画面で読み出す | 同じ | 2026-12-29 |
| [legal-docs/screen-terms](../discussions/legal-docs.md) | 画面の体験 | 利用規約の画面を、どう見せるか | A）見出しと本文を、上から順にすべて開いて並べる | 同じ | 2026-12-29 |
| [legal-docs/screen-privacy](../discussions/legal-docs.md) | 画面の体験 | プライバシーポリシーの表を、どう見せるか | A）表の1行を1枚の札にして、縦に並べる | 同じ | 2026-12-29 |
| [merch/mc-scope](../discussions/merch.md) | 設計判断 | グッズリストを選んだとき、1本の要件にどこまで入れるか | A）M-01〜M-06をまとめて1本。画像の仕組みは実装計画で別のタスクに分ける | 同じ | 2026-12-19 |
| [merch/mc-photo-crop](../discussions/merch.md) | 画面の体験 | 公式のグッズ一覧のスクショ1枚と、品目をどう結びつけるか | A）品目ごとに写真を1枚。スクショから品目の部分を画面で切り抜いて上げる | 同じ | 2026-12-19 |
| [merch/mc-item-scope](../discussions/merch.md) | アプリの決まり | ツアーのある公演に、公演限定グッズを作れるか | A）作れる。品目の属する先に、ツアーか公演を選ぶ。用語集の一文を直す | 同じ | 2026-12-19 |
| [merch/mc-item-edit](../discussions/merch.md) | アプリの決まり | 確定した品目を直す・消すのは誰か。欲しい数が入った品目を消せるか | A）メンバーなら誰でも直せて消せる。欲しい数か担当が入っていたら、その数を示して確かめてから消す。消すと欲しい数と担当も消える | 同じ | 2026-12-19 |
| [merch/mc-proxy-request](../discussions/merch.md) | アプリの決まり | yoinを使っていない人に頼まれた分を、どう入れるか | A）分けて書かない。頼まれた人が、自分の欲しい数に足して入れる | 同じ | 2026-12-19 |
| [merch/mc-mark-notify](../discussions/merch.md) | アプリの決まり | 購入担当が印を付けたとき、頼んだ人に通知を送るか | A）送らない。頼んだ人は、頼んだ物の画面（S-17）で印を見る | 同じ | 2026-12-19 |
| [merch/mc-image-optional](../discussions/merch.md) | アプリの決まり | 品目の写真が無くても、品目を作れるか | A）作れる。写真はあとから足せる。写真の無い品目は、品名の頭文字の絵で出す | 同じ | 2026-12-19 |
| [merch/mc-draft-batch](../discussions/merch.md) | 画面の体験 | 1枚の写真から、続けて何品目の下書きを作れるようにするか | A）下書きは1品目に1つのまま。確定すると、同じスクショのまま次の品目の切り抜きに進める | 同じ | 2026-12-19 |
| [merch/mc-limits](../discussions/merch.md) | アプリの決まり | 入力の上限を、いくつにするか | A）品名200字、価格0〜999,999円（空でよい）、欲しい数1〜99、1つのツアーか公演に属する品目は200まで | 同じ | 2026-12-19 |
| [merch/mc-mark-after-change](../discussions/merch.md) | アプリの決まり | 印を付けたあとで欲しい数が変わったら、印をどうするか | A）印は残す。欲しい数を直しても、消しても、印は変わらない | 同じ | 2026-12-19 |
| [merch/mc-entry](../discussions/merch.md) | 画面の体験 | グッズリストに、どこから入るか | A）公演の画面（S-07）から入る。公演の画面に、品目の数と自分が買う物の数を出す | 同じ | 2026-12-19 |
| [merch/md-image-route](../discussions/merch.md) | 設計判断 | 画像を上げる・見るのを、署名付きURLにするか、APIを通すか | A）APIを通す。上げるときは画面がAPIに画像を送り、APIが`uploads/`に置く。見るときは画面がAPIの口から画像を読み、APIがそのたびにログインとメンバーを確かめてR2から返す | 同じ | 2026-12-19 |
| [merch/mc-concert-delete](../discussions/merch.md) | 設計判断 | 公演を消せるかの確かめに、グッズを足す | A）公演限定グッズとグッズリストの`concert_id`にRESTRICTの外部キーを張る。公演を消す`batch()`の先に、merchの公開関数が出す「欲しい数も担当も無いグッズリストを消す」文を入れる。残った行は外部キーが断り、`blockers`に公演限定グッズの数とグッズリストの数を足す | 同じ | 2026-12-19 |
| [merch/md-image-cache](../discussions/merch.md) | 設計判断 | 見る画像を、ブラウザにどれだけしまうか | A）応答に`Cache-Control: private, max-age=300`を付けて5分だけしまう。画像の口は、R2から読むたびに`r2_usage`のclass Bを1つ足す | 同じ | 2026-12-19 |
| [merch/md-crop](../discussions/merch.md) | 設計判断 | 写真の切り抜きと縮め方 | A）依存を足さずに作る。画像の上に四角い枠を出し、指でずらして大きさを変える。`canvas`で切り抜き、長い辺1200pxまで縮め、JPEG（質0.85）にして上げる。HEICはSafariが読めるので、同じ流れでJPEGになる | 同じ | 2026-12-19 |
| [merch/md-wording](../discussions/merch.md) | 画面の体験 | グッズの画面の、ツアーと公演限定の言い方 | A）切り替えは見本どおり「ツアー」「この公演」。一覧の見出しは「ツアーグッズ」「公演限定グッズ」 | 同じ | 2026-12-19 |
| [merch/mp-leave-cleanup](../discussions/merch.md) | 設計判断 | 抜ける人の担当と、解散・退会の後始末を、どの回で作るか | A）この回は、担当を決めるときの確かめまで。抜けた人の担当を消す処理と12時間後の片づけの受け手は、グループの管理の回で抜ける・解散・退会と一緒に作り、E-05の後半をその回の受け入れ条件に移す | 同じ | 2026-12-20 |
| [merch/mp-draft-concert-delete](../discussions/merch.md) | アプリの決まり | 公演を消したとき、その公演の下書きをどうするか | A）公演を消す`batch()`で、その公演あての下書きも消し、写真を削除待ちに入れる（空のグッズリストを消す文と同じ公開関数で出す） | 同じ | 2026-12-20 |
| [merch/mp-r21-recount](../discussions/merch.md) | 設計判断 | 画像の確定の最後の確かめで、枚数を数え直すか | A）実装計画の読み方にする。最後の確かめは、削除待ちに同じキーが無いことと、グループと所属が`active`なことだけ。R21の文をそう直す | 同じ | 2026-12-20 |
| [merch/mc04-image-deletion-claim](../discussions/merch.md) | 設計判断 | 削除担当の期限が切れてから届く削除から、新しいグッズ画像をどう守るか | D）A＋。削除待ちに nullable な claim_token と claim_expires_at を加える。Cronとコピー失敗時の後始末で同じ規則を使い、原子的に引き受けた担当だけが削除を送り、成功・失敗の記録も担当が一致する場合に限る。必要に応じて保存先を世代別にし、期限切れ後に古い削除が完了しても新しい画像を守る／決定の補足: （A＋） | 同じ | 2026-12-21 |
| [next-feature/nf-next](../discussions/next-feature.md) | 設計判断 | 次に要件と設計を書く機能は、どれか | B）公演カタログとセトリ（ツアー、会場とアーティスト、公演を直す、過去の公演、セトリ） | 同じ | 2026-12-11 |
| [next-feature/nf-scope](../discussions/next-feature.md) | 設計判断 | 公演カタログとセトリを選んだとき、1本の要件にどこまで入れるか | A）公演カタログとセトリをまとめて1本（C-01〜C-09） | 同じ | 2026-12-11 |
| [next-feature/nf-next-2](../discussions/next-feature.md) | 設計判断 | 公演カタログとセトリの次に、要件と設計を書く機能は、どれか | A）参戦記録（行く予定、誰が行くか、座席・同行者・ひとこと、自分の参戦の一覧、アーティストごと） | 同じ | 2026-12-14 |
| [next-feature/nf-scope-2](../discussions/next-feature.md) | 設計判断 | 参戦記録を選んだとき、1本の要件にどこまで入れるか | A）参戦記録をまとめて1本（A-01〜A-05） | 同じ | 2026-12-14 |
| [next-feature/nf-order-rest](../discussions/next-feature.md) | 設計判断 | 参戦記録のあと、残りの機能をどの順で作るか | A）参戦記録、グッズリスト、チケットの残り、グループの管理、仕上げ | 同じ | 2026-12-14 |
| [prerelease/pr-measure](../discussions/prerelease.md) | 設計判断 | 利用状況の記録が無いまま、公開してよいか | A）記録なしで公開する。数は今ある表から数え、記録はあとで作る | 同じ | 2027-01-02 |
| [prerelease/pr-android](../discussions/prerelease.md) | アプリの決まり | Androidの確かめは、いつするか | B）Androidを使う仲間1人を最初に招き、一緒に確かめてから残りを招く | 同じ | 2027-01-02 |
| [prerelease/pr-date](../discussions/prerelease.md) | アプリの決まり | 仲間に招待リンクを送り始める日は、いつにするか | 先行お試しは1月10日（日）ごろに彼女（Android）が触る。公開は1月17日（日）で2人で使い始める。招待リンクは期限が最長7日なので、お試しの前日か当日に発行する。お試しで出た反応から1つ直して公開に臨む。2月末までに家族にも使ってもらい、合わせて5人を目指す | 違う | 2027-01-02 |
| [press-feedback/prf-style](../discussions/press-feedback.md) | 画面の体験 | 押した時の反応を、どの形にするか | B）枠をやめて、押せる所の形ごとに使い分ける | 同じ | 2026-12-29 |
| [press-feedback/prf-input](../discussions/press-feedback.md) | 画面の体験 | 入力中の欄の黄色い枠と光も直すか | B）欄の色と項目名は残し、枠を細い1本と淡い光にする | 同じ | 2026-12-29 |
| [review-measurement/review-measurement](../discussions/review-measurement.md) | 設計判断 | どの方法でレビューの効果を確かめるか | A）修正前後5組を各3回評価し、週次の集計も変更の種類で分ける | 同じ | 2026-12-12 |
| [studio-design/studio-theme](../discussions/studio-design.md) | 画面の体験 | 明るい表示を残すか | A）暗い表示だけにする | 同じ | 2026-12-18 |
| [studio-design/studio-artwork](../discussions/studio-design.md) | 画面の体験 | 公演の絵をどう用意するか | C）公演ごとに絵を選べるようにする | 違う | 2026-12-18 |
| [studio-design/studio-ticket-shape](../discussions/studio-design.md) | 画面の体験 | 半券の形（ミシン目・くぼみ・はんこ）を残すか | A）PDFどおり絵のカードと色の札にする | 同じ | 2026-12-18 |
| [studio-design/studio-countdown](../discussions/studio-design.md) | 画面の体験 | 公演の残り7日のカウントダウンを残すか | A）札だけにする | 同じ | 2026-12-18 |
| [studio-design/studio-deadline-ribbon](../discussions/studio-design.md) | 画面の体験 | 下のタブの上の「次の期限の帯」を残すか | A）帯をやめる | 同じ | 2026-12-18 |
| [studio-design/studio-logo](../discussions/studio-design.md) | 画面の体験 | 波形のロゴをどこまで使うか | A）ロゴは画面の中だけにする | 同じ | 2026-12-18 |
| [studio-design/studio-attendance-source](../discussions/studio-design.md) | 画面の体験 | 参戦記録の3画面は、どちらの見本で作るか | A）PDFを見本にする | 同じ | 2026-12-18 |
| [studio-design/studio-scope](../discussions/studio-design.md) | 画面の体験 | PDFにあって要件に無い欄をどうするか | A）見た目だけ取り込み、その欄は出さない | 同じ | 2026-12-18 |
| [studio-design/screen-group-switch](../discussions/studio-design.md) | 画面の体験 | グループの切り替え（S-04）の見本をPDFの画面にするか | A）PDFの画面をそのまま合意の見本にする | 同じ | 2026-12-18 |
| [studio-design/screen-group-settings](../discussions/studio-design.md) | 画面の体験 | グループの設定（S-20）の見本をPDFの画面にするか | A）PDFの画面をそのまま合意の見本にする | 同じ | 2026-12-18 |
| [studio-design/screen-merch-draft](../discussions/studio-design.md) | 画面の体験 | 品目の下書き（S-14）の見本をPDFの画面にするか | A）PDFの画面をそのまま合意の見本にする | 同じ | 2026-12-18 |
| [studio-design/screen-merch-list](../discussions/studio-design.md) | 画面の体験 | グッズリスト（S-15）の見本をPDFの画面にするか | A）PDFの画面をそのまま合意の見本にする | 同じ | 2026-12-18 |
| [studio-design/screen-buy-list](../discussions/studio-design.md) | 画面の体験 | 買う物（S-16）の見本をPDFの画面にするか | A）PDFの画面をそのまま合意の見本にする | 同じ | 2026-12-18 |
| [studio-design/screen-requested-merch](../discussions/studio-design.md) | 画面の体験 | 頼んだ物（S-17）の見本をPDFの画面にするか | A）PDFの画面をそのまま合意の見本にする | 同じ | 2026-12-18 |
| [swipe-review/sr-what](../discussions/swipe-review.md) | 設計判断 | 何をスワイプで見るか | C）答えが要る問いはボード、推奨で仮に決めた問いと書き上げた項目はスワイプにする | 同じ | 2026-11-30 |
| [swipe-review/sr-where](../discussions/swipe-review.md) | 設計判断 | どこで開いて、結果をどう返すか | B）claude.aiの非公開のページにswipe-reviewの画面を載せ、結果をページに保存する。Claudeはボードと同じ道で結果を読む | 同じ | 2026-11-30 |
| [swipe-review/sr-reasons](../discussions/swipe-review.md) | 画面の体験 | 差し戻しの理由をどう選ぶか | A）バッチごとに理由の一覧を渡せるようにする。要件と設計では「別の案にする」「抜けがある」「ほかと食い違う」「読みにくい」「その他」を使う | 同じ | 2026-11-30 |
| [swipe-review/sr-devin](../discussions/swipe-review.md) | 設計判断 | Devinの実装計画と試験計画にも使うか | A）まず要件と設計だけで使う。実装計画は、要件と設計で2回使ってから決め直す | 同じ | 2026-11-30 |
| [ticket-dates/past-payment](../discussions/ticket-dates.md) | アプリの決まり | 入金期限に、過ぎた日時を入れたらどうするか | B）今の時刻より前は保存できない | 違う | 2026-12-29 |
| [ticket-dates/past-pickup](../discussions/ticket-dates.md) | アプリの決まり | 受取開始日時にも、過ぎた日付を断るか | A）入金期限と同じように断る／決定の補足: （入金期限と同じ扱いなので、今の時刻より前を断る） | 同じ | 2026-12-29 |
| [ticket-dates/date-order](../discussions/ticket-dates.md) | アプリの決まり | 日付の前後が合わない組み合わせも断るか | A）公演日より後と、結果発表より前の、入金期限・受取開始を断る | 同じ | 2026-12-29 |
| [ticket-dates/keep-past](../discussions/ticket-dates.md) | アプリの決まり | 直すときに、変えていない過去の日時はそのまま保存できるか | A）そのまま保存できる。変えた日時だけを確かめる | 同じ | 2026-12-29 |
| [ticket-dates/past-result](../discussions/ticket-dates.md) | アプリの決まり | 結果発表日時は、過去でも入れられるままにするか | A）過去でも入れられる | 同じ | 2026-12-29 |
| [ticket-dates/past-concert](../discussions/ticket-dates.md) | アプリの決まり | 公演の日付は、過去でも入れられるままにするか | A）過去でも入れられる | 同じ | 2026-12-29 |
| [ticket-rest/tr-scope](../discussions/ticket-rest.md) | 設計判断 | チケットの残りの2本を、1つの設計にまとめるか | A）1つの設計書（L2）にまとめ、実装計画で分配と端末を外すの2つのタスクに分ける | 同じ | 2026-12-23 |
| [ticket-rest/tr-dist-method](../discussions/ticket-rest.md) | アプリの決まり | 紙のチケット（コンビニ発券）も、誰に渡したかを記録できるようにするか | A）スマチケだけ。受取方法がコンビニ発券の申込には、分配の行を出さない | 同じ | 2026-12-23 |
| [ticket-rest/tr-dist-when](../discussions/ticket-rest.md) | アプリの決まり | スマチケの渡し先を、いつから決められるようにするか | B）当選してから決められる。「渡した」はいつでも付けられる | 違う | 2026-12-23 |
| [ticket-rest/tr-dist-see](../discussions/ticket-rest.md) | 画面の体験 | 渡し先に選ばれたメンバーが、自分の分を、どこで分かるようにするか | B）公演の画面の申込区画でも、自分に渡す予定の申込に「あなたに1枚」と印を出す | 同じ | 2026-12-23 |
| [ticket-rest/tr-dist-screen](../discussions/ticket-rest.md) | 画面の体験 | スマチケの分配を、どの形の画面で入れるか | A）申込の画面の行を押すと、下からシートが出る。1枚目、2枚目と行が並び、メンバーを選ぶか名前を書き、受取済みなら「渡した」を付けて保存する | 同じ | 2026-12-23 |
| [ticket-rest/tr-device-confirm](../discussions/ticket-rest.md) | 画面の体験 | 通知先の端末を外すとき、確かめるか | A）外すたびに確かめる。最後の1台なら「リマインドが届かなくなります」と添える | 同じ | 2026-12-23 |
| [ticket-rest/tr-dist-notify](../discussions/ticket-rest.md) | アプリの決まり | 渡し先に選んだ・渡したときに、相手へ通知を送るか | A）送らない。公演の画面と申込の画面で見る | 同じ | 2026-12-23 |
| [ticket-rest/tr-dist-pick](../discussions/ticket-rest.md) | アプリの決まり | 渡し先の選び方と、yoinを使っていない人の名前 | A）最初はどの枚も空。メンバー一覧（自分を含む）から選ぶか、名前を50字まで書く。名前の候補は出さない。渡し先を空に戻す、「渡した」を外すこともできる | 同じ | 2026-12-23 |
| [ticket-rest/tr-dist-qty](../discussions/ticket-rest.md) | アプリの決まり | 申込の枚数を減らした・受取方法を変えたとき、分配をどうするか | A）はみ出た枚目（枚数を減らしたとき）か、すべての分配（コンビニ発券に変えたとき）を、申込を直すのと同じ書き込みで消す。消える分配があるときは、画面が数を出して確かめる | 同じ | 2026-12-23 |
| [ticket-rest/tr-device-inflight](../discussions/ticket-rest.md) | アプリの決まり | 送っている最中の端末を外したとき、その回はどうなるか | A）外したら行を消す。すでに送信を引き受けていた回は、その回のうちに届くことがある。次の回からは送らない | 同じ | 2026-12-23 |
| [ticket-rest/tr-device-this](../discussions/ticket-rest.md) | 画面の体験 | この端末を外したとき、ブラウザの購読も取り消すか | A）この端末の行を外したら、ブラウザの購読も取り消す。登録し直すときは「この端末を登録する」で新しい購読を作る | 同じ | 2026-12-23 |
| [ticket-rest/screen-distribution-sheet](../discussions/ticket-rest.md) | 画面の体験 | スマチケの分配のシートを、この見本で作るか | A）この見本で作る。枚ごとの行に渡し先と「渡した」の印を並べ、下の「保存する」で1回で送る | 同じ | 2026-12-23 |
| [ticket-rest/screen-concert-my-ticket](../discussions/ticket-rest.md) | 画面の体験 | 公演の画面の「あなたに1枚」の印を、この見本で作るか | A）この見本で作る。申込者と枚数の下に、差し色の「あなたに1枚」を出す | 同じ | 2026-12-23 |
| [ticket-rest/screen-push-remove-confirm](../discussions/ticket-rest.md) | 画面の体験 | 通知先の端末を外す確かめを、この見本で作るか | A）この見本で作る。最後の1台なら「最後の1台です。外すとリマインドが届かなくなります。あとで『この端末を登録する』から登録し直せます。」と出す。2台以上なら「外した端末には、リマインドが届かなくなります。」とする | 同じ | 2026-12-23 |
| [ticket-rest/tr-dist-close](../discussions/ticket-rest.md) | 画面の体験 | 分配のシートを変えて閉じるとき、確かめるか | A）変えて閉じるときだけ確かめる。残る方を選ぶとシートと入力が残り、捨てる方を選ぶと閉じて保存済みの内容に戻る | 同じ | 2026-12-23 |
| [user-guide/guide-form](../discussions/user-guide.md) | 画面の体験 | 使い方の案内を、どんな形にするか | A）アプリの中に「使い方」のページを置く | 同じ | 2026-12-28 |
| [user-guide/guide-entry](../discussions/user-guide.md) | 画面の体験 | 使い方のページに、どうやって気づいてもらうか | B）「自分」タブの行に加えて、参加したばかりの人のホームに案内の帯を出す | 同じ | 2026-12-28 |
| [user-guide/screen-guide](../discussions/user-guide.md) | 画面の体験 | 使い方のページは、どう組むか | A）1回のライブの流れにそって、1ページに並べる | 同じ | 2026-12-28 |
| [user-guide/guide-art](../discussions/user-guide.md) | 画面の体験 | ページの絵は、何で描くか | A）画面を簡単にした絵を描き、押す場所に印を付ける | 同じ | 2026-12-28 |
| [user-guide/guide-scope](../discussions/user-guide.md) | 画面の体験 | ページに何を載せるか | A）招待で参加した人が使うこと（通知の設定、公演、申込、グッズ、参戦記録） | 同じ | 2026-12-28 |
| [user-guide/guide-banner-period](../discussions/user-guide.md) | 画面の体験 | ホームの帯を、いつまで出すか | A）参加して7日のあいだ出す。読むか閉じると、その端末では消える | 同じ | 2026-12-28 |
| [venue-artist-picker/picker-style](../discussions/venue-artist-picker.md) | 画面の体験 | 会場とアーティストは、どうやって選んで追加するか | A）名前の欄に打つと、下に候補が出る | 同じ | 2027-01-01 |
| [venue-artist-picker/venue-detail-fields](../discussions/venue-artist-picker.md) | 画面の体験 | 新しい会場の最寄り駅と会場メモは、いつ出すか | A）新しい会場を入れたときだけ、下に「最寄り駅とメモを足す」を出して、押すと開く | 同じ | 2027-01-01 |
| [verification-loop/verify-skill](../discussions/verification-loop.md) | 設計判断 | 動いているアプリを操作して確かめるスキルを、いつ作るか | A）最初の1本の実装計画に、アプリを起動してE2Eの流れを操作するスキルを作るタスクを入れる。Devinが作り、Claude CodeとDevinの両方がPRの前に使う | 同じ | 2026-11-18 |
| [verification-loop/property-tests](../discussions/verification-loop.md) | 設計判断 | 性質で確かめる試験（fast-check）を道具に入れるか | A）ADR-0004にfast-check（Vitestで動く）を足し、試験計画の観点に「決して破れない決まり・2回流しても同じ」を足す。対象はコアの文脈とリマインドに絞る | 同じ | 2026-11-18 |
| [verification-loop/review-focus](../discussions/verification-loop.md) | 設計判断 | レビューの重ね方を、人数を増やすのでなく1つの重点の文書で整えるか | A）顔ぶれは今のままにし、リポジトリの直下にREVIEW.mdを置いて、AGENTS.mdの「必ず見る」の中身と、差分で当たったら確かめる項目の一覧をそこにまとめる。Codex・`reviewer`・`review-devin-pr`がそれを読む。委譲の記録で、誰の指摘が採用されたかを数え、3回続けて新しい指摘を出さないレビュアーは外す案を出す | 同じ | 2026-11-18 |
| [verification-loop/flaky-tests](../discussions/verification-loop.md) | アプリの決まり | 不安定な試験を、原因が分からないとき消してよいか | A）再実行・待ち時間の追加・スキップは禁止のまま。原因を調べても分からなければ、その試験を消してよい。消すときは理由と、何を確かめなくなったかをIssueに残し、PRの「必ず見る」に入れる | 同じ | 2026-11-18 |
| [verification-loop/escalate-after-three](../discussions/verification-loop.md) | 設計判断 | 直しても落ちる検査を、何回で人に渡すか | A）同じ検査が3回直しても落ちたら止めて、大関さんに渡す。Claude CodeとDevinの両方に当てる | 同じ | 2026-11-18 |
| [verification-loop/diff-checklist](../discussions/verification-loop.md) | 設計判断 | 差分の中身で当てる確かめる項目の一覧を作るか | A）既にある事例から10個前後の項目で始め、REVIEW.mdに置く。見逃しが出たら1行足す | 同じ | 2026-11-18 |
| [verification-loop/checks-out-of-reach](../discussions/verification-loop.md) | 設計判断 | 変更が、自分を判定する検査を書き換えられないようにするか | A）REVIEW.md・CIのワークフロー・試験計画の観点を変えるときは、アプリの変更と別のPRにする。アプリのPRがこれらを変えていたら、`review-devin-pr`で`must`にする。DevinのPRで既存の試験のassertを弱めたら「必ず見る」に入れる | 同じ | 2026-11-18 |
| [verification-loop/fix-dod-commands](../discussions/verification-loop.md) | 設計判断 | 完了条件の文書に残っている、yoinに無い品質コマンドを直すか | 直す。`docs/claude-code/definition-of-done.md`の「実在する品質コマンド」の表は配布元の`npm run lint`などのままで、AGENTS.mdの「品質コマンド: まだ無い」と食い違っている。表をunknownにそろえ、ADR-0004の承認後に実際のコマンドへ書き換える |  | 2026-11-17 |
| [verification-loop/multi-review-triage](../discussions/verification-loop.md) | 設計判断 | 複数AIレビューの指摘をどう突き合わせるか | A）2つ以上のレビュアーが同じことを言った指摘は先に直す。1つだけの指摘は、変更していないファイルまで見て確かめてから、直すか、直さない理由を返す。Devinの自動対応にも同じ確認順序を入れる | 同じ | 2026-12-01 |
| [verification-loop/empirical-not-adversarial](../discussions/verification-loop.md) | 設計判断 | 敵対確認をやめ、実行の記録と再発防止の検査にするか | A）敵対確認が無いことはマージを止めない。Issue #267は、条件をやめて閉じる。実装担当は、実行したコマンドと結果をPRの「マージに必要な証拠」に書く。画面や流れを変えたときは画面の記録かE2Eか結合試験、migrationを変えたときは手元のD1の記録を書く。文書だけは短くてよい。試験が保証することと、保証しないことを書く。記録が無いPRはマージ可判定が「まだ」とする。Claudeレビュー用workflowを変えるPRは、完了印を条件にせず、人の差分確認と実行の記録で判定する。見逃しのあとは、同じ抜けを落とすlint、試験、または不変条件の検査を足す。機械にできないときだけREVIEW.mdに1行足す。pstackの`interrogate`は入れない | 同じ | 2026-12-11 |
| [verification-pipeline/auto-merge-tests-only](../discussions/verification-pipeline.md) | 設計判断 | 自動マージの対象を、試験だけにするか | A）自動マージの対象は試験だけにする。`docs/**`はすべて対象外である。先出しの配信と自動の戻しは作らない。新しい検査役は、合否と理由と場所だけを書く。今のClaudeのレビュー文は残す。Codexは自動で見て、`@codex review`は呼ばない。変数`AUTO_MERGE_ENABLED`は作らない | 同じ | 2026-12-07 |
| [verification-pipeline/count-escapes](../discussions/verification-pipeline.md) | 設計判断 | 見逃しと誤検知を、どう数えるか | A）機械が数える。見逃しの候補は、マージから14日以内の`fix:`、`fix(`、`Revert`、`revert:`で、同じファイルを1つ以上変えたPRである。ラベル`not-escape`が無い限り数える。規則で見えない分は、任意のIssueも数える。誤検知は、同じコミットで`Quality`が失敗したあと再実行で成功したものと、ラベル`false-positive`である。`size-exception`は数えない。広げる月は、見逃し0件、誤検知率20%以下、`Quality`が失敗したPRが5件以上、見本の見逃し0件である。見逃し0件の判定は、測る月が終わってから14日後にする。月の終わりにマージされたPRも、14日を全部数える。広げるかは持ち主が決める。この段階では変数を作らない | 同じ | 2026-12-05 |
| [verification-pipeline/guard-tests](../discussions/verification-pipeline.md) | 設計判断 | 安全を守る試験と、行を減らす変更を、自動マージするか | A）自動マージ、レビューの判定、hookを守る試験と`tests/ci/`は対象外にする。ファイルの削除と、試験で削除行が追加行より多い変更は、人がマージする | 同じ | 2026-12-07 |

## AIの仮決定（66件）

大関さんが異議なしで承認するか、PRのマージで決定に移るまで、決まったこととして扱わない。

| 番号 | 領域 | 決めたこと | 選んだ案 | 推奨と同じか | 決めた日 |
| --- | --- | --- | --- | --- | --- |
| [attendance/at-artist-summary-color](../discussions/attendance.md) | 画面の体験 | アーティストごとの回数の棒の色を、どこから決めるか | A）APIの各項目に`artistColor`を足し、そのキーで最後に行った参戦のアーティストの色を返す。最後が写しならnullにし、画面は既定の色にする | （推奨で仮に決めた） | 2026-12-20 |
| [attendance/at-s18-off-reference-row](../discussions/attendance.md) | 画面の体験 | 自分の参戦の見本にある簡単な行を、どう扱うか | A）どの状態かを推測せず再現しない。すべての行を、絵・日付・題・会場の同じ並びにする | （推奨で仮に決めた） | 2026-12-22 |
| [attendance/at-s11-companion-controls](../discussions/attendance.md) | 画面の体験 | 参戦記録で、見本に無い同行者の操作をどう残すか | A）メンバーから選ぶ操作、名前の入力、候補を同行者の行の下に残す。入力補助の説明文はスクリーンリーダー向けだけにする | （推奨で仮に決めた） | 2026-12-22 |
| [attendance/at-named-companion-color](../discussions/attendance.md) | 画面の体験 | 名前だけの同行者の頭文字の色を、どう決めるか | A）既存の`memberColor`に`name:<名前>`を渡し、同じ名前には同じ色を付ける | （推奨で仮に決めた） | 2026-12-22 |
| [attendance/at-s18-row-existing-info](../discussions/attendance.md) | 画面の体験 | 自分の参戦の行で、見本に無い既存の情報をどう残すか | A）会場とグループ名は行を分け、切り詰めずに折り返す。「以前のグループ」（写しの参戦）と「記録あり / 記録なし」は独立した文字として残す（2026-12-25に大関さんの依頼の画面の直しで、切り詰めから変えた）。「これから」は日付の上に年を出す | （推奨で仮に決めた） | 2026-12-22 |
| [attendance/at-s18-row-title-truncation](../discussions/attendance.md) | 画面の体験 | 自分の参戦の行で、長い公演名をどう見せるか | A）公演名を2行まで見せ、超えた分は切り詰める（2026-12-25に大関さんの依頼の画面の直しで、1行から変えた） | （推奨で仮に決めた） | 2026-12-22 |
| [attendance/at-s18-decade-navigation](../discussions/attendance.md) | 画面の体験 | 自分の参戦の年代の欄を、操作できる切り替えにするか | A）年代の欄をボタンにし、押した年代の年だけを下の年の列に出す | （推奨で仮に決めた） | 2026-12-22 |
| [attendance/at-shelf-card-date](../discussions/attendance.md) | 画面の体験 | 行った公演の棚の日付に、年を出すか | A）今年の公演は月と日だけ、ほかの年は年も出す | （推奨で仮に決めた） | 2026-12-27 |
| [attendance/at-artist-summary-concert-link](../discussions/attendance.md) | 画面の体験 | アーティストごとの参戦の一覧に、公演名と公演へのリンクを足すか | A）`dates`（日付の文字列の並び）を残したまま、参戦ごとに日付・公演名・`concertId`・`groupId`を持つ`attendances`の並びを足す。写しの参戦は`concertId`と`groupId`をnullにし、画面はリンクにしない | （推奨で仮に決めた） | 2026-12-31 |
| [codex-review/workflow-exemption-scope](../discussions/codex-review.md) | 設計判断 | Claudeレビュー用workflow変更PRの免除範囲をどう機械判定するか | A）`workflow_run`のguardでtrigger時のベースブランチSHAの判定を動かし、免除対象をClaudeレビューのworkflow・guard・`.github/AGENTS.md`・`.claude/`・`.agents/`・`docs/`・`AGENTS.md`・`CLAUDE.md`・`REVIEW.md`だけに限る。成功だけをheadとbaseの両SHAとrun idつきの`claude-review-done`にし、そのrunが対象PRのものであることと、base SHAを含む証明が完了コメントの投稿後にだけrunのログへ出ることを検証する。skippedとfailureを`claude-review-finished`に分け、ファイル一覧がAPI上限の3000件に達したらfail closedにする | （推奨で仮に決めた） | 2026-12-06 |
| [codex-review/codex-limit](../discussions/codex-review.md) | 設計判断 | 回数の上限に当たったときにどうするか | A）Codexが上限の返事を返したら、大関さんに一言知らせる。L0 / L1のPRはClaude Codeと`reviewer`のレビューで進める。L2 / L3のPRは、上限が戻ってCodexの自動のレビューが付くまで、マージの判断に渡さない。`@codex review`はコメントしない | （推奨で仮に決めた） |  |
| [concert-catalog/cc-setlist-conflict-resolution](../discussions/concert-catalog.md) | 画面の体験 | セトリの版が重なったとき、画面でどう解決するか | A）自分の曲目と今の版の曲目を並べ、「自分の曲目を使う」「今の版の曲目を使う」のどちらかを選ぶ。自分の曲目を使うときは今の版番号で保存し直す | （推奨で仮に決めた） |  |
| [concert-catalog/cc-detail-layout](../discussions/concert-catalog.md) | 画面の体験 | 公演の画面に足すツアー情報と入口を、どこへ置くか | A）券の下にセトリと編集の入口を2列で並べ、ツアー名・グッズ販売情報・公式URLは会場や時刻と同じ詳細の面に置く | （推奨で仮に決めた） |  |
| [concert-catalog/cc-home-list-notice-badge](../discussions/concert-catalog.md) | 画面の体験 | ホームと公演一覧の「変更あり」の札を、どこへどう出すか | A）ホームの券では日付の行の右端、公演一覧ではカードの右端に置き、色はお知らせに使う`accent-soft`と`accent-ink`にそろえる | （推奨で仮に決めた） |  |
| [concert-catalog/cc-void-leave-blocker](../discussions/concert-catalog.md) | 設計判断 | Voidの画面遷移で、保存していないセトリをどう守るか | A）Voidアプリの普通の`Router`に合う小さなregistryを足し、アプリ内の遷移は`Navigator`で止める。ブラウザの戻る・進むは履歴の番号と`popstate`で止め、Voidへ届く前に止める | （推奨で仮に決めた） |  |
| [concert-catalog/cc-setlist-leave-dialog-visual](../discussions/concert-catalog.md) | 画面の体験 | セトリの離脱の確かめのポップアップの幅と暗幕をどうするか | A）幅を画面より左右16px狭くし上限24remにし、暗幕は黒60%にする | （推奨で仮に決めた） |  |
| [concert-catalog/cc-back-direct-fallback](../discussions/concert-catalog.md) | 画面の体験 | 公演と申込を直接開いたとき、「戻る」の行き先をどうするか | A）アプリ内の履歴があるときはその1つ前へ戻し、直接開いたときは申込はその公演へ、公演は公演の一覧へ移す | （推奨で仮に決めた） | 2026-12-28 |
| [first-slice/onboarding-skip](../discussions/first-slice.md) | 画面の体験 | 初回の案内を、飛ばして先に進めるか | A）飛ばせる。通知先が無いあいだは、グループのホームに帯を出し続ける（N-02） | （推奨で仮に決めた） |  |
| [first-slice/session-length](../discussions/first-slice.md) | アプリの決まり | ログインをどれだけ続けるか | A）365日 | （推奨で仮に決めた） |  |
| [first-slice/ui-tone](../discussions/first-slice.md) | 画面の体験 | 画面の文言を、です・ます調にするか | A）案内や結果の文はです・ます調、ボタンは短い動詞（「保存」「参加する」） | （推奨で仮に決めた） |  |
| [first-slice/erasure-done-status](../discussions/first-slice.md) | 設計判断 | 解散・退会の記録の状態から`done`を消すか | A）`status`を`running`と`failed`だけにし、一意の決まりも「`status`が`done`でないもの」の条件を外して、すべての行で一意にする | （推奨で仮に決めた） |  |
| [first-slice/routing-data-tools](../discussions/first-slice.md) |  | 画面の移り方とデータの取り方の道具を何にするか | A）React RouterとTanStack Queryを使う | （推奨で仮に決めた） |  |
| [first-slice/invite-expiry-legacy-retry](../discussions/first-slice.md) | 設計判断 | 日数を保存する前の招待を同じIDで送り直したらどうするか | A）既存の招待行の`expires_in_days`は`NULL`のままにし、旧方式で発行したIDを送り直したら`409 id_conflict`を返す | （推奨で仮に決めた） |  |
| [first-slice/concert-draft-payload-shape](../discussions/first-slice.md) | 設計判断 | 単発の公演の下書きのJSONをどう入れるか | A）公演1件の欄（`title`、`date`、`doorsOpenAt`、`startsAt`、`officialUrl`、`venue`、`artists`）を本文の1段目に置く。会場は`{ venueId }`か`{ name, nearestStation, memo }`、アーティストは`{ artistId }`か`{ name }`にする | （推奨で仮に決めた） |  |
| [first-slice/concert-screen-paths](../discussions/first-slice.md) | 画面の体験 | 公演の画面のパスをどうするか | A）`/groups/{groupId}/concerts`、`/groups/{groupId}/concerts/{concertId}`、`/groups/{groupId}/concert-drafts/new`、`/groups/{groupId}/concert-drafts/{draftId}` | （推奨で仮に決めた） |  |
| [first-slice/concert-draft-empty-date](../discussions/first-slice.md) | 設計判断 | 下書きで公演日を空にできるか | A）下書きでは空にでき、確定するときに`invalid_input`で断る | （推奨で仮に決めた） |  |
| [first-slice/concert-ticket-serial](../discussions/first-slice.md) | 画面の体験 | 公演の券の通し番号の後ろ4桁をどう作るか | A）UUIDのハイフンを除いた末尾4桁の16進数を10,000で割った余りを、0埋めした4桁にする | （推奨で仮に決めた） |  |
| [first-slice/ticket-screen-paths](../discussions/first-slice.md) | 画面の体験 | 申込の画面のパスをどうするか | A）`/groups/{groupId}/ticket-applications/new`と`/groups/{groupId}/ticket-applications/{applicationId}` | （推奨で仮に決めた） |  |
| [first-slice/ticket-application-ordering](../discussions/first-slice.md) | 設計判断 | 申込の並び順をどうするか | A）APIの一覧は作った時刻とIDの昇順、ホームは期限の時刻の昇順にし、同じ時刻は作った時刻とIDの昇順にする | （推奨で仮に決めた） |  |
| [first-slice/ticket-application-serial](../discussions/first-slice.md) | 画面の体験 | 申込の券の通し番号の後ろ4桁をどう作るか | A）公演の券と同じく、UUIDのハイフンを除いた末尾4桁の16進数を10,000で割った余りを0埋めした4桁にする | （推奨で仮に決めた） |  |
| [first-slice/ticket-progress-current-step](../discussions/first-slice.md) | 画面の体験 | 申込の段階表示の「今の段」をどこにするか | A）保存した状態までを済んだ段にし、次に進める段を今の段にする。受取済みではすべてを済んだ段にする | （推奨で仮に決めた） |  |
| [first-slice/ticket-application-form-defaults](../discussions/first-slice.md) | 画面の体験 | 新しい申込の入力の初期値をどうするか | A）枚数は1、受取方法はコンビニ発券、状態は申込済みにする | （推奨で仮に決めた） |  |
| [first-slice/members-screen-entry](../discussions/first-slice.md) | 画面の体験 | メンバーと招待の画面への入口をどこに置くか | A）ホームのヘッダーにある仲間の輪（メンバーの人数）を、メンバーと招待の画面へのリンクにする | （推奨で仮に決めた） |  |
| [first-slice/ticket-reminder-no-target-text](../discussions/first-slice.md) | 画面の体験 | 通知先が無いときのリマインドの文をどうするか | A）通知先が0台か、送れなかった端末があるときは「前日 20:00 と 3時間前に予約してあります。」に変え、「通知先を登録すると届きます」のリンクを通知先の画面へ出す。正常な通知先があるときだけ「届きます」と言う。通知先の登録をまだ作っていないあいだは、全利用者が0台なので常に案内を出す | （推奨で仮に決めた） |  |
| [first-slice/push-device-screen-placement](../discussions/first-slice.md) | 画面の体験 | 通知先の画面をどこに置くか | A）グループの画面の中に`/groups/{groupId}/push`を作り、ホームの帯と最初の案内から開く | （推奨で仮に決めた） |  |
| [first-slice/push-endpoint-hosts](../discussions/first-slice.md) | アプリの決まり | 通知先 endpoint の許可ホストをどこまでにするか | A）`web.push.apple.com`、`fcm.googleapis.com`、`updates.push.services.mozilla.com`、`*.notify.windows.com`だけを許可し、HTTP・認証情報つき・fragmentつきは断る | （推奨で仮に決めた） |  |
| [first-slice/push-empty-navigate-target](../discussions/first-slice.md) | 画面の体験 | 行き先を持たない通知を押したときどこを開くか | A）nullや不正な行き先ではアプリの`/`を開く | （推奨で仮に決めた） |  |
| [first-slice/aborted-revocation-retention-start](../discussions/first-slice.md) | 設計判断 | 中止した失効の記録の90日をどこから数えるか | A）中止した記録は、作った時刻から90日で消す | （推奨で仮に決めた） |  |
| [first-slice/push-redirect-status-retry](../discussions/first-slice.md) | 設計判断 | Pushサービスの3xx応答をどう扱うか | A）一時失敗として送り直す | （推奨で仮に決めた） |  |
| [first-slice/push-service-ttl](../discussions/first-slice.md) | 設計判断 | Pushサービスに通知をどのくらい預けるか | A）送信を始めた時刻から`recover_until`までの残り秒数を`TTL`にする | （推奨で仮に決めた） |  |
| [merch/md-image-cache-actual](../discussions/merch.md) | 設計判断 | 画像の応答が`no-store`に書き換わることを、受け入れるか | A）いまの`no-store`を受け入れ、設計と試験の書き方を実際に合わせる | （推奨で仮に決めた） | 2026-12-24 |
| [merch/mp-image-unavailable-copy](../discussions/merch.md) | 画面の体験 | R2の読み書きに失敗したときの共通画面文を、どうするか | A）「写真を読み書きできませんでした。しばらくしてからやり直してください。」にする | （推奨で仮に決めた） | 2026-12-20 |
| [merch/mp-image-confirmation-retry-started-at](../discussions/merch.md) | 設計判断 | 確定中の行をやり直すとき、started_atをどうするか | A）確定中の行は1つに保ち、やり直しのたびに`started_at`をその回の時刻へ更新する。APIは自分の`batch()`に書いた時刻を使う | （推奨で仮に決めた） | 2026-12-21 |
| [merch/mc16-editor-layout](../discussions/merch.md) | 画面の体験 | 切り抜きの全画面に、写真と操作をどう置くか | A）写真は縦横比を保ったまま、画面の幅か高さいっぱいに収める。閉じる操作と題を上、「切り抜く」を下に置き、四隅のつまみは44pxにする | （推奨で仮に決めた） |  |
| [merch/mc16-frame-defaults](../discussions/merch.md) | 画面の体験 | 切り抜きの枠の最初の位置と最小の大きさを、どうするか | A）写真の中央に、幅80%・高さ60%の枠を出す。最小は写真に対して幅・高さとも5% | （推奨で仮に決めた） |  |
| [merch/mc16-close-reopen](../discussions/merch.md) | 画面の体験 | 切り抜きの全画面を閉じたとき、どこへ戻しどう再開できるようにするか | A）閉じると写真を選ぶ部品へ戻し、同じ写真を開いたままなら「切り抜きに戻る」ボタンで同じ枠から再開する。確認は出さない | （推奨で仮に決めた） |  |
| [merch/mc16-error-copy](../discussions/merch.md) | 画面の体験 | 切り抜きの失敗と2MB超過の文を、どう言うか | A）変換できないときは「この写真は切り抜けません」、2MBを超えたときは「切り抜いた写真が2MBを超えています。枠を小さくしてください。」 | （推奨で仮に決めた） |  |
| [merch/mc18-limit-photoless](../discussions/merch.md) | 画面の体験 | 画像の上限のあと、写真なしで確定する操作をどうするか | A）エラーを出し、もう一度「確定する」を押すと写真を外して確定する。既存の下書きに写真があれば、確定の前に`uploadKey: null`で外す | （推奨で仮に決めた） |  |
| [merch/mc18-next-crop-dialog](../discussions/merch.md) | 画面の体験 | 確定のあと次の切り抜きを聞く形をどうするか | A）写真を切り抜いたときだけモーダルで聞く。題は「次の品目を切り抜きますか。」、ボタンは「同じスクショで次を切り抜く」と「グッズリストへ」。写真なし、または開いた下書きの写真だけのときは聞かずにグッズリストへ進む | （推奨で仮に決めた） |  |
| [merch/mc18-screen-copy](../discussions/merch.md) | 画面の体験 | S-14の欄のエラーと無い下書きの文言をどう言うか | A）品名の上限は「品名は200字までです。」、価格は「価格は0〜999,999円で入力してください。」、登録先の上限は「この登録先はこれ以上増やせません。」、無い公演は「公演が見つかりません。すでに消されている可能性があります。」、無い下書きは「下書きが見つかりません。すでに確定か削除されています。」、ほかの画面での変更は「ほかの画面で下書きが変わりました。最新の内容を確かめてから、もう一度確定してください。」 | （推奨で仮に決めた） |  |
| [merch/mc18-draft-concurrency](../discussions/merch.md) | 画面の体験 | ほかの画面で下書きが変わっていたとき、S-14はどうするか | A）画面で変えた欄だけをPATCHし、応答か確定前の一覧が画面と違えば、最新の内容を表示して確定せずに止める | （推奨で仮に決めた） |  |
| [merch/mc19-detail-sheet-layout](../discussions/merch.md) | 画面の体験 | 品目の詳しい画面の中身をどう並べるか | A）上から、自分の欲しい数、購入担当、品目を直す、品目を消すの順に置く。欲しい数は増減と入力欄にし、「数を保存」と「欲しい数を消す」で書き込む。購入担当はメンバー一覧から1人を選び、「担当を外す」で消す | （推奨で仮に決めた） | 2026-12-22 |
| [merch/mc19-screen-copy](../discussions/merch.md) | 画面の体験 | S-15の空の状態と見つからないときの文言をどう言うか | A）空は「ツアーグッズはありません。」「公演限定グッズはありません。」、無い公演は「公演が見つかりません。すでに消されている可能性があります。」、操作中に無くなったときは「品目か公演が見つかりません。すでに消されている可能性があります。」にする | （推奨で仮に決めた） | 2026-12-22 |
| [merch/mc19-draft-rows](../discussions/merch.md) | 画面の体験 | S-15の下書きをどこにどう出すか | A）買い物の確認の下、確定した品目の上に「下書き」の節を出す。行には写真か頭文字、品名、価格、登録先を出し、「開く」と「消す」を置く。消すは公演の下書きと同じく、その場で確かめてから行う（2026-12-25に大関さんの依頼で、確認なしから変えた） | （推奨で仮に決めた） | 2026-12-22 |
| [merch/mc20-total-card-art](../discussions/merch.md) | 画面の体験 | S-16の合計カードの絵と色を、CSS変数の範囲でどう寄せるか | A）面は`status-info-soft`にし、点線の同心円を`status-info`のSVGで右側に置く | （推奨で仮に決めた） |  |
| [merch/mc20-unpriced-copy](../discussions/merch.md) | 画面の体験 | S-16で価格なしの品目があることを、どう言うか | A）「価格なしの○件は合計に入っていません」と出す | （推奨で仮に決めた） |  |
| [merch/mc20-no-requests-copy](../discussions/merch.md) | 画面の体験 | S-16で頼んだ人のいない品目の内訳を、どう言うか | A）内訳の行に「内訳なし」と出す | （推奨で仮に決めた） |  |
| [merch/mc20-paused-image-display](../discussions/merch.md) | 画面の体験 | S-16で画像停止中の案内を、品目の写真の場所にどう入れるか | A）写真と同じ56px角の面に、10pxの文字で折り返して出す | （推奨で仮に決めた） |  |
| [merch/mc20-load-retry](../discussions/merch.md) | 画面の体験 | S-16で読み込みに失敗したときのやり直しを、どう出すか | A）エラーの案内の下に、副ボタンで「もう一度読み込む」を出す | （推奨で仮に決めた） |  |
| [merch/mc20-stale-purchase-copy](../discussions/merch.md) | 画面の体験 | S-16で担当や品目が変わったあとの印の失敗を、どう案内するか | A）「担当か品目が変わったため、印を付けられませんでした。最新の一覧を確かめてください。」と出す | （推奨で仮に決めた） |  |
| [merch/mc20-stale-data-on-reload-error](../discussions/merch.md) | 画面の体験 | S-16で読み直しだけ失敗したとき、表示済みの一覧をどう扱うか | A）表示済みの一覧を残し、上にエラーの案内と「もう一度読み込む」を出す | （推奨で仮に決めた） |  |
| [merch/mc21-screen-copy](../discussions/merch.md) | 画面の体験 | S-17の補足の文言と置き方をどうするか | A）価格なしの品目があるときは合計カードの下に「価格なしの品目は合計に入っていません」を出し、画像の停止中は同じ位置に「今月は画像を表示できません」を出す。担当が無い品目は担当の位置に黄色い札で「担当未定」を出す | （推奨で仮に決めた） |  |
| [merch/mc22-entry-count-layout](../discussions/merch.md) | 画面の体験 | S-07のグッズ入口に、2つの数をどう載せるか | A）「グッズ」の右に品目の数を`N件`で載せ、下の行に`買う物N件`を出す。読み上げ用の名前は「グッズ、品目N件、買う物N件」にする | （推奨で仮に決めた） | 2026-12-22 |
| [merch/mc22-entry-summary-failure](../discussions/merch.md) | 画面の体験 | S-07で入口の数を読めないとき、入口をどう出すか | A）数を読めるまでは、または読めなかったときは、数なしの「グッズ」の入口を出し、S-15へは進めるようにする | （推奨で仮に決めた） | 2026-12-22 |
| [merch/mc-requested-empty-copy](../discussions/merch.md) | 画面の体験 | 頼んだ物が0件のときの案内文をどうするか | A）見出しを「頼んだ物はありません」、説明を「自分が頼んだ品目がここに並びます。」にし、「買う物」と同じ`EmptyState`と袋の印を使う | （推奨で仮に決めた） | 2026-12-28 |
| [studio-design/studio-days-left](../discussions/studio-design.md) | アプリの決まり | 「あと○日」をどう数えるか | A）日本時間の今日の日付から公演日までの日数で数え、当日は「本日」にする | （推奨で仮に決めた） | 2026-12-19 |

## 置き換えた決定（67件）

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
| [ADR-0006/6](ADR-0006-region-and-cost.md) | API Gatewayのステージの流量の上限を、毎秒20回、瞬間40回にする |  | ADR-0008 |
| [ADR-0006/7](ADR-0006-region-and-cost.md) | 要求の数が増えたら、CloudWatchのアラームで1時間以内に知らせる |  | ADR-0008 |
| [ADR-0007/1](ADR-0007-cognito-email.md) | 認証メールはCognitoからAmazon SESで送る |  | ADR-0008 |
| [api-design/api-origin](../discussions/api-design.md) | APIのURLを、画面と同じドメインにそろえるか | A）今の構成のまま、端末はAPI GatewayのURLへ直接送る。CORSは画面のドメインだけ許す | ADR-0008 |
| [api-design/invite-auth](../discussions/api-design.md) | 招待を見るAPIを、ログインの前に開けるか | A）すべてのパスでJWTを求める。招待の2本だけ、`users`の行が無いJWTも受ける | ADR-0008 |
| [api-design/first-owner](../discussions/api-design.md) | 最初のオーナーを、どう作るか | A）デプロイの流れで流す初期データの手順で作る。CognitoのユーザーとDBの行、最初のグループを、設定に書いたメールアドレスから作る | first-slice-cloudflareのfs-owner-setup |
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
| [codex-review/codex-rereview-trigger](../discussions/codex-review.md) | 直したあとの見直しを、誰がいつ頼むか | A）`review-devin-pr`で、Devinの直しを確かめるround 1以降の最初に、Claude Codeが`@codex review`をコメントする。Claude Codeが自分で出したPRは今どおり | この記録のcodex-auto-review |
| [codex-review/workflow-pr-claude-gate](../discussions/codex-review.md) | workflowを変えるPRのClaudeレビュー完了印をどう扱うか | B）Claudeレビュー用workflow変更PRはActionsレビュー対象外とし、品質・セキュリティBotの敵対確認と人レビューで判定する（スワイプの2） | verification-loop/empirical-not-adversarial |
| [cost-and-region/region](../discussions/cost-and-region.md) | AWSとNeonを、どのリージョンに置くか | A）AWSもシンガポール（ap-southeast-1）に置く | ADR-0008 |
| [cost-and-region/backup-retention](../discussions/cost-and-region.md) | DBを過去の時点に戻せる期間を、どれだけにするか | A）Neonの無料プランのまま、6時間 | ADR-0008 |
| [cost-and-region/aws-plan](../discussions/cost-and-region.md) | AWSアカウントを、無料プランと有料プランのどちらで作るか | A）最初から有料プランで作り、AWS Budgetsで月5ドルを超えそうなときにメールで知らせる | ADR-0008 |
| [cost-and-region/cost-alerts](../discussions/cost-and-region.md) | 費用と計算時間の見張りをどうするか | A）AWS Budgetsで月の予算を1つ作り、実績と予測の両方でメールを送る。Neonは使った量を月に1回コンソールで見る（のちにneon-usage-watchで週1回に決めた） | ADR-0008 |
| [cost-and-region/api-throttle](../discussions/cost-and-region.md) | API Gatewayの流量の上限をいくつにするか | A）ステージの既定を、毎秒20回、瞬間40回にする | ADR-0008 |
| [cost-and-region/state-bucket-region](../discussions/cost-and-region.md) | Terraformの状態ファイルのバケットを、どのリージョンに置くか | A）ほかのAWSの資源と同じリージョンに置く | ADR-0008 |
| [cost-and-region/request-alarm](../discussions/cost-and-region.md) | 要求の数が急に増えたことに、どう気づくか | B）API Gatewayの要求の数とLambdaの起動の数（リージョンの合計）に、1時間ごとのCloudWatchのアラームを置く | ADR-0008 |
| [cost-and-region/neon-usage-watch](../discussions/cost-and-region.md) | Neonの無料の計算時間を超えそうなとき、どう備えるか | A）無料で始め、使った量を週に1回コンソールで見て、半分を超えたらLaunchプランに移す | ADR-0008 |
| [dev-tools/migration-timing](../discussions/dev-tools.md) | マイグレーションを、デプロイのどこで流すか | A）GitHub Actionsのデプロイの仕事で、先にマイグレーションを流し、続けてIaCでLambdaを更新する | ADR-0008 |
| [dev-tools/neon-connection](../discussions/dev-tools.md) | LambdaからNeonへ、どの方式でつなぐか | A）Neonのサーバーレスドライバー（`@neondatabase/serverless`）のPoolを、WebSocketでつなぐ | ADR-0008 |
| [dev-tools/iac-tool](../discussions/dev-tools.md) | IaCの道具に、何を使うか | C）Terraform | ADR-0008 |
| [dev-tools/ssm-in-terraform](../discussions/dev-tools.md) | Neonの接続文字列を入れるSSMの置き場所を、Terraformで作るか | A）Terraformでは作らない | ADR-0008 |
| [dev-tools/production-deploy-serialization](../discussions/dev-tools.md) | 古い本番の承認待ちをどう扱うか | B）本番の変更を1本ずつ進め、古い承認待ちはオーナーが断る。／決定の補足: 本番のジョブにだけ同時実行グループをかけ、進行中の変更は取り消さない。承認後、本番の権限を取る前に、結合検証に最後に配置して成功したSHAと照合し、不一致か取得できない場合は止める。最後に本番に出たSHAより古い場合も止める。承認は成果物がそろった最初の実デプロイで確かめる。 | ADR-0008 |
| [dev-tools/terraform-bootstrap-state](../discussions/dev-tools.md) | 初回用Terraformの状態をどこに置くか | 初回用Terraformの状態は手元で作り、作成したS3の別のキーへ`terraform init -migrate-state`で移す。 | ADR-0008 |
| [diff-size/ds-count](../discussions/diff-size.md) | 品質確認の400行は、何を数えるか | B）新しく書いた行だけ数える（移した行を外し、消した行も数えない） | ds-remove-size-gate |
| [diff-size/ds-repair](../discussions/diff-size.md) | 修復を止める「差分が400行を超える」も、同じ数え方にするか | A）同じ数え方にする（1問目で決めた数え方を、品質確認と修復の止めの両方で使う） | ds-remove-size-gate |
| [first-slice/login](../discussions/first-slice.md) | ログインの方式と、ログインの画面をどこに置くか | B）メールに届くコード。ログインの画面はyoinの中に自分で作る | ADR-0008とfirst-slice-cloudflare |
| [first-slice/environments](../discussions/first-slice.md) | 結合検証の環境を、本番と別に作るか | A）結合検証と本番の2つを、同じTerraformで作る。マージしたらまず結合検証に出し、確かめてから本番に出す。NeonはDBのプロジェクトを分ける | ADR-0008とfirst-slice-cloudflare |
| [first-slice/visual-mood](../discussions/first-slice.md) | 画面の雰囲気と色の方向をどれにするか | 今の音楽系のアプリを参考に、詳しく分析してから決める | この記録のあとの論点 |
| [first-slice/font](../discussions/first-slice.md) | 書体をどうするか | 市場分析を優先して決める | この記録のあとの論点 |
| [first-slice/push-verification](../discussions/first-slice.md) | 結合検証の環境で、iPhoneに届くことを誰がどう確かめるか | A）大関さんが、ホーム画面に追加したiPhoneで、結果発表日時を数分後にした申込と、入金期限をその日の数時間後にした申込を作り、届くこと・押して申込が開くことを見る。入金の通知は、前日20時を過ぎてから登録すると送信の決まり（期限前なら1分後に予約）で1分後に届く。もう1人分は、2つ目の端末かパソコンのブラウザで招待から登録する | ADR-0008とfirst-slice-cloudflare |
| [first-slice/reminder-reschedule-rollback](../discussions/first-slice.md) | 送信時刻の変更でDBを保存できなかったとき、元の予約を残すか | A）新しい送信予約と見張りを先に別名で作り、DBで有効な予約を切り替えたあとに古い組を消す／決定の補足: （元の予約を残す） | ADR-0008とfirst-slice-cloudflare |
| [first-slice/reminder-dlq-manual-recovery](../discussions/first-slice.md) | 失敗キューから通知を手で復旧するか | 手動復旧の手順は作らない。キューに入ったらアラームのメールで知らせ、メッセージは4日で自動的に消える。通知はキューから送り直さず、オーナーが必要なら本人に伝える。 | ADR-0008とfirst-slice-cloudflare |
| [first-slice/cognito-mail-delivery](../discussions/first-slice.md) | メールのコードを送る仕組みをどれにするか | A）メールOTPを維持し、Cognito EssentialsからシンガポールのAmazon SESで送る／決定の補足: （コード＋SES。解除申請者はオーナー。送信元は当初、既存メールアドレスを選んだが、下の論点でyoin専用の無料メールのアドレスに更新） | ADR-0008とfirst-slice-cloudflare |
| [first-slice/ses-visible-from-reply](../discussions/first-slice.md) | 認証メールにどのアドレスを表示し返信を受けるか | B）yoin専用に使えるアドレスをFrom・返信先・問い合わせ先にそろえる／決定の補足: （yoin専用に作る無料メールのアドレスを送信元・返信先・問い合わせ先にする。独自ドメインは取らない） | ADR-0008とfirst-slice-cloudflare |
| [first-slice/prod-before-erasure](../discussions/first-slice.md) | 退会機能がない期間に本番で誰が参加するか | A）2人目での確認は結合検証に限り、退会手段がそろうまで本番に実在する2人目を招かない／決定の補足: （2人目での確認は結合検証だけ。退会の機能ができるまで本番に2人目を招かない） | ADR-0008とfirst-slice-cloudflare |
| [first-slice/cognito-waf-budget](../discussions/first-slice.md) | 認証メールの追加制限に固定費をかけるか | B）追加の月額を掛けず、招待ごとの登録開始数の上限とSESの送信数のアラームで始める／決定の補足: （WAFを付けない。招待ごとの登録開始数の上限とSESの送信数のアラームで始める） | ADR-0008とfirst-slice-cloudflare |
| [first-slice/invite-validation-data](../discussions/first-slice.md) | 登録前Lambdaに招待トークンをどう渡すか | 招待トークンを暗号化せず、`ValidationData`で生のトークンを渡す。登録前LambdaがDBのハッシュと照合し、イベントの中身はログに書かない。 | ADR-0008とfirst-slice-cloudflare |
| [first-slice/who-writes](../discussions/first-slice.md) | 要件定義書から先を、誰が書くか | 要件定義書まではClaudeが書き、設計書・実装計画・試験計画・実装はDevinが書く（2026-11-23に変えた。2026-11-22の答えはB） | 2026-11-24の分担の変更。docs/agents/how-we-work.md |
| [verification-loop/pstack-adversarial-scope](../discussions/verification-loop.md) | pstackの敵対的レビューをどこまで採用するか | B）review tier R3相当の高リスクな変更だけ、オーケストレーションくんが既存の専門Botへその変更につき1回の敵対確認を頼む。pstackは入れない | verification-loop/empirical-not-adversarial |
| [verification-loop/adversarial-scope-narrow](../discussions/verification-loop.md) | 敵対確認を頼む変更を、危険なコードとworkflowに絞る | A）DBの表とmigration、認証と認可、データを消す処理、リマインドの送信時刻と再送、秘密の値、費用と無料プランの上限、`.github/workflows/`を変えるPRだけに頼む。文書だけのハーネスの変更は人が読むことで足りる | verification-loop/empirical-not-adversarial |
| [verification-pipeline/adopt-plan](../discussions/verification-pipeline.md) | 検証の次の案を、どの範囲にするか | A）`docs/verification/pipeline.md`の段階で進める。選んだ利用者だけに先に出す配信と、自動の戻しは作らない。自動マージは試験と、決まり以外の文書から始める。新しい検査役は、合否と理由と場所だけを書く。今のClaudeのレビュー文は残す。Codexは自動で見て、`@codex review`は呼ばない | verification-pipeline/auto-merge-tests-only |
