# 実装計画: チケットの残り（スマチケの分配と端末を外す）

- 前提となる設計書: [docs/designs/ticket-rest.md](../designs/ticket-rest.md)
- レベル: L2
- 実装ルート: Devin委譲。TR01〜TR03を別Issueに分け、TR01のあとにTR02とTR03を始める
- 判断理由: 設計書はPR #504のマージで承認済み。分配を1つのPRにすると400行の目安を大きく超える見込みなので、Issueの許可どおり表とAPI、画面の2段に分ける。端末を外すは文脈が分かれるが、既存のAPI集約地点`routes/api/_group.ts`をTR01も触るため、TR01のあとに始める
- 関連: [試験計画](../tests/ticket-rest.md)、[論点の記録](../discussions/ticket-rest.md)、[API設計](../api.md)、[データモデル](../data-model.md)

## 前提

- 要件定義書は作らない。設計書と論点の記録を正とする。
- 分配のシート、公演の画面の印、端末を外す確かめは、決定の台帳にある`ticket-rest/screen-distribution-sheet`、`ticket-rest/screen-concert-my-ticket`、`ticket-rest/screen-push-remove-confirm`の合意に従う。
- 見本は`docs/design-assets/screens/ticket-rest/screen-distribution-sheet.jpg`、`screen-concert-my-ticket.jpg`、`screen-push-remove-confirm.jpg`。
  既存画面の比較には`docs/design-assets/screens/studio/s07-concert.jpg`、`s13-ticket-application-paid.jpg`、`s23-push.jpg`を使う。
- `docs/api.md`と`docs/data-model.md`には2026-12-23の内容がすでに入っている。この計画の実装では両方を変えない。
- 1つのPRの新しいコードは400行を目安にする。新しく書く行は、試験と文書を除いて数える。分配の表とAPIだけで300行前後、画面だけで250行前後と見込み、1つにすると目安を大きく超えるため分ける。グッズのシートを共通部品へ抽出するリファクタリングはしない。
- 画面を変える実装PRでは、変えた画面で`capturePrScreen`を呼ぶ。TR02は分配のシートと公演の画面、TR03は通知先の画面と確かめのダイアログを撮る。
- 渡し先への通知、退会・外す・抜けるときの分配の後始末は、この計画の対象外である。

## 設計書との食い違い（未決事項）

次の8点をPRの説明にも書く。1〜5と7〜8は設計書やデータモデルとの食い違い、6は設計書に書かれていない読み分けである。

1. 設計書は分配と端末を外すを並行の2タスクとしている。この計画はIssueの許可どおり分配を2段に分ける。
   それでも現行のAPIは`routes/api/_group.ts`の`Operation`と`switch`に操作を足す形なので、TR01とTR03がこのファイルを触る。`apps/web/src/app/registration.ts`とその試験`apps/web/tests/app/registration.test.ts`もTR01とTR03が触る。
   そのため「触るファイルが重ならない」という受け入れ条件は現行の構成では成立しない。この計画はTR03をTR01のあとに始める。TR02とTR03はファイルが重ならないので並行にできる。
2. 設計書は公演の画面の印を`apps/web/src/app/concert-ticket.tsx`としている。
   申込区画の行は現行コードでは`apps/web/src/app/concert-detail.tsx`の`TicketApplicationRow`にある。実装は実在する`concert-detail.tsx`を触る。`concert-ticket.tsx`は公演の券の部品なので触らない。
3. 設計書のAPIは`updatedAt`が違えば409 `stale_version`とし、試験方針は「同じ本文を2回送っても同じ」としている。
   「同じ」を応答まで含むと読むと衝突する。試験計画ではDBの状態が同じと読み、まったく同じ本文の再送は409で状態が変わらないことをfast-checkで確かめる。
   分配の`items`が同じで`updatedAt`だけ最新にした保存も冪等であることを確かめる。この読み分けを変えるなら、実装ではなく設計の判断が要る。
4. 設計書の「エラー処理」は当選前・落選・コンビニ発券を400 `invalid_input`としているが、`docs/api.md`のエラーの形と分配を保存するAPIは422 `invalid_input`である。実装と試験はAPIの一覧に合わせて422にする。
5. 設計書はグッズの品目のシートの部品を使うとしている。
   現行の`MerchItemSheet`は`merch-list.tsx`の中の品目専用の関数で、そのまま使える部品ではない。共通部品へ分ける移動だけの変更を画面の実装に混ぜると、計画の400行の目安と分け方の決まりに反する。
   この計画では同じ開閉・焦点・見た目の決まりを分配のシートへ写す。共通部品化が要るなら別タスクにする。
