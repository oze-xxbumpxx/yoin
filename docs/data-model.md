# データモデル

状態：確定（2026-11-06）。2026-11-07にレビューの指摘10件（YADR-01〜10）と、ユーザーストーリーで決まった3点（R8〜R10）を反映。2026-11-21に、ユーザーストーリーM-06に合わせて購入担当に購入の状態を足した（R14）。同日、API設計のレビューを受けてR15〜R18を足した。スキーマとLambdaの分け方は[ADR-0002](decisions/ADR-0002-schema-and-functions.md)（2026-11-12承認）。2026-11-27に、DBをNeonからCloudflareのD1に替えた（[ADR-0008](decisions/ADR-0008-cloudflare.md)）のに合わせて、型・表の名前・書き込みの決まり・解散と退会の動かし方・リマインドの送り方を直した（R19〜R25）。

- 関連：[文脈マップ](context-map.md)、[用語集](glossary.md)、[ADR-0001](decisions/ADR-0001-bounded-contexts.md)、[PR/FAQ](prfaq.md)
- データベース：CloudflareのD1（SQLite）の1つのデータベース。SQLiteにはスキーマが無いので、表の名前の頭に文脈の名前を付けて分ける（R19）

## 全体の決まり

- IDはUUIDv7をアプリで作る。
- テーブル名は用語集の英語名を複数形のスネークケースにする（`TicketApplication` → `ticket_applications`）。列もスネークケース。
- 文脈の名前はモジュール名と同じ。`group`だけはSQLの予約語なので`groups`にする。この文書の見出しの`groups.users`は、D1では`groups_users`という名前の表になる（文脈の名前、`_`、表の名前。R19）。
- 状態は`text`とCHECK制約で持つ。値は英語の小文字。
- 公演の日と開場・開演時刻は日本時間の`date`と`time`。チケットの期限とリマインドの送信時刻は`timestamptz`。
- 下の表の型は、D1では次の形で持つ（R19）。SQLiteの型は少ないので、形はCHECK制約とアプリの入力の検査で守る。

| この文書の型 | D1での持ち方 |
|---|---|
| `uuid` | `text`。UUIDv7の文字列 |
| `timestamptz` | `integer`。UTCのミリ秒。大小をそのまま比べられ、索引も効く |
| `date`・`time` | `text`。日本時間の`YYYY-MM-DD`と`HH:MM` |
| `smallint`・`int`・`bigint` | `integer` |
| `jsonb`・`text[]` | `text`。JSONの文字列。中身はアプリがZodで確かめる |

- 部分一意インデックス（`WHERE`付きの一意）はSQLiteでも使える。Postgresの`NULLS NOT DISTINCT`は無いので、nullになる列は`ifnull(列, '')`の式で一意にする。
- 外部キーはD1で既定で効く。複合外部キーも使える。
- 合計金額、受取できるか、行ったかどうかは保存せず、その場で計算する。
- ほかの文脈がメンバーを指すときは、`user_id`と`group_id`で持つ。
- 特に書いていない列はnull不可。

## 外部キーと、消したときの動き

外部キーごとに、親に従って消えるか、使われていれば消せないかを決める（YADR-07）。

| 動き | 外部キー |
|---|---|
| CASCADE（親に従って消える） | members・invite_links → groups、setlists・concert_artists・concert_change_notices → concerts、setlist_items → setlists、attendance_records・concert_snapshots → attendances、companions → attendance_records、distributions → ticket_applications、buyers・merch_requests → merch_listsとmerch_items、reminder_deliveries → remindersとpush_subscriptions |
| RESTRICT（使われていれば消せない） | concerts.venue_id、concerts.tour_id、concert_artists.artist_id、groups.owner_user_id、members.user_id（退会ではmembersを消してからusersを消す）、concert_change_notices.user_id・group_id、ticket_applications.concert_id（申込が残る公演は消せない）、attendances.concert_id（参戦が残る公演は消せない。2026-12-14） |
| SET NULL | setlist_items.artist_id |

- 同じスキーマの中で別の行を指すときは、`(group_id, venue_id)`のように所属を含む複合外部キーにする。参照される側に`(group_id, id)`の一意制約を付ける。別グループの会場や品目は結べない。
- 文脈をまたぐID（公演ID、ツアーID、グループID、ユーザーID）には、RESTRICTの外部キーだけを張る。CASCADEは使わない。消す順番はコードが決め、順番を間違えたときにDBが断る。
- このため、マイグレーションはgroups → catalog → attendance・ticket・merch・notificationの順に流す。

## グループの所属と権限（YADR-01）

- 操作した人のIDは、リクエストの中身ではなくログインのセッションから取る（2026-11-27、ADR-0008の決定5。もとはJWT）。
- 各文脈の公開関数は「操作した人」と「グループID」を受け取り、対象の行と、指定されたID（公演、会場、品目、メンバーなど）がすべて同じグループのものかを確かめる。違えば、存在しないときと同じ「見つからない」を返し、参照先の中身も返さない。
- グッズリストに載せる品目は、そのリストの公演か、公演のツアーのものに限る。

| 操作 | できる人 |
|---|---|
| アーティスト、ツアー、公演、会場、セトリ、品目の登録・編集 | グループのメンバー全員 |
| チケット申込の編集・削除、分配先の指定 | 申込者だけ |
| 購入担当の指定 | グループのメンバー全員。担当にできるのは同じグループのメンバー |
| 頼まれ物の編集・削除 | 頼んだ本人だけ |
| 買えた・売り切れの印を付ける・外す | その品目の購入担当だけ（R14） |
| 参戦と参戦記録（座席、同行者、ひとこと）を見る | グループのメンバー全員。解散や外されたあとに本人に残った参戦は本人だけ（R8） |
| 参戦と参戦記録の編集・削除 | 本人だけ |
| 招待リンクの発行、解散 | オーナーだけ（自分用グループではできない） |
| メンバーを外す | オーナーだけ。自分自身は外せない（R10） |
| グループを抜ける | メンバー本人。オーナーはほかのメンバーから次のオーナーを選んでから抜ける（2026-12-24、gm-owner-handover）。ほかにメンバーがいなければ解散を案内する。自分用グループは抜けられない（R10） |

## 書き込みの順番（YADR-02、R20）

D1はWorkersから`BEGIN`・`COMMIT`のトランザクションを書けず、`FOR SHARE`のロックも無い（ADR-0008の決定6）。そこで、書き込みは次の形にする。

1. 先に読んで、書いてよいかを判断する。グループ（`groups.status = active`）、操作した人（`users.status = active`、`members.status = active`）、対象の行の状態や版番号を読む。
2. 書き込みは全部を1つの`db.batch()`にまとめる。D1は1つのDBで1度に1つの処理しかしないので、`batch()`の途中にほかの書き込み（解散など）は割り込まない。
3. `batch()`の先頭に、確かめの文を置く。確かめの文は、手順1で確かめた条件がまだ成り立つかを見て、成り立たなければ`CHECK`に反する行を書いて失敗する。失敗すると`batch()`の全部が取り消される。
4. `batch()`の途中の文で条件が変わる書き込み（前の文が消した行の数で次の文の値が決まるなど）は、その文の直前にもう1つ確かめの文を置く。
5. 確かめの文で失敗したら、利用者にもう一度試すよう出す。

確かめの文は、どの行も持たない表`write_guards`（列は`ok integer NOT NULL CHECK (ok = 1)`だけ）に、`INSERT INTO write_guards (ok) SELECT 0 WHERE NOT EXISTS (条件を満たす行)`の形で書く。条件が成り立てば何も書かず、成り立たなければ0を書こうとして`CHECK`で失敗する。

| 書き込み | 先頭の確かめの文で見る条件 | 途中の確かめの文 |
|---|---|---|
| グループの中の書き込み全部（公演、セトリ、参戦、申込、グッズなど） | グループが`active`、操作した人が`active`、その人の所属が`active` | なし |
| 同行者・分配先・購入担当に別のメンバーを指定する | 上に加えて、指定されたユーザーと所属が`active` | なし |
| セトリの保存 | 上に加えて、`setlists.version`が読んだ版のまま | なし |
| 申込の状態を変える、期限を直す、申込を消す | 上に加えて、申込の`updated_at`が読んだ値のまま。`updated_at`は書くたびに`max(今の時刻, 前の値 + 1)`にするので、同じミリ秒の2回の書き込みでも値が変わる。状態だけでなく期限の変更も見るので、古い読み取りで通知の差分を計算した書き込みは断られる | なし |
| 招待リンクから登録する（R24） | 招待リンクが期限内、取り消されていない、`used_count < max_uses`。確かめの文で断られたら、APIはその要求で作ったBetter Authのユーザーとパスキーを消す | なし |
| 公演の下書きを確定する | 上の1行目に加えて、下書きがまだある | なし |
| 通知先を登録する（1人10台まで） | 操作した人の`users`が`active`。自分の`endpoint`がすでにある、または自分の通知先が10台未満（2026-12-06） | なし |
| 解散・退会・外すの段（同行者を消して人数に足すなど） | ジョブの行が読んだ`step`のまま | なし（人数に足す数は、消す前の行から数える。2026-12-24） |

- 解散、退会、メンバーを外す・抜けるの開始は、その行を`disbanding` / `withdrawing` / `leaving`に変える`batch()`である。それより前に流れた書き込みは、解散などの片づけの対象に入る。それよりあとの書き込みは、先頭の確かめの文で断られる。
- ほかの文脈の表を読むことにはならない。グループの公開関数が、確かめの文を`batch()`に足すだけ。

## グループは1人でもよい

- 1人で行く公演も記録できるように、メンバーが1人だけのグループを認める。`groups.kind`で、仲間と使うグループ（`shared`）と自分用グループ（`personal`）を分ける。
- ユーザー登録のときに、自分用グループを1つだけ自動で作る。招待リンクは出せず、解散もできない。グループ一覧では「自分用」として分けて見せる。
- メンバーなら誰でも、仲間と使うグループを新しく作れる。新しい人の登録には、今までどおり招待リンクが要る。

## アーティストごとのまとめ方

