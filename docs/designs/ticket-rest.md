# 設計書: チケットの残り（スマチケの分配と端末を外す）

- ステータス: approved（PR #504、2026-12-23）
- レベル: L2
- 関連: [論点の記録](../discussions/ticket-rest.md)、[ユーザーストーリー](../user-stories.md)（T-05、N-04）、[API設計](../api.md)、[データモデル](../data-model.md)、[最初の1本の設計書](first-slice.md)、ADR-0003、ADR-0008

## この設計を一言で

チケットの文脈に分配の表を1つと、分配を保存するAPIを足す。通知の文脈には、通知先を外すAPIを足す。表を足すのは分配だけで、2つは触るファイルが重ならないので、並行の2つのタスクで作れる。

使う人にとっては、当選したスマチケを誰に何枚目を渡すかを申込の画面のシートで決められ、渡された人は公演の画面で「あなたに1枚」と分かる。手放した端末は、通知先の画面で確かめてから外せる。

## 背景

小さい機能なので要件定義書は作らず、この設計書だけで進める（L2、論点tr-scope）。設計書の承認は、このPRのマージである。

表とAPIの形は、データモデル（`ticket.distributions`）とAPI設計（分配を保存する、通知先を外す）でほぼ決まっていた。2026-12-23に、大関さんがボードで6つの問いに答えた。この設計書は、その答えをD1とVoidの上でどう作るかを決める。

## 目的

- ユーザーストーリーT-05とN-04を満たす。
- 分配を、申込と同じ書き込みの決まり（`batch()`の先頭の確かめの文、R20）で守る。
- 送信の処理（最初の1本で確かめた形）には手を入れない。

## 決めたこと

| 論点 | 決定 |
|---|---|
| 範囲（tr-scope） | 1つの設計書にまとめ、実装計画で分配と端末を外すの2タスクに分ける |
| 記録できる受取方法（tr-dist-method） | スマチケだけ。コンビニ発券の申込には分配の行を出さない |
| いつから決められるか（tr-dist-when） | 当選してから。当選・入金済み（期限切れを含む）・受取済みの申込で、渡し先と「渡した」をいつでも入れられる |
| 渡される人の見え方（tr-dist-see） | 公演の画面の申込区画で、自分に渡す予定の申込に「あなたに1枚」の印を出す |
| 入れる画面（tr-dist-screen） | 申込の画面の「分配先を記録」の行を押すと、下からシートが出る |
| 端末を外す確かめ（tr-device-confirm） | 外すたびに確かめる。最後の1台なら「リマインドが届かなくなります」と添える |

仮決定のまま、このPRのマージで決定に移すものは5つある。渡し先に通知は送らない、最初はどの枚も空で名前は50字まで、枚数を減らす・受取方法を変えるときははみ出た分配を確かめてから消す、送信中の回は届くことがある、この端末を外したらブラウザの購読も取り消す（論点の記録の仮決定）。

## 対象範囲

| タスク | 触るところ |
|---|---|
| 分配 | `src/contexts/ticket/`（分配の表と処理）、`routes/api/groups/[groupId]/ticket-applications/[applicationId]/distributions.ts`、`apps/web/src/app/ticket.tsx`（S-13のシート）、`apps/web/src/app/concert-detail.tsx`（S-07の印）、`db/migrations/`、`tests/` |
| 端末を外す | `src/contexts/notification/infrastructure/push-subscriptions.ts`、`routes/api/me/push-subscriptions/[subscriptionId].ts`、`apps/web/src/app/push.tsx`、`apps/web/src/app/push-client.ts`、`tests/` |

## 対象外

- 退会ですべての端末を外すこと（G-05）と、外す・抜けるで分配先を空に戻すこと。グループの管理の回で作る（論点tr-later-leave）。
- 渡し先への通知。
- コンビニ発券の申込の分配。

## DB設計

データモデルの`ticket.distributions`を、今の表の名前の書き方で`ticket_distributions`として作る。

| 列 | 型 | 決まり |
|---|---|---|
| `ticket_application_id` | text | PK。`ticket_ticket_applications.id`へ CASCADE |
| `seq` | integer | PK。何枚目か。CHECK `seq BETWEEN 1 AND 99` |
| `user_id` | text | null可。`groups_users.id`へ RESTRICT |
| `guest_name` | text | null可。1〜50字 |
| `distributed_at` | integer | null可。渡した時刻（ミリ秒） |

