# 実装計画: グループの管理（作る・切り替える・抜ける・外す・解散・退会）

- 前提となる設計書: [docs/designs/group-management.md](../designs/group-management.md)
- レベル: L3
- 実装ルート: Devin委譲。GM01から順に土台を作り、並行できる文脈と画面だけを別Issueに分ける
- 判断理由: 6つの文脈、Queues、Cron、API、画面を1つのPRにすると400行の目安を大きく超える。データを消す処理と画面を分け、受け手とCronを押す入口より先に出す必要がある
- 関連: [試験計画](../tests/group-management.md)、[要件定義書](../requirements/group-management.md)、[論点の記録](../discussions/group-management.md)、[API設計](../api.md)、[データモデル](../data-model.md)

## 前提

- 要件定義書と設計書は、PR #521とPR #523のマージで承認済み。この計画は設計の判断を変えない。
- 画面の見本は`docs/design-assets/screens/group-management/`と`docs/design-assets/screens/studio/s04-group-switch.jpg`、`s20-group-settings.jpg`、`s21-members.jpg`、`s22-account.jpg`、`s18-my-attendances.jpg`を使う。`text-*.jpg`は選ばなかった案なので使わない。
- 1つのタスクの新しいコードは400行を目安にする。試験と文書は数えない。SQLの文字列は長いが、文脈ごとに分けることで超えない見込みとする。
- 画面を足す・変える実装PRごとに、そのPRで変えた画面の記録を出す。E2Eから開ける画面は`capturePrScreen`で撮り、routeが未配線でE2Eから開けない画面は、手で撮った画像か動画をPRの説明の「画面の記録」に貼る。
- `docs/api.md`と`docs/data-model.md`はこの計画の実装では変えない。食い違いは下の「設計書との食い違い（未決事項）」に書き、実装では承認済みの設計書を優先する。
- ジョブのIDとキューの本文に、グループ名、表示名、公演名、画像キー、例外の`message`を入れない。ログも同じである。

## 設計書との食い違い（未決事項）

実装は原則として設計書の新しい決まりに従う。レビューで出た食い違いのうち、同行者の数え方とS-25の題はPR #532で`docs/data-model.md`と`docs/api.md`が直され、復元の2件（オーナーの決め直しと招待リンク）は同じPRで論点`gp-restore-owner`・`gp-restore-invites`の決定になった。設計書はPR #528で`approved`になっている。残る食い違いは次のとおり。

1. `docs/data-model.md`の`erasure_jobs`は部分一意インデックスの前提が残っている。設計書はIDを`disband:<G>`、`leave:<G>:<U>`、`withdraw:<U>`に決め、部分一意インデックスを要らないとしている。この計画は設計書に従う。
2. `docs/data-model.md`の論理名は`groups.erasure_jobs`だが、D1の物理表はほかの表と同じ命名で`groups_erasure_jobs`にする。設計書もこの名前である。
3. `erasure_log`は同じ人が入り直して再度抜けると、同じジョブ名が複数回現れる。設計書は表の主キーを書いていない。この計画は`(job_id, accepted_at)`を主キーにし、`joined_at`で所属のどの回かを区別する。記録する項目は増やさない。
4. 退会では`joined_at`が1つに決まらない。`erasure_log.joined_at`は`leave`だけに入れ、`withdraw`と`disband`ではnullにする。退会の下書きの置き場は、再現時に本体へ残っている所属の`joined_at`から同じ手順で作り直す。

## 変更対象ファイル

| パス                                                                                                                                                             | なぜ変えるか                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `src/erasure-types.ts`（新規）                                                                                                                                   | ジョブの種類、段、対象、段の結果の型を文脈へ配る                                                 |
| `src/erasure.ts`（新規）                                                                                                                                         | 文脈をまたぐ段の進行、問い合わせ予算、待ちと失敗の判定                                           |
| `src/erasure-cron.ts`（新規）                                                                                                                                    | 止まったジョブの入れ直し、12時間後のR2の片づけ、失敗件数のログ                                   |
| `src/erasure-restore.ts`（新規）                                                                                                                                 | D1を戻したあとの片づけの再現                                                                     |
| `src/d1-reconciliation.ts`                                                                                                                                       | 既存の突き合わせに片づけの再現を足す                                                             |
| `src/contexts/group/`                                                                                                                                            | 名前の検査、名前を変える、外す・抜ける・解散・退会の受け付け、最後の段                           |
| `src/contexts/attendance/`                                                                                                                                       | 写しを作る段、件数、写しの参戦を消す                                                             |
| `src/contexts/ticket/`                                                                                                                                           | 申込と分配を片づける段、件数                                                                     |
| `src/contexts/merch/`                                                                                                                                            | グッズと画像のキーを片づける段、件数、置き場の削除                                               |
| `src/contexts/catalog/`                                                                                                                                          | カタログを片づける段、件数                                                                       |
| `src/contexts/notification/`                                                                                                                                     | リマインドを止める文、退会の通知先の片づけ                                                       |
| `queues/erasure.ts`（新規）                                                                                                                                      | Queuesの受け手                                                                                   |
| `crons/first-slice.ts`                                                                                                                                           | 入れ直し、12時間後の片づけ、失敗のログ                                                           |
| `routes/api/`                                                                                                                                                    | 4つの受け付け、4つの確かめ、名前を変える、写しを消す口                                           |
| `apps/web/src/app/`                                                                                                                                              | 切り替え、設定、メンバー管理、退会、開けない案内、写しを消す画面                                 |
| `db/schema.ts`、`src/contexts/group/infrastructure/schema.ts`、`src/contexts/group/index.ts`、`db/migrations/`、`db/migrations/meta/`、`db/migrations/send-log/` | `groups_erasure_jobs`をDrizzleの定義から生成し、`erasure_log`を送信記録用の手書きmigrationへ足す |
| `tests/`、`apps/web/tests/`、`tests/e2e/first-slice/`                                                                                                            | 試験計画の観点。既存の`tests/contexts/ticket/migration.test.ts`の表の一覧も直す                  |

## 新規作成ファイル

| パス                                       | 役割                                              |
| ------------------------------------------ | ------------------------------------------------- |
| `src/erasure-types.ts`                     | 7つの段、3種類の対象、ジョブID、件数の型          |
| `src/erasure.ts`                           | 段を1回進める純粋な実行部。Queuesへ依存しない     |
| `src/erasure-cron.ts`                      | Cronから呼ぶ再開とR2の片づけ                      |
| `src/erasure-restore.ts`                   | `erasure_log`と本体を突き合わせてジョブを作り直す |
| `src/contexts/group/group-name.ts`         | 作る・変える・はじめの登録で同じグループ名の検査  |
| `src/contexts/group/group-management.ts`   | グループ管理の受け付けと最後の段                  |
| `src/contexts/group/group-previews.ts`     | 文脈ごとの件数を集めて確かめの応答にする          |
| `src/contexts/attendance/erasure.ts`       | 参戦の段と写しを消す文脈処理                      |
| `src/contexts/ticket/erasure.ts`           | チケットの段                                      |
| `src/contexts/merch/erasure.ts`            | グッズの段とR2の置き場の文                        |
| `src/contexts/catalog/erasure.ts`          | カタログの段                                      |
| `src/contexts/notification/erasure.ts`     | リマインドと通知先の段                            |
| `queues/erasure.ts`                        | 受け手。1回に1件、同時に1つ                       |
| `apps/web/src/app/group-storage.ts`        | 最後に選んだグループの読み書き                    |
| `apps/web/src/app/group-switch.tsx`        | グループの切り替えと作るシート                    |
| `apps/web/src/app/group-settings.tsx`      | グループの設定、名前を変える、抜ける、解散        |
| `apps/web/src/app/member-manage-sheet.tsx` | メンバーの管理と外す確かめ                        |
| `apps/web/src/app/withdrawal.tsx`          | 退会の確かめと受け付け                            |
| `apps/web/src/app/group-unavailable.tsx`   | グループが開けないときの案内                      |

## タスクの分け方

並行に進められるのは、GM03・GM05・GM06の文脈、GM09とGM10、GM18・GM19・GM21・GM22・GM23の画面である。GM04だけはリマインドを止める文を使うためGM02のあと、GM20はGM19と同じ画面ファイルを触るためGM19のあとにする。APIのタスクは`routes/api/_group.ts`と`group-management.ts`を連続して触るので並行にしない。画面はGM17でAPIクライアントと選択の基盤を先に作り、GM24で新しい画面への経路をつなぐ。

| #    | タスク                          | 主に触るファイル                                                                                                                                                                                                                                                                      | 依存するタスク | effort |
| ---- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------ |
| GM01 | erasure-schema                  | `src/contexts/group/infrastructure/schema.ts`、`src/contexts/group/index.ts`、`db/schema.ts`、`db/migrations/`、`db/migrations/meta/`、`db/migrations/send-log/`、`src/erasure-types.ts`、`tests/contexts/group/erasure-migration.test.ts`、`tests/contexts/ticket/migration.test.ts` | なし           | M      |
| GM02 | notification-erasure            | `src/contexts/notification/erasure.ts`、`src/contexts/notification/index.ts`、`tests/contexts/notification/erasure.test.ts`                                                                                                                                                           | GM01           | M      |
| GM03 | attendance-erasure              | `src/contexts/attendance/erasure.ts`、`src/contexts/attendance/index.ts`、`tests/contexts/attendance/erasure.test.ts`                                                                                                                                                                 | GM01           | L      |
| GM04 | ticket-erasure                  | `src/contexts/ticket/erasure.ts`、`src/contexts/ticket/index.ts`、`tests/contexts/ticket/erasure.test.ts`                                                                                                                                                                             | GM01、GM02     | M      |
| GM05 | merch-erasure                   | `src/contexts/merch/erasure.ts`、`src/contexts/merch/index.ts`、`tests/contexts/merch/erasure.test.ts`                                                                                                                                                                                | GM01           | M      |
| GM06 | catalog-erasure                 | `src/contexts/catalog/erasure.ts`、`src/contexts/catalog/index.ts`、`tests/contexts/catalog/erasure.test.ts`                                                                                                                                                                          | GM01           | M      |
| GM07 | erasure-core                    | `src/erasure.ts`、`src/contexts/group/group-management.ts`、`tests/erasure.test.ts`、`tests/erasure-property.test.ts`                                                                                                                                                                 | GM02〜GM06     | L      |
| GM08 | erasure-queue                   | `queues/erasure.ts`、`tests/integration/erasure-queue.test.ts`、`tests/erasure-performance.test.ts`                                                                                                                                                                                   | GM07           | M      |
| GM09 | erasure-cron                    | `src/erasure-cron.ts`、`crons/first-slice.ts`、`tests/erasure-cron.test.ts`                                                                                                                                                                                                           | GM08           | M      |
| GM10 | erasure-restore                 | `src/erasure-restore.ts`、`src/d1-reconciliation.ts`、`tests/erasure-restore.test.ts`、`tests/d1-reconciliation.test.ts`、`tests/erasure-restore-property.test.ts`                                                                                                                    | GM08           | M      |
| GM11 | group-name-api                  | `src/contexts/group/group-name.ts`、`src/contexts/group/registration.ts`、`src/contexts/group/group-access.ts`、`src/contexts/group/group-management.ts`、`routes/api/groups/[groupId]/index.ts`、`routes/api/_group.ts`、`tests/contexts/group/group-management-api.test.ts`         | GM08           | M      |
| GM12 | member-removal-api              | `src/contexts/group/group-management.ts`、`src/contexts/group/group-access.ts`、`routes/api/groups/[groupId]/members/[userId].ts`、`routes/api/_group.ts`、`tests/contexts/group/group-management-api.test.ts`、`tests/integration/erasure-queue.test.ts`                             | GM11           | L      |
| GM13 | disband-api                     | `src/contexts/group/group-management.ts`、`routes/api/groups/[groupId]/index.ts`、`routes/api/_group.ts`、`tests/contexts/group/group-management-api.test.ts`                                                                                                                         | GM12           | M      |
| GM14 | withdrawal-api                  | `src/contexts/group/group-management.ts`、`routes/api/me/index.ts`、`routes/api/_group.ts`、`tests/contexts/group/group-management-api.test.ts`、`tests/group-management-property.test.ts`                                                                                            | GM13           | L      |
| GM15 | removal-disband-preview-api     | `src/contexts/group/group-previews.ts`、`routes/api/groups/[groupId]/members/[userId]/removal-preview.ts`、`routes/api/groups/[groupId]/disband-preview.ts`、`routes/api/_group.ts`、`tests/contexts/group/group-management-api.test.ts`                                              | GM14           | L      |
| GM16 | withdrawal-preview-snapshot-api | `src/contexts/group/group-previews.ts`、`routes/api/me/index.ts`、`routes/api/me/attendances/[attendanceId].ts`、`routes/api/_group.ts`、`tests/contexts/group/group-management-api.test.ts`                                                                                          | GM15           | M      |
| GM17 | web-group-foundation            | `apps/web/src/app/registration.ts`、`apps/web/src/app/group-storage.ts`、`apps/web/src/app/routes.tsx`、`apps/web/tests/app/group-foundation.test.tsx`                                                                                                                                | GM16           | M      |
| GM18 | group-switch-create-screen      | `apps/web/src/app/group-switch.tsx`、`apps/web/src/app/setup.tsx`、`apps/web/tests/app/group-switch.test.tsx`                                                                                                                                                                         | GM17           | L      |
| GM19 | group-settings-rename-screen    | `apps/web/src/app/group-settings.tsx`、`apps/web/tests/app/group-settings.test.tsx`                                                                                                                                                                                                   | GM17           | M      |
| GM20 | leave-disband-screen            | `apps/web/src/app/group-settings.tsx`、`apps/web/tests/app/group-settings-leave-disband.test.tsx`                                                                                                                                                                                     | GM19           | L      |
| GM21 | member-manage-screen            | `apps/web/src/app/members-and-invites.tsx`、`apps/web/src/app/member-manage-sheet.tsx`、`apps/web/src/app/recovery.tsx`、`apps/web/tests/app/member-manage.test.tsx`、`tests/e2e/first-slice/group-member-manage.spec.ts`                                                             | GM17           | L      |
| GM22 | withdrawal-screen               | `apps/web/src/app/login.tsx`、`apps/web/src/app/withdrawal.tsx`、`apps/web/tests/app/withdrawal.test.tsx`、`tests/e2e/first-slice/withdrawal.spec.ts`                                                                                                                                 | GM17           | L      |
| GM23 | snapshot-delete-screen          | `apps/web/src/app/attendance-list.tsx`、`apps/web/tests/app/snapshot-delete.test.tsx`、`tests/e2e/first-slice/snapshot-delete.spec.ts`                                                                                                                                                | GM17           | M      |
| GM24 | group-navigation-wiring         | `apps/web/src/app/routes.tsx`、`apps/web/src/app/group-unavailable.tsx`、`apps/web/src/app/home.tsx`、`apps/web/src/app/members-and-invites.tsx`、`apps/web/tests/app/group-navigation.test.tsx`、`tests/e2e/first-slice/group-management-routes.spec.ts`                             | GM18〜GM23     | M      |
| GM25 | group-management-e2e            | `tests/e2e/first-slice/group-management.spec.ts`、`tests/support/first-slice/`                                                                                                                                                                                                        | GM24           | L      |