- アーティストはグループごとに登録する。公演とアーティストは`catalog.concert_artists`で多対多にし、フェスと対バンを1件の公演で表す。
- `artists.name_key`に名前を正規化した値（NFKC、小文字、空白を除く）を持ち、グループの中で一意にする。
- 本人の参戦をアーティストごとにまとめるときは、グループをまたいで`name_key`でまとめる。解散後の参戦は`concert_snapshots.artist_name_keys`を使う。
- セトリの曲目に`artist_id`を持たせ、フェスでどのアーティストの曲かを示す。
- ツアーにはアーティストを持たせず、ツアーの公演に付いたアーティストから表示する。

名前でまとめるので、次の誤差が出る。MVP1ではこれを受け入れる（2026-11-07、YADR-09）。まとめ直す機能はMVP2で曲マスタと一緒に考える。

| 場合 | 例 | 集計 |
|---|---|---|
| 改名 | 「ネオン・パレード」が「NEON PARADE」に改名し、グループで名前を直した。改名前に解散したグループの写しは旧名のまま | 旧名と新名が別の行に出る |
| 同じ名前の別のアーティスト | 2つのグループに、別人の「ミナト」がいる | 1つの行に合算される |
| 表記ゆれ | 「ネオン・パレード」と「ネオンパレード」 | 正規化で「・」は消えないので別の行に出る。グループの中では、登録済みのアーティストを選ぶ画面で防ぐ |

## テーブル

### グループ（スキーマ`groups`）

#### `groups.users`ユーザー`User`

yoinに登録した人。Better Authの言葉はこのテーブルの`auth_user_id`で止める（2026-11-27。もとはCognitoの`cognito_sub`）。Better Authのユーザー・セッション・パスキーの表は、Better Authが決めた形のまま`auth_`を頭に付けて同じD1に置く

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `auth_user_id` | text | 一意。Better Authのユーザーを指す |
| `display_name` | text | グループ内で見える名前 |
| `status` | text | `active` / `withdrawing`。退会を始めたら`withdrawing`にし、以後の操作を断る（F2・F4） |
| `created_at` | timestamptz |  |

#### `groups.groups`グループ`Group`

いつもの仲間の集まり

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `name` | text |  |
| `owner_user_id` | uuid | オーナー`Owner`。users.id（RESTRICT。退会では先に引き継ぐ） |
| `kind` | text | `shared`（仲間と使う）/ `personal`（自分用）。自分用はユーザー登録のときに1つだけ自動で作る（Q9）。招待リンクは出せず、解散もできない。退会のときに消す |
| `status` | text | `active` / `disbanding`。解散の処理を始めたら`disbanding`にして、途中で失敗しても再開できるようにする |
| `created_at` | timestamptz |  |

#### `groups.members`メンバー`Member`

グループに参加しているユーザー

| 列 | 型 | 説明 |
|---|---|---|
| `group_id` | uuid | PK・groups.id |
| `user_id` | uuid | PK・users.id |
| `joined_at` | timestamptz | オーナー退会時の引き継ぎ先を選ぶ順番にも使う（Q4） |
| `status` | text | `active` / `leaving`。外す・抜けるを始めたら`leaving`にし、そのグループでの操作を断る（R10） |

#### `groups.invite_links`招待リンク`InviteLink`

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `group_id` | uuid | groups.id |
| `token_hash` | text | 一意。URLのトークンはハッシュだけを保存する |
| `expires_at` | timestamptz | 有効期限 |
| `expires_in_days` | integer | 発行時に指定した1〜7の日数。送り直しのときに比べる。日数を保存する前の行はnullのままとし、元の期限は変えない |
| `max_uses` | smallint | 利用回数の上限 |
| `used_count` | smallint |  |
| `revoked_at` | timestamptz | null可。解散の1段階目でここに時刻を入れる |

#### `groups.recovery_links`戻すリンク`RecoveryLink`

パスキーの端末をすべてなくしたメンバーが、前と同じユーザーに戻るためのリンク。オーナーがメンバーと招待の画面（S-21）で出す（2026-11-28、最初の1本の要件F-05a、R26）

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `user_id` | uuid | users.id（CASCADE）。戻す相手。1人につき使える行は1つで、出し直すと同じ`batch()`で前の行の`revoked_at`に時刻を入れる |
| `group_id` | uuid | groups.id。出したオーナーのグループ。出すときと使うときに、出した人がこのグループのオーナーで、相手がこのグループの`active`なメンバーかを確かめの文で見る |
| `created_by` | uuid | users.id。出したオーナー。`user_id`と同じ値は入れない（オーナーは自分の分を出せない） |
| `token_hash` | text | 一意。URLのトークンはハッシュだけを保存する |
| `expires_at` | integer | 出した時刻の24時間後。この時刻ちょうどから使えない |
| `used_at` | integer | null可。使ったら時刻を入れ、もう使えない |
| `revoked_at` | integer | null可。出し直したときと、相手が外れた・抜けた・退会したときに入れる |
| `recovery_attempts` | text | 復旧IDをキーとする未確定の回の一覧（JSON）。下の「未確定の回」に従う |
| `completed_recovery_id` | text | null可。確定した回の`revocations.id`。使い終わったリンクの行を7日後に消すまで残す |
| `created_at` | integer |  |

新しいパスキーは、前と同じBetter Authのユーザーに足す。本体の書き込みは、次の処理を1つの`batch()`にまとめる。

- 期限・使用済み・取り消し・所属が`active`かを確かめる。
- `used_at`と`completed_recovery_id`を入れ、確定した回だけを一覧から外す。
- 古いパスキーとセッションを消す。確定した回と、別の未確定の回の鍵・セッションは残す。

使い終わった行と切れた行は、未確定の回を片づけてから、Cronが7日後に消す。

#### `groups.setup_state`はじめの登録の状態

はじめの登録（S-24）と、オーナー本人の戻し方に使う1行だけの表（2026-11-28、最初の1本の要件F-03・F-05b）

| 列 | 型 | 説明 |
|---|---|---|
| `id` | integer | PK。常に1 |
| `failed_count` | integer | 合言葉を続けて間違えた回数。合えば0に戻す |
| `locked_until` | integer | null可。5回続けて間違えたら、1時間後の時刻を入れる。この時刻までは試せない |
| `owner_user_id` | uuid | null可。はじめの登録でオーナーになったユーザー（users.id）。オーナー本人を戻すときの相手 |
| `recovery_attempts` | text | 復旧IDをキーとする未確定の回の一覧（JSON）。下の「未確定の回」に従う |
| `completed_recovery_id` | text | null可。最後に確定した回の`revocations.id`。次の回が確定したときだけ書き換える |

#### 未確定の回

メンバーは戻すリンクの行、オーナーははじめの登録の状態の行に未確定の回を持つ。札は保存しない。新しい表は増やさない。

| 各項目の値 | 説明 |
|---|---|
| `ticket_issued_at` | その回で最初に札を出した時刻。同じ回では書き換えない |
| `passkey_id`・`session_id` | その回で足した鍵とセッションのID。登録と同じ`batch()`で記録する。登録前は空 |
| `previous_completed_recovery_id` | オーナーの回では、札を出した時点の`completed_recovery_id`。本体の確定時にも一致するかを確かめる |

一覧を更新するときは、`batch()`で対象の回を確かめ、その復旧IDの項目だけを変える。中止や11分後の片づけでは、その回の鍵とセッションを消すのと同時に項目を外す。別の回の項目は残す。

#### `groups.erasure_jobs`解散・退会の進み具合

解散と退会を途中から再開するための記録。Queuesの受け手が読む（F3・Q5、R23）

| 列 | 型 | 説明 |
|---|---|---|
| `id` | text | PK。種類と対象から決まる名前（`disband:<グループ>`、`leave:<グループ>:<ユーザー>`、`withdraw:<ユーザー>`）。同じ対象の記録は1行しか作れない。終わった記録は消すので、抜けた人がまた入って、もう一度抜けることもできる（2026-12-24） |
| `kind` | text | `disband`（解散）/ `withdraw`（退会）/ `leave`（メンバーを外す・自分から抜ける） |
| `group_id` | uuid | null可。解散と`leave`の対象グループ |
| `user_id` | uuid | null可。退会と`leave`の対象ユーザー |
| `drafts_prefixes` | text | null可。`leave`と退会で、片づける下書きの画像の置き場（`groups/<group_id>/drafts/<user_id>/<joined_at>/`）のJSONの配列。ジョブを作るときに、そのときの所属の`joined_at`から決めて書く。`leave`は1つ、退会は本人が入っていた全部のグループの分になる。`withdrawing`のあいだは新しいグループに入れないので、あとから増えない（R21） |
| `step` | text | 次に行う段階（例：`attendance`）。ここから再開する |
| `status` | text | `running` / `failed`。終わった行は消すので、終わりを表す値は無い（2026-12-24）。同じ段が進まないまま5回続いたら`failed`にし、Cronは入れ直さない（ADR-0008の2026-12-24の追記） |
| `attempts` | smallint | 今の段が進まないまま始めた回数。段が進むか、画像を1件でも消せたら0に戻す（2026-12-24） |
| `last_error` | text | null可。段の名前とエラーの種類だけを書き、個人の情報（名前、メールアドレス、内容）は書かない（2026-11-21） |
| `created_at` | timestamptz |  |
| `updated_at` | timestamptz |  |
| `queued_at` | timestamptz | 最後にQueuesへ入れた時刻。行を作るときに`created_at`と同じ値を入れる。`running`で、これが15分より前のまま`updated_at`も進んでいなければ、1分ごとのCronが入れ直す。Queuesへ入れる前にAPIが止まった行も、15分後にこれで拾う（R23） |

終わった記録は残さない。受け手は最後の段で、同じ`batch()`で`merch.prefix_sweeps`に12時間後の片づけを書いてから、この行を消す（2026-11-21、R21）。

### 公演カタログ（スキーマ`catalog`）

#### `catalog.artists`アーティスト`Artist`

グループごとに登録する

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `group_id` | uuid | groups.groups.id（RESTRICT） |
| `name` | text | 入力されたままの名前 |
| `name_key` | text | 名前を正規化した値（NFKC、小文字、空白を除く）。(group_id, name_key)で一意。グループをまたぐまとめにも使う（Q1） |
| `color` | text | アーティストの色。決めた12色のどれか。色は`docs/ui-guidelines.md`の「アーティストの色」。作るときに名前から決めて保存し、公演の券と画面の上の色に使う（2026-11-23、最初の1本の要件。ADR-0002の追記） |

#### `catalog.venues`会場`Venue`

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `group_id` | uuid |  |
| `name` | text |  |
| `nearest_station` | text | null可 |
| `memo` | text | null可 |