- `user_id`と`guest_name`は、両方nullか、どちらか一方だけにする（CHECK）。両方nullは「まだ決めていない」である。
- 行は、渡し先か「渡した」のどちらかが入った枚だけ持つ。空の枚は行を持たない。
- 申込を消すと、分配もCASCADEで消える（データモデルの決まりのとおり）。
- 表は1つ足すだけで、ほかの表の列は変えない。migrationはdrizzle-kitで作り、デプロイの中で流す。

## API設計

API設計の全体の決まりをそのまま当てる。3本を足す・変え、`docs/api.md`にも同じ内容を書く。

| 名前 | メソッドとパス | 決まり |
|---|---|---|
| 分配を保存する | `PUT /groups/{g}/ticket-applications/{applicationId}/distributions` | 本文は`{ updatedAt, items: [{ seq, userId, guestName, distributed }] }`で、全体を置き換える。申込者だけ（ほかのメンバーは`forbidden`）。受取方法がスマチケでない申込は`invalid_input`（`path`は`pickupMethod`）。状態が申込済みか落選なら`invalid_input`（`path`は`status`）。`seq`は1から枚数まで、重ねない。`userId`は同じグループの`active`なメンバーで、自分も選べる。`guestName`は前後の空白を除いて1〜50字。`distributed`がtrueの枚は、すでに時刻があればそのまま、無ければ今の時刻を入れる。`updatedAt`が申込の今の版と違えば409 `stale_version`。保存すると申込の`updated_at`も進める |
| 申込を見る | `GET /groups/{g}/ticket-applications/{applicationId}` | `distributions: [{ seq, userId, displayName, guestName, distributedAt }]`を足す。メンバー全員に返す |
| 申込一覧 | `GET /groups/{g}/ticket-applications` | 申込ごとに`myDistributionCount`（呼んだ本人に渡す予定の枚数、無ければ0）を足す。公演の画面の印に使う |
| 申込を直す | `PATCH /groups/{g}/ticket-applications/{applicationId}` | 枚数を減らしたら、`seq`が新しい枚数を超える分配を同じ`batch()`で消す。受取方法をコンビニ発券に変えたら、分配をすべて消す。応答に消した数（`removedDistributions`）を入れる |
| 通知先を外す | `DELETE /me/push-subscriptions/{subscriptionId}` | API設計のとおり。本人の行だけを消し、ほかの人の行やIDが無いときも204。`reminder_deliveries`はCASCADEで消える |

申込を直す画面は、保存の前に申込を見るの`distributions`から、消える枚を数えて確かめる（仮決定tr-dist-qty）。APIは確かめの有無を見ず、決まりどおり消す。

## 書き込みの順番

分配を保存する`batch()`は、データモデル「書き込みの順番」の形にする。

1. 確かめの文。操作した人の所属が`active`で、申込者であり、申込が本文の`updatedAt`の版で、スマチケで、状態が当選・入金済み・受取済みのどれかであることを、1つのSELECTで見る。指定した`userId`がすべて同じグループの`active`なメンバーであることも、同じ文で数える。
2. その申込の分配をすべて消す。
3. 本文の枚を入れ直す（空の枚は入れない）。
4. 申込の`updated_at`を進める。

確かめの文が0行なら、2〜4は何も変えない。そのあと読み直して、どの理由で断ったかを返す。申込を直す`PATCH`と重なっても、どちらかが先に版を進めるので、遅いほうは`stale_version`になる（論点tr-later-race）。

```mermaid
sequenceDiagram
  participant A as 申込者
  participant API
  participant D1
  participant B as 渡される人
  A->>API: PUT distributions { updatedAt, items }
  API->>D1: batch: 確かめの文 → 分配を消す → 入れ直す → 申込の版を進める
  API-->>A: 200 申込（distributions つき）
  B->>API: GET 申込一覧 ?concertId=
  API-->>B: myDistributionCount: 1
```

## フロントエンド設計

### 申込の画面（S-13）

見本どおり「スマチケの分配　分配先を記録」の行を置く。行の補足は「2枚・しろ、ゆき」のように、枚数と決まっている渡し先の名前を並べる。行を出すのは、スマチケで、状態が当選・入金済み・受取済みの申込だけである。申込者でない人が押すと、同じシートを読むだけで開く。