## ファイルごとの変更内容

### `db/schema.ts`、`db/migrations/`、`db/migrations/send-log/`

- 変更内容:
  - `groups_erasure_jobs`のDrizzle定義を`src/contexts/group/infrastructure/schema.ts`へ足し、`src/contexts/group/index.ts`と`db/schema.ts`から出す。`void db generate`で本体D1のmigrationと`db/migrations/meta/`を作り、SQLを読んでから使う。列は設計書のとおりで、`kind`、`step`、`status`にCHECK、`attempts`に0〜5のCHECK、`(status, queued_at)`に索引を付ける。対象を指す列に外部キーは張らない。
  - 送信記録用D1は既存と同じ手書きmigrationで`erasure_log`を足す。列は`job_id`、`accepted_at`、`group_id`、`user_id`、`joined_at`だけとし、主キーは`(job_id, accepted_at)`、`accepted_at`に索引を付ける。`kind`は`job_id`の先頭から分かるので列にしない。名前や画像キーは入れない。
  - 既存の`tests/contexts/ticket/migration.test.ts`が持つ本体34表と送信記録用3表の一覧を、新しい2表を含む形へ直す。
- 完了条件: 空のDBでは全migrationを順に流せ、直前までのDBには新しいmigrationだけを流せる。二重適用は失敗する。`users`と`groups`を指す外部キーの一覧を読む試験が、段に無い表で落ちる。あとの`void db generate`が`groups_erasure_jobs`を消す差分を出さない。

### `src/erasure-types.ts`

- 変更内容: `ErasureKind`、`ErasureStep`、`ErasureTarget`、`ErasureJob`、`ErasurePreview`の型と、`disband:<G>`、`leave:<G>:<U>`、`withdraw:<U>`を作る関数を置く。段の順は`attendance`、`ticket`、`merch`、`catalog`、`notification`、`objects`、`group`で固定する。
- 完了条件: UIやrouteに内部の生の段名を出さず、文脈と受け手が同じ型を使う。

### 文脈ごとの`erasure.ts`

- 変更内容:
  - どの文脈も`preview(target)`と`statements(target)`を公開する。`statements`は自分の文脈の表だけを触る`GroupStatement`の配列を返し、読み取りと整合する条件を1か所に置く。
  - `attendance`は、境目の日以前の参戦へSQLで写しを付け、`concert_id`と`group_id`を空にする。それより後の参戦は消す。写しを付けた参戦の同行者は全員、ほかの人の記録にいる対象者は対象者だけを人数に足して消す。退会では対象者の参戦をすべて消す。写しの参戦を消す本人向けの口もここに置く。
  - `ticket`は、対象の申込を消し、対象者へ渡す分配を空に戻す。予約の取り消しはnotification文脈が返す文を使う。渡した印がある行は`distributed_at`を残して`user_id`だけを空にし、無い行は消す。申込の`updated_at`を進める。
  - `merch`は、画像キーを`merch_object_deletions`へ移し、対象の頼まれ物、購入担当、下書き、解散では品目とリストを消す。削除待ちへの移し方は、同じキーを2回入れない形にする。
  - `catalog`は、解散では印、下書き、セトリの曲目、セトリ、出演者の並び、公演、ツアー、会場、アーティストの順に消す。外す・抜けるでは対象者の下書きと印だけ、退会では全グループで同じ処理と`setlists.updated_by`を空にする。
  - `notification`は、`scheduled`・`held`・`sending`を`canceled`にする文と、退会では予約・送信結果・通知先を消す文を返す。`dedupe_key`は`history:<予約ID>`へ移し、`claimed_at`と`retry_at`を空にする。
  - 文と件数の対応は次の表に固定する。`preview`は同じ条件の`COUNT`を使い、0件でも削除側とずらさない。`leave`は外すと抜けるの両方を指す。

| 文脈         | `leave`の文                                                                                                                                                                                                                                                                                       | `disband`の文                                                                                                                                                                                                  | `withdraw`の文                                                                                                                                                                                             | `preview`で数えるもの                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| attendance   | 対象メンバーの境目以前の`attendance_attendances`へ`attendance_concert_snapshots`を冪等に付け、`concert_id`と`group_id`を空にする。境目より後の行は消し、記録と同行者は cascade に任せる。ほかの人の`attendance_companions`では対象者の行だけを消し、同じ`batch()`で`hidden_companion_count`へ足す | グループの全メンバーについて`leave`と同じ処理を行う                                                                                                                                                            | 本人の全`attendance_attendances`を消し、ほかの人の同行者にいる分だけ人数へ置き換える                                                                                                                       | `kept.attendances`、`lost.attendances`、`lost.companions`              |
| ticket       | 対象者が申込者の`ticket_ticket_applications`を消し、分配は cascade に任せる。ほかの人の申込で対象者へ向かう`ticket_distributions`は、`distributed_at`が無ければ行を消し、あれば`user_id`だけを空にする。申込の`updated_at`を進め、対象の予約をnotificationの文で止める                            | グループの全申込と分配を消し、対応する予約を止める                                                                                                                                                             | 全グループで`leave`と同じ処理を行う。本人が申込者の申込・分配・予約を消し、ほかの人の申込で本人へ向かう分配は、`distributed_at`があれば`user_id`だけを空にし、無ければ行を消す。申込の`updated_at`を進める | `lost.ticketApplications`、空に戻る分配、申込ごとの`activeTickets`     |
| merch        | 対象者の`merch_requests`、`merch_buyers`、`merch_drafts`を消す。対象者の下書き画像と確定中画像のキーを`merch_object_deletions`へ冪等に移し、移した`merch_image_confirmations`の行は消す                                                                                                           | 全メンバーの依頼・担当・下書きに加え、`merch_items`と`merch_lists`を消し、グループの確定画像も削除待ちへ移して確定中の行を消す                                                                                 | 全グループで本人の依頼・担当・下書きを消し、本人の下書き画像を削除待ちへ移して確定中の行を消す                                                                                                             | `lost.merchRequests`、`lost.merchDrafts`、`lost.merchBuyerAssignments` |
| catalog      | 対象者の`catalog_drafts`と`catalog_concert_change_notices`を消す                                                                                                                                                                                                                                  | `catalog_concert_change_notices`、`catalog_drafts`、`catalog_setlist_items`、`catalog_setlists`、`catalog_concert_artists`、`catalog_concerts`、`catalog_tours`、`catalog_venues`、`catalog_artists`の順に消す | 全グループで本人の下書きと印を消し、`catalog_setlists.updated_by`を空にする                                                                                                                                | `lost.catalogDrafts`、`lost.changeNotices`、解散では`lost.concerts`    |
| notification | 文脈の段では空。ticketの段から呼ぶ取消しだけを返す                                                                                                                                                                                                                                                | 文脈の段では空。ticketの段から呼ぶ取消しだけを返す                                                                                                                                                             | 本人の`notification_reminders`、連鎖する送信結果、`notification_push_subscriptions`を消す                                                                                                                  | `lost.reminders`、`lost.pushSubscriptions`                             |
| group        | 最後の段で対象者あての`groups_recovery_links`と`groups_members`を消す                                                                                                                                                                                                                             | 最後の段で`groups_recovery_links`、`groups_invite_links`、`groups_members`、`groups_groups`を消す                                                                                                              | 最後の段で本人あてと本人が出した`groups_recovery_links`、本人の所属、`auth_user`（cascadeで`auth_session`・`auth_passkey`・`auth_account`も消える）、`groups_users`を消す                                  | 解散では`lost.members`。退会の確かめでは引き継ぐ先か解散になるか       |

- `auth_session`・`auth_passkey`・`auth_account`は`auth_user`からのcascadeで消える。`auth_verification`は登録の札の再利用を防ぐ印で、ユーザーを指す外部キーと個人の情報を持たないので消さない。
- 完了条件: どの段も2回流して同じ結果になり、ほかのグループとほかの人の行が変わらない。`preview`と削除の条件が一致する。

### `src/erasure.ts`と`src/contexts/group/group-management.ts`の最後の段

- 変更内容:
  - `running`の行を条件付きで引き受ける。引き受けた時点で`attempts`がすでに5なら、段を実行せず`failed`にする。それ以外は、最初に`attempts`を1足して段を実行する。
  - 最初の段を始める前に、`erasure_log`へ`INSERT OR IGNORE`でジョブ名、対象ID、`joined_at`、受け付けた時刻を書く。書けなければ本体を消す段へ進まない。`accepted_at`はジョブの`created_at`を使い、`joined_at`は`leave`だけ所属から取る。
  - 段の`batch()`の先頭で、ジョブの`step`と`status`が読んだままかを確かめる。最後の文で次の段へ進め、`attempts`と`last_error`を空にし、`updated_at`を進める。
  - D1QueryBudgetで40回に近づいたら、その段の続きか次の段をあとの呼び出しに回し、同じジョブ名を送り直す対象にする。
  - `objects`ではR2の置き場を100件まで一覧して消す。1件でも消せたら`attempts`を0に戻して同じ段を送り直す。一覧と削除の回数は`r2_usage`へ足す。上限の8割を超えていても止めない。
  - `group`では、解散は戻すリンク・招待リンク・所属・グループの行、外す・抜けるは対象者あての戻すリンクと所属の行、退会は本人あてと本人が出した戻すリンク、所属、`auth_user`を消す。12時間後の`merch_prefix_sweeps`とジョブ行の削除は同じ`batch()`に入れる。予定の置き場は`objects`と同じ範囲で、解散なら`groups/<group_id>/`、外す・抜ける・退会なら`drafts_prefixes`の各置き場にする。
  - `group`では、消す対象の戻すリンクに未確定の`recovery_attempts`が残っているあいだは待つ。退会ではさらに、本人がオーナーのグループが0件になるまでと、`groups_setup_state`に未確定の回が無くなるまで待つ。待つときは`attempts`を0に戻し、60秒後の再送対象にする。待っている相手のジョブが`failed`なら自分も`failed`にする。
- 完了条件: 段のどこで止めても同じ`step`から再開でき、同じ段を2回流しても結果が同じ。失敗の記録に個人の情報が入らない。

### `queues/erasure.ts`