6. 設計書は`items`に枚数分の`seq`をすべて入れるべきかを明示していない。`seq`は1から枚数までで重ねないことだけが書かれている。この計画は全体置き換えなので、`items`に入っていない`seq`は空と読む。画面は枚数分の`seq`をすべて送る。
7. 設計書は「空の枚は行を持たない」としているが、列ごとの制約だけでは`user_id`・`guest_name`・`distributed_at`がすべてnullの行を入れられる。この計画は、行が渡し先か「渡した」のどちらかを持つという本文どおり、3列のどれかはnullでないCHECKを入れる。
8. `docs/data-model.md`の外部キーの一覧は、`distributions → ticket_applications`のCASCADEだけを書く。
   `distributions.user_id → users`をRESTRICTの一覧に入れていない。設計書のDB設計と、文脈をまたぐIDにはRESTRICTを張るという同じ文書の決まりに従い、実装は`groups_users.id`へのRESTRICTにする。

## タスクの分け方

作業の文脈は「分配」と「端末を外す」の2つである。分配は400行の目安を超える見込みなので、Issueの許可どおりTR01（表とAPI）とTR02（画面）の2段に分ける。

| ID | キー | タスク | effort | 依存 | 主に触るファイル |
| --- | --- | --- | --- | --- | --- |
| TR01 | `ticket-distribution-api` | スマチケの分配の表とAPI | high | なし | `db/migrations/`、`db/schema.ts`、`src/contexts/ticket/`、`routes/api/_group.ts`、`routes/api/groups/[groupId]/ticket-applications/[applicationId]/distributions.ts`、`apps/web/src/app/registration.ts`、`tests/contexts/ticket/`、`apps/web/tests/app/registration.test.ts` |
| TR02 | `ticket-distribution-screens` | スマチケの分配の画面 | high | TR01 | `apps/web/src/app/ticket.tsx`、`apps/web/src/app/concert-detail.tsx`、`apps/web/tests/app/ticket-distribution.test.tsx`、`apps/web/tests/app/concert-detail.test.tsx`、`tests/e2e/first-slice/ticket-distribution.spec.ts`、`tests/support/first-slice/flows.ts` |
| TR03 | `push-subscription-remove` | 通知を受け取る端末を外す | medium | TR01 | `src/contexts/notification/infrastructure/push-subscriptions.ts`、`routes/api/_group.ts`、`routes/api/me/push-subscriptions/[subscriptionId].ts`、`apps/web/src/app/registration.ts`、`apps/web/src/app/push.tsx`、`apps/web/src/app/push-client.ts`、`tests/contexts/notification/`、`apps/web/tests/app/registration.test.ts`、`apps/web/tests/app/push.test.tsx`、`apps/web/tests/app/push-client.test.ts`、`tests/e2e/first-slice/push-remove.spec.ts` |

`routes/api/_group.ts`、`apps/web/src/app/registration.ts`、`apps/web/tests/app/registration.test.ts`はTR01とTR03に出る。
TR03はTR01のマージ後に`main`から切る。TR02とTR03のファイルは重ならない。
effortは、TR01がmigration・原子性・版の競合を持つためhigh、TR02が2画面と2人E2Eを持つためhighとした。TR03はAPIは小さいが画面とブラウザの購読を持つためmediumとした。

## 変更対象ファイル