#### `catalog.tours`ツアー`Tour`

公演に共通する情報

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `group_id` | uuid |  |
| `name` | text |  |
| `merch_sales_info` | text | null可。グッズの販売時間など |
| `official_url` | text | null可 |

#### `catalog.concerts`公演`Concert`

1回のライブ。確定した公演だけを入れる（Q3）

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `group_id` | uuid |  |
| `tour_id` | uuid | null可。(group_id, tour_id)でtoursを指す（RESTRICT）。単発の公演やフェスはnull |
| `venue_id` | uuid | (group_id, venue_id)でvenuesを指す（RESTRICT）。別グループの会場は結べない |
| `title` | text | null可。単発の公演名やフェス名。tour_idかtitleのどちらかは必ず入れる（CHECK。F6） |
| `date` | date | 公演日（日本時間） |
| `doors_open_at` | time | null可。開場時刻。過去の公演は空でもよい |
| `starts_at` | time | null可。開演時刻 |
| `official_url` | text | null可 |
| `source_draft_id` | uuid | null可。この公演を作った下書きのID。確定の送り直しを同じ下書きに限る。外部キーと索引は付けない。この列を足すmigrationより前に作った行はnull |

#### `catalog.concert_artists`公演とアーティストの対応

1つの公演に複数のアーティスト（フェス、対バン）を持たせる（Q1）

| 列 | 型 | 説明 |
|---|---|---|
| `concert_id` | uuid | PK・concerts.id |
| `artist_id` | uuid | PK・artists.id（RESTRICT） |
| `position` | smallint | 出演順。ワンマンは1件だけ |

#### `catalog.setlists`セトリ`Setlist`

公演ごとに1つ。同時に編集したときの上書きを防ぐ版番号を持つ

| 列 | 型 | 説明 |
|---|---|---|
| `concert_id` | uuid | PK・concerts.id |
| `version` | int | 保存のたびに1増やす。古い版からの保存は断る |
| `updated_by` | uuid | null可。最後に保存したユーザー。退会でnull |
| `updated_at` | timestamptz |  |

#### `catalog.setlist_items`曲目`SetlistItem`

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `concert_id` | uuid | setlists.concert_id |
| `position` | smallint | (concert_id, position)で一意 |
| `title` | text | 曲名の文字列（MVP1） |
| `artist_id` | uuid | null可。フェスでどのアーティストの曲かを示す（SET NULL） |
| `note` | text | null可。「アンコール」など |

#### `catalog.drafts`下書き`Draft`

確定前の公演。中身はJSONで持ち、確定したらconcertsなどの行を作って消す（Q3）

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `group_id` | uuid |  |
| `created_by` | uuid | users.id。退会で本人の下書きを消す |
| `source` | text | `manual` / `autofill`（MVP2） |
| `payload` | jsonb | ツアー名、公演の日付と会場名、アーティスト名など。会場やアーティストがまだ決まっていなくてもよい |
| `created_at` | timestamptz |  |

#### `catalog.concert_change_notices`「変更あり」の印

公演の日付・時刻・会場が直されたことを、まだ見ていない人ごとに1行で持つ（公演カタログとセトリの設計書、2026-12-11）。本人が公演を開くと消す。

| 列 | 型 | 説明 |
|---|---|---|
| `concert_id` | uuid | PK・concerts.id（CASCADE） |
| `user_id` | uuid | PK・groups.users.id（RESTRICT）。退会・抜ける・外すで本人の行を消す |
| `group_id` | uuid | groups.groups.id（RESTRICT） |
| `changed` | int | 変わった項目の和。日付1、時刻2、会場4。2回直されたら和を取る |
| `changed_at` | timestamptz | 最後に印を足した時刻。印の版として使い、足し直すたびに必ず増やす。消すときは画面が見た版以前の行だけを消す |

### 参戦記録（スキーマ`attendance`）

#### `attendance.attendances`参戦`Attendance`

誰がどの公演に行くか。解散後も本人に残る

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `user_id` | uuid | 参戦する本人（Q2） |
| `group_id` | uuid | null可。解散でnullにする。nullの参戦は本人だけが読める |
| `concert_id` | uuid | null可。catalog.concerts.id（RESTRICT）。解散で写しを作るのと同時にnullにする。(user_id, concert_id)で一意 |
| `created_at` | timestamptz |  |

#### `attendance.attendance_records`参戦記録`AttendanceRecord`

行が1つあれば「行った」。参戦と1対1

| 列 | 型 | 説明 |
|---|---|---|
| `attendance_id` | uuid | PK・attendances.id |
| `seat` | text | null可。座席`Seat`。ブロック、列、番号を自由に書く |
| `comment` | text | null可。ひとこと |
| `hidden_companion_count` | smallint | 人数表示に置き換えた同行者の数。初期値0 |
| `recorded_at` | timestamptz |  |

#### `attendance.companions`同行者`Companion`

メンバーか、yoinを使っていない人の名前のどちらか一方を持つ

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `attendance_id` | uuid | attendance_records.attendance_id |
| `user_id` | uuid | null可。メンバーのとき |
| `name` | text | null可。yoinを使っていない人のとき |

#### `attendance.concert_snapshots`公演の写し`ConcertSnapshot`

解散のときに参戦ごとに作る。あとから変わらない

| 列 | 型 | 説明 |
|---|---|---|
| `attendance_id` | uuid | PK・attendances.id |
| `title` | text | 公演のtitle、なければツアー名 |
| `date` | date |  |
| `venue_name` | text |  |
| `artist_names` | text[] | 出演順の名前。未登録なら空の配列 |
| `artist_name_keys` | text[] | artists.name_keyと同じ正規化。アーティストごとのまとめに使う |
| `setlist` | jsonb | 曲名、順番、アーティスト名、メモの配列。セトリ未登録なら空の配列 |
| `taken_at` | timestamptz |  |

### チケット（スキーマ`ticket`）

#### `ticket.ticket_applications`チケット申込`TicketApplication`

1回の申込と、その状態と期限

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `group_id` | uuid |  |
| `concert_id` | uuid | catalog.concerts.id（RESTRICT）。同じグループの公演だけ |
| `applicant_user_id` | uuid | 申込者`Applicant`。リマインドの宛先。申込を編集・削除できるのは申込者だけ |
| `sale_name` | text | null可。「FC先行」など、どの受付か |
| `quantity` | smallint | 枚数 |
| `pickup_method` | text | 受取方法`PickupMethod`：`convenience`（コンビニ発券）/ `smart`（スマチケ） |
| `status` | text | `applied` → `won` / `lost`（当落`LotteryResult`）→ `paid` → `picked_up`。先着の申込は`won`から始めてよい。期限切れは保存せず、`won`のまま入金期限を過ぎたら「期限切れ」と計算する（R9） |
| `result_announced_at` | timestamptz | null可。結果発表日時 |
| `payment_deadline` | timestamptz | null可。入金期限`PaymentDeadline`。過ぎても`won`なら期限切れ。期限切れでも申込者は`paid`に直せる |
| `pickup_starts_at` | timestamptz | null可。受取開始日時`PickupStartsAt`。受取できるかは保存せず計算する |
| `seat_or_entry_number` | text | null可。座席・整理番号`SeatOrEntryNumber`。指定席の座席かスタンディングの整理番号を自由に書き、券面に出す（2026-11-23、最初の1本の要件。ADR-0002の追記） |
| `created_at` | timestamptz | NOT NULL DEFAULT now()。初回にDBで記録し、編集・状態変更・作成の再送では変えない |
| `updated_at` | timestamptz | NOT NULL。書くたびに`max(今の時刻, 前の値 + 1)`にする。書き込みの確かめの文が読んだ版として使うので、同じミリ秒で2回書いても同じ値にしない（R20） |

#### `ticket.distributions`分配`Distribution`

スマチケの1枚ごとの渡し先。スマチケで、状態が当選・入金済み・受取済みの申込だけが持つ。渡し先か「渡した」が入った枚だけ行を持つ（2026-12-23、チケットの残りの設計書）

| 列 | 型 | 説明 |
|---|---|---|
| `ticket_application_id` | uuid | PK・ticket_applications.id |
| `seq` | smallint | PK。何枚目か（1〜枚数） |
| `user_id` | uuid | null可。同じグループのメンバーに渡すとき |
| `guest_name` | text | null可。yoinを使っていない人に渡すとき（Q5）。1〜50字。`user_id`と両方は持たない（2026-12-23） |
| `distributed_at` | timestamptz | null可。渡し終えた時刻 |

### グッズ（スキーマ`merch`）

#### `merch.merch_items`グッズ`MerchItem`

ツアーに属し、ツアーがない公演では公演に属する

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `group_id` | uuid |  |
| `tour_id` | uuid | null可 |
| `concert_id` | uuid | null可。tour_idとconcert_idはどちらか一方だけ入れる。どちらも同じグループのもの |
| `name` | text | 品名 |
| `price` | int | null可。円 |
| `image_key` | text | null可。R2のオブジェクトキー（`groups/<group_id>/items/`の下）。下書きを確定したら、下書きの画像をここにコピーして引き継ぐ |
| `position` | smallint | 一覧の並び順 |
| `source_draft_id` | uuid | null可。この品目を作った下書きのID。確定の送り直しを同じ下書きに限る。外部キーと索引は付けない。この列を足すmigrationより前に作った行はnull |

#### `merch.merch_lists`グッズリスト`MerchList`

公演ごとに1つ

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `group_id` | uuid |  |
| `concert_id` | uuid | 一意 |

#### `merch.buyers`購入担当`Buyer`

リストの品目ごとに、当日買いに行くメンバー

| 列 | 型 | 説明 |
|---|---|---|
| `merch_list_id` | uuid | PK・merch_lists.id |
| `merch_item_id` | uuid | PK・merch_items.id。リストの公演か、そのツアーの品目だけ |
| `user_id` | uuid | 同じグループのメンバー |
| `purchase_status` | text | null可。`bought`（買えた） / `sold_out`（売り切れ）。nullはまだ印を付けていない。購入担当を別の人に替えたらnullに戻す（R14） |

#### `merch.merch_requests`頼まれ物`MerchRequest`