- 変更内容: 本文を`{ jobId }`とする受け手を作る。`maxBatchSize = 1`、`maxConcurrency = 1`、`maxRetries = 14`、`retryDelay = 60`にする。Voidは`queues/erasure.ts`からQueuesとproducer/consumerの結び付きを配置するので、`void.config.ts`は変えない。1件ごとに`src/erasure.ts`を呼び、進むべき残りがあれば`queues.erasure.send({ jobId })`で同じ名前を送り、送れたら`queued_at`を進めてから`ack()`する。送れなかったときは`queued_at`を進めず、Cronの入れ直しに任せる。例外時は`last_error`へ種類だけを残すことを試み、`retry({ delaySeconds: 60 })`する。
- 完了条件: 手元のVoid開発サーバーで、APIか開発用の`/__void/queue`から送ったメッセージが受け手に届き、受け手から次のメッセージを送れる。2回届けても片方だけが段を進める。

### `src/erasure-cron.ts`と`crons/first-slice.ts`

- 変更内容:
  - `running`で`queued_at`と`updated_at`がどちらも15分より前のジョブを1回に5件まで選び、同じ名前をQueuesへ入れ直す。入れ直したら`queued_at`を進める。
  - 時刻の来た`merch_prefix_sweeps`を1回に1件、100件まで一覧して消す。空なら予定の行を消し、残っていれば`sweep_at`を次の分へ進める。一覧と削除は`r2_usage`に足す。
  - `erasure_log`の90日より前の行を消す。`send_log`の90日の片づけは既存のnotification senderが行っているので、ここでは重ねて作らない。
  - `failed`のジョブがあれば1時間に1回、種類と段と件数だけをログへ出す。IDと名前は出さない。
- 完了条件: Queuesに送れなくても15分後に拾う。12時間後の片づけが遅れてできた画像を消し、入り直した人の新しい`joined_at`の置き場は消さない。

### `src/erasure-restore.ts`と`src/d1-reconciliation.ts`

- 変更内容:
  - `erasure_log`のうち`accepted_at <= paused_at`の行を時刻順に読む。本体に同じジョブが無く、対象が残っていれば、同じ受け付け時刻を境にジョブを作り直す。
  - `leave`は`joined_at`が同じ所属があるときだけ作り直す。入り直したあとの違う`joined_at`には使わない。
  - `withdraw`はオーナーの引き継ぎと個人・1人だけのグループの解散を、受け付けと同じ決まりで再度適用する。引き継ぎ相手は本人を除く。`disband`と`leave`も、片づけが進むのに必要な状態を冪等に適用する。再現した`leave`で抜けた人がオーナーに戻っていたら、退会と同じ順（`joined_at`、同じなら`user_id`）で次のオーナーを決め直し、ほかに`active`なメンバーがいなければ解散にする（gp-restore-owner）。再現した`leave`では、外す・抜けるの区別を付けず、そのグループの招待リンクを全部無効にする（gp-restore-invites）。
  - 作り直したジョブはすぐQueuesへ送る。送れなくても既存の入れ直しが拾う。突き合わせが全部終わるまで`reconciled_at`を書かない。
- 完了条件: 同じ突き合わせを2回流してもジョブが増えない。戻していないときと、受け付けより後の時点へ戻したときは何もしない。

### `src/contexts/group/`の名前と受け付け

- 変更内容:
  - `group-name.ts`に、前後の空白を除き、コードポイントで1〜50字かを確かめる関数を置く。`createGroup`、`completeSetup`、名前を変えるAPIで同じ関数を使う。
  - `PATCH /groups/{g}`を足す。オーナーだけ、仲間と使う`active`なグループだけ。同じ名前なら書かずに200を返す。画面は成功後に読み直す。
  - `DELETE /groups/{g}/members/{userId}`を足す。`userId`が本人なら抜ける、ほかの人なら外す。外すはオーナーだけ。オーナーが抜けるときだけ`nextOwnerUserId`を必須にする。外すでは招待リンクをすべて無効にし、抜けるでは無効にしない。どちらも対象者あての戻すリンクを無効にし、`leaving`とジョブを同じ`batch()`で書いて202を返す。ジョブには対象の所属の`joined_at`から作った1つの`drafts_prefixes`を入れる。
  - `DELETE /groups/{g}`を足す。本文の`name`を前後の空白を除いて比べ、違えば409 `stale_version`にする。応答に現在名を足さず、画面はグループを読み直して新しい名前を出す。`disbanding`とリンクの無効化とジョブを同じ`batch()`で書いて202を返す。
  - `DELETE /me`を足す。オーナーのグループは、本人を除く`active`なメンバーを`joined_at`、`user_id`の順で選んで引き継ぎ、残ったオーナーのグループを`disbanding`にして解散ジョブを書く。本人を`withdrawing`にし、本人のセッションを消し、退会ジョブに全所属の`joined_at`から作った`drafts_prefixes`を入れて202を返す。
  - 進行中の同じ操作は、始められる人にだけ202を返す。退会はセッションを消すので、設計書の例外どおり送り直しは401になりうる。
  - `myGroups`の応答に`joinedAt`を足し、グループの`status`が`active`なものだけを返す。この絞り込みは`myGroups`の外側に置く。共有の`membership`や`requireGroup`は変えず、解散を始めたグループも解決できるままにする。`membership`自体に`g.status = 'active'`を足すと、既存の`group_closing`の判定へ届かず、受け付けの2回目を202で返す処理も作りにくいためである。
  - `renameGroup`、`removeMember`、`disbandGroup`とpreviewの操作は、既存の`isGroupWriteOperation`には入れない。入れると`disbanding`の2回目がrouteの共通判定で409 `group_closing`になり、権限のある人へ202を返す決まりに反する。代わりに各操作の`batch()`の先頭で状態を確かめる。
- 完了条件: 書き込みの`batch()`の先頭でもユーザー、グループ、所属、オーナーを確かめる。自分用グループの抜ける・解散・名前を変えるは403。認証と権限の観点が画面なしで通る。

### `src/contexts/group/group-previews.ts`と`routes/api/`

- 変更内容:
  - `GET /groups/{g}/members/{userId}/removal-preview`、`GET /groups/{g}/disband-preview`、`GET /me/withdrawal-preview`を足す。本人かオーナーだけ、解散はオーナーだけに返す。
  - 応答は`lost`、`kept`、`activeTickets`を共通にし、対象がオーナーの抜けるでは`nextOwnerCandidates`、退会では`ownerGroups`を返す。`activeTickets`は公演名、日付、枚数、渡す相手の表示名を持つ。`ownerGroups`は引き継ぐ相手の表示名か、解散になるかを持つ。
  - `DELETE /me/attendances/{attendanceId}`を足す。本人の、写しの付いた参戦だけを消し204を返す。他人、写しでない、存在しないは区別せず404 `not_found`にする。
- 完了条件: 確かめの件数と片づけの条件が同じである。0件の行を画面で隠しても、APIの数え方は変えない。

### `apps/web/src/app/`

- 変更内容:
  - `registration.ts`に新しいAPIの型とクライアントを足す。DELETEの確認入力は本文で送り、本文なしのDELETEは空の本文を送らない。
  - `group-storage.ts`は`yoin:last-group:<ユーザーID>`だけを使う。読み書きに失敗したら覚えていないものとして扱う。
  - `routes.tsx`の`Welcome`が行う起動時の選択は、覚えた`active`なグループ、一番前から入っている仲間のグループ、自分用グループの順にする。ログイン後は既存どおり`returnTo`か`/`へ戻り、`/`で`Welcome`が同じ選択を行う。
  - S-04、S-20、S-21、S-22、S-18、開けない案内を見本どおりに作る。確かめは`activeTickets`を一番上に出し、0件の行は出さない。解散はグループ名、退会は「退会する」が一致するまで押せない。
  - 退会を受け付けたら、画面が持つデータ、最後に選んだグループ、この端末の通知の購読を消し、受け付けた画面を出す。送り直しが401なら「退会できたか確かめられません」と出してログインへ進める。
  - グループが開けなくなったら一覧を読み直し、一覧に無ければ「このグループは表示できません。解散したか、メンバーから外れています」と出す。一覧にあるときは公演などの中身が無いだけなので、今の表示のままにする。
  - `recovery.tsx`の題を「もう一度ログインする」に替える。写しを消す操作は「この公演の記録を消す」、確かめは「この公演の記録を消しますか」にする。
- 完了条件: 画面の見た目と動きが見本に合う。例外の`message`を画面に出さない。新しい画面と変えた画面をE2Eで撮る。

## 配置の前に大関さんが確かめること

1. **配置の前に、CIのCloudflareのトークンにQueuesの編集の権限があるかを確かめる。**無いと`void deploy`がQueuesを作れず、配置が止まる。DevinはCloudflareへ接続しない。
2. GM01のmigrationを含む版を出す。表を足すだけで、今ある行は変えない。
3. GM07〜GM10の受け手とCronを出す。この時点では押す入口が無く、ジョブは利用者から作られない。
4. GM11〜GM16のAPIを出す。クライアントが無ければ利用者は押せない。
5. GM17〜GM24の画面を出し、GM25のE2Eを通す。
6. 本番の配置は、2026-12-20から失敗が続いている既存の配置問題が直ってから行う。直るまでこの機能は本番に出ない。

## 失敗したジョブを大関さんが戻す手順

原因を直した版を配置したあと、大関さんがCloudflareの管理画面のD1で実行する。Devinは実行しない。`failed`のまま入れ直すと同じ失敗を繰り返すので、配置前に流さない。

```sql
UPDATE groups_erasure_jobs
SET
  status = 'running',
  attempts = 0,
  last_error = NULL,
  updated_at = CAST(strftime('%s', 'now') AS integer) * 1000,
  queued_at = CAST(strftime('%s', 'now') AS integer) * 1000
WHERE status = 'failed';
```

一部だけを戻すときは、最後に`AND id IN (<管理画面で確かめたジョブ名>)`を足す。次のCronが続きの段から進める。消えたデータは戻らない。

## 実装手順

1. GM01 … migration、型、外部キーの一覧を調べる試験 / GMig-01〜GMig-06が通る。
2. GM02 … notificationの文 / GN-01〜GN-06が通る。
3. GM03〜GM06 … attendance、ticket、merch、catalogの文と件数 / GA、GT、GME、GCが通る。GM03・GM05・GM06は並行できる。
4. GM07 … 段を進める実行部と最後の段 / GE-01〜GE-12、GP-01〜GP-03が通る。
5. GM08 … 受け手 / GE-17と手元のVoidのqueue結合試験が通る。GE-25として10ミリ秒CPU時間の見積もりを手元で測り、結果をPRに書く。
6. GM09とGM10 … Cronと復元の突き合わせ / GE-13、GE-15、GE-16、GE-19〜GE-24、GE-28、GE-29、GP-07が通る。並行できる。GM11はGM08が済んだ時点で始め、GM09・GM10と並行してよい。APIを呼ぶGE-14はGM14で確かめる。
7. GM11〜GM16 … 名前、受け付け、確かめ、写しを消すAPI / GAPIとGP-04〜GP-06が通る。`_group.ts`の衝突を避けるため順に行う。
8. GM17 … WebのAPIクライアントと最後に選んだグループ / GW-01〜GW-08が通る。GX-01はGM12で`pnpm test:integration`により確かめる。
9. GM18〜GM23 … 画面 / GW-09以降が通る。独立したファイルの画面は並行できる。GM18〜GM20はE2Eから開けないため手で撮った画像をPRに貼り、GM21〜GM23は撮影用のE2Eで`captureMobilePrScreen`を呼ぶ。
10. GM24 … 画面への経路と開けない案内 / GWの案内の観点とGX-11が通り、開けるようになった画面の記録がPRに出る。
11. GM25 … 2人のE2E / GX-02〜GX-07が通る。画面ごとの記録はGM21〜GM24で出ている。

## 依存関係

- GM01はほかのmigrationを足すPRと同時に進めない。後から始めるタスクは最新の`main`から切る。
- GM03・GM05・GM06はGM01のあと並行できる。GM04はGM02の公開関数を使うためGM02のあとにする。
- GM07はGM02〜GM06すべてに依存する。GM08はGM07、GM09とGM10はGM08に依存する。
- GM11はGM08に依存し、GM09・GM10と並行できる。GM11〜GM16は機能の意味でも、触るファイルでも連続しているので、この中では並行にしない。
- GM17はGM16に依存する。GM18・GM19・GM21・GM22・GM23はGM17のあと並行できる。GM20はGM19と同じ画面ファイルを触るのでGM19のあとにする。
- GM24は画面の経路をつなぐのでGM18〜GM23のあと、GM25はGM24のあとにする。

## テスト計画

詳しい観点は[docs/tests/group-management.md](../tests/group-management.md)に書く。配置は次のとおり。ルートの`vitest.config.ts`は`**/tests/**/*.{test,spec}.{js,ts,jsx,tsx,mjs,mts,cjs,cts}`を拾い、`tests/e2e`はVitestから除外される。`apps/web`の画面試験は既存どおり`apps/web/tests/app/*.test.tsx`に置く。