| path | なぜ変えるか |
| --- | --- |
| `src/contexts/ticket/infrastructure/schema.ts` | `ticket_distributions`のDrizzle定義を足す |
| `src/contexts/ticket/index.ts` | 新しい表と型、分配を保存する公開関数を出す |
| `src/contexts/ticket/ticket-applications.ts` | 分配の保存、詳細と一覧への分配の付加、申込を直すときの削除を実装する |
| `db/schema.ts` | migration生成の対象に新しい表を入れる |
| `db/migrations/` | `ticket_distributions`を作るSQLを足す |
| `routes/api/_group.ts` | 分配を保存する操作と、通知先を外す操作をAPIへ配線する。応答の日時と`removedDistributions`を整える |
| `apps/web/src/app/registration.ts` | 分配の型とAPIクライアント、通知先を外すAPIクライアントを足す |
| `apps/web/src/app/ticket.tsx` | 申込の画面（S-13）に分配の行とシートを足し、申込を直す前の確認を足す |
| `apps/web/src/app/concert-detail.tsx` | 公演の画面（S-07）の申込区画に「あなたに1枚」の印を足す |
| `src/contexts/notification/infrastructure/push-subscriptions.ts` | 本人の通知先だけを消す公開関数を足す |
| `apps/web/src/app/push.tsx` | 通知先の画面（S-23）に「外す」と確かめのダイアログを足す |
| `apps/web/src/app/push-client.ts` | この端末のブラウザの購読を取り消す`unsubscribeCurrentPushDevice`を足す |
| `tests/contexts/ticket/`、`tests/contexts/notification/` | 文脈とHTTP結合の試験を足す |
| `apps/web/tests/app/` | 画面とAPIクライアントの試験を足す |
| `tests/e2e/first-slice/` | 2人のE2Eを足す |
| `tests/support/first-slice/flows.ts` | 既存の申込作成helperでスマチケを選べるようにする |

## 新規作成ファイル

| path | 役割 |
| --- | --- |
| `db/migrations/<14桁の時刻>_<生成された語句>.sql` | `ticket_distributions`を作る |
| `routes/api/groups/[groupId]/ticket-applications/[applicationId]/distributions.ts` | 分配を保存するPUTの受け口 |
| `routes/api/me/push-subscriptions/[subscriptionId].ts` | 通知先を外すDELETEの受け口 |
| `tests/contexts/ticket/ticket-distributions.test.ts` | 分配のHTTP結合試験 |
| `tests/contexts/ticket/ticket-distribution-property.test.ts` | 分配の性質試験 |
| `tests/contexts/notification/push-subscription-remove.test.ts` | 通知先を外すHTTP結合試験 |
| `apps/web/tests/app/ticket-distribution.test.tsx` | 申込の画面（S-13）のシートの画面試験 |
| `tests/e2e/first-slice/ticket-distribution.spec.ts` | 分配の2人E2E |
| `tests/e2e/first-slice/push-remove.spec.ts` | 端末を外すE2E |

## ファイルごとの変更内容

### `src/contexts/ticket/infrastructure/schema.ts`と`db/schema.ts`

- 変更内容:
  - `ticket_distributions`を`ticketTicketDistributions`として定義する。申込への外部キーはCASCADE、ユーザーへの外部キーはRESTRICTにする。`db/schema.ts`からexportする。
  - 主キーは`ticket_application_id`と`seq`。`distributed_at`はミリ秒のintegerでnullを許す。
  - `seq BETWEEN 1 AND 99`、`user_id`と`guest_name`が両方入る行を禁じるCHECK、空白を除いた`guest_name`が1〜50字のCHECKを入れる。`user_id`・`guest_name`・`distributed_at`のどれかはnullでないことも確かめる。
- 完了条件: 生成したSQLで、申込を消すと分配が消え、ユーザーは分配先に残っていると消せない。`user_id`と`guest_name`が両方nullで`distributed_at`だけ入る行を入れられる。

### `src/contexts/ticket/ticket-applications.ts`と`src/contexts/ticket/index.ts`

- 変更内容:
  - `saveTicketDistributions`を`ticketApplicationService`に足す。公開関数はほかの書き込みと同じく`unknown`を受ける。
  - 確かめたあとの入力型は`{ updatedAt: string, items: [{ seq, userId, guestName, distributed }] }`とする。`userId`と`guestName`はstringかnull、`distributed`はbooleanである。
  - 応答型は`distributions: [{ seq, userId, displayName, guestName, distributedAt }]`とする。`userId`・`displayName`・`guestName`はstringかnull、`distributedAt`はミリ秒の数かnullである。
  - 保存の前に今の分配を読み、`distributedAt`の引き継ぎに使う。版が先に進んだときは先頭の確かめの文が断るので、この読み取りは古いまま書かれない。
  - 保存の`batch()`の先頭では、本人の所属・申込者・版・スマチケ・状態と、指定したメンバーが全員そのグループのactiveなメンバーであることを1つのSELECTで確かめる。申込の`updated_at`は`max(今の時刻, 前の値 + 1)`で進める。
  - `listApplications`に`myDistributionCount`、`readApplication`に`distributions`を足す。`myDistributionCount`は申込一覧のSELECTに`LEFT JOIN`して数え、申込ごとに問い合わせを増やさない。`distributed`の有無では絞らず、本人へ割り当てた行をすべて数える。
  - `updateApplication`が枚数を減らしたときははみ出た分配を、受取方法をコンビニ発券に変えたときは全分配を同じ`batch()`で消す。消した数は、同じ`batch()`の削除の前に置いた`SELECT count(*)`の結果で返し、返す申込に`removedDistributions`として足す。