誰がどの品目をいくつ欲しいか。自分の分も1行で持ち、頼んだ人と購入担当が違う行を「頼まれ物」として見せる

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `merch_list_id` | uuid | merch_lists.id |
| `merch_item_id` | uuid | merch_items.id |
| `requested_by` | uuid | 頼んだ人。(merch_list_id, merch_item_id, requested_by)で一意 |
| `quantity` | smallint | 1以上 |

#### `merch.drafts`下書き`Draft`

確定前の品目。公演カタログの下書きとは別のテーブル

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `group_id` | uuid |  |
| `created_by` | uuid |  |
| `source` | text | `manual` / `autofill`（MVP2） |
| `payload` | jsonb | 品名、価格、属するツアーか公演、画像のキー |
| `created_at` | timestamptz |  |

#### `merch.object_deletions`消す予定の画像

品目や下書きを消すのと同じ`batch()`で画像のキーを書き、R2から消せたら行を消す（F3）。R2へ消す要求を送る前に、1つの実行だけが`claim_token`を原子的に書いて引き受ける。消せたときの行の削除と、失敗した回数の記録は、まだ期限のある同じ`claim_token`の実行だけが行う。期限の切れた引き受けは、次の実行が引き受け直す。

| 列 | 型 | 説明 |
|---|---|---|
| `object_key` | text | PK |
| `requested_at` | timestamptz |  |
| `attempts` | smallint | 失敗した回数 |
| `claim_token` | text | null可。R2へ消す要求を送ってよい実行の印。結果を記録するときは同じ印があることを確かめる |
| `claim_expires_at` | timestamptz | null可。引き受けの期限。引き受けから20分後にし、Workersの1回の実行の上限（15分）より長くする |

#### `merch.image_confirmations`確定中の画像

R2でコピーしている途中の画像の記録。ロックの代わりに、解散・退会・外すと重ならないようにする（R21、ADR-0008の決定6）

| 列 | 型 | 説明 |
|---|---|---|
| `object_key` | text | PK。コピー先のキー |
| `group_id` | uuid |  |
| `user_id` | uuid | 確定を頼んだ人 |
| `joined_at` | timestamptz | 確定を頼んだときの、その人の所属の`members.joined_at`。確定の最後に、所属が入り直していないかを見るのに使う |
| `started_at` | timestamptz | 15分より前のまま残った記録は、1分ごとのCronが片づける（下の「画像の確定と、解散・退会・外す」） |

#### `merch.upload_grants`一時置き場へのアップロードの許可

APIが一時置き場に画像を上げた記録。R2の容量の上限を、確定前の画像も含めて数えるために使う（R25）

| 列 | 型 | 説明 |
|---|---|---|
| `object_key` | text | PK。`uploads/<group_id>/<user_id>/`の下のキー |
| `expires_at` | timestamptz | 一時置き場から画像が消える時刻（上げた時刻の1日後）。過ぎた行はCronが消す |

#### `merch.r2_usage`R2の使用量

月ごとのR2の操作の回数（R25）。APIが画像を上げる・見るときと、受け手とCronがR2を操作するときに、同じ`batch()`で足す

| 列 | 型 | 説明 |
|---|---|---|
| `month` | text | PK。日本時間ではなくUTCの`YYYY-MM`（R2の無料の枠の数え方に合わせる） |
| `class_a` | integer | 書き込み・一覧・コピーの回数 |
| `class_b` | integer | 読み取りの回数。画像の口でR2から読んだ数で数える（R27） |

#### `merch.prefix_sweeps`12時間後の置き場の片づけ

解散・退会・外すの最後に、もう一度置き場を一覧して消す予定（R21）。Queuesの遅延のメッセージではなくD1に置く。Queuesのメッセージは24時間で消えるので、受け手が失敗を続けると片づけが消えてしまうため

| 列 | 型 | 説明 |
|---|---|---|
| `prefix` | text | PK。片づける置き場（`groups/<group_id>/`か下書きの置き場） |
| `sweep_at` | timestamptz | 片づける時刻。1分ごとのCronが、時刻の来た行をQueuesに入れる。消し終えたら行を消す。失敗したら行が残り、次の回に入れ直す |

### 通知（スキーマ`notification`）

#### `notification.reminders`リマインド`Reminder`

「この人に、この日に、この文面を届ける」予約。チケットの言葉は持たない

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `user_id` | uuid | 宛先 |
| `dedupe_key` | text | 一意。呼ぶ側が決める文字列（例：`ticket:<申込ID>:payment:eve`）。現行の予約を示す。失効した行は`history:<旧予約ID>`に移す |
| `send_at` | timestamptz | 届ける時刻。期限の種類ごとに呼ぶ側が決める（Q3）。1分ごとのCronが、この時刻の来た行を引き受ける（R22）。(status, send_at)に索引を付ける |
| `attempts` | smallint | NOT NULL DEFAULT 0、CHECK (attempts BETWEEN 0 AND 4)。同じ回の再開では増やさない |
| `retry_at` | timestamptz | null可。次の再送を待っている時刻。CHECK (retry_at IS NULL OR status = 'sending') |
| `recover_until` | timestamptz | NOT NULL。呼ぶ側が決める自動送信の期限（送信期限）。チケットは、計算した送信時刻の1時間後とし、入金ではそれと入金締切の早いほうにする（最初の1本の設計のまま）。初回・再送・引き受け直しに使い、この時刻ちょうどから送信しない |
| `title` | text |  |
| `body` | text |  |
| `url` | text | null可。通知を押したときに開く画面 |
| `status` | text | `scheduled` → `sending` → `sent`、または`canceled`。取り消せるのは`scheduled`だけ（F5）。ただし、解散・退会・外す・抜けるの片づけでは`sending`も`canceled`にし、`claimed_at`と`retry_at`を空にして残りの端末への送信を止める（2026-12-24）。D1を過去の時点に戻したあと、届いたかを確かめられない予約は`held`にし、オーナーが送るか取り消すかを決める（R22） |
| `claimed_at` | timestamptz | null可。Cronが引き受けた時刻。1回の送信を終えて送れていない端末が残ったとき（`retry_at`も入れる）と、1回のCronの端末の数の上限で止めたとき（`retry_at`はnullのまま）にnullに戻す |
| `sent_at` | timestamptz | null可。最初に端末の配信サービスが受理した時刻。sentでnullなら、1台も受理されず完了。別IDで作り直す行はnullから始める |

#### `notification.push_subscriptions`通知先`PushSubscription`

Web Pushを受け取る端末

| 列 | 型 | 説明 |
|---|---|---|
| `id` | uuid | PK |
| `user_id` | uuid |  |
| `endpoint` | text | 一意 |
| `p256dh` | text | Web Pushの鍵 |
| `auth` | text |  |
| `label` | text | 端末の名前。登録したときのブラウザと端末の種類から作る（例「iPhone Safari」）。通知先の一覧で見分けるため（2026-11-21） |
| `created_at` | timestamptz |  |
| `last_failed_at` | timestamptz | null可。送れなかった端末を画面で示すため。その回を終え、再送回数の上限または期限で次の再送ができず、一時失敗が残った端末に記録し、次にその端末へ送れたらnullに戻す。nullに戻すのは、その端末の`reminder_deliveries`を`sent`にするのと同じ`batch()`で行う。`sent`だけを保存して止まると、再開したときにその端末を飛ばし、届いたのに印が残るため。端末が登録を消していた（`gone`）ときは、この行を消す（2026-11-23、最初の1本の要件） |

#### `notification.reminder_deliveries`端末ごとの送信結果

対象端末ごとに最新の送信結果を1行で持ち、送信済みの端末と、その回で試した端末を見分けるため（F5・Q4）

| 列 | 型 | 説明 |
|---|---|---|
| `reminder_id` | uuid | PK・reminders.id |
| `push_subscription_id` | uuid | PK・push_subscriptions.id |
| `status` | text | `sent` / `failed` / `gone`（端末が登録を消していた） |
| `attempt_no` | smallint | NOT NULL、CHECK (attempt_no BETWEEN 1 AND 4)。この結果を記録した回の `reminders.attempts` の値。結果を記録するとき、`status`・`attempted_at`と同じ更新で保存する |
| `attempted_at` | timestamptz |  |

## 解散と退会

### 動かし方（YADR-03、Q5、R23）

- APIは解散・退会・メンバーを外す（抜ける）を受け付けると、1つの`batch()`で状態を`disbanding` / `withdrawing` / `leaving`にし、`groups.erasure_jobs`に行を作る。そのあとQueuesにジョブを入れて、すぐ応答する。
- 処理はQueuesの受け手が行う。誰も画面を開かなくても最後まで進む。
- 1分ごとのCron（リマインドと同じもの）が、`running`のまま`queued_at`と`updated_at`が15分より前のジョブを見つけて、Queuesに入れ直す。Queuesへ入れる前にAPIが止まったジョブも、これで拾う。15分は、Queuesの受け手の1回の実行の上限である。受け手は段を進めるたびに`updated_at`を更新する。
- 失敗はジョブの行の`attempts`で数え、同じ段が進まないまま5回続いたら`failed`にする。Queuesの失敗キューは使わない（ADR-0008の2026-12-24の追記）。Cronは`failed`を入れ直さず、1時間に1回、種類と段と件数をログに出す。
- 段階ごとに`erasure_jobs.step`を進める。DBだけで済む処理は1つの`batch()`にまとめる（申込の削除と通知の予約の取り消し、同行者の削除と人数の加算、写しの作成と`concert_id`のnull化）。同行者の削除と人数の加算は、足す数を消す前の行から数えるので、途中の確かめの文は要らない（設計書「グループの管理」、2026-12-24）。
- R2の画像は、品目や下書きを消すのと同じ`batch()`で`merch.object_deletions`にキーを書く。R2から消せたキーだけ行を消し、失敗したキーは次の回にやり直す。
- どの段階も「まだ残っている行だけを処理する」形にし、2回動いても結果が変わらないようにする。
- 無料プランでは、Queuesの受け手も1回の処理のCPU時間が10ミリ秒までになる見込みである（ADR-0008の決定2）。1回に処理する行の数を少なくし、残りは同じジョブをQueuesに入れ直して続ける。

### 画像の確定と、解散・退会・外す（R13、R21）