| 試験ファイル                                                                                | 観点                                                                               |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `tests/contexts/group/erasure-migration.test.ts`、`tests/contexts/ticket/migration.test.ts` | GMig-01〜GMig-06                                                                   |
| `tests/contexts/attendance/erasure.test.ts`                                                 | GA-01〜GA-17                                                                       |
| `tests/contexts/ticket/erasure.test.ts`                                                     | GT-01〜GT-12                                                                       |
| `tests/contexts/merch/erasure.test.ts`                                                      | GME-01〜GME-10                                                                     |
| `tests/contexts/catalog/erasure.test.ts`                                                    | GC-01〜GC-07                                                                       |
| `tests/contexts/notification/erasure.test.ts`                                               | GN-01〜GN-06                                                                       |
| `tests/erasure.test.ts`                                                                     | GE-01〜GE-12、GE-18、GE-26〜GE-27                                                  |
| `tests/erasure-performance.test.ts`                                                         | GE-25（計測してPRへ記録する。本番CPU時間の証明にはしない）                         |
| `tests/erasure-cron.test.ts`                                                                | GE-13、GE-15、GE-16、GE-23                                                         |
| `tests/erasure-restore.test.ts`、`tests/d1-reconciliation.test.ts`                          | GE-19〜GE-22、GE-24、GE-28〜GE-29                                                  |
| `tests/contexts/group/group-management-api.test.ts`                                         | GAPI-01〜GAPI-33、GE-14                                                            |
| `tests/erasure-property.test.ts`                                                            | GP-01〜GP-03                                                                       |
| `tests/group-management-property.test.ts`                                                   | GP-04〜GP-06                                                                       |
| `tests/erasure-restore-property.test.ts`                                                    | GP-07                                                                              |
| `tests/integration/erasure-queue.test.ts`                                                   | GE-17、GX-01（どちらも`pnpm test:integration`で動かす。`pnpm test`の対象ではない） |
| `apps/web/tests/app/group-foundation.test.tsx`                                              | GW-01〜GW-08                                                                       |
| `apps/web/tests/app/group-switch.test.tsx`                                                  | GW-09〜GW-15                                                                       |
| `apps/web/tests/app/group-settings.test.tsx`                                                | GW-16〜GW-20                                                                       |
| `apps/web/tests/app/group-settings-leave-disband.test.tsx`                                  | GW-21〜GW-28                                                                       |
| `apps/web/tests/app/member-manage.test.tsx`                                                 | GW-29〜GW-34                                                                       |
| `apps/web/tests/app/withdrawal.test.tsx`                                                    | GW-35〜GW-39                                                                       |
| `apps/web/tests/app/snapshot-delete.test.tsx`                                               | GW-40〜GW-42                                                                       |
| `apps/web/tests/app/group-navigation.test.tsx`                                              | GW-43〜GW-46                                                                       |
| `tests/e2e/first-slice/group-member-manage.spec.ts`                                         | GX-08                                                                              |
| `tests/e2e/first-slice/withdrawal.spec.ts`                                                  | GX-09                                                                              |
| `tests/e2e/first-slice/snapshot-delete.spec.ts`                                             | GX-10                                                                              |
| `tests/e2e/first-slice/group-management-routes.spec.ts`                                     | GX-11                                                                              |
| `tests/e2e/first-slice/group-management.spec.ts`                                            | GX-02〜GX-07                                                                       |

データの形を変える作業なので、空のDBと既存のmigrationを適用したDBの両方で新しいmigrationを試す。fast-checkの性質はGP-01〜GP-07に分ける。

## リスク

| リスク                                                          | 検出タイミング             | 回避策                                                                                                                                                                                   |
| --------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1の`batch()`1回が大きくなりすぎて段が進まない                  | GM07の性質試験、GM08の計測 | 段を文脈ごとに分け、1回の呼び出しの問い合わせを40で止める。10人以下でも件数の多いfixtureで測る。超えるなら実装の前に止まって相談する                                                     |
| CPU時間10ミリ秒を超えて受け手が打ち切られる                     | GM08の手元計測、GM25のE2E  | SQLへ処理を寄せ、`objects`を100件ずつに分ける。手元で超える見込みなら段をさらに分ける案を大関さんへ返す。本番のCPU時間はDevinから確かめられないので、配置後に大関さんがWorkersログを見る |
| 新しい表が`users`か`groups`を指し、片づけが外部キーで止まる     | GM01のGMig-04              | 外部キーの一覧と段の対応を試験で固定し、知らない表が増えたら落とす                                                                                                                       |
| 送信中のリマインドの確かめと取り消しが重なり、残りの端末へ送る  | GN-05、GT-07               | `sending`も取り消し、`stillOwned`で止まることを結合試験で確かめる。確かめのあとに送り始めた1台は設計どおり許す                                                                           |
| 600件の画像で`objects`が終わらず`failed`になる                  | GE-08                      | 100件ずつに分け、1件でも消せたら`attempts`を0に戻す                                                                                                                                      |
| 本番の配置が既存の失敗で止まる                                  | 配置時                     | この計画では直さない。後の回に渡し、配置前に大関さんがQueuesの権限と既存の失敗を確かめる                                                                                                 |
| 復元した`leave`で、自分から抜けた場合の招待リンクまで無効にする | GM10のレビュー             | 論点gp-restore-invitesで全部無効にすると決定済み。本体を戻した稀な事故のあとだけに限られ、正確な再現が必要になれば`erasure_log`の形とGM10を変える                                        |

## ロールバック方法

- GM01は表を足すだけなので、アプリを前の版へ戻しても既存の動きは変わらない。表を消すmigrationはこの回では作らない。
- GM07〜GM10は押す入口が無いので、受け手とCronを残したままAPI・画面だけ前の版へ戻せる。受け付け済みのジョブがあるときは、受け手を残して最後まで進める。
- GM11〜GM16を戻すときは、新しいAPIのrouteと操作を外す。受け付け済みのジョブは消せないため、受け手を止めない。
- GM17〜GM24を戻すときは、押す入口の無い版へ戻す。消えたデータは戻らない。退会した人は新しいユーザーとして登録し直す。
- GM25は試験だけなので、アプリへの影響は無い。

## ドキュメント更新対象

- `docs/api.md`: 対象外。必要なAPIは設計書のPRで入っている。S-25の題はPR #532で直し済み。
- `docs/data-model.md`: 対象外。`erasure_jobs`の一意の決まりと論理名の食い違いは未決事項1〜2として報告する。同行者の数え方はPR #532で直し済み。
- ADR: 対象外。新しい技術判断はない。
- `docs/designs/group-management.md`、`docs/discussions/group-management.md`: 対象外。設計の判断は変えない。復元の2件はPR #532で論点gp-restore-owner・gp-restore-invitesの決定として記録済み。

## 実装ステップ

<!-- delegation-task:erasure-schema -->

<!-- human -->

今まで → これから: 片づけの進み具合を記録する場所が無い状態から、止まっても続きから進める土台ができます。使う人の見た目は変わりません。

使う人の流れ: この段階では、使う人が新しく押せるものはありません。あとの作業で、グループを抜けたり解散したりしたときに、この土台が途中停止からの再開を支えます。

気にすること: 消す相手を指す記録なので、消える表への強い結び付きは付けません。あとから表が増えたときに片づけ漏れが分かる仕組みを最初に入れます。

<!-- /human -->

- 新しい画面: なし

### GM01: 片づけのジョブと復元用の記録のmigration

- 目的: 片づけの再開と、D1を戻したあとの再現に必要な表だけを足す。
- 対象ファイル: `src/contexts/group/infrastructure/schema.ts`、`src/contexts/group/index.ts`、`db/schema.ts`、`db/migrations/`、`db/migrations/meta/`、`db/migrations/send-log/`、`src/erasure-types.ts`、`tests/contexts/group/erasure-migration.test.ts`、`tests/contexts/ticket/migration.test.ts`
- 変更内容:
  - `groups_erasure_jobs`のDrizzle定義を`src/contexts/group/infrastructure/schema.ts`へ足し、`src/contexts/group/index.ts`と`db/schema.ts`から出す。`void db generate`で本体D1のmigrationと`db/migrations/meta/`を作り、SQLを読む。
  - 送信記録用D1は既存と同じ手書きmigrationで`erasure_log`を足す。列は`job_id`、`accepted_at`、`group_id`、`user_id`、`joined_at`だけにする。
  - `src/erasure-types.ts`に種類、段、対象、ジョブIDの型を作る。
  - migration試験で、空のDBと直前まで適用したDBの両方を試す。既存の`tests/contexts/ticket/migration.test.ts`の表の一覧を新しい2表へ合わせる。
  - `users`と`groups`を指す外部キーを`PRAGMA foreign_key_list`で集め、段ごとの片づけ対象の一覧と照合する試験を足す。知らない表が増えたら落ちるようにする。最初の許可一覧は次の対応に固定する。
    - `groups_users`を指す表: attendanceは`attendance_attendances`・`attendance_companions`、ticketは`ticket_ticket_applications`・`ticket_distributions`、merchは`merch_buyers`・`merch_drafts`・`merch_requests`、catalogは`catalog_concert_change_notices`・`catalog_drafts`・`catalog_setlists`、notificationは`notification_push_subscriptions`・`notification_reminders`、groupは`groups_groups`・`groups_members`・`groups_recovery_links`・`groups_setup_state`。
    - `groups_groups`を指す表: attendanceは`attendance_attendances`、ticketは`ticket_ticket_applications`、merchは`merch_drafts`・`merch_items`・`merch_lists`、catalogは`catalog_artists`・`catalog_concert_change_notices`・`catalog_concerts`・`catalog_drafts`・`catalog_tours`・`catalog_venues`、groupは`groups_invite_links`・`groups_members`・`groups_recovery_links`。
- 読む資料:
  - `docs/designs/group-management.md`の「DB設計」
  - `docs/data-model.md`の「解散と退会」「書き込みの順番」
  - `tests/contexts/ticket/migration.test.ts`
  - `db/migrations/`、`db/migrations/send-log/`
- 完了条件: GMig-01〜GMig-06が通る。アプリの公開APIと画面は変わらない。あとの`void db generate`が`groups_erasure_jobs`を消す差分を出さない。新しいコードは400行を超えない。

<!-- /delegation-task -->

<!-- delegation-task:notification-erasure -->

<!-- human -->

今まで → これから: リマインドは申込ごとの取消しに合わせて止まる状態から、グループを抜けるときや退会するときにも確実に止められる土台になります。使う人の画面はまだ変わりません。

使う人の流れ: あとの作業で誰かが抜けたり退会したりすると、まだ届いていないリマインドは止まります。送っている途中だった場合も、次の端末へは進みません。

気にすること: 送り始めたばかりの1台には届くことがあります。それは仕様で許しつつ、残りの端末と再送が止まることを確かめます。

<!-- /human -->

- 新しい画面: なし

### GM02: リマインドと通知先を片づける文

- 目的: ticketの段で使う取り消しと、退会のnotificationの段を、通知文脈の中に閉じて作る。
- 対象ファイル: `src/contexts/notification/erasure.ts`、`src/contexts/notification/index.ts`、`tests/contexts/notification/erasure.test.ts`
- 変更内容:
  - `src/contexts/notification/erasure.ts`を新しく作り、`notificationErasure({ db })`を公開する。
  - `cancelTicketReminderStatements(scope)`は、対象の申込に結び付く`scheduled`・`held`・`sending`を`canceled`にし、`claimed_at`と`retry_at`を空にし、`dedupe_key`を`history:<予約ID>`へ移す文を返す。退会用の指定では行ごと消す文を返す。
  - `statements(target)`は、退会だけ本人の予約、送信結果、通知先を消す。解散と外す・抜けるでは空を返す。
  - `preview(target)`は退会で消える予約と通知先の件数を返す。
  - 送信中の実行が`stillOwned`で止まることを、既存senderの組み立てで確かめる。
- 読む資料:
  - `src/contexts/notification/infrastructure/reminders.ts`、`sender.ts`、`reconciliation.ts`
  - `docs/designs/group-management.md`の「段ごとの注意」
  - `tests/contexts/notification/sender.test.ts`
- 完了条件: GN-01〜GN-06が通る。ほかの文脈の表へ直接書かない。個人の情報をログに出さない。

<!-- /delegation-task -->

<!-- delegation-task:attendance-erasure -->

<!-- human -->

今まで → これから: グループを離れると公演とのつながりが失われるだけの状態から、行った公演は本人の記録として残せる土台ができます。使う人の画面はまだ変わりません。

使う人の流れ: あとの作業で誰かが抜けたりグループを解散したりすると、行った公演は自分の一覧に残り、これからの予定だけが消えます。いっしょに行くはずだった人の名前は、人数へ置き換わります。

気にすること: その日の公演は残し、翌日に処理がずれても境目は変えません。写しを2回作っても増えないことが大切です。

<!-- /human -->

- 新しい画面: なし

### GM03: 参戦を写しで残し、未来の参戦を消す文