- 確かめの文が失敗したときは、何も書かずに申込とメンバーを読み直し、申込者でない・版が違う・状態や受取方法が合わない・メンバーが無いのどれで断ったかを設計の応答へ写す。
- 完了条件:
  - 入力の`seq`は1〜枚数で重ならない。`userId`と`guestName`は両方入らない。`guestName`は前後の空白を除いて1〜50字。
  - `userId`と`guestName`が両方nullで`distributed`がfalseの枚は行を作らない。`items`に入っていない`seq`は空として扱う。
  - `distributed`がtrueなら、渡し先が空でも時刻だけの行を作る。保存前の同じ`seq`に時刻があればそれを保ち、無ければ今の時刻を入れる。

### `db/migrations/`

- 変更内容:
  - `void db generate`で`ticket_distributions`だけを足すmigrationを作る。生成したSQLを読み、手でSQLを足さない。
  - 生成時は`docs/agents/command-scope.md`のとおり、クローン内の`TMPDIR`、`CF_SEND_TELEMETRY=false`、`WRANGLER_SEND_METRICS=false`、`CLOUDFLARE_CF_FETCH_ENABLED=false`を付ける。
- 完了条件: 空の手元D1では全migrationを順に流せ、直前まで適用した手元D1では新しいmigrationを流せる。二重適用は失敗する。`tests/contexts/ticket/migration.test.ts`では、新しい表を足すmigrationを空のDBと差分適用の両方で対象にできるように直し、表の一覧が新しい表を含み、業務表の数の確認を33から34へ直す。

### `routes/api/groups/[groupId]/ticket-applications/[applicationId]/distributions.ts`と`routes/api/_group.ts`（TR01）

- 変更内容:
  - `PUT /groups/{groupId}/ticket-applications/{applicationId}/distributions`を足す。routeは`groupHandler("saveTicketDistributions", "groupId", "applicationId")`を`PUT`に出す。
  - `Operation`と`switch`へ`saveTicketDistributions`を足し、保存の成功では200で申込を返す。`ticketApplicationResponse`が`distributions`、`myDistributionCount`、`removedDistributions`を返せるようにする。
  - `distributedAt`はほかの日時と同じ日本時間の文字列にする。
- 完了条件: 本番と同じ`groupRequest`を通る。申込者でない人は403、当選前・落選・コンビニ発券は422 `invalid_input`、版が違うときは409 `stale_version`、選んだメンバーが無いときは404 `not_found`を返す。どの拒否でもDBが変わらない。

### `apps/web/src/app/registration.ts`

- 変更内容:
  - TR01で画面側の`TicketDistribution`と`TicketDistributionInput`の型を足す。`distributedAt`は日本時間の文字列かnullにする。
  - `TicketApplication`に省略可の`distributions`と`myDistributionCount`を足し、PATCHの応答に`removedDistributions`を足し、`saveTicketDistributions`のクライアント関数を足す。
  - TR03で`removePushSubscription`のクライアント関数を足す。
- 完了条件: APIクライアントが設計のURL、メソッド、本文で送る。DELETEは空の本文を送らない。

### `apps/web/src/app/ticket.tsx`

- 変更内容:
  - スマチケで状態が当選（入金期限切れを含む）・入金済み・受取済みの申込に「スマチケの分配　分配先を記録」の行を出す。行の補足には枚数と、決まっている渡し先の表示名か`guestName`を並べる。
  - 申込者は編集できるシート、ほかのメンバーは読むだけのシートを開く。申込者の編集シートを開いたときにメンバー一覧を読み、枚数の分だけ行を作る。読むだけのシートは、申込の応答にある`displayName`と`guestName`を使う。
  - 行を押すと渡し先を選ぶ欄が開き、メンバー一覧（自分は「自分」）とyoinを使っていない人の名前を入れられる。メンバーの選び方はグッズの購入担当の選び方に合わせ、シートの開閉と焦点の戻し方も品目のシートと同じにする。
  - 行の右に「渡した」の印を置き、押すと付け外しできるようにする。空に戻す操作も行に置く。「渡した」は渡し先が空でも付けられる。保存は1回のPUTで送る。
  - 申込を直す画面では、枚数を減らす、またはコンビニ発券へ変える変更に消える分配があれば、件数を示して確かめる。件数は保存の前に`initial.distributions`から数え、枚数を減らすときは`seq`が新しい枚数を超える行、コンビニ発券へ変えるときは全行にする。