画像のアップロードは、一時置き場（`uploads/<group_id>/<user_id>/`の下）を通す（R13）。APIは確定のとき、キーのグループと本人が操作した人に合うかを確かめる（2026-11-21）。端末は一時置き場に上げてから、APIに確定を頼む。`groups/`の下に直接上げるURLは出さない。一時置き場の画像は、`upload_grants`の期限（1日後）が来たら1分ごとのCronが消すので、確定されなかった画像も残らない（2026-12-19、R27。もとはR2のライフサイクルの設定で消す形だった）。

コピー先の論理キーは、確定した品目なら`groups/<group_id>/items/`、下書きなら`groups/<group_id>/drafts/<user_id>/<joined_at>/`の下にする。`<joined_at>`は、そのときの所属の`members.joined_at`（UTCのミリ秒）である。抜けて入り直すと`joined_at`が変わるので、前の所属の片づけが、入り直したあとの下書きの画像を消さない。実際にR2へ置くキーは、論理キーの末尾に`/<generation>`を付け、`generation`には確定を始めるたびに新しいUUIDv7を使う（2026-12-21、グッズリストの論点mc04-image-deletion-claim）。削除待ちに入ったキーを再利用しないので、期限切れの引き受けから遅れて届いたR2の削除が、再確定した画像を消さない。世代の付いていない既存のキーは、そのまま論理キーとして読む。

ロックが無いので、確定は次の順で行う（ADR-0008の決定6）。

1. `batch()`で`merch.image_confirmations`に確定中の記録を書く。記録には、そのときの所属の`joined_at`も書く。先頭の確かめの文で、グループと操作した人の所属が`active`か、コピー先のキーが`object_deletions`に無いか、R2の枚数が上限より少ないか（下の「R2の費用を0円に保つ上限」）を見る。確定済みの品目や下書きが同じ論理キーの世代をすでに指しているときは、新たにコピーせず、そのキーを返す。同じ論理キーの確定中の記録が1件あるときは、その記録を新しい世代のキーへ付け替え、古い世代を`object_deletions`に入れる。古い世代は、実際にコピーできていなくても削除待ちに入れることがある。存在しないキーの削除は害が無く、完了しているコピーは消えるためである。同じ論理キーの確定中が2件以上あるときは確定せず、利用者にしばらくしてから試すよう出す。
2. R2の中でコピーする。
3. `batch()`で品目や下書きの`image_key`を書き、確定中の記録を消す。先頭の確かめの文は、グループと操作した人の所属が`active`か、コピー先のキーが`object_deletions`に無いかに加えて、所属の`joined_at`が確定中の記録の`joined_at`と同じかを見る。枚数と操作の回数は数え直さない。手順1の確定中の記録がコピー先の分をすでに数えているので、数え直すと上限ちょうどの確定が自分の分で断られる（2026-12-20、グッズリストの論点mp-r21-recount）。コピーの途中で抜けて入り直した人の確定は、ここで失敗する。コピー先の下書きの置き場は前の所属のものなので、通すと前の所属の片づけで消えてしまうためである。この`batch()`が確かめの文で失敗したら、APIは後始末をする。後始末は、まず`batch()`でキーを`object_deletions`に書き、それからR2の画像を消す。この`batch()`の先頭の確かめの文は、そのキーの確定中の記録が自分の書いたもの（`started_at`が同じ）のままか無いこと、ほかの確定中の記録が無いこと、品目と下書きのどれもそのキーを指していないことを見る。同じ論理キーの世代を品目か下書きがすでに指しているときは、その確定はもう要らないので、同じ`batch()`で確定中の記録も消す。`object_deletions`に書いたあとのR2の削除は、Cronと同じ引き受けで行う。引き受けられなかった実行はR2を消さず、消せたときの行の削除と失敗の記録は、まだ期限のある同じ`claim_token`の実行だけが行う。
4. 下書きを品目に確定するときは、画像を`drafts/`の下から`items/`の下にコピーし、品目の`image_key`には`items/`のキーを書いて、下書きのキーは`object_deletions`に入れる。こうすると、確定した品目の画像は作った人の退会や脱退で消えない。

確定は、同じ画像で何度やり直しても結果が変わらない。成功したあとの再送は同じキーを返す。失敗したあとの途中再開では、中の世代は新しくなることがある。やり直しでは古い世代が`object_deletions`に増えるが、確定中の記録を持つやり直しは、上限ちょうどでも続けられる。増えた分は古い世代の片づけで戻る。手順3の確かめの文は、確定中の記録がまだあることも見る。

APIが手順1と3のあいだで止まると、確定中の記録が残る。1分ごとのCronは、`started_at`が15分より前の記録を片づける。片づけは、記録を消してキーを`object_deletions`に書く`batch()`（先頭の確かめの文で、記録がまだあるかを見る）のあとに、同じ引き受けでR2からその画像を消す。APIの手順3とCronの片づけは、どちらも確定中の記録があることを確かめるので、通るのは片方だけである。APIがまだ動いていて手順3が先に通れば、Cronは何もしない。Cronが先なら、APIの手順3は失敗し、利用者にもう一度試すよう出す。

解散・退会・外すの片づけでは、次の順で画像を消す。

1. 状態を変えた`batch()`より後は、新しい確定中の記録を書けない。
2. `object_deletions`と`image_confirmations`にあるキーの画像を消す。
3. R2で置き場を一覧して、残っている画像を消す。解散なら`groups/<group_id>/`の下すべて、退会と外すなら`erasure_jobs.drafts_prefixes`の置き場の下だけにする。
4. 最後の段で、手順3と同じ範囲を12時間後にもう一度一覧して消す予定を`merch.prefix_sweeps`に書く。1分ごとのCronが時刻の来た行を1回に1件、100件まで一覧して消し、空になったら行を消す（2026-12-24）。APIがコピーのあと止まって残った画像は、これで消える。

APIがコピーのあと止まって`items/`の下に残った画像は、どの品目も指さないまま、グループの解散のときに消える。

### R2の費用を0円に保つ上限（R25）

0円は運用の目標ではなく、上限として守る（2026-11-27 オーナーの決定）。R2は無料の枠を超えると従量の料金がかかるので、枠に近づいたら新しい画像を受け付けない。

- 枚数の上限は、全部のグループを合わせて4,000枚。1枚2MBまでなので、最大でも8GBで無料の10GBに収まる。
- 数えるのは、R2に置かれるオブジェクトの数である。品目と下書きが指す画像、`upload_grants`の行（一時置き場。確定したあとも1日残るので、確定しても数から外さない。期限が過ぎた行も、Cronが消して`object_deletions`へ移すまで数える）、`image_confirmations`（確定中のコピー先）、`object_deletions`（削除待ち）を足す。
- この数は、増やす書き込みの`batch()`の先頭の確かめの文で、上限より少ないかを見る。増やす書き込みは2つある。一時置き場へ上げるとき（`upload_grants`に行を書く）と、確定の手順1（`image_confirmations`に行を書き、コピー先の分を取る）である。1枚の画像は一時置き場とコピー先の2つを数えるので、一時置き場にだけ先にたくさん上げても、確定のときのコピーで上限を超えない。同じ確定のやり直しでは、`image_confirmations`の行を新しい世代へ付け替えるだけなので、上限ちょうどでも続けられる。古い世代の`object_deletions`が一時的に増える分は片づけで戻る。
- R2の操作の回数は、`r2_usage`に月ごとに数える。class A（書き込み・一覧・コピー）は無料の枠が月100万回、class B（読み取り）は月1,000万回である。どちらかが枠の8割に達したら、その月は新しい画像を受け付けない。画像の口で読むのも8割で止め、画面は画像の代わりに「今月は画像を表示できません」と出す。
- 上限で断ったときも、下書きと品目は画像なしで保存できる。画像はあとから付け直せる。

### 解散で残すもの（Q2）

- 公演日が解散した日（日本時間）以前の参戦は、本人に残す。参戦ごとに`concert_snapshots`を作り、`concert_id`と`group_id`をnullにする。参戦記録がなくても残す。
- 公演日が解散した日より後の参戦（これからの予定）は消す。
- 解散後の参戦は、本人だけが読める。

### 退会で消す範囲（Q1）

- 消すもの：本人だけのデータ。アカウント（Better Authのユーザー・セッション・パスキーと`users`）、本人あての戻すリンク、メンバーの行、参戦と参戦記録と写し、本人が申込者の申込、頼まれ物、下書き、通知の予約と端末。
- 残すもの：グループの全員のデータ。公演、セトリ、確定した品目と画像は残し、作った人の情報は持たない（`setlists.updated_by`はnullにする）。
- ほかの人のデータの中の本人：同行者は人数に置き換える。分配先は空に戻す。購入担当は担当なしに戻す。
- ログには個人の情報を書かない。D1を過去の時点に戻せる期間（無料プランで7日。ADR-0008）のあいだは、消したデータを戻せる。このことを外部FAQに書く。
- メールは送らないので、メールの送信の抑止リストは無い（もとはSESの抑止リストを消す対象にしていた）。
- 画像のR2のバケットは古い版を残さない。消した画像が完全に消えるようにする（2026-11-21、R18）。

### 退会の手順（YADR-04）

1. `users.status`を`withdrawing`にする（`batch()`。先頭の確かめの文で`active`を見る）。画面には「退会を受け付けました」と出す。
2. 同じ`batch()`で、Better Authの本人のセッションを消す。パスキーは残っていても、`users.status`の確認で断れる。
3. Queuesの受け手がアプリのデータを消す。本人のセッションは要らない。
4. Better Authの本人のユーザーとパスキーを消す。
5. `users`の行を消す。最後の段で、同じ`batch()`で`merch.prefix_sweeps`に12時間後の片づけを書いてから`erasure_jobs`の行を消す（R17、R21）。

- 仲間と使うグループのオーナーなら、1の前に一番前から参加しているメンバーへ引き継ぐ。ほかにメンバーがいなければ、そのグループを解散する。自分用グループは解散と同じ順で消す。
- APIはセッションが有効かに加えて、`users`の行が`active`かを毎回確かめる。
- `users`の行は、招待リンクから登録したときと、最初のオーナーを作るときだけ作る。Better Authのユーザーがいても、`users`の行が無ければ何もできない。
- 招待リンクの回数や期限で登録を断ったとき、APIはその要求で作ったBetter Authのユーザーとパスキーを消す。消す前にAPIが止まって残ったもの（`users`の行から指されないBetter Authのユーザーで、作ってから1時間より前のもの）は、1分ごとのCronが消す（R24）。

### メンバーを外す・自分から抜ける（R10）

