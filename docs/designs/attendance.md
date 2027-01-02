# 設計書: 参戦記録

- ステータス: draft
- レベル: L3
- 関連: [要件定義書](../requirements/attendance.md)、[論点の記録](../discussions/attendance.md)、[API設計](../api.md#参戦記録attendance)、[データモデル](../data-model.md#参戦記録スキーマattendance)、[公演カタログの設計書](concert-catalog.md)、ADR-0003、ADR-0008

## この設計を一言で

参戦記録の文脈（`src/contexts/attendance/`）を新しく作り、参戦、参戦記録、同行者、公演の写しの4表と、APIの9本を足す。公演カタログには、公演を消すときの守りに参戦を足すだけで、ほかの文脈には手を入れない。

使う人にとっては、公演の画面で「行く」「行った」を押し、当日から座席・同行者・ひとことを残し、ホームの棚とグループをまたぐ一覧で行った公演を振り返れるようになる。

## 背景

要件定義書は2026-12-14にPR #349のマージで承認された。表とAPIの形はデータモデルとAPI設計でほぼ決まっている。この設計書は、それをD1とVoidの上でどう作るかと、要件で足した3つ（同行者の知らせ、ホームの棚、写しを読む側）の作りを決める。

## 目的

- 要件定義書のF-01〜F-28、E-01〜E-08、B-01〜B-07を満たす作りを決める。
- D1の無料プランの上限（1回の呼び出しで1,000回の問い合わせ、1つの文に結べる値は100個）を超えない読み書きの形にする。
- グループの管理の回で、写しを書く処理と、同行者を人数に置き換える処理を足すだけで済む形にする。

## 要件

[要件定義書](../requirements/attendance.md)のとおり。入力の境界（B-01）は、座席100字、ひとこと1000字、同行者20人、同行者の名前50字である。

## 対象範囲

- `src/contexts/attendance/`（新しい）: 参戦、記録、同行者、写しを読む、自分の参戦の一覧と年、アーティストごと、同行者の名前の候補、メンバーの色。
- `src/contexts/catalog/`: 公演を見るAPIの`blockers`に参戦の数を足す。参戦の数は、attendanceの公開関数から読む。
- `routes/api/groups/[groupId]/`と`routes/api/me/`: 下の「API設計」の口。
- `apps/web/src/app/`: S-05の棚、S-07の誰が行くかと知らせ、S-11、S-18、S-19。S-09の消せない理由。
- `db/migrations/`: 4表のmigration。
- `tests/`: APIの試験、fast-checkの試験、E2E。

## 対象外

要件定義書の「対象外」のとおり。写しを作る処理と、同行者を人数に置き換える処理は、グループの管理の回で作る。

## 現状構成

```mermaid
flowchart LR
  pwa["PWA（apps/web）<br>S-05〜S-10"] --> routes["routes/api/_group.ts"]
  routes --> catalog["catalog<br>公演・セトリ・変更あり"]
  routes --> ticket["ticket<br>申込"]
  catalog --> group["group<br>membershipGuard"]
  catalog --> d1[("D1<br>catalog_*・ticket_*")]
  ticket --> d1
  d1 -. "申込→公演 RESTRICT" .- d1
```

参戦の表とAPIは無い。公演の画面（S-07）の「行く」のボタンと、ホームの「行った公演」の棚は、まだ置いていない。

## 変更後構成

```mermaid
flowchart LR
  pwa["PWA<br>S-05・S-07・S-11・S-18・S-19"] --> routes["routes/api/_group.ts<br>routes/api/me/"]
  routes --> attendance["attendance（新しい）<br>参戦・記録・同行者・写し"]
  routes --> catalog["catalog"]
  attendance --> group["group<br>membershipGuard・メンバー一覧"]
  attendance --> catalogPub["catalog の公開関数<br>公演の日付・題名・会場・出演者"]
  catalog --> attPub["attendance の公開関数<br>公演ごとの参戦の数"]
  attendance --> d1[("D1<br>attendance_* 4表")]
  d1 -. "参戦→公演 RESTRICT" .- d1
```

文脈のあいだは公開関数だけで結ぶ（ADR-0003）。attendanceは公演の中身を自分では持たず、catalogの公開関数で読む。ただし一覧とアーティストごとは行数が多いので、1つのSELECTで`catalog_*`の表を結んで読む（下の「性能」）。結ぶのは読むときだけで、書き込みは自分の表にだけ行う。

## データフロー

当日に記録を書き、同行者に知らせが出るまで。

```mermaid
sequenceDiagram
  participant A as メンバーA
  participant API
  participant D1
  participant B as メンバーB
  A->>API: POST 参戦する { id }
  API->>D1: batch: 確かめの文（所属がactive、公演がこのグループにある）→ 参戦を書く
  A->>API: PUT 記録 { seat, comment, companions: [{userId: B}, {name: "母"}] }
  API->>D1: batch: 確かめの文（本人の参戦、公演日が今日以前、Bがactiveなメンバー）→ 記録を書く → 同行者を置き換える
  B->>API: GET 公演の参戦一覧
  API->>D1: 参戦・記録・同行者を読む
  API-->>B: invitedBy: [A]（Bが同行者にいて、Bの参戦が無い）
  B->>API: POST 参戦する
  API-->>B: 201。次に読むと invitedBy は空
```

公演を消す要求と、参戦を作る要求が重なったとき。

```mermaid
sequenceDiagram
  participant M as メンバー
  participant N as 別のメンバー
  participant D1
  N->>D1: batch: 参戦を書く
  M->>D1: batch: セトリを消す → 公演を消す
  D1-->>M: 参戦が残っていれば外部キーで断る → 409 in_use（blockersに参戦の数）
```

D1の`batch()`は1つずつ順に流れるので、2つの`batch()`はどちらかが先に終わる。公演が先に消えれば、参戦の書き込みは外部キーで断られて404にする。参戦が先なら、公演の削除が断られる。

## API設計

API設計の全体の決まり（作成を2回送ったとき、エラーの形、`batch()`の確かめの文）をそのまま当てる。API設計（`docs/api.md`）の参戦記録の9本に、次を足す・変える。API設計にも同じ内容を足す。

| 名前 | メソッドとパス | 足すこと・変えること |
|---|---|---|
| 公演の参戦一覧 | `GET /groups/{g}/concerts/{concertId}/attendances` | メンバーごとの参戦と記録に加え、`invitedBy`を返す。呼んだ本人がほかの人の記録の同行者にいて、本人の参戦が無いとき、その記録を書いた人の`userId`と表示名の配列。無ければ空の配列（F-14、F-15。論点「同行者に入れられた知らせを…」の仮決定A）。同行者として返すメンバーは表示名だけで、`userId`以外の個人の情報は返さない |
| 参戦する | `POST /groups/{g}/concerts/{concertId}/attendances` | API設計のとおり。公演が無い・別のグループ・消した後は404 `not_found` |
| 参戦記録を保存する | `PUT /groups/{g}/attendances/{attendanceId}/record` | 公演日（日本時間）が今日より後なら`invalid_input`（`errors`は`[{ path: "concert", reason: "not_started" }]`）。同行者の`userId`は、同じグループの`active`なメンバーで、自分以外。同じ人・同じ名前は1つにまとめる（B-02）。座席・ひとこと・名前の字数と、同行者の人数（B-01）を超えたら`invalid_input` |
| 自分の参戦一覧 | `GET /me/attendances?when=upcoming\|past&year=&groupId=` | `groupId`（任意）を足す。付けると、そのグループの参戦だけを返す（ホームの棚、F-17）。付けたグループのメンバーでなければ`not_found`。写しの参戦は、`groupId`を付けたときは返さない |
| 同行者の名前の候補（新しい） | `GET /me/companion-names` | 自分の記録の同行者のうち、名前で書いたもの。同じ名前は1つにし、最後に使った記録の新しい順に20件まで（F-10） |
| 公演を見る | `GET /groups/{g}/concerts/{concertId}` | `blockers`に`attendances`（参戦の数）を足す（F-28） |
| 公演を消す | `DELETE /groups/{g}/concerts/{concertId}` | 参戦が残っていれば409 `in_use`。`blockers`に`attendances`を入れる |

`when`の分け方は公演日（日本時間）で決める。今日以降は`upcoming`、昨日以前は`past`である（B-03）。今日の日付は、公演一覧と同じ`japanToday(now())`で出す。

## DB設計

データモデル（`docs/data-model.md`）の`attendance`の4表を、D1の書き方で作る。表の名前は今の書き方（`catalog_concerts`など）にそろえ、`attendance_attendances`、`attendance_attendance_records`、`attendance_companions`、`attendance_concert_snapshots`とする。

| 表 | 列とキー | 外部キーの動き |
|---|---|---|
| `attendance_attendances` | `id`（PK）、`user_id`、`group_id`（null可）、`concert_id`（null可）、`created_at`。`(user_id, concert_id)`で一意（`concert_id`がnullの行は一意の比べに入らない） | `concert_id` → `catalog_concerts.id` RESTRICT（論点「公演を消せるかの確かめに…」の仮決定A）。`user_id` → `groups_users.id` RESTRICT。`group_id` → `groups_groups.id` RESTRICT |
| `attendance_attendance_records` | `attendance_id`（PK）、`seat`、`comment`、`hidden_companion_count`（初期値0）、`recorded_at` | `attendance_id` → 参戦 CASCADE |
| `attendance_companions` | `id`（PK）、`attendance_id`、`user_id`（null可）、`name`（null可）。`user_id`と`name`のどちらか一方だけを持つ（CHECK） | `attendance_id` → 記録 CASCADE。`user_id` → `groups_users.id` RESTRICT |
| `attendance_concert_snapshots` | `attendance_id`（PK）、`title`、`date`、`venue_name`、`artist_names`（JSONの配列）、`artist_name_keys`（JSONの配列）、`setlist`（JSONの配列）、`taken_at` | `attendance_id` → 参戦 CASCADE |

- 文脈をまたぐ外部キー（公演、ユーザー、グループ）はRESTRICTだけにする（データモデル「外部キーと、消したときの動き」）。参戦の`concert_id`のRESTRICTが、公演を消す処理の守りになる。
- D1には配列の型が無いので、写しの配列はJSONの文字列で持ち、読むときに`json_each`で開く。
- 索引は、`(group_id, concert_id)`（公演の参戦一覧）、`(user_id, concert_id)`（一意と自分の参戦）、`attendance_companions(user_id)`（知らせ）に張る。
- 写しの表は、この回では作るだけで、書く処理はグループの管理の回で作る。試験は行を直接入れて読む側を確かめる。

```mermaid
erDiagram
  CONCERT ||--o{ ATTENDANCE : "RESTRICT"
  USER ||--o{ ATTENDANCE : "RESTRICT"
  ATTENDANCE ||--o| ATTENDANCE_RECORD : "CASCADE"
  ATTENDANCE_RECORD ||--o{ COMPANION : "CASCADE"
  ATTENDANCE ||--o| CONCERT_SNAPSHOT : "CASCADE"
  USER ||--o{ COMPANION : "RESTRICT"
```

### 公演を消すときの守り

公演カタログの設計書「公演を消すときの守り」の表に、参戦の行を足す。

| ぶら下がるもの | 外部キー | 公演を消したとき |
|---|---|---|
| 参戦の`concert_id` | RESTRICT | 残っていれば、D1が公演の削除を断る。`blockers.attendances`に数を入れて409 `in_use` |

`batch()`が外部キーで断られたあと、`blockers`を読み直すときに、attendanceの公開関数`countAttendancesByConcert`で参戦の数を読む。

## フロントエンド設計

最初の1本と公演カタログの部品（公演の絵のカード、下のタブ、TanStack Queryのキー）をそのまま使う。

| 画面 | 作り |
|---|---|
| 公演（S-07） | 券の下に、誰が行くか（メンバーの色の丸を最大5つと人数）と、黄色の丸いボタン（見本`concert.png`の✓）。ボタンは、公演日が明日以降なら「行く」、昨日以前なら「行った」。公演の当日は、開演時刻まで「行く」、開演時刻からは「行った」。開演時刻の無い公演は、当日は「行く」。押すと参戦を作り、もう一度押すとやめる。記録があればやめる前に確かめる（F-03）。公演日が今日以前なら記録への入口を出す。過去の公演では、参戦しているメンバーごとに記録を並べる（F-12）。`invitedBy`が空でなければ、ボタンの上に「ゆきさんが同行者に入れました」と「行くにする」か「行ったにする」（ボタンの呼び方にそろえる）を出す |
| 参戦記録（S-11） | 座席、同行者、ひとこと。同行者は、メンバーの丸を押して選ぶ欄と、名前を書く欄。名前の欄は`/me/companion-names`の候補を出す。保存と、記録を消す |
| ホーム（S-05） | 次にすることの下に「行った公演」の棚。`/me/attendances?when=past&groupId=`を新しい順に読み、公演の絵のカードを横に並べる。次のカードの端を少し見せる（`docs/ui-guidelines.md`「公演の絵」）。記録の無い参戦には「記録を書く」の印を付け、押すと記録の画面へ行く。記録があれば公演の画面へ行く。棚の右上に「すべて見る（件数）」 |
| 自分の参戦（S-18） | 「これから」と「行った」のタブ。行ったは`/me/attendance-years`で年代と年を作り、年を選ぶと`year`で読む。グループのある行は公演の画面へ行く。公演日が過ぎて記録の無い行は記録の画面へ行く。写しの参戦は、一覧で「以前のグループ」と出す。押すと写しの中身を出す画面へ |
| アーティストごと（S-19） | `/me/artist-summary`を回数の多い順に並べる |
| 公演の編集（S-09） | `blockers.attendances`が1以上なら、削除のボタンの代わりに「この公演は削除できません。参戦が2人あります。」 |

### メンバーの色

ユーザーIDの文字列をFNV-1a（32ビット）で数にし、12で割った余りで`docs/ui-guidelines.md`の「アーティストの色」の12色から選ぶ。UUIDv7は先頭が時刻なので、末尾だけで選ぶと近い時刻に作った人の色がそろいやすい。全体を混ぜるためにハッシュを使う。関数は画面の共通の部品に1つ置き、仲間の輪と誰が行くかの両方で使う（論点「メンバーの色を…」の仮決定A）。

### 絵が薄れる割合

公演の日から今日までの日数を`d`として、薄れる割合を`min(d / 365, 0.7)`にする。絵の上に`#1c1c1c`の層をこの濃さで重ねる。題はその層の上に置き、日付は絵の下の行に置くので、どちらも薄くならない。割合の式は見た目の調整なので、実装で見本と比べて直してよい。

## バックエンド設計

### 参戦する

1. `membershipGuard`で所属を確かめる。
2. `batch()`の先頭の確かめの文で、グループと所属が`active`か、公演がこのグループにあるかを見る。
3. 参戦を`INSERT`する。`(user_id, concert_id)`の一意にぶつかったら、今の行のIDが送ったIDと同じなら200、違えば`already_exists`にする。
4. 公演が消えていて外部キーで断られたら404 `not_found`にする。

### 参戦記録を保存する

1つの`batch()`で次を流す。

1. 確かめの文。グループと所属が`active`、参戦が本人のもので`group_id`がこのグループ、公演日が今日以前、同行者の`userId`がすべてこのグループの`active`なメンバー（`COUNT`が送った人数と同じか）。どれかが違えば、文が失敗して`batch()`全体が流れない。
2. 記録を`INSERT … ON CONFLICT(attendance_id) DO UPDATE`で書く。`hidden_companion_count`は更新しない（B-07）。
3. その記録の同行者を消して、送った同行者を入れ直す。

確かめの文で失敗したときは、APIが理由を読み直して`not_found`（参戦が無い・他人の）、`invalid_input`（公演日の前、同行者が今のメンバーでない）に分ける。メンバーが抜ける処理と重なったときは、抜ける処理が先に`members.status`を`leaving`にするので、確かめの文が断る（E-04）。

### 自分の参戦一覧とアーティストごと

- 一覧は1つのSELECTで、参戦を左に、公演・会場・ツアー（グループのある参戦）と写し（写しの参戦）を外部結合し、`COALESCE`で題名、日付、会場名をそろえる。`when`と`year`は、そろえた日付で絞る。
- アーティストごとは、グループのある参戦は`catalog_concert_artists`と`catalog_artists.name_key`、写しの参戦は`json_each(artist_name_keys)`で名前を出し、`UNION ALL`してから`name_key`でまとめる。表示名は、そのキーで最後に行った参戦のものにする。

### 同行者の知らせ

公演の参戦一覧を読む文で、呼んだ本人の`user_id`を持つ同行者の行を探し、その記録の参戦がこの公演とこのグループのものであり、本人の参戦がこの公演に無いときだけ、記録を書いた人を`invitedBy`に入れる。表は持たない（論点「同行者に入れられた知らせを…」の仮決定A）。

## エラー処理

外部APIと外部の保存先へのI/Oは無い。D1だけを使う。

| 起きること | 応答 |
|---|---|
| メンバーでない、別のグループ、消えた参戦・公演 | 404 `not_found` |
| 本人でない人が参戦をやめる・記録を保存する・消す | 403 `forbidden` |
| 同じ公演に違うIDで2つ目の参戦 | 409 `already_exists` |
| 公演日の前に記録を保存、同行者が今のメンバーでない、字数や人数を超える | 422 `invalid_input` |
| 参戦が残っている公演を消す | 409 `in_use`と`blockers` |
| 写しの参戦を本人以外が読む | 404 `not_found` |

送り直しは、参戦する（同じIDなら200）と記録の保存（全体の置き換え）のどちらも、何回送っても同じ結果になる。

## ログと監視

最初の1本の決まりのまま。ログにはエラーのコードと要求のIDだけを書き、表示名、同行者の名前、座席、ひとことは書かない。

## セキュリティ

- すべての口で、Better Authのセッション、`users.status`が`active`、グループのメンバーであることを確かめる。`/me/...`の口は本人の行だけを読む。
- 書き込みは、`batch()`の先頭の確かめの文でもグループと所属が`active`かを見る（AGENTS.md「認可」）。
- `invitedBy`は、呼んだ本人が同行者に入っている記録の、書いた人の`userId`と表示名だけを返す。ほかの人の同行者の一覧は、過去の公演の記録として同じグループのメンバーに返す（R8）。
- 写しの参戦と、`group_id`がnullの参戦は、本人の`user_id`で絞った文でだけ読む。
- 同行者の名前の候補は、本人の記録だけから作る。

## 性能

使う人は10人以下である。どの口も、D1への問い合わせは1回の`batch()`か、多くて3つのSELECTで済む。自分の参戦一覧はページを分けず、年で絞る。1人の参戦が数百件でも、1つのSELECTで返せる。アーティストごとの`json_each`は写しの行の数だけ動くが、写しは解散・抜けたあとの参戦だけなので少ない。

## テスト方針

- APIの試験: 要件のP-01〜P-10、E-01〜E-08を、Voidの手元のD1で通す。写しの参戦は、試験の中で写しの行を直接入れる。
- 日付の境目: 公演日の当日と翌日の0時（日本時間）の前後で、`when`の分け方、記録を書けるか、年の区切りを確かめる（B-03、B-05）。
- fast-check: 参戦を作る要求を何回、どの順で送っても参戦が1つ（AC-03）。参戦を作る要求と公演を消す要求をどの順で流しても、参戦が残ったまま公演が消えない（AC-03）。同行者の追加・削除と参戦の作成・やめるをどの順で流しても、知らせは「同行者にいて参戦が無い人」にだけ出る（AC-04）。
- migrationの試験: 参戦の`concert_id`がRESTRICTの外部キーであることを、公演を消して断られることで確かめる。
- E2E: 要件のAC-05。2人のcontextで、Aの「行く」がBに見え、当日の公演でAがBを同行者にして保存し、Bに知らせが出て押すと「2人が行った」になる。画面の記録（`capturePrScreen`）を、S-07、S-11、S-05の棚、S-18で呼ぶ。

## 移行とリリース

- 4表を足すmigrationを1本作る。今の行は変えない。デプロイの流れで流す。
- 公演カタログの`blockers`に`attendances`を足すのは、表ができたあとの同じリリースで出す。
- 用語集の「参戦」の定義は、要件のPRで直した。

## リスク

- 参戦の`concert_id`にRESTRICTを張り忘れると、公演を消したときに参戦が宙に浮く。migrationの試験で外部キーを確かめ、レビューの確かめる項目にする（公演カタログの設計書「リスク」で予告したもの）。
- 写しの読む側は、この回ではまだ写しが作られないので、本番では動きを確かめられない。試験で行を直接入れて確かめる。グループの管理の回で、写しを書いたあとにS-18とS-19で読めることをE2Eで確かめる。
- 同行者を人数に置き換える処理（グループの管理の回）を作るまで、抜けた人の名前が同行者に残る。今は抜ける・外すの機能が無いので、本番では起きない。

## 決めたこと（問いと答え）

[docs/discussions/attendance.md](../discussions/attendance.md)にある。

## 未決事項

- 設計の仮決定2つ（公演を消す守りは外部キーのRESTRICT、同行者の知らせは表を持たず計算する）。PRのマージまでに異議が無ければ決定に移す。
- 要件の仮決定7つは、要件のPR（#349）のマージで決定に移した（このPRで論点の記録を直した）。