- 完了条件:
  - シートの見た目は`screen-distribution-sheet.jpg`に合う。保存に成功すると申込を読み直し、`updatedAt`を新しい版へ進める。
  - `stale_version`では「申込が変わっていました」と出して読み直し、シートを開き直す。`invalid_input`の`path`が`status`か`pickupMethod`なら申込を読み直し、入力の値に起因する422ではシートを開いたまま直せるようにする。
  - `not_found`では「選んだメンバーが見つかりません」と出し、メンバー一覧を読み直す。例外の`message`を画面に出さない。

### `apps/web/src/app/concert-detail.tsx`

- 変更内容: `TicketApplicationRow`で`myDistributionCount`が1以上のとき、申込者と枚数の下に「あなたに1枚」（2枚以上はその数）を出す。0または未指定なら出さない。
- 完了条件: 見た目は`screen-concert-my-ticket.jpg`に合う。印の無い行の高さを変えない。

### `src/contexts/notification/infrastructure/push-subscriptions.ts`

- 変更内容:
  - `removePushSubscription`を足す。`access.requireUser`で本人を確かめ、`id`と`user_id`が一致する行だけを消す。
  - ほかの人の行、存在しない行、UUIDの形でないIDでも204になるよう、存在の有無でエラーを分けない。
  - 削除は`db.batch()`にする。先頭の確かめの文で本人の`groups_users`が`active`なことを見てから、`DELETE ... WHERE id = ? AND user_id = ?`を行う。
  - `reminder_deliveries`は外部キーのCASCADEに任せる。確かめの文が失敗したら、通知先を登録する処理と同じように`account_closing`へ読み替える。
- 完了条件: 本人の行だけ消える。他人の行は残る。同じDELETEを2回送っても204で結果が同じ。

### `routes/api/me/push-subscriptions/[subscriptionId].ts`と`routes/api/_group.ts`（TR03）

- 変更内容:
  - `DELETE /me/push-subscriptions/{subscriptionId}`を足す。routeは`groupHandler("removePushSubscription", null, "subscriptionId")`を`DELETE`に出す。
  - `Operation`と`switch`へ`removePushSubscription`を足し、成功時は`empty(204)`を返す。本文は既存の`emptyBody`で確かめ、空か`{}`以外は422 `invalid_input`にする。
- 完了条件: 本人、他人、存在しないIDのどれでも204になる。認証が無い人と未登録の人は既存の`/me`の決まりどおり401か403になる。

### `apps/web/src/app/push.tsx`と`apps/web/src/app/push-client.ts`

- 変更内容:
  - 行ごとに「外す」を置き、確かめのダイアログを出す。題名は端末の名前を使った「<端末の名前>を外しますか」の形にする。2台以上では「外した端末には、リマインドが届かなくなります。」、最後の1台では合意した3文を出す。
  - APIが成功したあと、その行がこの端末なら`unsubscribeCurrentPushDevice`でブラウザの購読を取り消す。`unsubscribeCurrentPushDevice`は購読が無ければ何もせず、`unsubscribe()`のfalseと例外を飲み込んで終わる。取り消しに失敗しても画面はAPIの結果どおり外れたことにする。
  - 外したあと0台なら既存の空の状態を出し、ホームへ戻ったときの帯も既存の仕組みで出ることを確かめる。
- 完了条件: 確かめの見た目は`screen-push-remove-confirm.jpg`に合う。「やめる」ではAPIを呼ばない。他人の端末を外す操作でもこの端末の購読は取り消さない。


## 実装手順