- 外すのも抜けるのも同じ処理（`erasure_jobs.kind = leave`）で、その人の、そのグループでのデータだけを扱う。
- オーナーが抜けるときは、次のオーナーを本人が選ぶ。外すときは、そのグループの招待リンクをすべて使えなくする（2026-12-24、gm-owner-handover、gm-revoke-invites）。
- 始めに`members.status`を`leaving`にする（`batch()`。先頭の確かめの文で`active`を見る）。その人はそのグループを見られず、書き込みもできなくなる。
- 参戦：公演日が外した（抜けた）日以前の参戦は写しを作って`concert_id`と`group_id`をnullにし、本人に残す。これからの予定は消す。
- チケット：その人が申込者の申込を消し、同じ`batch()`で通知の予約を取り消す。ほかの人の申込でその人に分配した行は、渡し先を空に戻す。
- グッズ：その人の頼まれ物と下書きを消す（下書きの画像はobject_deletionsへ）。購入担当の行を消し、担当なしに戻す。
- ほかのメンバーの参戦記録でその人が同行者になっていたら、名前を人数に置き換える。
- その人あてで、そのグループのオーナーが出した戻すリンクは、始めの`batch()`で`revoked_at`に時刻を入れる。
- 公演カタログ：その人の、そのグループの「変更あり」の印（concert_change_notices）を消す。
- 最後にmembersの行を消す。そのあと招待リンクから入り直すことはできる。

### 各文脈で起きること

| 文脈 | 解散のとき | 退会のとき（本人のuser_idで） |
|---|---|---|
| グループ | 最初に`groups.status`を`disbanding`にし、招待リンクに`revoked_at`を入れる。最後にmembers、invite_links、groupsを消す | 最初に`users.status`を`withdrawing`にする。membersの行を消す。最後にusersの行を消す |
| 参戦記録 | 過去の公演の参戦は写しを作って`concert_id`と`group_id`をnullにし、companionsを消してその数を`hidden_companion_count`に足す。これからの公演の参戦は消す | 本人のattendancesを消す（記録、同行者、写しも消える）。ほかの人のcompanionsで本人を指す行は消して、人数に足す |
| チケット | ticket_applicationsを消し（distributionsも消える）、同じ`batch()`で通知の予約を取り消す | 本人が申込者の申込を消し、予約を取り消す。ほかの人の申込で本人に分配した行は、渡し先を空に戻す |
| グッズ | 画像のキーをobject_deletionsに書いてから、merch_items、merch_lists、draftsを消す。そのあとR2の画像を消す（上の「画像の確定と、解散・退会・外す」） | 本人のmerch_requestsとdraftsを消す（下書きの画像はobject_deletionsへ）。本人が購入担当のbuyersの行を消す |
| 公演カタログ | グループの行をすべて消す。concert_change_noticesは`group_id`で先に消す（groupsを消す前） | 本人のdraftsとconcert_change_noticesを消す。setlistsの`updated_by`をnullにする |
| 通知 | （チケットからの取り消しで済む） | 本人のreminders、reminder_deliveries、push_subscriptionsを消す |

## 通知

### 届ける時刻（Q3、YADR-08）

チケットが期限の種類ごとに送信時刻を決め、通知に予約する。

| 期限 | 届ける時刻 | `dedupe_key`の例 |
|---|---|---|
| 結果発表日時 | 発表の時刻 | `ticket:<申込ID>:result` |
| 受取開始日時 | 受取開始の時刻 | `ticket:<申込ID>:pickup` |
| 入金期限 | 前日の20時と、締切の3時間前の2回 | `ticket:<申込ID>:payment:eve`、`ticket:<申込ID>:payment:3h` |

- 予約したときに送信時刻がもう過ぎていた場合は、下の「予約の作り方」の期限判定に従う。

### チケットの状態と予約（R9）

- 当選（`won`）にしたら、入金期限の2回の予約を作る。入金済み（`paid`）にしたら入金期限の予約を取り消し、受取開始の予約を作る。
- 落選、申込の削除、解散、退会、外す・抜けるでは、まだ届いていない予約を取り消す。期限を直したら予約を作り直す。
- 期限切れは保存しない。`won`のまま入金期限を過ぎた申込を「期限切れ」として表示・集計する（受取できるかを計算するのと同じ考え方）。定期の処理が要らず、申込者が期限切れから入金済みに直すのも`won` → `paid`の通常の更新で済む。
- 入金済みにしていない申込には受取開始の予約がないので、期限切れの申込に受取開始の通知は届かない。

### 予約の作り方（R22）

リマインドは、`reminders`の行に送信時刻を書くだけにする。1件ごとの予約は作らない（ADR-0008の決定4。もとはEventBridge Schedulerの1回限りの予約。R11）。1分ごとのCronが送信時刻の来た行を引き受けて送るので、送信は最大1分遅れる。D1は使わないあいだも眠らないので、毎分見ても費用は増えない。

- 予約するとき：`reminders`の行を書く。
- 取り消すとき：`status = 'scheduled'`か`held`の行だけを`canceled`にする。`held`のあいだに申込を直したときも、`held`の行は`scheduled`と同じく取り消し・時刻の変更・履歴への移動の対象にする（2026-11-28）。
- 未送信（`scheduled`）の予約の時刻を直すとき：`status = 'scheduled'`の行だけを条件付きで更新し、`send_at`と`recover_until`を同時に替える。0行なら、もう送り始めているので直さない。
- 状態・期限が変わって旧予約が無効なら、後継の予約がなくても旧行の`dedupe_key`を`history:<旧予約ID>`へ移す。未送信の行は取り消すか、新しい時刻へ切り替える場合は現行キーを保つ。差分の計算時点で`sending`・`sent`・`canceled`なら時刻・送信結果は更新しない。後継が必要なときだけ、元のキーで別IDの行を作る。旧行の送信結果は別IDに引き継がない。
- 予約したときに送信時刻を過ぎていたら、`recover_until`より前なら行を書き、次のCronで送る。`recover_until`ちょうど以降なら書かない。
- その回の送信を終えても一時失敗が残り、5分後が送信期限より前なら、`retry_at`に5分後を入れる（3回まで）。再送回数を使い切るか期限で打ち切ったときは、下の「送り方」の完了処理に進む。

### D1を過去の時点に戻したとき（R22）

戻すと、実際には届いた通知もDBでは未送信に戻る。そこで、送信の記録を、戻しても消えない場所に別に残す（2026-11-27 オーナーの決定）。

- 送信の記録は、本体と別のD1のデータベース（`send_log`）に置く。D1の過去の時点に戻す操作はデータベースごとなので、本体を戻しても`send_log`は戻らない。無料プランでもデータベースは複数作れる。
- 端末に送れたら、本体の`reminder_deliveries`を`sent`にする前に、`send_log`に（予約ID、端末ID、回、送った時刻）を書く。`send_log`に書けなかったら、その端末は本体でも`sent`にしない。送ったのに記録が無いことは起きるが、記録があるのに送っていないことは起きない。
- `send_log`には、送ったときの予約の`send_at`も書く。突き合わせでは、予約の今の`send_at`と同じ記録だけを数える。時刻を直した予約は同じIDのまま`send_at`が変わるためである（2026-11-28）。
- 同じ`yoin-send-log`に、戻すリンクとオーナーの戻しの失効記録（`revocations`）も置く。本体の確定より先に処理中を記録し、確定を確認したら完了にする。本体が確定を断ったと確認できた回は、その回で足した鍵とセッションの片づけを確認してから中止にする。`reconciled_pause_at`は、どの停止で突き合わせたかを示す。同じ停止で確かめた行を読み直さないためである。
- 本体を戻したあとは、完了した回の失効を当て直す。処理中の回は同じ記録から続ける。中止した回では古い鍵や既存のセッションの失効を当て直さない（2026-11-28、大関さんの決定）。
- 同じ`yoin-send-log`に、解散・退会・外すの片づけの記録（`erasure_log`）も置く。書くのは、ジョブの名前、対象のID、`joined_at`、受け付けた時刻だけである。本体を戻したあとの突き合わせで、受け付けより前の時点に戻っていたら、同じジョブをもう一度作る（2026-12-24、gd-restore-replay）。抜けた人がオーナーに戻っていたら、退会と同じ順で次のオーナーを決め直す。外す・抜けるのやり直しでは、そのグループの招待リンクを全部無効にする（2026-12-24、gp-restore-owner、gp-restore-invites）。
- `send_log`と`erasure_log`は90日より前の行を消す。

戻す手順は次のとおり。手順の細部は最初の1本の設計書に書く。

1. 戻す前にCronを止め、止めた時刻を記録する。
2. 本体を戻したあと、`scheduled`・`sending`の行を`send_log`と突き合わせる。`send_log`に記録がある端末は、本体の`reminder_deliveries`もその回で`sent`にする（一部の端末にしか記録が無い予約も同じ）。対象の端末すべてに送った記録がある予約は、`sent`にして送り直さない。
3. 送った記録が一部にしか無い予約と、`send_at`が戻した先の時点からCronを止めた時刻までにある予約は、`held`（保留）にする。記録で届いたかを確かめられないためである。Cronは`held`を引き受けない。
4. `send_at`が止めた時刻より後の予約は、そのまま残す。
5. Cronを再開する。`held`の予約は、オーナーが1件ずつ確かめて、送るか取り消すかを決める。取り消すときは`canceled`にする。送るときは`recover_until`を今から1時間後にし、`attempts`が0なら`scheduled`に戻す（Cronが初回として引き受け、`attempts`を1にする）。`attempts`が1以上なら`sending`に戻して`claimed_at`と`retry_at`をnullにする（同じ回の続きとして引き受ける）。どちらでも、手順2で`sent`にした端末には送らない。

### 送り方（F5、Q4、R22）

- 1分ごとのCronは、引き受けられる行を`send_at`の早い順に数行だけ選ぶ。引き受けられるのは、DBの現在時刻が`recover_until`より前で、次のどちらかの行である。
  - `scheduled`で、`send_at`が今以前の行。
  - `sending`で、`claimed_at`がnullで、`retry_at`がnullか今以前の行（再送か、上限で止めた回の続き）。
  - `sending`で、`claimed_at`が10分より前の行（途中で止まった回の引き受け直し）。
