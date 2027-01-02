# 設計書: グッズリスト

- ステータス: draft
- レベル: L3
- 関連: [要件定義書](../requirements/merch.md)、[論点の記録](../discussions/merch.md)、[API設計](../api.md#グッズmerch)、[データモデル](../data-model.md#グッズスキーマmerch)、[公演カタログの設計書](concert-catalog.md)、[参戦記録の設計書](attendance.md)、ADR-0003、ADR-0008

## この設計を一言で

グッズの文脈（`src/contexts/merch/`）を新しく作り、データモデルの`merch`の10表と、APIの14本を足す。画像はAPIを通してR2に上げ下ろしし、APIが毎回ログインとメンバーを確かめる（論点md-image-routeの決定A、ADR-0008の2026-12-19の追記）。公演カタログには、公演を消すときの守りにグッズを足すだけで、ほかの文脈には手を入れない。

使う人にとっては、公式のグッズ一覧のスクショから品目を切り抜いて登録し、公演ごとに欲しい数と購入担当を決め、物販の列で買う物と合計を見て印を付けられるようになる。

## 背景

要件定義書は2026-12-19にPR #416のマージで承認された。表とAPIの形はデータモデルとAPI設計でほぼ決まっている。この設計書は、それをD1、R2、Voidの上でどう作るかと、要件で足したこと（公演限定グッズ、品目を消すときの確かめ、写真の切り抜き）の作りを決める。

ADR-0008は、はじめ画像を署名付きURLでR2に直接上げ下ろしすると決めていた。調べた範囲では、手元のR2（Miniflare）にはS3の口が無く、署名付きURLは手元で試せない。作るにはR2のS3用の鍵を秘密の値として足す必要もある。そこで、APIを通す形を論点md-image-routeで問い、Aに決まった（2026-12-19、ADR-0008に追記済み）。

## 目的

- 要件定義書のF-01〜F-27、E-01〜E-10、B-01〜B-07を満たす作りを決める。
- R2の無料の枠を、データモデルR25の上限で守る。画像の確定と片づけは、ロックを使わずデータモデル「画像の確定と、解散・退会・外す」の順で行う。
- D1の無料プランの上限（1回の呼び出しで1,000回の問い合わせ、1つの文に結べる値は100個）と、Workersの1回のCPU時間10ミリ秒を超えない読み書きの形にする。
- グループの管理の回で、解散・退会・外すのときの画像の片づけを、この回の公開関数と片づけのCronを呼ぶだけで作れるようにする。

## 要件

[要件定義書](../requirements/merch.md)のとおり。入力の境界は、品名200字、価格0〜999,999円、欲しい数1〜99、1つのツアーか公演に品目200まで、写真1枚2MBまで（B-01〜B-05）である。

公演のツアーは、公演を直すAPIで変えられない（`PATCH /groups/{g}/concerts/{concertId}`の中身にツアーが無い）。要件のB-07（公演のツアーが変わったとき）は起きないので、この設計では扱わない。ツアーを変えられるようにする回で、外れたツアーグッズの欲しい数と担当の扱いを決める。

## 対象範囲

- `src/contexts/merch/`（新しい）: 品目、下書き、グッズリスト、欲しい数、購入担当、印、買う物と頼んだ物の計算、画像の道、R2の上限の数え方、画像の片づけ。
- `src/contexts/catalog/`: 公演を消す`batch()`に、merchの公開関数が出す文を足す。公演を見るAPIの`blockers`に、公演限定グッズとグッズリストの数を足す。
- `routes/api/groups/[groupId]/`: 下の「API設計」の口。
- `crons/first-slice.ts`: 1分ごとのCronに、画像の片づけの段を足す。
- `void.config.ts`: R2のバインディング`STORAGE`を足す（Voidの決まった名前。`void/storage`で読み書きする）。
- `apps/web/src/app/`: S-14、S-15、S-16、S-17と、S-07の入口、S-09の消せない理由。写真の切り抜きの部品。
- `db/migrations/`: 10表のmigration。
- `tests/`: APIの試験、fast-checkの試験、E2E。

## 対象外

要件定義書の「対象外」のとおり。解散・退会・外すのときに品目、下書き、画像を消す処理は、グループの管理の回で作る。この回は、品目と下書きを消すときの片づけと、確定中に止まった画像の片づけまでである。

## 現状構成

```mermaid
flowchart LR
  pwa["PWA（apps/web）<br>S-05〜S-13・S-18・S-19"] --> routes["routes/api/_group.ts"]
  routes --> catalog["catalog"]
  routes --> attendance["attendance"]
  routes --> ticket["ticket"]
  catalog --> d1[("D1")]
  attendance --> d1
  cron["Cron 1分ごと<br>リマインド・片づけ"] --> d1
```

グッズの表とAPI、R2のバインディングは無い。公演の画面（S-07）にグッズリストへの入口は無い。

## 変更後構成

```mermaid
flowchart LR
  pwa["PWA<br>S-07・S-14〜S-17"] --> routes["routes/api/groups/[groupId]/"]
  routes --> merch["merch（新しい）<br>品目・下書き・リスト・担当・印・画像"]
  routes --> catalog["catalog"]
  merch --> group["group<br>membershipGuard・メンバー一覧"]
  merch --> catalogPub["catalog の公開関数<br>公演のグループ・ツアー"]
  catalog --> merchPub["merch の公開関数<br>公演ごとの数・空のリストを消す文"]
  merch --> d1[("D1<br>merch_* 10表")]
  merch --> r2[("R2 STORAGE<br>uploads/・groups/")]
  cron["Cron 1分ごと"] --> merchClean["merch の片づけ<br>削除待ち・確定中・期限切れ"]
  merchClean --> r2
```

文脈のあいだは公開関数だけで結ぶ（ADR-0003）。merchは公演の中身を自分では持たず、catalogの公開関数で公演のグループとツアーを読む。グッズリストの一覧も同じで、先にcatalogの公開関数で公演のグループとツアーIDを受け取り、merchのSELECTにはその値を渡す。merchのSQLはcatalogの表を読まない（`REVIEW.md`の「ほかの文脈の表を参照した」）。外部キーで`catalog_*`の表を指すのは、データの整合を守るためで、読むためではない。書き込みは自分の表にだけ行う。

## 画像の道

### 上げる

```mermaid
sequenceDiagram
  participant P as 画面
  participant API
  participant D1
  participant R2
  P->>P: 写真を選び、枠で切り抜き、長い辺1200px・JPEGに縮める
  P->>API: POST /image-uploads（本文は画像そのもの）
  API->>API: ログインとメンバーを確かめる。種類と2MBを確かめる
  API->>D1: batch: 確かめの文（所属がactive、枚数と回数が上限より下）→ upload_grantsに書く → r2_usageのclass Aを足す
  API->>R2: put uploads/<groupId>/<userId>/<UUID>
  API-->>P: { uploadKey }
  P->>API: POST /merch-drafts { …, uploadKey }
  API->>D1: batch: 確定中の記録（コピー先 drafts/…）
  API->>R2: get uploads/… → put groups/<g>/drafts/<u>/<joinedAt>/…/<generation>
  API->>D1: batch: 下書きのimage_keyを書き、確定中の記録を消す
```

- 画面は、切り抜いた画像をいつもJPEGにして上げる（論点「写真の切り抜きと縮め方」の決定A）。APIは`image/jpeg`、`image/png`、`image/webp`、`image/heic`を受け、ほかは`invalid_input`にする（E-10）。中身の先頭のバイトでも種類を確かめる。
- 2MBは、`Content-Length`と、読んだバイト数の両方で確かめる。超えたらR2に置かずに`invalid_input`にする。
- `upload_grants`の行は、R2に置く前に書く。置けなかったときも行は残り、1日後に片づける。数えすぎになるが、上限を超えることは無い。
- R2の結び付け（バインディング）には、R2の中のコピーが無い。確定のコピーは、getした本体をそのままputに流す。class Bを1つ、class Aを1つ数える。
- 実際のコピー先は論理キーの末尾に新しいUUIDv7の`generation`を付ける（2026-12-21、論点mc04-image-deletion-claimの決定D）。失敗したあとのやり直しは古い世代を削除待ちへ移し、新しい世代へコピーする。期限切れの引き受けから遅れて届いたR2の削除が、再確定した画像を消さないためである。
- 確定のときの手順（確定中の記録、`joined_at`の確かめ、失敗したときの後始末）は、データモデル「画像の確定と、解散・退会・外す」のとおりにする。

### 見る

- 品目と下書きを返す応答の`imageUrl`は、APIの口`/api/groups/{g}/images/{key}`にする。期限は付けない。
- 画像の口は、そのたびにログイン、`users.status`、グループのメンバーであることを確かめ、キーがそのグループの置き場（`groups/<groupId>/`の下）にあり、今の品目か、本人の下書きが使っているキーかをD1で見てからR2から読む。下書きの画像は、作った本人だけが読める。どの品目も下書きも使っていないキーは、R2に残っていても404にする。
- 応答には`Content-Type`（置いたときの種類）、`X-Content-Type-Options: nosniff`、`Content-Disposition: attachment`、`Cache-Control: private, max-age=300`を付ける（論点「見る画像を、ブラウザにどれだけしまうか」の決定A）。`<img>`は表示でき、URLを直接開くとダウンロードになる（Voidの文書`guide/storage.md`）。
- ただし認証の統合を通る実際の応答では、Voidが`Cache-Control`を`no-store`に書き換え、`Pragma: no-cache`も付ける（[Issue #503](https://github.com/oze-xxbumpxx/yoin/issues/503)）。いまはこのまま受け入れる（論点`md-image-cache-actual`、仮決定）。画像は開くたびにR2から読み、class Bが増える。
- R2から読むたびに、`r2_usage`のclass Bを1つ足す。class Bが無料の枠の8割に達した月は、R2を読まずに404にし、画面は画像の代わりに「今月は画像を表示できません」と出す（E-07）。一覧の応答に`imagesPaused: true`を入れて、画面が画像の口を呼ばないようにする。

### 片づける

1分ごとのCronに、画像の片づけの段を足す。1回に扱う数は、CPU時間10ミリ秒に収まるよう少なくし（初期値は削除10件、確定中5件、期限切れ10件）、残りは次の分に回す。

| 片づけるもの | 条件 | すること |
|---|---|---|
| 削除待ち（`object_deletions`） | 引き受けられる行がある | `claim_token`を原子的に書いた1つの実行だけがR2から消し、同じ実行だけが消せた行を消す。失敗したら同じ実行だけが`attempts`を足して引き受けを戻し、次の回に。引き受けは20分で切れ、切れた行は次の実行が引き受け直す |
| 確定中に止まった記録（`image_confirmations`） | `started_at`が15分より前 | データモデルのとおり、記録を消してキーを`object_deletions`に書く`batch()`のあとに、削除待ちと同じ引き受けでR2から消す |
| 期限の来た一時置き場（`upload_grants`） | `expires_at`を過ぎた | 行を消してキーを`object_deletions`に書く。R2から消すのは削除待ちの段 |

ADR-0008は、一時置き場をR2のライフサイクルの設定で1日後に消すと決めた。Voidの`void.config.ts`にはR2のライフサイクルを書く欄が無い。そこで、Cronで`upload_grants`の期限から消す。ライフサイクルの設定は使わない。

## データフロー

品目を消す要求と、欲しい数を入れる要求が重なったとき（E-08）。

```mermaid
sequenceDiagram
  participant A as メンバーA
  participant B as メンバーB
  participant D1
  A->>D1: batch: 確かめの文 → object_deletionsに画像のキー → 品目を消す（欲しい数・担当はCASCADEで消える）
  B->>D1: batch: 確かめの文（品目がこのリストに載せられる）→ 欲しい数を書く
  D1-->>B: 品目が先に消えていれば外部キーで断る → 404 not_found
```

D1の`batch()`は1つずつ順に流れるので、どちらかが先に終わる。品目が先に消えれば、欲しい数の書き込みは外部キーで断られる。欲しい数が先なら、品目と一緒にCASCADEで消える。どちらでも、消えた品目に行は残らない。

## API設計

API設計の全体の決まり（作成を2回送ったとき、エラーの形、`batch()`の確かめの文）をそのまま当てる。API設計（`docs/api.md`）のグッズの口に、次を足す・変える。API設計にも同じ内容を足す。

| 名前 | メソッドとパス | 足すこと・変えること |
|---|---|---|
| 画像を上げる（変える） | `POST /groups/{g}/image-uploads` | 本文は画像そのもの。`Content-Type`は4種類のどれか、2MBまで。`{ uploadKey }`を返す。枚数か回数が上限なら409 `limit_reached`（新しいコード） |
| 画像を見る（新しい） | `GET /groups/{g}/images/{key}` | 上の「見る」のとおり。キーが置き場の外、品目にも本人の下書きにも使われていない、下書きの画像を本人以外が読む、R2に無いときは404 `not_found` |
| 品目の下書きを作る・直す | `POST /groups/{g}/merch-drafts`、`PATCH …/{draftId}` | 中身は`{ id, name, price, owner: { kind: "tour" \| "concert", id }, uploadKey }`。`id`は作るときだけ画面がUUIDv7で作る（API設計の全体の決まり）。`owner`は、公演の画面から入った公演か、そのツアー。`uploadKey`は無くてよい |
| 品目の下書きを確定する | `POST /groups/{g}/merch-drafts/{draftId}/confirm` | 確定の`batch()`の確かめの文で、属する先の品目が200より少ないかを見る（B-04）。超えたら`invalid_input` |
| 品目を直す | `PATCH /groups/{g}/merch-items/{itemId}` | 品名、価格、`uploadKey`。メンバーなら誰でも（F-07）。属する先は変えない |
| 品目を消したときに消えるもの（新しい） | `GET /groups/{g}/merch-items/{itemId}/deletion-impact` | 公演ごとに、欲しい数（表示名と数）と購入担当（表示名）の配列。画面はこれで確かめを出す（F-08） |
| 品目を消す | `DELETE /groups/{g}/merch-items/{itemId}` | メンバーなら誰でも。欲しい数、担当、印はCASCADEで消え、画像は削除待ちに入る |
| グッズリストを見る | `GET /groups/{g}/concerts/{concertId}/merch-list` | 品目を`tourItems`と`concertItems`に分けて返す（F-11）。品目ごとに`imageUrl`、欲しい数の合計、自分の欲しい数、購入担当（`userId`と表示名）。`imagesPaused`、自分の下書きの数（`myDraftCount`）も返す |
| グッズの入口の数（新しい） | `GET /groups/{g}/concerts/{concertId}/merch-summary` | `{ itemCount, myPurchaseCount }`。S-07の入口に出す（F-10） |
| 欲しい数を入れる・消す | `PUT`・`DELETE …/merch-list/requests/{itemId}` | API設計のとおり。`quantity`は1〜99（B-03） |
| 購入担当を決める・外す、印を付ける | API設計のとおり | 変えない |
| 自分が買う物、自分が頼んだ物 | API設計のとおり | 合計に入らない品目（価格なし）の数を`unpricedCount`で返す（F-20、F-26） |
| 公演を見る | `GET /groups/{g}/concerts/{concertId}` | `blockers`に`merchItems`（公演限定グッズの数）と`merchLists`（欲しい数か担当の入ったグッズリストの数）を足す（F-27） |
| 公演を消す | `DELETE /groups/{g}/concerts/{concertId}` | 公演限定グッズか、中身の入ったグッズリストがあれば409 `in_use` |

`limit_reached`は、API設計の「エラーの形」の表に足す。画面は「今は写真を追加できません」と出し、写真なしで保存できるようにする（F-06）。

## DB設計

データモデル（`docs/data-model.md`）の`merch`の10表を、D1の書き方で作る。表の名前は今の書き方にそろえ、`merch_items`、`merch_lists`、`merch_buyers`、`merch_requests`、`merch_drafts`、`merch_object_deletions`、`merch_image_confirmations`、`merch_upload_grants`、`merch_r2_usage`、`merch_prefix_sweeps`とする。

| 表 | キーと決まり | 外部キーの動き |
|---|---|---|
| `merch_items` | `id`（PK）。`tour_id`と`concert_id`はどちらか一方だけ（CHECK） | `tour_id` → `catalog_tours.id` RESTRICT、`concert_id` → `catalog_concerts.id` RESTRICT、`group_id` → `groups_groups.id` RESTRICT |
| `merch_lists` | `id`（PK）、`concert_id`で一意 | `concert_id` → `catalog_concerts.id` RESTRICT |
| `merch_buyers` | `(merch_list_id, merch_item_id)`（PK） | リストと品目 → CASCADE。`user_id` → `groups_users.id` RESTRICT |
| `merch_requests` | `id`（PK）、`(merch_list_id, merch_item_id, requested_by)`で一意 | リストと品目 → CASCADE。`requested_by` → `groups_users.id` RESTRICT |
| `merch_drafts` | `id`（PK）。`payload`はJSONの文字列 | `group_id`・`created_by` → RESTRICT |
| ほかの5表 | データモデルのとおり | 外部キーは張らない（キーの文字列で持つ） |

- 文脈をまたぐ外部キー（公演、ツアー、ユーザー、グループ）はRESTRICTだけにする（データモデル「外部キーと、消したときの動き」）。
- 品目とグッズリストの`concert_id`のRESTRICTが、公演を消す処理の守りになる。ツアーの`tour_id`のRESTRICTは、ツアーグッズのあるツアーを消せなくする（今はツアーを消すAPIは無い）。
- 索引は、`merch_items(tour_id)`と`merch_items(concert_id)`（リストに載せる品目）、`merch_requests(requested_by)`（頼んだ物）、`merch_buyers(user_id)`（買う物）、`merch_upload_grants(expires_at)`と`merch_image_confirmations(started_at)`（片づけ）に張る。

```mermaid
erDiagram
  TOUR ||--o{ MERCH_ITEM : "RESTRICT"
  CONCERT ||--o{ MERCH_ITEM : "RESTRICT"
  CONCERT ||--o| MERCH_LIST : "RESTRICT"
  MERCH_LIST ||--o{ MERCH_REQUEST : "CASCADE"
  MERCH_ITEM ||--o{ MERCH_REQUEST : "CASCADE"
  MERCH_LIST ||--o{ MERCH_BUYER : "CASCADE"
  MERCH_ITEM ||--o{ MERCH_BUYER : "CASCADE"
```

### 公演を消すときの守り

公演カタログの設計書「公演を消すときの守り」の表に、グッズの行を足す（論点「公演を消せるかの確かめに、グッズを足す」の決定A）。

| ぶら下がるもの | 外部キー | 公演を消したとき |
|---|---|---|
| 公演限定グッズの`concert_id` | RESTRICT | 残っていれば、D1が公演の削除を断る。`blockers.merchItems`に数 |
| グッズリストの`concert_id` | RESTRICT | 消す`batch()`の先に、欲しい数も担当も無いリストを消す文を入れる。残ったリストは外部キーが断り、`blockers.merchLists`に数 |
| その公演あての下書き（`payload`の属する先） | 無し（JSONの中） | 消す`batch()`の先に、その公演あての下書きの画像のキーを`object_deletions`に書く文と、下書きを消す文を入れる。誰の下書きでも消す。`blockers`には数えない（論点mp-draft-concert-deleteの決定A） |

merchの公開関数は2つにする。`deleteEmptyMerchListsStatement(db, groupId, concertId)`は、空のリストを消す文と、その公演あての下書きを画像の削除待ちに入れて消す文を返し、catalogが公演を消す`batch()`に入れる。下書きは確定できなくなるので、写真をR2の上限に残さないよう公演と一緒に消す。名前は実装計画で文の中身に合わせて変えてよい。`countMerchByConcert(db, groupId, concertId)`は`blockers`の2つの数を返す。

### R2の上限を数える文

画像を増やす書き込み（画像を上げる、確定の手順1）の`batch()`の先頭の確かめの文は、次の和が4,000より小さく、今月の`r2_usage`のclass Aが80万回、class Bが800万回より小さいことを見る。

- 品目と下書きが指す画像の数
- `upload_grants`の行の数（期限が過ぎても、Cronが削除待ちへ移すまでR2に残るので数える）
- `image_confirmations`の行の数
- `object_deletions`の行の数

数えるのは全部のグループを合わせた数である（R25）。10表のうち4つを数える1つの文になるが、行の数は多くて数千なので、1回の問い合わせで済む。

## フロントエンド設計

画面のデザインは、`docs/discussions/studio-design.md`の論点（screen-merch-draft、screen-merch-list、screen-buy-list、screen-requested-merch）で合意した見本（`docs/design-assets/screens/studio/`の`s14`〜`s17`）のとおりにする。部品と色は`docs/ui-guidelines.md`のとおり。

| 画面 | 作り |
|---|---|
| 公演（S-07） | 券の下に「グッズ」の入口。`merch-summary`の品目の数と、自分が買う物の数を添える |
| グッズリスト（S-15） | 上に「ツアー」と「この公演」の切り替え（ツアーのない公演では切り替えを出さない）。切り替えの下に、買う物と頼んだ物への入口。見出しは「ツアーグッズ」「公演限定グッズ」（論点「グッズの画面の、ツアーと公演限定の言い方」の決定A）。品目ごとに写真、品名、価格と欲しい数の合計、担当（無ければ「担当未定」の札）。押すと品目の詳しい画面を下から出し、自分の欲しい数（1〜99の増減）、担当を決める・外す、品目を直す・消すを置く。右上の「品目を追加」でS-14へ |
| 品目の下書き（S-14） | 写真（任意。切り抜きの部品を開く）、品名、価格、登録先（「ツアー」「この公演」）、確定する。確定のあと、同じスクショで次を切り抜くかを聞く（F-04） |
| 買う物（S-16） | 上に売り切れを除いた合計と全品の合計。品目ごとに数、頼んだ人ごとの数、金額、「買えた」「売り切れ」のボタン（押してある方をもう一度押すと印が外れる）。空のときは見本`s16-buy-list-empty`のとおり |
| 頼んだ物（S-17） | 上に合計。品目ごとに数、担当、金額、印（無ければ「まだ」） |
| 公演の編集（S-09） | `blockers.merchItems`か`merchLists`が1以上なら、削除のボタンの代わりに「この公演は削除できません。公演限定グッズがN件、品目や下書きのあるグッズリストがM件残っています。」 |

### 写真の切り抜き

依存を足さずに作る（論点「写真の切り抜きと縮め方」の決定A）。

1. `<input type="file" accept="image/*">`で写真を選び、`createImageBitmap`で読む。読めなければ「この写真は読めません」と出す。
2. 画面いっぱいに写真を出し、四角い枠を重ねる。枠の中を指でずらすと動き、四隅をずらすと大きさが変わる。
3. 「切り抜く」で、枠の中を`canvas`に描き、長い辺1200pxまで縮めて、JPEG（質0.85）にする。2MBを超えたら質を0.7まで下げてもう一度試し、それでも超えたら断る。
4. 確定のあと、同じ写真を開いたまま次の枠を選べる（F-04）。写真は画面の記憶にだけ置き、どこにも保存しない。

### キャッシュ

TanStack Queryのキーは、グッズリストを`["merch-list", groupId, concertId]`、買う物と頼んだ物をそれぞれのキーにする。欲しい数、担当、印、品目を直す・消すのあとは、その公演のグッズリスト、買う物、頼んだ物、入口の数を読み直す。

## バックエンド設計

### 欲しい数を入れる

1つの`batch()`で次を流す。

1. 確かめの文。グループと所属が`active`、公演がこのグループにある、品目がその公演の公演限定グッズか、公演のツアーのツアーグッズである（E-04）。
2. グッズリストの行を`INSERT … ON CONFLICT(concert_id) DO NOTHING`で作る。
3. 欲しい数を`INSERT … ON CONFLICT(merch_list_id, merch_item_id, requested_by) DO UPDATE`で書く。

品目が消えていて外部キーで断られたら404 `not_found`にする。

### 購入担当を決める

確かめの文で、欲しい数と同じ条件に加え、担当にする人の`users`と`members`が`active`かを見る（API設計のとおり）。担当を書くとき、`user_id`が変わったら`purchase_status`をnullにする（`ON CONFLICT … DO UPDATE SET purchase_status = CASE WHEN user_id = excluded.user_id THEN purchase_status ELSE NULL END`）。

### 品目を消す

1つの`batch()`で、確かめの文、画像のキーを`object_deletions`に書く文、品目を消す文を流す。欲しい数と担当はCASCADEで消える。R2から消すのはCronの片づけの段である。

### 買う物と頼んだ物

- 買う物は、自分が担当の`merch_buyers`を左に、品目と、そのリストの欲しい数を結び、品目ごとにまとめる。頼んだ人ごとの数は、表示名と一緒に配列で返す。合計は`SUM(price * quantity)`で、`price`がnullの品目は数に入れず`unpricedCount`に数える。売り切れを除いた合計は、`purchase_status = 'sold_out'`の品目を除いて足す。
- 頼んだ物は、自分の`merch_requests`を左に、品目と担当を結ぶ。合計の決まりは買う物と同じ。

## エラー処理

| 起きること | 応答 |
|---|---|
| メンバーでない、別のグループ、消えた品目・公演、置き場の外のキー、本人以外の下書きの画像 | 404 `not_found` |
| 下書きを作った人でない、担当でない人が印を付ける | 403 `forbidden` |
| 載せられない品目、字数・価格・数・品目の数を超える、種類か大きさの合わない画像 | 422 `invalid_input` |
| R2の枚数か回数が上限 | 409 `limit_reached` |
| 確定中の記録や削除の片づけと確定が重なった | 409 `retry_later`（データモデル「画像の確定」。画面は「しばらくしてから試してください」） |
| R2への置き・読みに失敗 | 503 `unavailable`。応答とログに例外の`message`を出さない（AGENTS.md「境界」） |
| グッズのある公演を消す | 409 `in_use`と`blockers` |

送り直しは、欲しい数・担当・印（全体の置き換え）と、下書きの確定（同じ`itemId`なら同じ応答）のどれも、何回送っても同じ結果になる。画像を上げる口は送るたびに新しいキーを作るので、送り直すと一時置き場に1枚増えるが、1日後に片づく。

## ログと監視

最初の1本の決まりのまま。ログにはエラーのコード、要求のID、片づけの段の名前と数だけを書き、表示名、品名、画像のキーは書かない。Cronの片づけが続けて失敗したら、段の名前だけをログに出す（今の`step`と同じ形）。

## セキュリティ

- すべての口で、Better Authのセッション、`users.status`が`active`、グループのメンバーであることを確かめる。画像の口も同じで、R2から読む前に確かめる（AGENTS.md「境界」の「メンバー確認の前に…出さない」と同じ守り）。
- 書き込みは、`batch()`の先頭の確かめの文でもグループと所属が`active`かを見る。担当にする人も、同じ文で今のメンバーかを見る（AGENTS.md「認可」）。
- キーはAPIが作り、画面からは受けない（`uploadKey`は、パスのグループと操作した人の置き場にあるかを確かめる）。画像の口は、キーがパスのグループの置き場の下にあるかを見る。
- 上げた画像は種類を先頭のバイトでも確かめ、`nosniff`と`attachment`を付けて返す。SVGとHTMLは受けない。
- 実際の応答は`no-store`なので、ブラウザは画像をしまわない。抜けた人の端末に残る時間は、データモデルR12の5分より長くならない。

## 性能

使う人は10人以下である。グッズリストの1回の読み込みは、catalogの公開関数で公演を1回読んだあと、載せられる品目、欲しい数、担当の3つのSELECTで済む。品目は1つの属する先に200までなので、ツアーグッズと公演限定グッズを合わせて400行まで。画像は1枚ずつ画像の口から読み、開くたびに読み直す。

画像を上げる口と確定は、R2の読み書きの待ち時間はかかるが、CPU時間は本体を流すだけで小さい。Cronの片づけは1回の数を絞る。初期値で10ミリ秒を超えたら、大関さんの手元の計測で数を下げる（データモデル「決めないこと」と同じ扱い）。

## テスト方針

- APIの試験: 要件のP-01〜P-09、E-01〜E-10を、Voidの手元のD1とR2で通す。
- 合計: 価格なし、0円、売り切れ、価格を直したあとの例（AC-02）。
- fast-check: 品目を消す要求と、欲しい数・担当の書き込みをどの順で流しても、消えた品目に行が残らない。下書きの確定を何回、どの順で送っても品目が1つ。画像を上げる要求と確定と片づけをどの順で流しても、R2の上限の和が4,000を超えない（AC-03）。
- 画像の口: メンバーでない人、別のグループのキー、下書きの画像を本人以外が読むと404になる。R2を読むたびにclass Bが1つ増える（AC-04）。
- migrationの試験: 品目とリストの`concert_id`がRESTRICTの外部キーであることを、公演を消して断られることで確かめる。空のリストだけなら公演を消せることも確かめる。
- E2E: 要件のAC-05。2人のcontextで、Aが写真を切り抜いて品目を確定し、Bが欲しい数を入れてAを担当にし、Aが「買えた」を付けると、Bの頼んだ物に「買えた」が出る。画像は手元のR2を使う。画面の記録（`capturePrScreen`）を、S-14、S-15、S-16、S-17で呼ぶ。

## 移行とリリース

- 10表を足すmigrationを1本作る。今の行は変えない。デプロイの流れで流す。
- `void.config.ts`にR2のバインディング`STORAGE`を足す。バケットは`void deploy`が作る。古い版を残す設定は付けない（R18）。
- 公演カタログの`blockers`にグッズを足すのは、表ができたあとの同じリリースで出す。
- ADR-0008の「画像はAPIを通す」の追記はPR #420で足した。AGENTS.mdとREVIEW.mdの「境界」の言い回しは、検査そのものの変更なので、PR #421で直す。

## リスク

- 画像がWorkersを通るので、Workersの1日10万回の要求の枠を使う。10人が1日100枚ずつ見ても約1,000回で、枠の1%である。超える心配は無い見込みだが、画面が同じ画像を何度も読み込む作りにしないよう、レビューで確かめる。
- 品目とリストの`concert_id`にRESTRICTを張り忘れると、公演を消したときに品目が宙に浮く。migrationの試験で外部キーを確かめ、レビューの確かめる項目にする（公演カタログの設計書「リスク」で予告したもの）。
- 画像を消すのはCronの片づけなので、品目を消してからR2から消えるまで最大で数分かかる。そのあいだもキーを知っている人は画像の口で読めない（品目が無いので404）が、R2には残る。
- 切り抜きの部品は自作なので、iPhoneのSafariで指の操作が思いどおりに動くかは、本番で大関さんが確かめる（要件のAC-07、AC-09）。

## 決めたこと（問いと答え）

[docs/discussions/merch.md](../discussions/merch.md)にある。

## 未決事項

- 画像の道（md-image-route）と設計の仮決定4つは、2026-12-19に決定へ移した（PR #417、#420）。
- 実装計画で出た3つ（抜ける人の担当と片づけの受け手、公演を消したときの下書き、確定の最後の数え直し）は、2026-12-20に決定した（論点mp-leave-cleanup、mp-draft-concert-delete、mp-r21-recount）。
- 要件の仮決定5つは、要件のPR（#416）のマージで決定に移した（このPRで論点の記録を直した）。
- Cronの片づけの1回の数の初期値（削除10件、確定中5件、期限切れ10件）は、大関さんの手元の計測で直す。