1. TR01のDBと文脈 … `schema.ts`、`db/schema.ts`、`ticket-applications.ts` / 表、分配の保存、読み取り、申込を直すときの削除とTM-01〜TM-04、TD-01〜TD-37、TP-01〜TP-04の試験を書く / 型チェックが通る。
2. TR01のAPI配線とWebクライアント … `routes/api/_group.ts`、新しいroute、`registration.ts` / PUTと応答の配線、分配のAPIクライアント / TD-01〜TD-37を`groupRequest`経由で通り、TC-01が通る。
3. TR02の申込の画面（S-13） … `ticket.tsx` / 行、シート、編集前の確かめ / TW-01〜TW-14、TW-18が通る。
4. TR02の公演の画面（S-07） … `concert-detail.tsx` / 「あなたに1枚」の印 / TW-15〜TW-17が通る。
5. TR02のE2E … `tests/e2e/first-slice/ticket-distribution.spec.ts`、`tests/support/first-slice/flows.ts` / スマチケを作れるようにし、2人で分配して画面の記録を撮る / TX-01が通る。
6. TR03の文脈とAPI … `push-subscriptions.ts`、新しいroute、`routes/api/_group.ts` / DELETEと冪等な204 / NP-01〜NP-09が通る。
7. TR03の画面 … `registration.ts`、`push.tsx`、`push-client.ts` / 通知先を外すクライアント、外す操作、確かめ、ブラウザの購読の取り消し / TC-02、PW-01〜PW-10が通る。
8. TR03のE2E … `tests/e2e/first-slice/push-remove.spec.ts` / 端末を外し、画面の記録を撮る / TX-02が通る。

## 依存関係

- TR01は設計書だけに依存する。
- TR02はTR01に依存する。分配のAPIと`distributions`の応答が先に要る。
- TR03はTR01に依存する。依存するのは機能の意味ではなく、`routes/api/_group.ts`、`apps/web/src/app/registration.ts`、`apps/web/tests/app/registration.test.ts`の編集の衝突を避けるためである。TR02とTR03はTR01のあとなら並行にできる。
- migrationを足すTR01は、ほかのmigrationを足すPRと同時に進めない。後から始めるタスクは最新の`main`から切る。

## テスト計画

詳しい観点は[docs/tests/ticket-rest.md](../tests/ticket-rest.md)に書く。配置は次のとおり。
ルートの`vitest.config.ts`は`**/tests/**/*.{test,spec}.{js,ts,jsx,tsx,mjs,mts,cjs,cts}`を拾うので、これらの名前は実行対象に入る。`tests/e2e/`はVitestから除外され、Playwrightで動かす。

| 試験ファイル | 観点 |
| --- | --- |
| `tests/contexts/ticket/migration.test.ts` | TM-01〜TM-04 |
| `tests/contexts/ticket/ticket-distributions.test.ts` | TD-01〜TD-37 |
| `tests/contexts/ticket/ticket-distribution-property.test.ts` | TP-01〜TP-04 |
| `tests/contexts/notification/push-subscription-remove.test.ts` | NP-01〜NP-08 |
| `tests/contexts/notification/sender.test.ts` | NP-09 |
| `apps/web/tests/app/registration.test.ts` | TC-01、TC-02 |
| `apps/web/tests/app/ticket-distribution.test.tsx` | TW-01〜TW-14、TW-18 |
| `apps/web/tests/app/concert-detail.test.tsx` | TW-15〜TW-17 |
| `apps/web/tests/app/push.test.tsx` | PW-01〜PW-08 |
| `apps/web/tests/app/push-client.test.ts` | PW-09、PW-10 |
| `tests/e2e/first-slice/ticket-distribution.spec.ts` | TX-01 |
| `tests/e2e/first-slice/push-remove.spec.ts` | TX-02 |

データの形を変える作業ではないが、表を足すので、空のDBと既存のmigrationを適用したDBの両方で新しいmigrationを試す。fast-checkの性質はTP-01〜TP-04に分ける。

## リスク

| リスク | 検出タイミング | 回避策 |
| --- | --- | --- |
| TR01またはTR02が400行の目安を超える | 各PRの差分 | 共通部品の抽出や既存画面の整理をしない。それでも超える見込みが分かったら実装の前に止まり、呼び出し側へ相談する |
| 分配の保存と申込の更新が重なり、古い版で消す | HTTP結合試験 | `batch()`の先頭で版と状態を確かめ、遅いほうを`stale_version`にする |
| `seq`が枚数を超える行が残る | fast-check | 枚数の変更と分配の削除を同じ`batch()`に入れる |
| 送信中の端末を外したとき、送信処理が行の削除と重なる | senderの結合試験 | 送信処理には手を入れない。その回は届くことがある設計を確かめ、次の回から対象外にする |
| ブラウザの購読の取り消しだけ失敗する | 画面試験 | APIの結果を優先し、画面は外れたことにする。次の登録で新しい購読を作る |