シートには枚数の分だけ「1枚目」「2枚目」の行を並べる。行を押すとメンバーの一覧（自分は「自分」）と「yoinを使っていない人」の名前の欄が出る。行の右に「渡した」の印を置き、押すと付け外しできる。渡し先を空に戻す操作も行に置く。保存はシートの下のボタンで、全体を1回の`PUT`で送る。グッズの品目のシート（`merch-list.tsx`）の部品を使う。

渡し先か「渡した」を変えたまま×かEscで閉じようとしたときは、入力を捨てて閉じるか確かめる。残る方を選ぶとシートと入力が残り、捨てる方を選ぶと保存済みの内容に戻る。変えていないとき、元に戻したとき、申込者でない人が読んでいるとき、保存や読み直しで閉じるときは確かめない。保存を送っているあいだは、×とEscでは閉じない。

見本は`docs/design-assets/screens/ticket-rest/`に置く。新しい画面のデザイン合意は「ticket-rest/screen-distribution-sheet」である。

### 公演の画面（S-07）の申込区画

`myDistributionCount`が1以上の申込のカードに「あなたに1枚」（2枚なら「あなたに2枚」）の印を出す。見本は合意済みのS-07に印を足した形で、同じフォルダに置く（デザイン合意「ticket-rest/screen-concert-my-ticket」）。

### 通知先の画面（S-23）

見本どおり行ごとに「外す」を置く。押すと確かめのダイアログを出す。本文は「<端末の名前>を外しますか」。最後の1台なら「外すとリマインドが届かなくなります」を添える。この端末の行を外したときは、APIのあとにブラウザの購読を`unsubscribe()`で取り消す。取り消しに失敗しても、画面はAPIの結果どおり外れたことにする。外したあと0台になったら、最初の1本で作った空の状態とホームの帯がそのまま出る。

## エラー処理

| 場面 | 応答 | 画面 |
|---|---|---|
| 申込者でない人が分配を保存した | 403 `forbidden` | シートは読むだけなので、ふつうは起きない |
| 当選前・落選・コンビニ発券 | 422 `invalid_input` | 行を出していないので、ふつうは起きない。起きたら申込を読み直す |
| 指定したメンバーが抜けていた | 404 `not_found` | 「選んだメンバーが見つかりません」と出し、メンバー一覧を読み直す |
| ほかの画面で申込が直っていた | 409 `stale_version` | 「申込が変わっていました」と出し、読み直してシートを開き直す |
| 外す端末がもう無い | 204 | そのまま一覧から消す |

## セキュリティ

- 分配を書けるのは申込者だけ、読めるのは同じグループのメンバーだけである（データモデルの権限の表）。グループの外のIDは`not_found`にする。
- `guest_name`はyoinを使っていない人の名前なので、個人の情報として扱い、ログに書かない。
- 通知先は本人の行だけを消す。他人のIDでも204にして、行があるかを漏らさない。

## 性能

申込一覧の`myDistributionCount`は、申込一覧のSELECTに`ticket_distributions`を`LEFT JOIN`して`user_id = 本人`で数える。1公演の申込は多くても数十件なので、D1の上限（1回の呼び出しで50回の問い合わせ）に近づかない。

## テスト方針

- 分配を保存する: 申込者でない、当選前、落選、コンビニ発券、`seq`が枚数を超える、抜けたメンバー、名前51字、`stale_version`の各断りと、同じ本文を2回送っても結果が同じことを試す。
- 申込を直す: 枚数を3から2にすると3枚目だけ消え、コンビニ発券にするとすべて消えることを試す。
- fast-checkで、分配の保存と枚数の変更をでたらめな順に流しても、`seq`が枚数を超える行が残らないことを確かめる。
- 通知先を外す: 本人の行が消え、他人のIDは204で他人の行が残り、外した端末に次のリマインドが送られないことを試す。
- E2Eは2人で動かす。Aが当選の申込でBに1枚を渡し、Bの公演の画面に「あなたに1枚」が出るまで。通知先の画面で端末を外すまで。どちらも`capturePrScreen`で画面の記録を残す。

## 移行とリリース

migrationは表を1つ足すだけで、今ある行は変えない。戻すときは、分配の画面を出さない版に戻せばよく、表は残っても害が無い。

## リスク

- 推測ですが、スマチケのアプリ側で分配すると相手に知らせが届くので、yoinの「渡した」の印は付け忘れが出やすい。印が付いていなくても困らない作りにしてある（印は表示だけで、ほかの処理に使わない）。

## 未決事項

なし。退会と外す・抜けるの後始末は、グループの管理の回で決める。