- 目的: attendanceの段と、写しの参戦を消す文脈処理を作る。
- 対象ファイル: `src/contexts/attendance/erasure.ts`、`src/contexts/attendance/index.ts`、`tests/contexts/attendance/erasure.test.ts`
- 変更内容:
  - `src/contexts/attendance/erasure.ts`を新しく作り、`attendanceErasure({ db })`を公開する。
  - 境目の日以前の参戦へ、公演、会場、ツアー名、アーティスト、セトリからSQLで写しを作る。題名が無い公演はツアー名、セトリが無ければ空の配列にする。既に写しがある行へは重ねて作らない。
  - 写しを付けた参戦は`concert_id`と`group_id`を空にする。境目の日より後の参戦は消す。退会では全参戦を消す。
  - 同行者を人数に足す文と消す文を同じ`batch()`に入れる。写しを付けた参戦では全同行者、ほかの人の記録では対象者だけを対象にする。
  - `preview(target)`は残る参戦、消える参戦、人数に変わる同行者を返す。
  - `deleteSnapshotAttendance(actor, attendanceId)`を足し、本人の写し付きの参戦だけを消す。他人・写しでない・無いものは同じ`not_found`にする。
- 読む資料:
  - `src/contexts/attendance/`の既存の写しの読み方
  - `docs/designs/group-management.md`の「段の順番」「段ごとの注意」
  - `docs/data-model.md`の参戦と写しの外部キー
- 完了条件: GA-01〜GA-17が通る。写しを2回作らず、同行者の人数を2重に足さない。

<!-- /delegation-task -->

<!-- delegation-task:ticket-erasure -->

<!-- human -->

今まで → これから: チケット申込はグループの中で残る状態から、抜ける人の申込と渡し先だけを安全に片づけられる土台になります。使う人の画面はまだ変わりません。

使う人の流れ: あとの作業で誰かが抜けたり解散したりすると、その人が申し込んだ分は消え、ほかの人の申込でその人に渡す予定だった分は空に戻ります。古い画面から間違って上書きしないように、申込の版も進みます。

気にすること: 「渡した」の印がある分は印の履歴を残し、印の無い空の分だけ行を消します。確かめの画面では、これからの当選分が目立つことが大切です。

<!-- /human -->

- 新しい画面: なし

### GM04: 申込と分配を片づける文

- 目的: ticketの段と、確かめの画面に出す申込の件数を作る。
- 対象ファイル: `src/contexts/ticket/erasure.ts`、`src/contexts/ticket/index.ts`、`tests/contexts/ticket/erasure.test.ts`
- 変更内容:
  - `src/contexts/ticket/erasure.ts`を新しく作り、`ticketErasure({ db })`を公開する。
  - 対象の申込を消し、分配は外部キーの連鎖に任せる。消す前にGM02の文でリマインドを止める。
  - ほかの人の申込で対象者に渡す分配は、「渡した」があれば`user_id`だけを空にし、無ければ行を消す。影響のある申込の`updated_at`を進める。
  - `preview(target, today)`は消える申込、空に戻る分配、`activeTickets`を返す。`activeTickets`は当選・入金済み・受取済みで公演日が今日以降のものに限り、公演名、日付、枚数、渡す相手の表示名を返す。
  - 送信中のリマインドが止まることをGM02と同じ組み立てで確かめる。
- 読む資料:
  - `src/contexts/ticket/ticket-applications.ts`
  - `src/contexts/notification/infrastructure/reminders.ts`
  - `docs/designs/group-management.md`の「確かめの画面の件数」「段ごとの注意」
- 完了条件: GT-01〜GT-13が通る。notification文脈の表はGM02が返す文だけで更新する。

<!-- /delegation-task -->

<!-- delegation-task:merch-erasure -->

<!-- human -->

今まで → これから: グッズの品目や写真はグループに残る状態から、抜ける人の分だけ、または解散したグループの全部を片づけられる土台になります。使う人の画面はまだ変わりません。

使う人の流れ: あとの作業で誰かが抜けると、その人が頼んだ物と下書きは消え、購入担当だった品目は担当なしに戻ります。解散ではグループのグッズと写真が消えます。

気にすること: 写真は大きいので、行の片づけと実物の片づけを分けて少しずつ進めます。入り直した人の新しい写真まで消さないように、置き場を参加した回ごとに分けます。

<!-- /human -->

- 新しい画面: なし

### GM05: グッズと画像のキーを片づける文

- 目的: merchの段と、R2で消す置き場の情報を作る。
- 対象ファイル: `src/contexts/merch/erasure.ts`、`src/contexts/merch/index.ts`、`tests/contexts/merch/erasure.test.ts`
- 変更内容:
  - `src/contexts/merch/erasure.ts`を新しく作り、`merchErasure({ db })`を公開する。
  - 解散では品目・リスト・下書き・確定中の画像の記録を消す前に、画像キーを`merch_object_deletions`へ移す。外す・抜ける・退会では、対象者の頼まれ物、購入担当、下書き、対象者が確定中の画像の記録を消す。
  - 確定済みの品目と画像は、外す・抜ける・退会では残す。購入担当は行を消して担当なしに戻す。
  - `preview(target)`は頼まれ物、下書き、担当なしに戻る品目、解散では品目の件数を返す。
  - `objectPrefixes(job)`は、解散なら`merchGroupObjectsPrefix`、外す・抜ける・退会なら`drafts_prefixes`に入った`merchDraftObjectsPrefix`を返す。
  - R2の100件ごとの一覧と削除で使う小さな公開関数を作り、`r2_usage`へ回数を足す。
- 読む資料:
  - `src/contexts/merch/shared.ts`、`image-cleanup.ts`
  - `docs/designs/group-management.md`の「段の順番」「段ごとの注意」
  - `docs/data-model.md`のR20〜R21
- 完了条件: GME-01〜GME-10が通る。600件を1回で処理しない。入り直し後の新しい`joined_at`の置き場を対象にしない。

<!-- /delegation-task -->

<!-- delegation-task:catalog-erasure -->

<!-- human -->

今まで → これから: 公演やアーティストの情報はグループに残り続ける状態から、解散ではまとめて片づけ、抜ける人の下書きや印だけを消せる土台になります。使う人の画面はまだ変わりません。

使う人の流れ: あとの作業で誰かが抜けると、その人が入れた公演の下書きや「変更あり」の印だけが消えます。退会した人が最後に直したセトリは、直した人の名前が空になります。解散ではグループの公演の土台ごと片づきます。

気にすること: 公演には参戦や申込がつながっているため、決められた順番より先に消すと失敗します。順番どおりに進むことが大切です。

<!-- /human -->

- 新しい画面: なし

### GM06: カタログを片づける文

- 目的: catalogの段と、確かめの件数を作る。
- 対象ファイル: `src/contexts/catalog/erasure.ts`、`src/contexts/catalog/index.ts`、`tests/contexts/catalog/erasure.test.ts`
- 変更内容:
  - `src/contexts/catalog/erasure.ts`を新しく作り、`catalogErasure({ db })`を公開する。
  - 解散では印、下書き、セトリの曲目、セトリ、出演者の並び、公演、ツアー、会場、アーティストの順に消す。外部キーに守られる親子は、制約に任せられるものだけ連鎖に任せ、RESTRICTのものは先に消す。
  - 外す・抜けるでは対象者の下書きと印だけを消す。退会では全グループで同じことをし、対象者が最後に直したセトリの`updated_by`を空にする。
  - `preview(target)`は下書き、印、解散では公演の件数を返す。
- 読む資料:
  - `src/contexts/catalog/`のconcerts、drafts、change-notices、setlists
  - `docs/data-model.md`の外部キーの一覧
- 完了条件: GC-01〜GC-07が通る。attendance、ticket、merchの段が先に終わっていれば外部キーで止まらない。

<!-- /delegation-task -->

<!-- delegation-task:erasure-core -->

<!-- human -->

今まで → これから: 片づける部品がそろうだけの状態から、止まっても順番どおりに続きへ進める仕組みができます。使う人が押す入口はまだありません。

使う人の流れ: あとの作業で誰かが操作を確かめると、画面を閉じても片づけが最後まで進みます。途中で止まっても、済んだところをやり直すのではなく、続きから進みます。

気にすること: 同じ片づけが2回動いても結果が変わらないことがいちばん大切です。失敗したときは、名前や公演名ではなく、種類と段だけが分かるようにします。

<!-- /human -->

- 新しい画面: なし

### GM07: 段を順に進める実行部

- 目的: 文脈ごとの文を束ね、ジョブの引き受け、段の進行、R2の削除、最後の段を作る。
- 対象ファイル: `src/erasure.ts`、`src/contexts/group/group-management.ts`、`tests/erasure.test.ts`、`tests/erasure-property.test.ts`
- 変更内容:
  - `src/erasure.ts`に`erasureRunner`を作る。GM02〜GM06の`statements`を呼び、ジョブの確かめの文と段を進める文を足して`batch()`で流す。
  - 引き受けは条件付きの更新で行う。引き受けた時点で`attempts`がすでに5なら、段を実行せず`failed`にし、それ以外は`attempts`を1足して段を実行する。最初の段の前に`erasure_log`へ`INSERT OR IGNORE`で書き、書けなければ本体を消さない。
  - `objects`の段はR2を100件まで一覧して消し、1件でも消せたら`attempts`を0に戻す。空になるまで同じ段を送り直す。
  - `group`の段を`group-management.ts`に作る。解散は戻すリンク・招待リンク・所属・グループ、外す・抜けるは対象者あての戻すリンクと所属、退会は本人あてと本人が出した戻すリンク、所属、`auth_user`を消す。戻すリンクと`groups_setup_state`の未確定の回と、退会が待つオーナーのグループを判定する。
  - 最後の`batch()`に12時間後の`merch_prefix_sweeps`とジョブの削除を入れる。予定のprefixは`objects`と同じ範囲にする。
  - 失敗の`last_error`には段とエラーの種類だけを入れる。
- 読む資料:
  - `src/d1-query-budget.ts`
  - `src/contexts/group/recovery-maintenance.ts`の`recovery_attempts`の読み方
  - `docs/designs/group-management.md`の「受け手の1回の動き」
- 完了条件: GE-01〜GE-12、GE-18、GE-26〜GE-27、GP-01〜GP-03が通る。新しいコードは400行を超えない。超える見込みなら、文脈の文を増やさずに実行部だけを分ける。

<!-- /delegation-task -->

<!-- delegation-task:erasure-queue -->

<!-- human -->

今まで → これから: 片づけを進める仕組みはあっても外から起動できない状態から、受け付けた片づけを裏側で動かせるようになります。使う人が押す入口はまだありません。

使う人の流れ: あとの作業で操作を確かめると、すぐに画面へ応答が返り、残りの片づけは裏側で進みます。画面を閉じても止まりません。

気にすること: 一度に1つだけ進め、同じ連絡が重なっても片方だけが進むようにします。送る仕組みそのものが使えなくても、あとの定期的な見回りで拾えます。

<!-- /human -->

- 新しい画面: なし

### GM08: Queuesの受け手

- 目的: ジョブ名だけを受け取り、`erasureRunner`を動かす。
- 対象ファイル: `queues/erasure.ts`、`tests/integration/erasure-queue.test.ts`、`tests/erasure-performance.test.ts`
- 変更内容:
  - `queues/erasure.ts`を新しく作る。本文は`{ jobId }`、`maxBatchSize = 1`、`maxConcurrency = 1`、`maxRetries = 14`、`retryDelay = 60`にする。VoidがQueuesとproducer/consumerの結び付きを配置するので、`void.config.ts`は変えない。
  - 受け手は進むべき残りがあれば同じジョブ名を送り、送れたら`queued_at`を進めてから`ack()`する。待ちのときは60秒後に試す。失敗時は`retry({ delaySeconds: 60 })`する。
  - 手元のVoid開発サーバーで、開発用の`/__void/queue`から同じジョブ名を2回送り、片方だけが段を進めることを確かめる。`vite preview`ではなく開発サーバーを使う。
  - 受け手1回のD1問い合わせ数と手元の実行時間を、10人・600画像のfixtureで測り、PRに結果を書く。手元の時間は本番CPU時間の証明ではないと明記する。
- 読む資料:
  - `node_modules/void/docs/guide/queues.md`
  - `src/erasure.ts`
  - `tests/integration/d1.test.ts`と`scripts/test-integration.ts`
- 完了条件: GE-17が通り、GE-25の計測結果がPRに出る。メッセージが使い切られてもジョブの行が残り、Cronで拾える。APIからQueuesまで通すGX-01はGM12で確かめる。

<!-- /delegation-task -->

<!-- delegation-task:erasure-cron -->

<!-- human -->

今まで → これから: 裏側の片づけが途中で取りこぼされても、しばらくすると自動で再開されるようになります。使う人が押す入口はまだありません。

使う人の流れ: あとの作業で片づけを始めたあと、一時的な故障で止まっても、使う人が何かをやり直す必要はありません。写真は少し遅れてもう一度確かめ、消し残しを減らします。

気にすること: 何度も失敗した片づけは自動で進めません。名前を出さずに件数だけを記録し、人が原因を直してから再開します。

