# 設計書: 公演カタログとセトリ

- ステータス: approved（PR #293、2026-12-11）
- レベル: L3
- 関連: [要件定義書](../requirements/concert-catalog.md)、[論点の記録](../discussions/concert-catalog.md)、[API設計](../api.md#公演カタログcatalog)、[データモデル](../data-model.md#公演カタログスキーマcatalog)、[最初の1本の設計書](first-slice.md)、ADR-0003、ADR-0008

## この設計を一言で

最初の1本で作った公演の下書きと確定を、ツアーと複数の公演に広げ、公演・ツアー・会場・アーティストを直す口とセトリを足す。新しく作るのは、公演を消すAPI、「変更あり」の印の表、セトリの2つの表の3つである。

使う人にとっては、ツアーの公演をまとめて入れられ、延期や会場の変更に気づけ、まとめから貼ったセトリを残せるようになる。

## 背景

要件定義書は2026-12-11にPR #291のマージで承認された。APIと表の大半は、API設計とデータモデルで決まっている。この設計書は、今のコード（`src/contexts/catalog/concerts.ts`）をどう広げるかと、要件で足した3つの作りを決める。

## 目的

- 要件定義書のF-01〜F-33、E-01〜E-11、B-01〜B-09を満たす作りを決める。
- D1の無料プランの上限（1回の呼び出しで1,000回の問い合わせ、1つの文に結べる値は100個）を超えない読み書きの形にする。
- 参戦記録とグッズの回で、公演を消す条件と「変更あり」の消し方を足し忘れない形にする。

## 要件

[要件定義書](../requirements/concert-catalog.md)のとおり。この設計で値を決めた境界は次の2つ（論点「下書きの公演の数と、セトリの曲数の上限の値」）。

| 入力 | 境界 |
|---|---|
| 1つの下書きの公演 | 1〜50件 |
| 1つのセトリの曲目 | 0〜100曲 |

## 対象範囲

- `src/contexts/catalog/`: 下書きの中身の形、確定、公演・ツアー・会場・アーティストを直す・消す、「変更あり」、セトリ。
- `src/contexts/ticket/`: 公演ごとの申込の数を返す公開関数を1つ足す（消せるかの表示だけに使う）。
- `routes/api/groups/[groupId]/`: 下の「API設計」の口。
- `apps/web/src/app/`: 6画面（S-05〜S-10）。セトリの貼り付けを分ける関数。
- `db/migrations/`: 新しい3表のmigration。
- `tests/`: APIの試験、fast-checkの試験、E2E。

## 対象外

要件定義書の「対象外」のとおり。この設計で足すものは無い。

## 現状構成

```mermaid
flowchart LR
  pwa["PWA（apps/web）<br>S-05〜S-08"] --> routes["routes/api/_group.ts"]
  routes --> catalog["src/contexts/catalog/concerts.ts<br>下書き・確定・一覧・公演を見る"]
  catalog --> group["group の公開関数<br>membershipGuard"]
  catalog --> d1[("D1<br>catalog_* 6表")]
  ticket["src/contexts/ticket"] --> d1
```

今の下書きは単発の公演1件の形（`ConcertDraftPayload`）で、確定は`concertIds`を1件だけ受け取る。会場とアーティストは作ると一覧だけがあり、直す・消すは無い。

## 変更後構成

```mermaid
flowchart LR
  pwa["PWA<br>S-05〜S-10"] --> routes["routes/api/_group.ts"]
  routes --> catalog["catalog<br>下書き・確定・直す・消す<br>変更あり・セトリ"]
  routes --> ticket["ticket<br>公演ごとの申込の数"]
  catalog --> group["group<br>membershipGuard・メンバー一覧"]
  catalog --> d1[("D1<br>catalog_* 9表")]
  ticket --> d1
  d1 -. "申込→公演 RESTRICT" .- d1
```

`concerts.ts`は564行あるので、下書きと確定（`drafts.ts`）、公演と直す・消す（`concerts.ts`）、会場とアーティスト（`venues-artists.ts`）、セトリ（`setlists.ts`）、「変更あり」（`change-notices.ts`）に分ける。分け方の細部は実装計画で決める。

## データフロー

公演を直したときの流れ。

```mermaid
sequenceDiagram
  participant A as メンバーA
  participant API as 公演を直す
  participant D1
  participant B as メンバーB
  A->>API: PATCH 会場だけ
  API->>D1: 公演を読む
  API->>D1: batch: 確かめの文 → 公演を書く → その時点のメンバー（BとC）の印を足す
  B->>API: GET 公演一覧
  API-->>B: その公演に changed: ["venue"]
  B->>API: GET 公演を見る → DELETE 自分の印
```

公演を消すときの流れ。

```mermaid
sequenceDiagram
  participant M as メンバー
  participant API as 公演を消す
  participant D1
  M->>API: DELETE 公演
  API->>D1: batch: 確かめの文（所属、公演がある、曲目が無い）→ セトリを消す → 公演を消す
  alt 申込が残っている
    D1-->>API: 外部キーで断る
    API-->>M: 409 in_use
  else 何も無い
    D1-->>API: 出演者の並び・印・空のセトリも一緒に消える
    API-->>M: 204
  end
```

## API設計

API設計の全体の決まり（作成を2回送ったとき、エラーの形、`batch()`の確かめの文）をそのまま当てる。変える口と新しい口は次のとおり。API設計（`docs/api.md`）にも同じ内容を足す。

| 名前 | メソッドとパス | 中身と決まり |
|---|---|---|
| 公演の下書きを作る・直す | `POST /groups/{g}/concert-drafts`、`PATCH /groups/{g}/concert-drafts/{draftId}` | 中身は`{ tour, concerts }`。`tour`は`null`、`{ tourId }`、`{ name, merchSalesInfo, officialUrl }`のどれか。`concerts`は1〜50件で、1件の形は今の下書きと同じ（公演名、日付、時刻、URL、会場、出演者）。今の単発の形（公演の欄がいちばん上にある形）で送られたら、`tour: null`と1件の`concerts`として読む |
| 公演の下書きを確定する | `POST /groups/{g}/concert-drafts/{draftId}/confirm` | 本文は`{ tourId, concertIds }`。`concertIds`は下書きの公演と同じ数と順。`tourId`は新しいツアーのときに使うUUIDv7で、登録済みのツアーや、ツアーの無い下書きでは無視する。どれか1件でも足りなければ`invalid_input`で、`errors`の`path`は`concerts.2.venue`の形にする |
| 公演を直す | `PATCH /groups/{g}/concerts/{concertId}` | 画面は変えた欄だけを送る（論点「2人が同時に公演を直したとき」の決定A）。日付、開場・開演時刻、会場が前の値から変わったら、印を足す（下の「変更あり」）。出演者を送るときは並び全体を置き換え、外したアーティストが付いていた曲目のアーティストを空にする（E-10） |
| 公演を消す（新しい） | `DELETE /groups/{g}/concerts/{concertId}` | メンバーなら誰でも。申込などが残っていれば409 `in_use`。無い・別のグループ・消した後は404 `not_found`。成功は204 |
| 公演を見る | `GET /groups/{g}/concerts/{concertId}` | 今の中身に、`setlistCount`（曲目の数）、`blockers`（消せない理由。`ticketApplications`、`setlistItems`の数）、`changed`（自分の印の項目。無ければ`null`）と`changedAt`（その印を最後に足した時刻）を足す |
| 公演一覧 | `GET /groups/{g}/concerts` | 公演ごとに`changed`を足す |
| 自分の印を消す（新しい） | `DELETE /groups/{g}/concerts/{concertId}/change-notice?seenAt=<changedAt>` | 自分の行のうち、`changed_at`が`seenAt`以下のものだけを消す。画面が見たあとに別の人が直して足された印は残る。行が無くても204（開いた画面が2回呼んでも同じ） |
| ツアー一覧・ツアーを直す | `GET /groups/{g}/tours`、`PATCH /groups/{g}/tours/{tourId}` | API設計のとおり |
| 会場・アーティストを作る・直す・消す | API設計のとおり | アーティストの名前を直すときは`name_key`も直し、グループの中で重なれば`already_exists` |
| セトリを見る・保存する | `GET`・`PUT /groups/{g}/concerts/{concertId}/setlist` | API設計のとおり。応答に`updatedBy`（表示名）と`updatedAt`を足す。曲目は0〜100件 |

`changed`は`["date", "time", "venue"]`の部分集合で、画面が「日付」「時刻」「会場」に読み替える。

## DB設計

データモデル（`docs/data-model.md`）の`catalog`に、次の1表を足す。`setlists`と`setlist_items`はデータモデルのとおりに作る。

### `catalog_concert_change_notices`「変更あり」の印

まだ見ていない人ごとに1行持つ（論点「「変更あり」の印を、どの形でDBに持つか」の決定A）。

| 列 | 型 | 説明 |
|---|---|---|
| `concert_id` | text | PK・`catalog_concerts.id`（CASCADE）。公演を消すと一緒に消える |
| `user_id` | text | PK・`groups_users.id`（RESTRICT）。文脈をまたぐので、消す順はコードが決める |
| `group_id` | text | `groups_groups.id`（RESTRICT）。抜ける・外すで、そのグループの分だけ消すため |
| `changed` | integer | 変わった項目の和。日付1、時刻2、会場4。2回直されたら和を取る（OR） |
| `changed_at` | integer | 最後に印を足した時刻（UTCのミリ秒）。印の版として使う。足し直すときは`max(changed_at + 1, 今の時刻)`にして、必ず増やす |

公演を直す`batch()`で、直した本人を除く、そのグループのメンバーの行を`INSERT ... SELECT ... ON CONFLICT(concert_id, user_id) DO UPDATE SET changed = changed | excluded.changed`で足す。メンバーは、groupの公開関数が返す選び方の文で、その文を流す時点で`active`の人だけを選ぶ。`batch()`の前に一覧を読まないので、読んだあとに抜けた人の行が足される隙間は無い。あとから参加した人には行が無く、要件のF-23を満たす。

退会、抜ける、外す、解散の処理には、この表の行を消す段を足す（データモデル「各文脈で起きること」の公演カタログの行）。`group_id`がRESTRICTなので、解散では公演を消すCASCADEに頼らず、`groups`の行を消す前に、そのグループの印の行を`group_id`で消す。この回では表と、ユーザーとグループで消す関数だけを作り、呼ぶのはグループの管理の回である。

### 公演を消すときの守り

公演を消せるかは、DBの外部キーに任せる（論点「公演を消すとき…」の決定A）。D1は既定で外部キーを守る（Cloudflareの文書「Foreign keys」）。

| 公演を指す列 | 消したときの動き | 守り方 |
|---|---|---|
| `ticket_ticket_applications.concert_id` | RESTRICT | 残っていれば、D1が公演の削除を断る |
| 参戦の`concert_id`、グッズの`concert_id`（まだ無い） | RESTRICT | その回で外部キーを張る。レビューで確かめる項目にする（下の「リスク」） |
| `catalog_setlists.concert_id` | CASCADE | 曲目があれば、確かめの文で断る。曲目が0曲の行は一緒に消す |
| `catalog_concert_artists.concert_id` | CASCADE | 一緒に消える |
| `catalog_concert_change_notices.concert_id` | CASCADE | 一緒に消える |

`batch()`が外部キーで断られたら（D1の`FOREIGN KEY constraint failed`）、`in_use`にする。断る応答の`blockers`は、そのあとで申込の数と曲目の数を読んで入れる。

```mermaid
erDiagram
  CONCERT ||--o{ CONCERT_ARTIST : "CASCADE"
  CONCERT ||--o| SETLIST : "CASCADE"
  SETLIST ||--o{ SETLIST_ITEM : "CASCADE"
  CONCERT ||--o{ CHANGE_NOTICE : "CASCADE"
  CONCERT ||--o{ TICKET_APPLICATION : "RESTRICT"
  USER ||--o{ CHANGE_NOTICE : "RESTRICT"
  TOUR ||--o{ CONCERT : "RESTRICT"
  VENUE ||--o{ CONCERT : "RESTRICT"
```

### 下書きの中身

`catalog_drafts.payload`のJSONを`{ "tour": ..., "concerts": [...] }`にする。表の形は変えないので、migrationは要らない。今の単発の形の行は、読むときに`concerts`1件として読む（後方互換性）。書くときは新しい形だけを書く。

## フロントエンド設計

最初の1本の部品（半券のカード、下のタブ、TanStack Queryのキー）をそのまま使う。2026-12-18から、半券のカードは公演の絵のカードに替えた（`docs/discussions/studio-design.md`）。

| 画面 | 作り |
|---|---|
| 公演の下書き（S-08） | 上にツアー（無し・新しく入れる・登録済みから選ぶ）。下に公演の行。「公演を足す」は前の行の会場と出演者を写した行を足す。行は日付の順に出す。確定の`invalid_input`は、`path`の行番号で該当の行の欄に出す |
| 公演（S-07） | `changed`があれば、券の上に「変更あり　会場が変わりました」を出し、画面を開いたら、受け取った`changedAt`を付けて自分の印を消すAPIを1回呼ぶ。セトリの曲数と、編集とセトリへの入口 |
| 公演の編集（S-09） | 公演、ツアー、会場、アーティストの欄。会場とアーティストは`inUse`が偽のものにだけ消すボタン。下に「この公演を消す」。`blockers`があれば、ボタンの代わりに「申込が2件あるので消せません」を出す |
| セトリ（S-10） | 曲目の行（曲名、メモ、出演者から選ぶアーティスト）、並べ替え、「まとめて貼る」の欄。保存しないまま離れるときは確かめる（F-33） |
| ホーム（S-05）、公演一覧（S-06） | 券に「変更あり」の小さな札 |

### 貼った文を曲目に分ける

`apps/web/src/app/setlist-paste.ts`に、文を受け取り曲目の配列を返す関数を置く。画面だけで分け、APIは今の設計のまま曲目の配列を受け取る。

| 行の例 | 分けたあと |
|---|---|
| `1. 夜を越えて`、`01．夜を越えて`、`1) 夜を越えて`、`１．夜を越えて` | 曲名「夜を越えて」 |
| `M1 夜を越えて`、`M-1 夜を越えて`、`M01.夜を越えて` | 曲名「夜を越えて」 |
| `EN1 いつもの歌`、`EN. いつもの歌`、`Encore 1 いつもの歌`、`アンコール いつもの歌` | 曲名「いつもの歌」、メモ「アンコール」 |
| `-- MC --`、`MC` | 捨てない。曲名「MC」のまま残し、本人が消す |
| 空の行、`3.`のように番号だけの行 | 捨てる（B-05） |

番号の判定は、全角の数字と記号を半角にそろえてから行う。曲名の前後の空白は除く。分けた結果が100曲を超えたら、超えた分は足さずに上限を出す。

## バックエンド設計

### 確定

1. 下書きを読み、`parsePayload`で新旧どちらの形も`{ tour, concerts }`に直す。
2. 登録済みの会場、アーティスト、ツアーのIDを、種類ごとに`SELECT ... WHERE group_id = ? AND id IN (...)`で確かめる。新しい名前のアーティストも、`name_key IN (...)`で既存を探す。重なりを除いた値を、`group_id`の1個を引いた99個ずつに分けて1回ずつ読む。いちばん多いとき（50公演に20人ずつ、全員が違うアーティスト）でも、アーティストのIDと名前で各11回、会場とツアーで2回になる。公演の数だけ問い合わせを重ねない（呼び出しあたり1,000回の上限）。
3. 1つの`batch()`に、確かめの文（所属、下書きの中身が読んだときのまま）、新しいツアー・会場・アーティスト、すべての公演と出演者、下書きを消す文を並べる。公演には、確定した下書きのIDを`source_draft_id`に書く。1つの文に結ぶ値は100個までなので、公演は1件1文で入れる。
4. 送り直しで下書きが無ければ、`concertIds`の公演がすべてこのグループにあり、すべての`source_draft_id`がパスの下書きIDのときだけ、確定済みとして同じ応答を返す。別の下書きIDを持つ行があれば`id_conflict`、別の下書きIDが無くnullの行があれば`not_found`、1つでも行が無ければ`not_found`にする。

### 公演を直す

送られた欄のうち日付、時刻（開場か開演）、会場が今の値と違うものから、印の項目を決める（B-07）。比べるのは`batch()`の中の印の文で、公演の`UPDATE`より前に置く。前に読んだ行と比べると、同じ欄を同時に直したときに印が欠けるため（論点「公演を直したときの印の項目を、いつの値と比べて決めるか」）。公演の`UPDATE`は、送られた欄だけを`SET`に入れる。読んだ行と合わせた行全体は書き戻さない。2人が別の欄を同時に直しても、両方の変更が残る（論点「2人が同時に公演を直したとき」）。1つの`batch()`に、確かめの文（所属、公演がこのグループにある）、印の`INSERT ... ON CONFLICT`、公演の`UPDATE`、出演者を送ったときは並びの置き換えと曲目のアーティストを空にする文を並べる。遅れた更新が、消えた印を古い時刻で作り直すことは許す（論点「消えた印を、遅れた更新が古い時刻で作り直すのを許すか」）。

### セトリを保存する

1つの`batch()`に、確かめの文（所属、公演がある、版が送った版のまま）、曲目を全部消す文、曲目を1曲1文で入れる文、`setlists`の版を1増やす文を並べる。版0のときは`setlists`の行が無いことを確かめ、行を作る。重なった2本のうち、あとのほうは確かめの文で断られ、`stale_version`で今の版の曲目を返す（B-09）。送り直しの判定はAPI設計のとおり。

曲目のアーティストは、その公演の出演者だけを許す。確かめの文で、送ったアーティストがすべて`catalog_concert_artists`にあることを見る（E-09）。

## エラー処理

外部APIと外部の保存先へのI/Oは増えない。D1への書き込みは、今までどおり`batch()`の確かめの文で断る。

| 場面 | 応答 |
|---|---|
| 確定で足りない欄がある | 422 `invalid_input`、`errors[].path`に`concerts.<行>.<欄>` |
| 公演を消すとき申込か曲目が残っている | 409 `in_use`と`blockers` |
| 使っている会場・アーティストを消す | 409 `in_use` |
| アーティストの名前が重なる | 409 `already_exists` |
| セトリの版が古い | 409 `stale_version`と今の曲目 |
| 別のグループのID、消えた公演 | 404 `not_found` |

## ログと監視

今の作りのまま。ログに表示名、曲名、メモ、公演名を書かない。消した公演のIDとエラーの種類だけを書く。

## セキュリティ

- すべての口で、セッション、`users.status`、グループのメンバーであることを確かめる。書き込みは`batch()`の先頭の`membershipGuard`でも確かめる（AGENTS.md「認可」）。
- 公演を直す・消す、セトリを保存するのはメンバー全員ができる（C-08、C-09、F-18）。下書きを直す・消す・確定するのは作った人だけ（今のまま）。
- 別のグループの会場、アーティスト、ツアーのIDは、結べないように複合外部キーと`group_id`つきの読み取りで断る。
- 印の表は本人の行しか読まず、消さない。ほかの人が見ていないかは応答に出さない。

## 性能

使う人は10人以下で、数値の目標は置かない。1回の呼び出しの問い合わせは、確定のいちばん多いときでも30回以内に収める（上の「確定」の2の24回に、下書き、所属、`batch()`の各1回を足した27回）。公演一覧の`changed`は、一覧と同じ条件で印の表を1回読んで合わせる。

## テスト方針

| 試験 | 確かめること |
|---|---|
| APIの試験（Vitest、手元のD1） | 要件のP-01〜P-08、E-01〜E-11。旧い形の下書きを確定できる |
| fast-check | 公演を消す要求と申込を作る要求をどの順で並べても、申込が残ったまま公演が消えない。消す要求を2回流しても同じ（AC-03）。印は直した本人と、あとから参加した人に出ず、開いた人の分だけ消える（AC-04） |
| 貼り付けの関数の試験 | 上の「貼った文を曲目に分ける」の表の例をすべて（AC-02） |
| E2E（Playwright、context 2つ） | AC-05の流れ。`verify-first-slice`の手順に足す |

## 移行とリリース

- migrationは`catalog_setlists`、`catalog_setlist_items`、`catalog_concert_change_notices`を作るだけで、今の行は変えない。配置の流れで流す（最初の1本の設計書「配置の流れ」）。
- 下書きのJSONは読むときに旧い形も読むので、配置の前後で開きっぱなしの画面が旧い形を送っても確定できる。

## リスク

- 参戦とグッズの回で、公演を指す列にRESTRICTの外部キーを張り忘れると、公演を消したときに行が宙に浮く。その回の設計書とレビューで「公演を指す列はRESTRICTか」を確かめる項目にする。`blockers`にその数を足すのも同じ回で行う。
- 印の表の行を、グループの管理の回で消し忘れると、退会した人の行のせいでユーザーを消せなくなる（RESTRICT）。消し忘れは試験で落ちるので気づける。
- 下書きのJSONを2つの形で読む処理は、旧い形の下書きが本番から無くなったら消せる。消す時期は決めない。

## 決めたこと（問いと答え）

[docs/discussions/concert-catalog.md](../discussions/concert-catalog.md)にある。

## 未決事項

- `concerts.ts`の分け方の細部は、実装計画で決める。