- 引き受けは、選んだ行を同じ条件で`sending`に更新し、`claimed_at`に今の時刻を入れる条件付きの`UPDATE ... RETURNING`で行う。返ってきた行だけを送る。D1は1度に1つの処理しかしないので、Cronが2回重なっても、同じ行を引き受けられるのは1回だけである。回の数え方は次のとおり。`scheduled`の行（初回）と、`retry_at`が入った行（再送）の引き受けは、`attempts < 4`も条件にして、同じ更新で`attempts`を1増やし、`retry_at`を空にする。`retry_at`がnullで`claimed_at`もnullの行（上限で止めた回の続き）と、`claimed_at`が10分より前の行（引き受け直し）は、同じ回なので`attempts`を増やさない。
- 引き受けたときの`claimed_at`の値を、その回の引き受けの印にする。送信結果の記録、上限で止めて`claimed_at`をnullに戻す更新、再送の`retry_at`を入れる更新、完了処理は、どれも`claimed_at`がその値のままかを条件にする。0行なら、ほかの実行が10分後に引き受け直したので、その実行は何も書かずに止まる。端末ごとのWeb Push要求の直前にも、期限と一緒に`claimed_at`がその値のままかを確かめる。
- 無料プランでは、Cronの1回の処理のCPU時間が10ミリ秒までである（ADR-0008の決定2）。1回のCronで送る端末の数に上限を付ける。上限に達したら、`retry_at`はnullのまま`claimed_at`をnullに戻して止める。次の分のCronがすぐに同じ回の続きとして引き受け、まだ試していない端末に送る。10分待つのは、処理が止まって`claimed_at`が残ったときだけである。上限の値は、大関の手元で計ってから決める。
- 送る端末を選ぶときは、`reminder_deliveries`の`sent`・`gone`を回に関係なく除く。同じ回を再開するときは`attempt_no`がその回と一致する`failed`も除く。結果がまだない端末と、前の回の`failed`だけがその回の対象となる。次の再送回は`attempts`を増やすので、前の回で`failed`だった端末も試せる。
- 端末ごとのWeb Push要求を始める直前も期限を確認する。全対象を試すか、期限ちょうど以降になって残りの送信を止めたあとにだけ、次の再送を判断する。再送回数の上限または期限で次の再送ができなければ完了処理に進む。完了処理は、状態と引き受け時刻を照合する条件付きの更新で行い、他の実行と同時に完了処理をしない。結果が`failed`のままの登録済み端末にだけ`last_failed_at`を保存する。成功時刻・結果・回数は保持し、完了時に`sent`に変更して`retry_at`と`claimed_at`を空にする。送れなかったことの知らせ方は、ADR-0008の「決めないこと」に回した。
- 取り消しは`scheduled`の予約だけを`canceled`にする。引き受けより先に取り消せば送らない。
- 端末ごとの送信結果は、送信のたびに`reminder_deliveries`の同じ行に記録する。結果を記録する前に処理が止まった場合は、同じ回でその端末をもう一度試すことがある。
- 端末に送れたら、その端末の`reminder_deliveries`を`sent`にし、`push_subscriptions.last_failed_at`をnullに戻す。2つの更新は同じ`batch()`で行う。
- 避けるのは取りこぼし。送信の直後に処理が止まったときの重複と、引き受けたあとに取り消された通知が届くことは許す。
- 申込詳細を読むときは、DBの現在時刻が`recover_until`ちょうど以降の`scheduled`・`sending`を表示上だけ`sent`として返す。予約行は更新せず、受理記録は`sent_at`の有無で返す。

## 前の決定から変える点

- 文脈マップとADR-0001では「各文脈はメンバーIDを使う」とした。参戦は解散後も本人に残るので、ユーザーIDとグループIDで持つ形に変える。メンバーかどうかの確認はグループの文脈に聞く点は変えない。2026-11-12にADR-0002の承認で確定した。
- 自分が買う分も`merch_requests`に入れ、頼んだ人と購入担当が違う行を画面で「頼まれ物」として見せる。用語集の定義は変えない。
- 2026-11-06の「文脈をまたぐIDに外部キーを張らない」は、2026-11-07に「RESTRICTだけ張る」に変えた。
- 2026-11-06の「Lambdaは2つ」は、2026-11-07に「`erasure-worker`を足して3つ」に変えた。
- PR/FAQの「通知は期限の当日中に届けばよい」を、期限の種類ごとの時刻に変えた。
- ADR-0008の決定6では、12時間後の置き場の片づけをQueuesの遅延のメッセージにした。受け手が失敗を続けると、24時間でメッセージが消えて片づけも消えるので、予定はD1の`merch.prefix_sweeps`に置き、Cronが時刻の来た行をQueuesに入れる形に変えた（2026-11-27、R21）。
- 2026-11-10、PR #1のレビュー（Codex）を受けて2点を直した。送信の途中で止まったリマインドを10分後に引き受け直せるようにした（見張りの予約を足した）。`erasure_jobs`の一意の決まりを、終わっていない記録だけにかけるようにした。
- 2026-11-27、DBをD1に替えた（ADR-0008）。書き込みのロック（`FOR SHARE`）は確かめの文に、リマインドの1件ごとの予約と見張りは1分ごとのCronに、`erasure-worker`と見張りの予約はQueuesとCronに替えた。`reminders.schedule_name`、`reminder_generation_seq`、`erasure_jobs.watchdog_at`、`invite_links.registration_starts`はやめた。

## 決めたこと

2026-11-06

| # | 決めること | 決定 |
|---|---|---|
| Q1 | 参戦記録をアーティストごとにまとめる方法 | 公演に複数のアーティストを持たせ、グループをまたぐときは名前でまとめる |
| Q2 | ほかの文脈がメンバーを指す方法 | ユーザーIDとグループIDで持つ |
| Q3 | 下書きをどう持つか | 別テーブルにJSONで持つ |
| Q4 | オーナーが退会したときの扱い | 一番前から参加しているメンバーに引き継ぐ。ほかにいなければ解散 |
| Q5 | スマチケの分配先にyoinを使っていない人を入れられるか | 名前で入れられる |
| Q6 | 文脈をまたぐIDに外部キーを張るか | 張らない（11-07にR6で変更） |
| Q7 | Lambdaの関数をどう分けるか | APIで1つ、通知の送信で1つ（11-07にR5で変更） |
| Q8 | グループの文脈のスキーマ名 | `groups` |
| Q9 | 1人で行く公演を記録するグループをどう作るか | 登録したときに自分用グループを自動で作る |

2026-11-07（レビュー対応）

| # | 決めること | 決定 |
|---|---|---|
| R1 | 退会で消す「本人のデータ」の範囲 | 本人だけのデータを消し、共有データは残す |
| R2 | 解散したとき、どの参戦を本人に残すか | 過去の公演は残し、これからの予定は消す |
| R3 | リマインドをいつ届けるか | 期限の種類ごとに時刻を決める |
| R4 | 通知の重複と取りこぼしのどちらを避けるか | 取りこぼしを避け、まれな重複は許す |
| R5 | 解散と退会の処理をどこで動かすか | 専用の関数を足して裏で処理する |
| R6 | 文脈をまたぐIDに外部キーを張るか | RESTRICTだけ張る |
| R7 | 名前でまとめることの誤差を受け入れるか | MVP1では受け入れる |

2026-11-07（ユーザーストーリーの問いへの答え。詳しくは[ユーザーストーリー](user-stories.md)）

| # | 決めること | 決定 |
|---|---|---|
| R8 | 参戦記録の座席とひとことを、同じグループのほかのメンバーも見られるか | 見られる。編集と削除は本人だけ |
| R9 | 入金期限を過ぎても入金済みにしていない申込を、自動で期限切れにするか | 自動で期限切れにする。期限切れは保存せず計算する。申込者は入金済みに直せる |
| R10 | メンバーを外す機能をMVP1に入れるか | 入れる。自分から抜けるも入れる。その人のデータは解散と同じ扱い |

2026-11-07（AWS構成を見て）

| # | 決めること | 決定 |
|---|---|---|
| R11 | リマインドを1件ずつ予約するか、定期的に起動してまとめて送るか | 1件ずつSchedulerの1回限りの予約を作る。Neonの無料枠の計算時間を、定期の起動で使い切らないため。解散・退会の再開も、定期の起動をやめて見張りの予約にする（2026-11-27にR22・R23で置き換えた） |

2026-11-13（AWS構成のレビューを受けて）

| # | 決めること | 決定 |
|---|---|---|
| R12 | グループを抜けた人が、手元に残った画像の取得用URLで画像を見られる時間 | 取得用URLの有効期限を5分にし、その間は見られる例外として認める。見るたびに確かめるには画像をLambdaに通す必要があり、費用と作りが重くなるため |
| R13 | 解散や削除のあとに、遅れて届いたアップロードで画像ができないようにする方法 | 一時置き場に上げてから、APIがグループの状態を確かめて確定する。確定されなかった画像は1日で自動で消える |

2026-11-21（ユーザーストーリーM-06を足して）

| # | 決めること | 決定 |
|---|---|---|
| R14 | 物販で買えた・売り切れの印をどこに持つか | `merch.buyers`に`purchase_status`を足す。印は公演ごと・品目ごとに1つで、付けられるのは購入担当だけ。購入担当を替えたら印は消える。担当なしの品目には印を付けられない。売り切れを除いた合計金額は保存せず計算する。新しい表にしないのは、印を付ける人も単位も購入担当と同じため |

2026-11-21（API設計のレビューを受けて。詳しくは[API設計](api.md)）

| # | 決めること | 決定 |
|---|---|---|
| R15 | ほかのグループの一時置き場の画像を取り込めないようにする方法 | 一時置き場のキーにグループと本人のIDを入れ、確定のときに合うかを確かめる |
| R16 | 別の人の端末の通知先を登録しようとしたとき | 奪わずに断る。画面は購読をやり直して新しい通知先で登録する |
| R17 | 終わった解散・退会の記録をいつ消すか | 最後の段で行ごと消す。失敗の記録には個人の情報を書かない |
| R18 | 画像のS3でバージョニングを使うか | 使わない。消した画像を完全に消す |

2026-11-27（DBをD1に替えて。詳しくは[ADR-0008](decisions/ADR-0008-cloudflare.md)）