<!-- /human -->

- 新しい画面: なし

### GM09: 止まったジョブの入れ直しと12時間後の片づけ

- 目的: Cronに、片づけの再開、R2の後片づけ、失敗の集計を足す。
- 対象ファイル: `src/erasure-cron.ts`、`crons/first-slice.ts`、`tests/erasure-cron.test.ts`
- 変更内容:
  - `src/erasure-cron.ts`を新しく作る。止まった`running`を1回に5件まで入れ直し、`queued_at`を進める。
  - 時刻の来た`merch_prefix_sweeps`を1回に1件、100件まで一覧して消す。空なら予定の行を消し、残っていれば次の分へ進める。
  - `erasure_log`の90日より前の行を消す。`send_log`の90日の片づけは既存のnotification senderが行っているので、ここでは重ねて作らない。
  - `failed`の件数を1時間に1回、種類と段だけでログへ出す。
  - `crons/first-slice.ts`に新しいstepを追加し、既存の`d1_reconciliation`が開いたあとに動かす。突き合わせ中は既存の通知送信などと同じく止める。復元で作り直したジョブは突き合わせの中でQueuesへ送るので、入れ直しが数分遅れてもよい。
- 読む資料:
  - `crons/first-slice.ts`
  - `src/contexts/merch/image-cleanup.ts`
  - `docs/designs/group-management.md`の「Cronに足すこと」
- 完了条件: GE-13、GE-15、GE-16、GE-23が通る。Cronが失敗しても既存の片づけを二重に消さない。APIを呼ぶGE-14はGM14で確かめる。

<!-- /delegation-task -->

<!-- delegation-task:erasure-restore -->

<!-- human -->

今まで → これから: データベース全体を過去へ戻す必要が起きたとき、消したはずの個人のデータが静かに残る可能性がある状態から、終わったはずの片づけをもう一度進められるようになります。ふだんの画面は変わりません。

使う人の流れ: ふだんは何も見えません。事故でデータベースを戻したときだけ、退会や解散で消えたはずの情報が残らないように、裏側で片づけがやり直されます。

気にすること: 同じ人が一度抜けて入り直した場合、新しい参加の分まで消さないことが大切です。招待リンクは、外す・抜けるの区別を付けずに全部無効にします。オーナーが抜けていたら、次のオーナーを決め直します。

<!-- /human -->

- 新しい画面: なし

### GM10: D1を戻したあとの片づけの再現

- 目的: `erasure_log`を既存の突き合わせへ組み込み、消したデータが戻らないようにする。
- 対象ファイル: `src/erasure-restore.ts`、`src/d1-reconciliation.ts`、`tests/erasure-restore.test.ts`、`tests/d1-reconciliation.test.ts`、`tests/erasure-restore-property.test.ts`
- 変更内容:
  - `src/erasure-restore.ts`を新しく作る。`erasure_log`を時刻順に読み、同じジョブが無く対象が残るものだけを作り直す。
  - `leave`は`joined_at`が同じ所属だけに適用する。`withdraw`は本人を除く引き継ぎと子の解散ジョブも冪等に作り直す。
  - `src/d1-reconciliation.ts`にこの処理を足し、既存の失効とリマインドの突き合わせと同じ40問い合わせの予算で進める。全部終わるまで`reconciled_at`を書かない。
  - 作り直したジョブをQueuesへ送る。送れないときはCronの入れ直しに任せる。
  - 再現した`leave`で抜けた人がオーナーに戻っていたら、退会と同じ順（`joined_at`、同じなら`user_id`）で次のオーナーを決め直す。ほかに`active`なメンバーがいなければ、退会と同じように解散にする。`erasure_log`の列は増やさない（論点gp-restore-ownerの決定A）。再現した`leave`では、外す・抜けるの区別を付けず、そのグループの招待リンクを全部無効にする（論点gp-restore-invitesの決定A）。
- 読む資料:
  - `src/d1-reconciliation.ts`
  - `tests/d1-reconciliation.test.ts`
  - `docs/designs/group-management.md`の「D1を過去の時点に戻したとき」
- 完了条件: GE-19〜GE-22、GE-24、GE-28、GE-29、GP-07が通る。戻していないときは何もしない。

<!-- /delegation-task -->

<!-- delegation-task:group-name-api -->

<!-- human -->

今まで → これから: グループは作れるが名前を変えられない状態から、オーナーが仲間のグループの名前をあとから変えられるようになります。画面はまだ増えません。

使う人の流れ: あとの画面ができたら、オーナーはグループの設定から名前を変えられます。ほかのメンバーの画面にも新しい名前が出ます。自分用グループの名前は変えられません。

気にすること: 名前は1〜50字で、前後の空白は除きます。作るとき、変えるとき、はじめの登録で同じ決まりにします。

<!-- /human -->

- 新しい画面: なし

### GM11: グループ名の決まりと名前を変えるAPI

- 目的: 名前の検査を共通化し、`PATCH /groups/{g}`と`joinedAt`付きの一覧を作る。
- 対象ファイル: `src/contexts/group/group-name.ts`、`src/contexts/group/registration.ts`、`src/contexts/group/group-access.ts`、`src/contexts/group/group-management.ts`、`routes/api/groups/[groupId]/index.ts`、`routes/api/_group.ts`、`tests/contexts/group/group-management-api.test.ts`
- 変更内容:
  - `group-name.ts`に検査を作り、`createGroup`と`completeSetup`へ適用する。既存の50字を超える名前は読み続けられる。
  - `group-management.ts`に`renameGroup`を作り、オーナー、仲間と使うグループ、`active`であることを読み取りと`batch()`の両方で確かめる。
  - `routes/api/groups/[groupId]/index.ts`に`PATCH`を足し、`routes/api/_group.ts`に操作を足す。
  - `groupAccess.myGroups`に`joinedAt`を足し、グループの`status`が`active`なものだけを返す。APIでは日本時間の文字列にする。共有の`membership`と`requireGroup`は変えない。
  - `renameGroup`の操作は`isGroupWriteOperation`へ入れず、`renameGroup`自身の`batch()`で`active`を確かめる。
- 読む資料:
  - `src/contexts/group/registration.ts`、`group-access.ts`
  - `docs/api.md`のグループの節
- 完了条件: GAPI-01〜GAPI-07が通る。画面は変えない。

<!-- /delegation-task -->

<!-- delegation-task:member-removal-api -->

<!-- human -->

今まで → これから: メンバーをグループから外したり、自分から抜けたりする仕組みが無い状態から、受け付けたあと裏側で片づけが始まるようになります。画面はまだ増えません。

使う人の流れ: あとの画面ができたら、オーナーはメンバーを外せます。メンバーは自分から抜けられ、オーナーは次の人を選んで抜けられます。外すと、前に出した招待リンクは使えなくなります。

気にすること: 誰かを外すのは強い操作なので、オーナーだけにします。オーナーが抜けるときは、グループにオーナーがいない状態を残しません。

<!-- /human -->

- 新しい画面: なし

### GM12: メンバーを外す・抜けるAPI

- 目的: `DELETE /groups/{g}/members/{userId}`を、認可とジョブの作成まで作る。
- 対象ファイル: `src/contexts/group/group-management.ts`、`src/contexts/group/group-access.ts`、`routes/api/groups/[groupId]/members/[userId].ts`、`routes/api/_group.ts`、`tests/contexts/group/group-management-api.test.ts`、`tests/integration/erasure-queue.test.ts`
- 変更内容:
  - `group-management.ts`に`removeMember`を作る。本人なら抜ける、ほかの人なら外す。オーナーが自分を外す操作は抜けるとして扱う。操作は`isGroupWriteOperation`へ入れず、`removeMember`自身の`batch()`で状態を確かめる。
  - 外すはオーナーだけ、対象は本人以外の`active`なユーザーと所属に限る。招待リンクをすべて無効にする。抜けるでは無効にしない。どちらも対象者あての戻すリンクを無効にする。
  - オーナーが抜けるときは`nextOwnerUserId`を必須にし、次の人が`active`な本人以外のメンバーであることを`batch()`でも確かめる。ほかにメンバーがいなければ409 `last_member`にする。`GroupErrorCode`と`problems`に`last_member`を足す。
  - `leaving`とジョブを同じ`batch()`で書き、ジョブ名を返す。ジョブには対象の所属の`joined_at`から`merchDraftObjectsPrefix`を作った1つの`drafts_prefixes`を入れる。routeは返されたジョブ名をQueuesへ送り、送れなくても202を返す。
  - 進行中の同じ対象への2回目は、終わっていないジョブがあるかと、操作した人がそのジョブを始められる人（外すはオーナー、抜けるは本人）かを、`requireGroup`と`not_found`の確かめより先に見る。route側でも`routes/api/_group.ts`の共通の`requireGroup`を先に通さない。始められる人には202を返し、それ以外にはふだんの確かめどおり403か404を返し、処理中かどうかを知らせない（`docs/api.md`の「時間のかかる操作」）。
- 読む資料:
  - `docs/designs/group-management.md`の「受け付けの`batch()`」
  - `src/contexts/group/group-access.ts`
  - `queues/erasure.ts`
- 完了条件: GAPI-09〜GAPI-16、GAPI-32、GX-01が通る。認証と権限の試験は本番と同じ`groupRequest`を通る。

<!-- /delegation-task -->

<!-- delegation-task:disband-api -->

<!-- human -->

今まで → これから: 仲間のグループを終わらせる方法が無い状態から、オーナーが名前を確かめて解散を受け付けられるようになります。画面はまだ増えません。

使う人の流れ: あとの画面ができたら、オーナーは消えるものを見て、今のグループ名を入力して解散できます。受け付けたあと、そのグループはすぐ書き込めなくなり、招待リンクも使えなくなります。

気にすること: 名前の入力は押し間違いを防ぐためのもので、権限の代わりにはしません。名前が変わっていたら、新しい名前でやり直してもらいます。

<!-- /human -->

- 新しい画面: なし

### GM13: 解散を受け付けるAPI

- 目的: `DELETE /groups/{g}`を、名前の確認とジョブの作成まで作る。
- 対象ファイル: `src/contexts/group/group-management.ts`、`routes/api/groups/[groupId]/index.ts`、`routes/api/_group.ts`、`tests/contexts/group/group-management-api.test.ts`
- 変更内容:
  - `group-management.ts`に`disbandGroup`を作る。オーナー、仲間と使う`active`なグループ、本文の`name`を確かめる。名前は前後の空白を除いて比べる。操作は`isGroupWriteOperation`へ入れず、`disbandGroup`自身の`batch()`で状態を確かめる。
  - 違うときは409 `stale_version`にし、現在名は応答へ足さず何も書かない。同じなら`disbanding`、招待リンクと戻すリンクの無効化、ジョブを同じ`batch()`で書く。
  - routeは`routes/api/groups/[groupId]/index.ts`に`DELETE`を足し、ジョブ名をQueuesへ送る。送れなくても202を返す。
  - 進行中の2回目も、終わっていないジョブと操作した人がオーナーかを`requireGroup`と`not_found`の確かめより先に見る。GM12と同じ順で、オーナーにだけ202を返す。
- 読む資料:
  - `docs/designs/group-management.md`の「API設計」「受け付けの`batch()`」
  - GM12のキュー送信
- 完了条件: GAPI-18〜GAPI-21が通る。自分用グループは403。誤った名前ではDBが変わらない。

<!-- /delegation-task -->

<!-- delegation-task:withdrawal-api -->

<!-- human -->

今まで → これから: アカウントと自分だけのデータを残さずやめる方法が無い状態から、退会を受け付けて裏側で片づけられるようになります。画面はまだ増えません。

使う人の流れ: あとの画面ができたら、本人は消えるものを見て退会できます。受け付けるとすべての端末でログアウトし、同じパスキーではもう使えません。オーナーのグループは、残っている人へ引き継がれるか、1人だけなら解散になります。

気にすること: 片づけの途中でも、前のパスキーやセッションで操作できないことが大切です。引き継ぐ相手が同時にやめようとしても、オーナーのいないグループを残しません。

<!-- /human -->

- 新しい画面: なし

### GM14: 退会を受け付けるAPI

- 目的: `DELETE /me`を、引き継ぎ、子の解散、セッション削除、ジョブ作成まで作る。
- 対象ファイル: `src/contexts/group/group-management.ts`、`routes/api/me/index.ts`、`routes/api/_group.ts`、`tests/contexts/group/group-management-api.test.ts`、`tests/group-management-property.test.ts`
- 変更内容:
  - `group-management.ts`に`withdraw`を作る。1つの`batch()`で、オーナーのグループを本人を除く`active`なメンバーのうち`joined_at`、`user_id`の順の一番前の人へ引き継ぐ。
  - 引き継げないオーナーのグループと自分用グループを`disbanding`にし、それぞれに解散ジョブを書く。
  - 本人あての戻すリンクを無効にし、本人を`withdrawing`にし、本人のセッションを消す。パスキーは最後の段で消すが、片づけの途中でもログインと操作はできないことを確かめる。
  - 退会ジョブには、そのときの全所属の`joined_at`から`merchDraftObjectsPrefix`を作って入れる。
  - routeは全ジョブ名をQueuesへ送る。1つでも送れなくても202を返す。2回目はセッションが無いため401になりうることを試験で固定する。