## ロールバック方法

- TR01は、分配を保存するAPIと申込への分配の付加を外した版へ戻す。`ticket_distributions`は残し、表を消すmigrationはこの回では作らない。利用データが入ったあとに戻すときは、残った行がユーザーの削除を止めるので、行の扱いを人に確認する。
- TR02は、分配の行・シート・印を出さない版へ戻す。APIが残っても、既存の画面は使わない。
- TR03は、「外す」の行とAPIの配線を外した版へ戻す。消えた通知先は元に戻せないが、利用者は「この端末を登録する」で登録し直せる。

## ドキュメント更新対象

- `docs/api.md`: 対象外。2026-12-23の分配と通知先を外す内容がすでに入っている。実装で食い違いを見つけたら、この計画の実装PRでは変えずに報告する。
- `docs/data-model.md`: 対象外。`ticket.distributions`と`notification.push_subscriptions`の定義がすでにある。TR01の実装では、実装した表と外部キーがこの文書と一致するかを確認する。
- ADR: 対象外。新しい技術判断はない。
- `docs/designs/ticket-rest.md`、`docs/discussions/ticket-rest.md`: 対象外。設計の判断は変えない。

## 実装ステップ

<!-- delegation-task:ticket-distribution-api -->

### TR01: スマチケの分配の表とAPI

- 目的: 当選したスマチケの渡し先を、全体置き換えのAPIで安全に保存できるようにする。
- 変更内容:
  - `ticket_distributions`のmigrationとDrizzle定義を足す。`user_id`・`guest_name`・`distributed_at`のどれかはnullでないCHECKを入れる。
  - 分配を保存する`PUT`を、確かめの文、`stale_version`、全体置き換えで実装する。`items`に入っていない`seq`は空として扱う。
  - 申込を見る応答に`distributions`、申込一覧に`myDistributionCount`を足す。
  - 申込を直すとき、枚数を減らしたらはみ出た分配を、コンビニ発券に変えたらすべての分配を同じ`batch()`で消し、`removedDistributions`を返す。
  - `apps/web/src/app/registration.ts`に分配の型とAPIクライアントを足す。画面はこのタスクでは作らない。
- 読む資料:
  - `docs/designs/ticket-rest.md`
  - `docs/discussions/ticket-rest.md`
  - `docs/api.md`のチケットの節
  - `docs/data-model.md`の`ticket.distributions`と「書き込みの順番」
  - `docs/agents/command-scope.md`
  - `docs/tests/ticket-rest.md`のTM-01〜TM-04、TD-01〜TD-37、TP-01〜TP-04、TC-01
- 完了条件:
  - 設計書の「書き込みの順番」どおり、確かめの文、削除、挿入、申込の版を`max(今の時刻, 前の値 + 1)`で進める文が1つの`batch()`に入る。
  - 申込者でない、当選前、落選、コンビニ発券、`seq`が枚数を超える、重複した`seq`、抜けたメンバー、名前51字、`stale_version`を断り、DBを変えない。
  - 枚数3から2への変更で3枚目だけ消え、コンビニ発券への変更で全分配が消える。同じ版で重なった書き込みは片方だけが通り、遅いほうは`stale_version`になる。
  - fast-checkの性質TP-01〜TP-04が通る。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: なし
- テスト: TM-01〜TM-04、TD-01〜TD-37、TP-01〜TP-04、TC-01
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:ticket-distribution-screens -->

### TR02: スマチケの分配の画面

- 目的: 申込者が渡し先を記録し、渡される人が公演の画面で分かるようにする。
- 変更内容:
  - 申込の画面（S-13）に分配の行とシートを作る。申込者の編集シートを開いたときにメンバー一覧を読む。
  - 申込を直す画面で、消える分配がある変更に件数を示す確かめを足す。
  - 公演の画面（S-07）の申込区画に「あなたに1枚」の印を出す。申込区画は現行コードの`concert-detail.tsx`に実装する。
  - 分配の2人E2Eを`tests/e2e/first-slice/ticket-distribution.spec.ts`に書く。既存の申込作成helper（`tests/support/first-slice/flows.ts`）でスマチケを選べるようにする。
    `captureMobilePrScreen`（内部で`capturePrScreen`を呼ぶ）を少なくとも`ticket-distribution-sheet`と`concert-my-ticket`で呼ぶ。