| # | 決めること | 決定 |
|---|---|---|
| R19 | スキーマの無いD1で、文脈をどう分け、型をどう持つか | 表の名前の頭に文脈の名前を付ける。時刻はUTCのミリ秒の`integer`、日付と時刻は日本時間の`text`、JSONは`text` |
| R20 | ロックの無いD1で、書き込みの決まりをどう守るか | 先に読んで判断し、`batch()`の先頭に確かめの文を置く。途中で条件が変わる文の前にも置く |
| R21 | ロックの無いR2の画像の確定と、解散・退会・外すをどう重ならないようにするか | 確定中の記録を書いてからコピーし、確定に失敗したらAPIがコピーを消す。片づけは置き場を一覧して消し、12時間後にもう一度消す（予定はD1の`prefix_sweeps`に置く）。下書きの置き場に入った時刻を入れる。15分より前のまま残った確定中の記録はCronが片づける |
| R22 | リマインドをどう送るか | 1分ごとのCronが送信時刻の来た行を条件付きの更新で引き受ける。1件ごとの予約は作らない。引き受けた`claimed_at`の値を印にし、その回の書き込みはすべて印が変わっていないことを条件にする。送信の記録を別のD1（`send_log`）に残し、DBを戻したあとは記録と突き合わせ、確かめられない予約は`held`にしてオーナーが決める |
| R23 | 解散・退会・外すをどう動かし、止まったら再開するか | Queuesの受け手が処理し、止まったジョブは1分ごとのCronが入れ直す。同じ段が進まないまま5回続いたら`failed`にして入れ直さない（2026-12-24に失敗キューから替えた） |
| R24 | 招待リンクからの登録で、使える回数をどう守るか | パスキーを登録したあとの1つの`batch()`で、確かめの文（期限・取り消し・回数）、ユーザーと所属の作成、`used_count`の加算をまとめて流す。Cognitoの登録前の受付回数（`registration_starts`）はやめる。断られたら、APIがその要求で作ったBetter Authのユーザーとパスキーを消す。消す前に止まって残ったものは、Cronが1時間後に消す |
| R25 | R2の無料の枠（10GB、月にclass A 100万回・class B 1,000万回）を超えないようにする上限 | 画像は1枚2MBまで（画面で縮めてから上げる）。品目と下書きの画像は、全部のグループを合わせて4,000枚まで。0円は目標ではなく上限として守る。枚数は、品目と下書きの画像に、一時置き場へ上げた分、確定中、削除待ちを足して数える。R2の操作の回数も月ごとに数え、無料の枠の8割に達したら新しい画像を断る。断ったときも、画像なしで下書きと品目を保存できる |

2026-11-28（最初の1本をCloudflareに合わせて。詳しくは`docs/discussions/first-slice-cloudflare.md`）

| # | 決めること | 決定 |
|---|---|---|
| R26 | パスキーの端末をすべてなくしたメンバーをどう戻すか | 最初のオーナー（`groups_setup_state.owner_user_id`）だけが出せる戻すリンク（`groups.recovery_links`）で、前と同じユーザーに新しいパスキーを結び付ける。1回だけ・24時間・トークンはハッシュだけ。使ったら古いパスキーとセッションを消す。オーナーは自分の分を出せない |

2026-12-19（グッズリストの設計で。詳しくは`docs/designs/merch.md`の「画像の道」）

| # | 決めること | 決定 |
|---|---|---|
| R27 | 画像の上げ下ろしの道と、一時置き場の片づけ | 画像は署名付きURLでなく、APIを通して上げ下ろしする。APIは毎回ログインとメンバーを確かめ、応答をブラウザにしまわせる時間は長くても5分にする（R12の5分は変えない。いまの実際の応答は`no-store`）。R2の読み取りの回数は画像の口で読むたびに数える。一時置き場の画像は、Voidの設定にR2のライフサイクルが無いので、`upload_grants`の期限からCronが消す（2026-12-19、グッズリストの設計書。論点md-image-routeで大関さんが決定。ADR-0008の2026-12-19の追記） |

## 試験の一覧

レビューの通過条件を、工程4以降の試験にする。

| 指摘 | 試験 | 期待する結果 |
|---|---|---|
| YADR-01 | Aだけのメンバーと、AとBの両方のメンバーで、Aの画面からBの公演・会場・品目を指定する。A内で別のツアーの品目をリストに載せる | 取得も更新も「見つからない」で断る。Bの中身は返さない |
| YADR-02 | 書き込みを、先に読んだ直後（`batch()`の前）で止め、解散・退会を始める。逆の順番も試す | 解散より先に流れた`batch()`は削除・写しの対象に入る。解散のあとの`batch()`は確かめの文で失敗し、どの文も残らない。孤児の行は0件 |
| YADR-03 | DB更新の直後、R2の応答前、一部の画像の削除に失敗した時点で止め、ジョブを再開する。画像のコピーの途中で解散を始める | 通知の取り消し漏れと画像の残りが0件。同行者は1回分だけ人数に足される。止まっても`erasure_jobs`で状態がわかる。12時間後のやり直しのあと、解散したグループの画像は0件 |
| YADR-04 | ログインしたまま退会し、手順の途中で止める | 残ったセッションやパスキーで操作も登録もできない。再開後、R1の範囲がすべて消える |
| YADR-05 | Cronを同じ分に2回動かす。引き受けの前と後に取り消す。2端末のうち1端末だけ送れた直後に止める | 取り消しが先なら送らない。同じ行は1回しか引き受けられない。送れていない端末だけに送る |
| YADR-06 | 予定・記録なしの過去公演・記録ありの過去公演を同じグループに入れ、セトリ未登録とツアー名だけの公演も含めて解散する | 過去の公演の参戦だけが残り、本人だけが読める。題名とセトリ未登録の表示が出る |
| YADR-07 | 使用中の会場を消す。オーナーが退会する | 会場は消せない。引き継いだグループとほかのメンバーのデータは残る |
| YADR-08 | 日本時間9時締切の入金期限、送信時刻を過ぎてからの予約、日付をまたぐ再試行 | 前日20時と6時に届く（最大1分遅れ）。予約したときに送信時刻を過ぎていても、送信期限（送信時刻の1時間後と入金締切の早いほう）より前なら次のCronで送る。送信期限を過ぎていたら作らない。例えば8時に当選を登録すると、前日20時の分（期限21時）も6時の分（期限7時）も作らない |
| R9 | 当選のまま入金期限を過ぎる。その後、入金済みに直す | 期限を過ぎたら期限切れと表示され、受取開始の通知は届かない。入金済みに直すと受取開始の予約ができる |
| R10 | 書き込みの途中でメンバーを外す。過去の参戦・予定・申込・頼まれ物・購入担当・ほかの人の記録の同行者を持つメンバーで試す | 外し始めたあとの書き込みは断る。過去の参戦だけが本人に残り、ほかは消えるか空に戻る。同行者は人数になる |
| YADR-09 | 改名の前後、同じ名前の別人、解散の前後で集計する | 上の「アーティストごとのまとめ方」の表のとおりになる |
| R22 | D1を戻す手順を、Cronを止める前に届いた通知・戻した先からCronを止めるまでに届いた通知・2端末のうち1端末だけ届いた通知・まだ送っていない通知で試す。`held`になった初回前と再送中の予約を、オーナーが送るにする | `send_log`に全端末の記録がある通知は`sent`になり、送り直さない。記録で確かめられない通知は`held`になり、オーナーが決めるまで送らない。Cronを止めた時刻より後の通知は送る。`held`から送ると、届いた記録のある端末には送らず、送信結果を保存できて完了する |
| R22 | 引き受けてから10分過ぎても前の実行が動いているところに、Cronが同じ予約を引き受け直す | 前の実行の送信結果の記録・完了処理は0行になり、前の実行は止まる。完了処理は1回だけ |
| R24 | 回数の残りが1の招待リンクで、2人が同時に登録する。断られた側のAPIを、Better Authのユーザーを消す前に止める | 1人だけ登録できる。もう1人は確かめの文で断られ、そのBetter Authのユーザーとパスキーは、APIかCronが消す |
| R20 | 同じミリ秒に、同じ申込へ2回書く | 2回目の書き込みは、1回目の前に読んだ`updated_at`では確かめの文を通らない |
| R21 | 確定中の記録を書いた直後にAPIを止める。15分後のCronの片づけと、遅れて動いたAPIの手順3を両方の順番で流す。12時間後の片づけの受け手を失敗させ続ける | 通るのは片方だけで、コピーは品目か下書きに使われるか、消えるかのどちらか。片づけの予定は`prefix_sweeps`に残り、次の回にやり直す |
| R25 | 品目と下書きの画像、一時置き場へのURL、確定中、削除待ちを合わせて上限の数にする。上限の半分のURLを取ってから全部を確定する。R2の操作の回数を無料の枠の8割にする | どれも上限を超えるところで断る。画像なしの下書きと品目は保存できる |
| R21 | 古いAPIを手順3の前で15分以上止め、Cronの片づけのあとに同じ画像で確定し直して成功させてから、古いAPIの手順3と後始末を流す | 古いAPIの手順3は失敗し、後始末は確かめの文で断られて画像を消さない。確定し直した画像は残る |
| R21 | Cronが確定中の記録を片づけ、R2から消す前に、同じ画像で確定し直す | 削除待ちのあいだは確定を断る。R2から消えたあとの確定し直しは通り、その画像はあとから消えない |
| R14 | 購入担当が印を付けてから外す。担当でないメンバーが印を付ける。印が付いた状態で担当を別の人に替える。印が付いた状態で担当が抜ける。それぞれ、頼んだ人（担当とは別のメンバー）の画面でも確かめる | 担当だけが付けられ、ほかの人は断られる。頼んだ人には付けた印が見え、外したら見えなくなる。担当を替えたり抜けたりすると印は消える。売り切れの品目を除いた合計金額が出る |

## 決めないこと

- 工程4以降：インデックスの細部、セトリを同時に編集したときの画面での見せ方
- 1回のCronで送る端末の数と、Queuesの受け手が1回に処理する行の数。無料プランのCPU時間10ミリ秒の中に収まる値を、大関の手元で計ってから決める
- `held`の予約を、オーナーがどの画面かコマンドで確かめるか。最初の1本の設計書で決める
- ADR-0008で決めた：D1、R2、Queuesの無料プランの上限、DBを過去に戻せる期間（無料プランで7日）
- MVP2：曲マスタとアーティストのまとめ直し、下書きの`payload`に自動入力の出所を足すか