- 読む資料:
  - `docs/designs/group-management.md`の「退会の受け付け」
  - `src/contexts/group/registration-auth.ts`、`registration-cleanup.ts`
  - `src/contexts/merch/shared.ts`
- 完了条件: GAPI-23〜GAPI-27、GAPI-29、GAPI-33、GE-14、GP-04〜GP-06が通る。退会を始めた人はグループを作れず、招待リンクから入れない。確かめのGAPI-22はwithdrawal-previewを作るGM16で確かめる。GE-14ではAPIとCronの入れ直しを同じ試験でつなぎ、Cronの関数は`tests/contexts/group/group-management-api.test.ts`から直接呼ぶ。

<!-- /delegation-task -->

<!-- delegation-task:removal-disband-preview-api -->

<!-- human -->

今まで → これから: 外す・抜ける・解散のあとで何が残るか分からない状態から、確かめる前に消えるものと残るものを数えられるようになります。画面はまだ増えません。

使う人の流れ: あとの画面ができたら、操作する人は件数を見てから決められます。これからの当選チケットがあるときは、公演と枚数と渡す相手を先に確かめられます。

気にすること: 確かめに出る件数と、実際に消える条件は同じにします。確かめを開いたあとに件数が変わっても、操作そのものは止めません。

<!-- /human -->

- 新しい画面: なし

### GM15: 外す・抜ける・解散の確かめAPI

- 目的: removal-previewとdisband-previewを作り、文脈ごとの件数を集める。
- 対象ファイル: `src/contexts/group/group-previews.ts`、`routes/api/groups/[groupId]/members/[userId]/removal-preview.ts`、`routes/api/groups/[groupId]/disband-preview.ts`、`routes/api/_group.ts`、`tests/contexts/group/group-management-api.test.ts`
- 変更内容:
  - `group-previews.ts`に`buildRemovalPreview`と`buildDisbandPreview`を作る。GM03〜GM06の`preview`を呼び、`lost`、`kept`、`activeTickets`を組み立てる。
  - 対象がオーナーの抜けるでは、ほかの`active`なメンバーを`joined_at`、`user_id`の順で`nextOwnerCandidates`に入れる。空なら抜けられないことが分かる形にする。
  - 解散では公演、品目、メンバーも`lost`へ入れる。
  - `GET /groups/{g}/members/{userId}/removal-preview`と`GET /groups/{g}/disband-preview`のrouteと操作を足す。本人かオーナーだけ、解散はオーナーだけに返す。
- 読む資料:
  - `docs/designs/group-management.md`の「確かめの画面の件数」
  - GM03〜GM06の公開関数
- 完了条件: GAPI-08、GAPI-17、GAPI-30が通る。件数を返すだけで書き込まない。withdrawal-previewを含むGAPI-31はGM16で確かめる。

<!-- /delegation-task -->

<!-- delegation-task:withdrawal-preview-snapshot-api -->

<!-- human -->

今まで → これから: 退会で何が消えるかが分かりにくく、抜けたあとに残った行った公演も消せない状態から、退会の内訳を確かめ、残った公演を自分で消せるようになります。画面はまだ増えません。

使う人の流れ: あとの画面ができたら、退会する人は消えるものと引き継ぐ先を見てから決められます。グループを抜けたあとも、行った公演は残せますが、要らなければ1件ずつ自分で消せます。

気にすること: 残った公演を消せるのは本人だけです。ほかの人の記録や、まだグループにある記録は、この口では消せません。

<!-- /human -->

- 新しい画面: なし

### GM16: 退会の確かめAPIと写しの参戦を消すAPI

- 目的: withdrawal-previewと`DELETE /me/attendances/{attendanceId}`を作る。
- 対象ファイル: `src/contexts/group/group-previews.ts`、`routes/api/me/index.ts`、`routes/api/me/attendances/[attendanceId].ts`、`routes/api/_group.ts`、`tests/contexts/group/group-management-api.test.ts`
- 変更内容:
  - `group-previews.ts`に`buildWithdrawalPreview`を作る。全グループを対象に文脈ごとの件数を集め、オーナーのグループごとに引き継ぐ相手の表示名か解散になるかを返す。
  - `GET /me/withdrawal-preview`を足す。本人だけが読める。
  - `DELETE /me/attendances/{attendanceId}`を`routes/api/me/attendances/[attendanceId].ts`へ足し、GM03の`deleteSnapshotAttendance`へつなぐ。成功は204、他人・写しでない・無いものは同じ404 `not_found`にする。
- 読む資料:
  - `docs/api.md`の自分の節
  - GM03の写しを消す処理
- 完了条件: GAPI-22、GAPI-28、GAPI-31が通る。消すときに記録と写しが一緒に消え、ほかの人の行は変わらない。

<!-- /delegation-task -->

<!-- delegation-task:web-group-foundation -->

<!-- human -->

今まで → これから: アプリを開くと先頭の仲間のグループだけが選ばれる状態から、最後に使ったグループや自分用グループを開ける土台ができます。新しい画面はまだ増えません。

使う人の流れ: アプリを開き直すと、前に使っていたグループが出ます。そのグループに入っていなければ、別の仲間のグループか自分用グループに進みます。ほかの人が同じ端末でログインしても、前の人の選択は使いません。

気にすること: 端末に覚えられないときは、決まった順で開くだけにします。覚えるのはグループのIDだけで、名前は保存しません。

<!-- /human -->

- 新しい画面: なし

### GM17: WebのAPIクライアントと最後に選んだグループ

- 目的: 新しいAPIを画面から呼べるようにし、起動時のグループ選択を作る。
- 対象ファイル: `apps/web/src/app/registration.ts`、`apps/web/src/app/group-storage.ts`、`apps/web/src/app/routes.tsx`、`apps/web/tests/app/group-foundation.test.tsx`
- 変更内容:
  - `registration.ts`に`renameGroup`、`removalPreview`、`removeMember`、`disbandPreview`、`disbandGroup`、`withdrawalPreview`、`withdraw`、`deleteSnapshotAttendance`の型と関数を足す。`Group`と`MyGroup`の型に必要な欄を足す。
  - `group-storage.ts`を作り、`yoin:last-group:<ユーザーID>`の読み書きを入れる。例外とJSONの不正は無視する。
  - `routes.tsx`の`Welcome`の遷移先を、覚えた`active`なグループ、一番前から入っている仲間のグループ、自分用グループの順にする。`Login`は既存どおり`returnTo`か`/`へ戻し、`/`で`Welcome`が選ぶ。
  - 新しい画面ファイルやrouteはこのタスクでは足さない。
- 読む資料:
  - `apps/web/src/app/registration.ts`、`routes.tsx`
  - `docs/designs/group-management.md`の「フロントエンド設計」
- 完了条件: GW-01〜GW-08が通る。APIクライアントは設計のURL、メソッド、本文で送る。

<!-- /delegation-task -->

<!-- delegation-task:group-switch-create-screen -->

<!-- human -->

今まで → これから: 使えるグループが1つに見える状態から、仲間のグループと自分用グループを選び分け、新しいグループを作れるようになります。

使う人の流れ: ホームのグループ名から切り替えの画面を開きます。入っているグループを選ぶとそのホームへ進みます。名前を入れて作ると、自分がオーナーになり、そのグループのホームが開きます。

気にすること: 作ったあと、人を招待する案内が分かることが大切です。自分用グループも仲間のグループと区別して見えます。

<!-- /human -->

- 新しい画面: グループの切り替えとグループを作るシート。デザイン合意: studio-design/screen-group-switch、group-management/screen-group-create

### GM18: グループの切り替えと作るシート

- 目的: S-04とグループを作るシートを作る。
- 対象ファイル: `apps/web/src/app/group-switch.tsx`、`apps/web/src/app/setup.tsx`、`apps/web/tests/app/group-switch.test.tsx`
- 変更内容:
  - `group-switch.tsx`を新しく作る。仲間のグループと自分用グループを分け、人数、選択中の印を出す。
  - グループを選んだら、そのIDを`group-storage.ts`へ覚えてホームへ進む。
  - 作るシートは名前を入れ、補足を「作ったあと、招待リンクでメンバーを招待できます。」にする。作れたら覚えてホームへ進む。
  - 実際のroute配線と`home.tsx`の入口はGM24で行うため、このタスクでは画面コンポーネントと単体試験を中心にする。
  - `setup.tsx`のはじめの登録でも、名前の上限を同じ50字にそろえる。
- 読む資料:
  - `docs/design-assets/screens/studio/s04-group-switch.jpg`
  - `docs/design-assets/screens/group-management/screen-group-create.jpg`
  - `docs/ui-guidelines.md`
  - `apps/web/tests/app/`の既存の画面試験
- 完了条件: GW-09〜GW-15が通る。見た目は見本に合う。routeが未配線でもコンポーネント単体で確かめる。routeが未配線でE2Eから開けないので、切り替えと作るシートを手で撮った画像をPRの説明の「画面の記録」に貼る。

<!-- /delegation-task -->

<!-- delegation-task:group-settings-rename-screen -->

<!-- human -->

今まで → これから: グループの名前やオーナーを見る場所が無い状態から、グループの設定を開き、オーナーが名前を変えられるようになります。

使う人の流れ: メンバーの画面からグループの設定へ進みます。名前とオーナーが見えます。オーナーは名前を変えるシートを開き、保存すると全員に新しい名前が出ます。オーナーでない人は読むだけです。

気にすること: 自分用グループでは、この設定を開けません。ほかの人が先に名前を変えていたら、新しい名前を読み直します。

<!-- /human -->

- 新しい画面: グループの設定と名前を変えるシート。デザイン合意: studio-design/screen-group-settings、group-management/screen-group-rename

### GM19: グループの設定と名前を変えるシート

- 目的: S-20の土台と名前を変える操作を作る。
- 対象ファイル: `apps/web/src/app/group-settings.tsx`、`apps/web/tests/app/group-settings.test.tsx`
- 変更内容:
  - `group-settings.tsx`を新しく作り、名前、オーナー、自分がオーナーかを出す。
  - オーナーだけが名前を変えるシートを開けるようにし、1〜50字で送る。同じ名前なら送らず閉じる。
  - 成功したらグループを読み直す。`forbidden`や`not_found`では汎用の失敗文言を出し、例外の`message`は出さない。
  - 抜ける・解散の確かめはGM20で足す。route配線はGM24で行う。
- 読む資料:
  - `docs/design-assets/screens/studio/s20-group-settings.jpg`
  - `docs/design-assets/screens/group-management/screen-group-rename.jpg`
  - `docs/ui-guidelines.md`
- 完了条件: GW-16〜GW-20が通る。自分用グループでは入口を出さない。routeが未配線でE2Eから開けないので、グループの設定と名前を変えるシートを手で撮った画像をPRの説明の「画面の記録」に貼る。

<!-- /delegation-task -->

<!-- delegation-task:leave-disband-screen -->

<!-- human -->

今まで → これから: グループから抜けたり解散したりする画面が無い状態から、何が消えて何が残るかを見てから決められるようになります。

使う人の流れ: グループの設定から抜けるか解散を選びます。件数を見て、これからの当選チケットがあれば先に確かめます。オーナーが抜けるときは次のオーナーを選びます。解散は今のグループ名を入力して確かめます。

気にすること: 最後の1人のオーナーは抜けられず、解散へ案内します。取り消せない操作なので、送信中は2回押せないようにします。

<!-- /human -->

- 新しい画面: 抜ける確かめと解散の確かめ。デザイン合意: group-management/screen-leave-confirm、group-management/screen-disband-confirm

### GM20: 抜ける確かめと解散の確かめ

- 目的: S-20に抜ける・解散の流れを足す。
- 対象ファイル: `apps/web/src/app/group-settings.tsx`、`apps/web/tests/app/group-settings-leave-disband.test.tsx`
- 変更内容:
  - `group-settings.tsx`にremoval-previewとdisband-previewの読み込み、件数、`activeTickets`の表示を足す。0件の行は出さない。
  - オーナーが抜けるときは`nextOwnerCandidates`を選べるようにし、先頭を初期選択にする。候補が無ければ解散を案内する。
  - 抜けるを受け付けたら最後に選んだグループを消し、開けるグループへ進む。`last_member`では解散を案内し、`not_found`では確かめを読み直す。
  - 解散は名前が一致するまで押せない。`stale_version`ではグループを読み直して新しい名前を出し、入力し直せるようにする。受け付けたら切り替えの場所へ進む。
  - 応答が届かなかったときは「もう一度送る」を出す。2重送信はできないようにする。