- 読む資料:
  - `docs/designs/ticket-rest.md`
  - `docs/discussions/ticket-rest.md`
  - `docs/api.md`の申込一覧・申込を見る・申込を直す・分配を保存するの節
  - `docs/design-assets/screens/ticket-rest/screen-distribution-sheet.jpg`
  - `docs/design-assets/screens/ticket-rest/screen-concert-my-ticket.jpg`
  - `docs/design-assets/screens/studio/s07-concert.jpg`
  - `docs/design-assets/screens/studio/s13-ticket-application-paid.jpg`
  - `docs/tests/ticket-rest.md`のTW-01〜TW-18、TX-01
- 完了条件:
  - シートの見た目が`screen-distribution-sheet.jpg`に合い、公演の画面の印が`screen-concert-my-ticket.jpg`に合う。
  - 申込者は編集でき、ほかのメンバーは読むだけ。保存は1回のPUTで送る。
  - `stale_version`では「申込が変わっていました」と出して読み直し、シートを開き直す。
    `invalid_input`の`path`が`status`か`pickupMethod`なら申込を読み直し、入力の値に起因する422ではシートを開いたまま直せるようにする。`not_found`では「選んだメンバーが見つかりません」と出し、メンバー一覧を読み直す。例外の`message`を画面に出さない。
  - TX-01でAがBに1枚を渡し、Bの公演の画面に「あなたに1枚」が出る。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: TR01
- テスト: TW-01〜TW-18、TX-01
- 新しい画面: 分配のシート（S-13）と公演の画面の印（S-07）。デザイン合意: ticket-rest/screen-distribution-sheet、ticket-rest/screen-concert-my-ticket
<!-- /delegation-task -->

<!-- delegation-task:push-subscription-remove -->

### TR03: 通知を受け取る端末を外す

- 目的: 手放した端末にリマインドを送らないように、通知先を1台ずつ外せるようにする。
- 変更内容:
  - `DELETE /me/push-subscriptions/{subscriptionId}`を足す。本人の行だけを消し、他人のIDと存在しないIDも204にする。本文は空か`{}`だけを受ける。
  - `apps/web/src/app/registration.ts`に通知先を外すAPIクライアントを足す。
  - 通知先の画面（S-23）に行ごとの「外す」と確かめのダイアログを足す。最後の1台では合意した警告を出す。
  - この端末の行を外したときは、APIのあとにブラウザの購読を`unsubscribe()`で取り消す。失敗しても画面はAPIの結果どおりにする。
  - 端末を外すE2Eを`tests/e2e/first-slice/push-remove.spec.ts`に書く。`captureMobilePrScreen`（内部で`capturePrScreen`を呼ぶ）を少なくとも`push-remove-confirm`と`push-devices-after-remove`で呼ぶ。
- 読む資料:
  - `docs/designs/ticket-rest.md`
  - `docs/discussions/ticket-rest.md`
  - `docs/api.md`の通知先を外す節
  - `docs/data-model.md`の`notification.push_subscriptions`
  - `docs/design-assets/screens/ticket-rest/screen-push-remove-confirm.jpg`
  - `docs/design-assets/screens/studio/s23-push.jpg`
  - `docs/tests/ticket-rest.md`のNP-01〜NP-09、TC-02、PW-01〜PW-10、TX-02
- 完了条件:
  - 本人の通知先とその`reminder_deliveries`だけが消える。他人の行は残る。
  - 同じDELETEを2回送っても204で、結果が同じ。
  - 外した端末が次のリマインドの対象に入らない。
  - 「やめる」ではAPIを呼ばず、この端末を外したときだけ`unsubscribe()`を呼ぶ。
  - TX-02で端末を外し、0台の空の状態まで確かめる。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: TR01
- テスト: NP-01〜NP-09、TC-02、PW-01〜PW-10、TX-02
- 新しい画面: 通知先の確かめのダイアログ（S-23）。デザイン合意: ticket-rest/screen-push-remove-confirm
<!-- /delegation-task -->