- 読む資料:
  - `docs/design-assets/screens/group-management/screen-leave-confirm-1.jpg`
  - `docs/design-assets/screens/group-management/screen-leave-confirm-2.jpg`
  - `docs/design-assets/screens/group-management/screen-disband-confirm-1.jpg`
  - `docs/design-assets/screens/group-management/screen-disband-confirm-2.jpg`
- 完了条件: GW-21〜GW-28が通る。見た目は見本に合う。親のグループの設定が未配線でE2Eから開けないので、抜ける確かめと解散の確かめを手で撮った画像をPRの説明の「画面の記録」に貼る。

<!-- /delegation-task -->

<!-- delegation-task:member-manage-screen -->

<!-- human -->

今まで → これから: メンバーの一覧では再ログイン用のリンクだけが見える状態から、オーナーはメンバーごとの管理を開き、リンクの発行とグループから外すを選べるようになります。

使う人の流れ: オーナーはメンバーの「管理」を開きます。ログインできなくなった人には再ログイン用のリンクを出せます。グループから外すときは、消えるものと残るものを見てから確かめます。外すと、その人はそのグループを開けなくなります。

気にすること: 外すと前の招待リンクは使えなくなります。再ログイン用リンクの仕組みは変えず、見出しだけを分かりやすくします。

<!-- /human -->

- 新しい画面: メンバーの管理と外す確かめ。デザイン合意: group-management/screen-member-manage、group-management/screen-remove-confirm

### GM21: メンバーの管理と外す確かめ

- 目的: S-21を見本どおりに直し、外す流れと再ログイン用リンクを「管理」へまとめる。
- 対象ファイル: `apps/web/src/app/members-and-invites.tsx`、`apps/web/src/app/member-manage-sheet.tsx`、`apps/web/src/app/recovery.tsx`、`apps/web/tests/app/member-manage.test.tsx`、`tests/e2e/first-slice/group-member-manage.spec.ts`
- 変更内容:
  - `members-and-invites.tsx`で、オーナーかつ自分以外のメンバーに「管理」を出す。自分用グループでは出さない。
  - `member-manage-sheet.tsx`を新しく作り、「再ログイン用のリンクを発行」と「グループから外す」を置く。リンク発行の動きは変えない。
  - 外す確かめにremoval-previewの件数と`activeTickets`を出し、招待リンクが使えなくなることを伝える。0件の行は出さない。
  - 外せたらメンバー一覧を読み直す。`forbidden`と`not_found`では一覧を読み直し、例外の`message`は出さない。
  - `recovery.tsx`の題を「もう一度ログインする」に替える。リンクの動きは変えない。
  - `tests/e2e/first-slice/group-member-manage.spec.ts`を足し、メンバーと招待の画面からメンバーの管理と外す確かめを開き、`captureMobilePrScreen`で撮る。支援関数は既存のものを使い、足りない分はspecファイルの中に閉じる。
- 読む資料:
  - `docs/design-assets/screens/group-management/screen-member-manage.jpg`
  - `docs/design-assets/screens/group-management/screen-remove-confirm.jpg`
  - `docs/design-assets/screens/studio/s21-members.jpg`
  - `apps/web/src/app/recovery.tsx`
- 完了条件: GW-29〜GW-34とGX-08が通る。文言は設計書どおり。メンバーと招待は既存の画面でE2Eから開けるので、`tests/e2e/first-slice/group-member-manage.spec.ts`でメンバーの管理と外す確かめを`captureMobilePrScreen`で撮り、画面の記録がPRに出る。

<!-- /delegation-task -->

<!-- delegation-task:withdrawal-screen -->

<!-- human -->

今まで → これから: ログアウトはできるが退会できない状態から、消えるものを確かめて退会できるようになります。

使う人の流れ: 自分の設定から退会へ進み、消えるものと残るもの、引き継ぐグループを見ます。「退会する」と入力して確かめると、受け付けた画面が出て、この端末からもログアウトします。あとで同じパスキーでは使えません。

気にすること: 取り消せない操作なので、入力が合うまで進めません。応答が届いたか分からないときは、成功と言い切らず確かめ方を案内します。

<!-- /human -->

- 新しい画面: 退会の確かめと受け付けた画面。デザイン合意: group-management/screen-withdraw-confirm

### GM22: 退会の確かめと受け付けた画面

- 目的: S-22に退会の流れを足す。
- 対象ファイル: `apps/web/src/app/login.tsx`、`apps/web/src/app/withdrawal.tsx`、`apps/web/tests/app/withdrawal.test.tsx`、`tests/e2e/first-slice/withdrawal.spec.ts`
- 変更内容:
  - `withdrawal.tsx`を新しく作り、withdrawal-previewの件数と`ownerGroups`を出す。0件の行は出さない。
  - 「退会する」と完全一致したときだけ確かめられる。送信中は2重送信できない。
  - 受け付けたら、画面が持つデータ、最後に選んだグループ、この端末の通知の購読を消し、「退会を受け付けました」を出す。
  - 応答が届かず、送り直しが401なら「退会できたか確かめられません」と出してログインへ進める。
  - `login.tsx`の`AccountSettings`に入口を足す。表示名は変えられないままにする。
  - `tests/e2e/first-slice/withdrawal.spec.ts`を足し、アカウントから退会の確かめと受け付けた画面を開き、`captureMobilePrScreen`で撮る。支援関数は既存のものを使い、足りない分はspecファイルの中に閉じる。
- 読む資料:
  - `docs/design-assets/screens/group-management/screen-withdraw-confirm-1.jpg`
  - `docs/design-assets/screens/group-management/screen-withdraw-confirm-2.jpg`
  - `docs/design-assets/screens/studio/s22-account.jpg`
  - `apps/web/src/app/push-client.ts`
- 完了条件: GW-35〜GW-39とGX-09が通る。この端末の購読の取り消しに失敗しても、退会の受け付け結果を優先する。アカウントは既存の画面でE2Eから開けるので、`tests/e2e/first-slice/withdrawal.spec.ts`で退会の確かめと受け付けた画面を`captureMobilePrScreen`で撮り、画面の記録がPRに出る。

<!-- /delegation-task -->

<!-- delegation-task:snapshot-delete-screen -->

<!-- human -->

今まで → これから: グループを抜けたあとに残った行った公演は消せない状態から、本人が1件ずつ消せるようになります。

使う人の流れ: 自分の参戦で写しの公演を開き、「この公演の記録を消す」を選びます。確かめると、その公演の記録だけが一覧と回数から外れます。同じ公演へ入り直して付けた新しい記録は残ります。

気にすること: 写しの記録は直せません。消す操作だけを足し、ほかの人の記録は見えません。

<!-- /human -->

- 新しい画面: 写しの参戦を消す確かめ。デザイン合意: group-management/screen-snapshot-delete

### GM23: 写しの参戦を消す画面

- 目的: S-18の写しの詳細に、消す操作と確かめを足す。
- 対象ファイル: `apps/web/src/app/attendance-list.tsx`、`apps/web/tests/app/snapshot-delete.test.tsx`、`tests/e2e/first-slice/snapshot-delete.spec.ts`
- 変更内容:
  - `attendance-list.tsx`の`SnapshotAttendanceDetail`に「この公演の記録を消す」を足す。確かめは「この公演の記録を消しますか」にする。
  - 成功したら自分の参戦一覧とアーティストごとの回数を読み直す。404なら既に無いものとして読み直し、ほかの失敗では汎用の文言を出す。
  - 写しでない参戦には操作を出さない。写しの編集はできないままにする。
  - `tests/e2e/first-slice/snapshot-delete.spec.ts`を足し、自分の参戦から写しを消す確かめを開き、`captureMobilePrScreen`で撮る。支援関数は既存のものを使い、足りない分はspecファイルの中に閉じる。
- 読む資料:
  - `docs/design-assets/screens/group-management/screen-snapshot-delete.jpg`
  - `docs/design-assets/screens/studio/s18-my-attendances.jpg`
  - `apps/web/src/app/attendance-list.tsx`
- 完了条件: GW-40〜GW-42とGX-10が通る。文言は設計書どおり。自分の参戦は既存の画面でE2Eから開けるので、`tests/e2e/first-slice/snapshot-delete.spec.ts`で写しを消す確かめを`captureMobilePrScreen`で撮り、画面の記録がPRに出る。

<!-- /delegation-task -->

<!-- delegation-task:group-navigation-wiring -->

<!-- human -->

今まで → これから: 新しい画面が部品としてそろっている状態から、実際の画面の移動としてつながります。開けなくなったグループにも、次に進める案内が出ます。

使う人の流れ: ホームから切り替えを開き、メンバーの画面から設定へ進めます。外されたり解散したりしたグループを開くと、「このグループは表示できません」と出て、自分用グループか切り替えへ進めます。理由やグループ名は出ません。

気にすること: 公演などの中身が無いだけのときは、グループが無い案内に誤って進まないようにします。開けない理由を応答から推測して出さないことが大切です。

<!-- /human -->

- 新しい画面: グループが開けないときの案内。デザイン合意: group-management/screen-group-unavailable

### GM24: 画面への経路と開けない案内

- 目的: GM18〜GM20の画面をrouteへつなぎ、グループが開けないときの案内を作る。
- 対象ファイル: `apps/web/src/app/routes.tsx`、`apps/web/src/app/group-unavailable.tsx`、`apps/web/src/app/home.tsx`、`apps/web/src/app/members-and-invites.tsx`、`apps/web/tests/app/group-navigation.test.tsx`、`tests/e2e/first-slice/group-management-routes.spec.ts`
- 変更内容:
  - `routes.tsx`に`/groups/:groupId/switch`と`/groups/:groupId/settings`を足し、GM18〜GM20の画面へつなぐ。
  - `home.tsx`のグループ名を切り替えへの入口にし、`members-and-invites.tsx`にグループの設定への入口を出す。自分用グループでは設定とメンバー管理の入口を出さない。
  - `group-unavailable.tsx`を作り、「このグループは表示できません。解散したか、メンバーから外れています」と、自分用グループを開くボタンと切り替えへ進むボタンを置く。グループ名と、解散か外されたかの区別は出さない。
  - グループ配下で`not_found`を受けたら一覧を読み直し、一覧に無いときだけ案内を出す。一覧にあるときは今の表示を保つ。共通の判定は小さなhookかrouteのラッパーに閉じ、各画面へ同じ実装を写さない。
  - `tests/e2e/first-slice/group-management-routes.spec.ts`を足し、このタスクで利用者が開けるようになった画面（切り替え、作るシート、グループの設定、名前を変えるシート、抜ける・解散の確かめ、開けない案内）を簡単な状態で直接開き、`captureMobilePrScreen`で撮る。2人の操作のE2EはGM25に任せる。
- 読む資料:
  - `docs/design-assets/screens/group-management/screen-group-unavailable.jpg`
  - `apps/web/src/app/routes.tsx`
  - `docs/designs/group-management.md`の「フロントエンド設計」
- 完了条件: GW-43〜GW-46とGX-11が通る。F-34のとおり、解散か外されたかは出さない。開けるようになった画面の記録がPRに出る。

<!-- /delegation-task -->

<!-- delegation-task:group-management-e2e -->

<!-- human -->

今まで → これから: 個々の画面と処理はできている状態から、実際に2人が使う流れで最後まで通ることを確かめます。使う人向けの新しい画面は増えません。

使う人の流れ: 1人目が2人目を外し、2人目には開けない案内が出ます。行った公演は2人目の記録に残り、要らなければ消せます。抜ける、解散、退会も、確かめの入力から受け付けまで同じように通ります。

気にすること: 2人の画面で見える結果がずれないことが大切です。確かめの画面と開けない案内は、見た目の記録にも残します。

<!-- /human -->

- 新しい画面: なし（既存の画面をE2Eで確かめる）

### GM25: 2人のE2Eと画面の記録

- 目的: 外す、抜ける、解散、退会、写しを消す流れをPlaywrightのcontext 2つで通す。
- 対象ファイル: `tests/e2e/first-slice/group-management.spec.ts`、`tests/support/first-slice/`
- 変更内容:
  - `tests/e2e/first-slice/group-management.spec.ts`を作る。必要な支援関数だけを`tests/support/first-slice/`に足す。
  - しろとゆうの2人で、外す、抜ける、解散、退会を通す。退会は入力と受け付け画面まで行う。
  - 行った公演が写しで残り、消せること、開けない案内が出ること、最後に選んだグループが開くことを確かめる。
  - 画面ごとの記録はGM21〜GM24で出ている。このタスクは2人の流れを通すことに集中し、流れの中で通る確かめの画面と開けない案内を`capturePrScreen`で撮る。
- 読む資料:
  - `tests/e2e/first-slice/`の既存の2人の流れ
  - `tests/support/pr-media.ts`
  - `docs/tests/group-management.md`のGX-02〜GX-07
- 完了条件: GX-02〜GX-07が通る。AC-07の範囲を満たし、流れの中で撮った画面の記録がPRに出る。

<!-- /delegation-task -->
