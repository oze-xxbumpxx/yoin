# 実装計画: 公演カタログとセトリ

最初にDBとコードの分け方を整え、バックエンドと画面の作業を並行で進め、APIとルートをつないでから2人のE2Eへ進む。

- 前提となる設計書: [docs/designs/concert-catalog.md](../designs/concert-catalog.md)
- 要件定義書: [docs/requirements/concert-catalog.md](../requirements/concert-catalog.md)
- 試験計画: [docs/tests/concert-catalog.md](../tests/concert-catalog.md)
- レベル: L3
- 実装ルート: Devin委譲。承認済みのこの計画のタスクだけを渡す
- 判断理由: 既定。設計書の分け方を、`concerts.ts`と画面の両方で先に整えて、並行タスクが同じファイルを直さないようにする

## 変えるものの全体

新しく作る表は`catalog_setlists`、`catalog_setlist_items`、`catalog_concert_change_notices`の3つだけである。既存の行を書き換えるmigrationは無い。
下書きの`payload`は表の形を変えず、読むときに旧い単発の形も新しい`{ tour, concerts }`の形に直す。書くときは新しい形だけを書く。

APIの時刻は、最初の1本と同じく日本時間のISO 8601で返す。`changedAt`とセトリの`updatedAt`もこの形にする。`seenAt`には、画面が受け取った`changedAt`をURLエンコードしてそのまま付ける。

## 渡す順番と担当ファイル

「先に要る」は、作業を始める前にmainへ入っているタスク。同じwaveのタスクは、主に触るファイルが重ならない。`CCxx`は計画内の番号で、委譲コマンドには見出しの小文字の名前を`concert-catalog:<タスク名>`の形で渡す。

| 番号 | タスク | 主に触るファイル | 先に要る | SWE-2.1 effort | wave |
|---|---|---|---|---|---|
| CC01 | schema-backend-split | `src/contexts/catalog/`、`src/contexts/group/group-access.ts`、`db/schema.ts`、`db/migrations/`、`tests/contexts/catalog/` | なし | high | 0 |
| CC02 | web-client-split | `apps/web/src/app/registration.ts`、`apps/web/src/app/concerts.tsx`から分ける画面ファイル、`apps/web/tests/app/concerts.test.tsx`と分けた`concert-*.test.tsx`、`apps/web/tests/app/registration.test.ts` | なし | high | 0 |
| CC03 | draft-expansion | `src/contexts/catalog/draft-payload.ts`、`src/contexts/catalog/drafts.ts`、`tests/contexts/catalog/drafts.test.ts` | CC01 | high | 1 |
| CC04 | masters-crud | `src/contexts/catalog/venues-artists.ts`、`src/contexts/catalog/tours.ts`、`tests/contexts/catalog/masters.test.ts` | CC01 | medium | 1 |
| CC05 | concert-write-notices | `src/contexts/catalog/concerts.ts`、`src/contexts/catalog/change-notices.ts`、`tests/contexts/catalog/concert-write.test.ts`、`tests/contexts/catalog/change-notices.test.ts`、`tests/contexts/catalog/concert-delete-property.test.ts`、`tests/contexts/catalog/change-notice-property.test.ts` | CC01、CC07 | high | 1 |
| CC06 | setlist-backend | `src/contexts/catalog/setlists.ts`、`tests/contexts/catalog/setlists.test.ts` | CC01 | high | 1 |
| CC07 | ticket-concert-counts | `src/contexts/ticket/ticket-applications.ts`、`src/contexts/ticket/index.ts`、`tests/contexts/ticket/ticket-applications.test.ts` | なし | medium | 0 |
| CC08 | setlist-paste | `apps/web/src/app/setlist-paste.ts`、`apps/web/tests/app/setlist-paste.test.ts` | なし | medium | 0 |
| CC09 | draft-screen | `apps/web/src/app/concert-draft.tsx`、`apps/web/tests/app/concert-draft.test.tsx` | CC02 | high | 1 |
| CC10 | concert-detail-screen | `apps/web/src/app/concert-detail.tsx`、`apps/web/tests/app/concert-detail.test.tsx` | CC02 | medium | 1 |
| CC11 | home-list-notices | `apps/web/src/app/home.tsx`、`apps/web/src/app/concert-list.tsx`、`apps/web/src/app/concert-ticket.tsx`、`apps/web/tests/app/home.test.tsx`、`apps/web/tests/app/concert-list.test.tsx` | CC02 | medium | 1 |
| CC12 | concert-edit-screen | `apps/web/src/app/concert-edit.tsx`、`apps/web/tests/app/concert-edit.test.tsx` | CC02 | high | 1 |
| CC13 | setlist-screen | `apps/web/src/app/setlist.tsx`、`apps/web/tests/app/setlist.test.tsx` | CC02、CC08 | high | 1 |
| CC14 | api-wiring | `routes/api/_group.ts`、`routes/api/_catalog-input.ts`、`routes/api/groups/[groupId]/`、`tests/contexts/catalog/api.test.ts`、`package.json`、`pnpm-lock.yaml` | CC01、CC03、CC04、CC05、CC06、CC07 | high | 2 |
| CC15 | web-routes | `apps/web/src/app/routes.tsx`、`apps/web/tests/app/routes.test.tsx` | CC09、CC10、CC11、CC12、CC13 | medium | 2 |
| CC16 | e2e-verify | `tests/e2e/first-slice/`、`tests/support/first-slice/`、`.claude/skills/verify-first-slice/SKILL.md`、`.agents/skills/verify-first-slice/SKILL.md` | CC14、CC15 | high | 3 |

## `concerts.ts`の分け方

CC01で次の形に分ける。CC01がすべてのモジュールファイルと工場関数を作り、`src/contexts/catalog/index.ts`で各モジュールの返り値を1つのオブジェクトに広げる組み立てまで済ませる。呼び出し側は今の`catalogService({ db })`の形を保ち、試験用の`now?: () => number`も各モジュールへ渡す。CC03〜CC06は自分のモジュールファイルと試験だけを埋め、`index.ts`、`shared.ts`、組み立てのファイルは触らない。`shared.ts`にはCC03〜CC06が使うドメイン内の値の検査、所属の確かめ、制約違反の判定をCC01で全部用意し、足りない細かい処理は各モジュールの局所関数に置く。

| ファイル | 役目 |
|---|---|
| `src/contexts/catalog/shared.ts` | `Query`、ドメイン内の値の検査、`readGroup`、`membershipGuard`の扱い、日本時間の今日、一意制約と外部キーの失敗の判定 |
| `src/contexts/catalog/draft-payload.ts` | 下書きの型、旧い単発の形と新しい`{ tour, concerts }`を同じ形へ直す関数、canonicalなJSONへの変換 |
| `src/contexts/catalog/drafts.ts` | 下書きを作る・一覧・直す・消す・確定する |
| `src/contexts/catalog/concerts.ts` | 公演一覧・公演を見る・公演を直す・公演を消す |
| `src/contexts/catalog/change-notices.ts` | 印の項目のbit、印を足す・読む・消す、ユーザーとグループで消す公開関数 |
| `src/contexts/catalog/venues-artists.ts` | 会場とアーティストの一覧・作る・直す・消す |
| `src/contexts/catalog/tours.ts` | ツアー一覧・ツアーを直す |
| `src/contexts/catalog/setlists.ts` | セトリを見る・保存する |

`catalogService`の引数には、`countTicketApplications?: (groupId: string, concertId: string) => Promise<number>`を足す。CC01では省略時に0を返す。CC14でticketの公開関数を渡す。catalogからticketへimportしないので、文脈の依存を逆にしない。

## 変更対象ファイル

| path | なぜ変えるか |
|---|---|
| `src/contexts/catalog/infrastructure/schema.ts` | 3表の定義を足す |
| `src/contexts/catalog/index.ts` | 3表と分割したサービスを公開する |
| `src/contexts/group/group-access.ts` | `GroupError`のcodeに`in_use`を足し、detailsに`blockers`と`current`を入れられるようにする。`activeMembersSelection`を足す |
| `db/schema.ts` | migration生成へ3表を渡す |
| `routes/api/_group.ts` | 新しいAPIをoperationへつなぎ、`in_use`と`stale_version`の応答を整える。Zodで確かめた入力をoperationへ渡せるようにする |
| `routes/api/_catalog-input.ts` | 公演カタログのAPI入力をZodで確かめるschemaを置く |
| `routes/api/groups/[groupId]/artists.ts`、`venues.ts`、`concerts.ts`、`concerts/[concertId].ts` | 既存のルートに作成・更新・削除をつなぐ |
| `package.json`、`pnpm-lock.yaml` | 設計どおり入力の検査に使う`zod`を直接の依存として足す |
| `src/contexts/ticket/ticket-applications.ts`、`src/contexts/ticket/index.ts` | 公演ごとの申込の数を返す公開関数を足し、申込作成と公演削除の競合を断る |
| `apps/web/src/app/registration.ts` | 新しいAPIの型と呼び出しを足す |
| `apps/web/src/app/concerts.tsx` | 画面ごとのファイルへ分ける |
| `apps/web/src/app/home.tsx` | ホームの券に印を出す |
| `apps/web/src/app/routes.tsx` | S-09とS-10へ進むルートを足す |
| `tests/e2e/first-slice/two-user.spec.ts` | AC-05の流れを足す |
| `.claude/skills/verify-first-slice/SKILL.md`、`.agents/skills/verify-first-slice/SKILL.md` | 2つのコピーに同じ確認手順を足す |

## 新規作成ファイル

| path | 役割 |
|---|---|
| `db/migrations/<生成名>.sql` | 3表を作る。名前は`void db generate`に任せる |
| `src/contexts/catalog/shared.ts` | catalog内で使う共通処理 |
| `src/contexts/catalog/draft-payload.ts` | 下書きJSONの読み方 |
| `src/contexts/catalog/drafts.ts` | 下書きと確定 |
| `src/contexts/catalog/change-notices.ts` | 「変更あり」の印 |
| `src/contexts/catalog/venues-artists.ts` | 会場とアーティスト |
| `src/contexts/catalog/tours.ts` | ツアー |
| `src/contexts/catalog/setlists.ts` | セトリ |
| `apps/web/src/app/concert-list.tsx` | 公演一覧（S-06） |
| `apps/web/src/app/concert-detail.tsx` | 公演（S-07） |
| `apps/web/src/app/concert-draft.tsx` | 公演の下書き（S-08） |
| `apps/web/src/app/concert-edit.tsx` | 公演の編集（S-09） |
| `apps/web/src/app/setlist.tsx` | セトリ（S-10） |
| `apps/web/src/app/concert-ticket.tsx` | 券とカウントダウンの共通部品 |
| `apps/web/src/app/change-badge.tsx` | 「変更あり」の小さな札 |
| `apps/web/src/app/setlist-paste.ts` | 貼った文を曲目に分ける純粋な関数 |
| `routes/api/groups/[groupId]/tours.ts`、`routes/api/groups/[groupId]/tours/[tourId].ts` | ツアー一覧と更新 |
| `routes/api/groups/[groupId]/artists/[artistId].ts`、`routes/api/groups/[groupId]/venues/[venueId].ts` | アーティストと会場の更新・削除 |
| `routes/api/groups/[groupId]/concerts/[concertId]/change-notice.ts` | 自分の印を消す |
| `routes/api/groups/[groupId]/concerts/[concertId]/setlist.ts` | セトリを見る・保存する |
| `routes/api/_catalog-input.ts` | 公演カタログのAPI入力を確かめるZod schema。`_group.ts`と同じく先頭が`_`なのでURLのルートにしない |
| `tests/contexts/catalog/api.test.ts` | 新しいAPIを本番と同じ`groupRequest`で確かめる |
| `tests/contexts/catalog/concert-delete-property.test.ts`、`tests/contexts/catalog/change-notice-property.test.ts` | AC-03とAC-04のfast-check |
| `apps/web/tests/app/setlist-paste.test.ts` | 貼り付けの例の試験 |

## 実装手順

<!-- delegation-task:schema-backend-split -->
### CC01 3表のmigrationとcatalogの分割（`schema-backend-split`）

- 主に触るファイル: `src/contexts/catalog/`、`src/contexts/group/group-access.ts`、`db/schema.ts`、`db/migrations/`、`tests/contexts/catalog/`
- effort: high

`catalog_setlists`、`catalog_setlist_items`、`catalog_concert_change_notices`を`src/contexts/catalog/infrastructure/schema.ts`に定義し、`db/schema.ts`と`src/contexts/catalog/index.ts`から出す。`void db generate`は`docs/agents/command-scope.md`のとおり、クローン内の`TMPDIR`と利用状況の送信を止める環境変数を付けて実行し、生成したSQLを読んで外部キーとON DELETEの向きを確かめる。

`catalog_setlists`は`concert_id`をPKとし、`catalog_concerts.id`へCASCADEで結ぶ。`version`と`updated_at`は必須、`updated_by`はnull可とし、`updated_by`は文脈をまたぐIDの決まりどおり`groups_users.id`へRESTRICTで結ぶ。退会で`null`にする処理は、グループの管理の回が消す順番を決める。`catalog_setlist_items`は`id`をPKとし、`concert_id`を`catalog_setlists.concert_id`へCASCADEで結び、`(concert_id, position)`を一意にし、`position`は1以上とする。`title`は必須、`note`はnull可とする。`artist_id`はnull可で、`catalog_artists.id`へSET NULLで結ぶ。`catalog_concert_change_notices`は`(concert_id, user_id)`をPKとし、`concert_id`はCASCADE、`user_id`と`group_id`はRESTRICTにする。`changed`は1〜7のCHECKを付け、`changed_at`は必須とする。`user_id`と`group_id`で消す問い合わせのために、それぞれの列へ索引を置く。

`groupAccess`には`activeMembersSelection(groupId, excludeUserId)`を足す。戻り値は`{ sql, values: [groupId, excludeUserId] }`とし、行は読まない。`sql`は`userId`と`groupId`の2列を返し、`WITH active_members AS (<sql>) INSERT ... SELECT ... FROM active_members`の形で使う。呼び出し側は、WITHの中の値（`groupId`、`excludeUserId`）を先に結び、そのあとに公演ID・bit・時刻を結ぶ。その文を流す時点で`active`なメンバーとユーザーだけを返す。catalogはこの公開関数を使い、`groups_members`や`groups_users`の状態の決まりを複写しない。

`src/contexts/catalog/concerts.ts`を「`concerts.ts`の分け方」の表どおりに分ける。後のタスクが触る`draft-payload.ts`、`venues-artists.ts`、`tours.ts`、`change-notices.ts`、`setlists.ts`もこのタスクで作り、工場関数と`index.ts`の組み立てを先に入れる。`deleteChangeNoticesForUser`と`deleteChangeNoticesForGroup`の公開関数の置き場も`index.ts`に用意し、中身はCC05で作る。このタスクでは今ある振る舞い（単発の下書き、一覧、詳細）を変えない。`GroupError`に`in_use`を足し、`blockers`と`current`を入れられるようにするが、まだ使わない。group文脈からcatalog文脈へ型を引かないよう、`blockers`と`current`は`unknown`とする。`tests/contexts/catalog/concerts.test.ts`を、下書きの試験は`drafts.test.ts`、一覧と詳細の試験は`concerts.test.ts`へ分ける。

完了条件: migrationが空のD1と1つ前まで適用したD1の両方に流せ、`tests/contexts/catalog/migration.test.ts`が3表と制約を確かめる。生成したSQLは配置のworkflowが流す本体D1のmigrationに入り、手で流す手順を足さない。既存の試験が変わらず通り、`catalogService`の今あるメソッド名を変えない。
<!-- /delegation-task -->

<!-- delegation-task:web-client-split -->
### CC02 画面ファイルとAPIクライアントの分割（`web-client-split`）

- 主に触るファイル: `apps/web/src/app/registration.ts`、`apps/web/src/app/concerts.tsx`から分ける画面ファイル、`apps/web/tests/app/concerts.test.tsx`と分けた`concert-*.test.tsx`、`apps/web/tests/app/registration.test.ts`
- effort: high

`apps/web/src/app/concerts.tsx`を`concert-list.tsx`、`concert-detail.tsx`、`concert-draft.tsx`、`concert-ticket.tsx`へ分ける。このタスクでは見た目と今の振る舞いを変えない。`home.tsx`と`routes.tsx`のimportだけを新しいファイルへ向ける。`change-badge.tsx`は、`changed`の項目（`date`、`time`、`venue`）を「日付」「時刻」「会場」の札へ直す部品として作る。

`registration.ts`に次の型と呼び出しを足す。`Tour`、`Setlist`、`SetlistItem`、`ConcertBlockers`、新しい形の`ConcertDraftPayload`、一覧用の`changed`を持つ`ConcertListItem`、詳細用の`setlistCount`・`blockers`・`changedAt`を持つ`ConcertDetail`。会場とアーティストを作る・直す・消す、ツアー一覧と更新、公演を直す・消す、印を消す、セトリを見る・保存する呼び出しを足す。`confirmConcertDraft`の本文を`{ tourId, concertIds }`にする。`RegistrationError`に`blockers`、`current`、`existingId`を乗せ、`in_use`・`stale_version`・`already_exists`の画面がサーバーの応答を読めるようにする。

`apps/web/tests/app/concerts.test.tsx`を画面ごとの試験ファイルに分ける。APIクライアントの試験では、新しい呼び出しのURL、メソッド、本文、`seenAt`のURLエンコードを確かめる。

完了条件: 既存の画面試験が分割後も通る。新しいAPIクライアントの型が`pnpm type-check`で使える。まだルートは足さない。
<!-- /delegation-task -->

<!-- delegation-task:ticket-concert-counts -->
### CC07 ticketの公開関数（`ticket-concert-counts`）

- 主に触るファイル: `src/contexts/ticket/ticket-applications.ts`、`src/contexts/ticket/index.ts`、`tests/contexts/ticket/ticket-applications.test.ts`
- effort: medium

`countTicketApplicationsByConcert(db, groupId, concertId)`をticketの公開関数として足す。認証とグループの確認は呼び出し側が終わらせたあとに使う内部向けの関数なので、この関数自身はセッションを見ない。`ticket_ticket_applications`を`group_id`と`concert_id`で数える。

申込を作る`batch()`には、読んだ公演が同じグループにまだあることの確かめも入れる。公演の削除と重なって確かめの文か外部キーで断られたときは、公演を読み直して無ければ`not_found`にする。例外の`message`は応答に出さない。

完了条件: 0件、1件、別グループと別公演を混ぜた試験が通る。戻り値は数で、行の中身を返さない。公演の削除と重なった申込の作成が500にならず、申込とリマインドの行を残さないことをfast-checkで確かめる。
<!-- /delegation-task -->

<!-- delegation-task:setlist-paste -->
### CC08 貼り付けの関数（`setlist-paste`）

- 主に触るファイル: `apps/web/src/app/setlist-paste.ts`、`apps/web/tests/app/setlist-paste.test.ts`
- effort: medium

`parseSetlistPaste(text)`を作る。全角の数字と記号を半角にそろえてから、行の先頭の`1.`、`01．`、`1)`、`M1`、`M-1`、`M01.`を外す。`EN1`、`EN.`、`Encore 1`、`アンコール`で始まる行は番号を外し、メモを「アンコール」にする。空の行と番号だけの行は捨て、`MC`と`-- MC --`は曲名「MC」として残す。半角にそろえた文字列は番号の判定にだけ使い、曲名自体は全角英数のまま残す。曲名の前後の空白は除く。101曲目以降は足さず、切り捨てた数を返す。

戻り値は`{ items: { title, note }[], truncatedCount }`とする。アーティストはここでは付けない。試験計画P-05、B-05、AC-02の例をすべて通す。

完了条件: 設計書「貼った文を曲目に分ける」の表の例がすべて通る。同じ文を2回分けても同じ配列になる。
<!-- /delegation-task -->

<!-- delegation-task:draft-expansion -->
### CC03 下書きの新旧の形と確定（`draft-expansion`）

- 主に触るファイル: `src/contexts/catalog/draft-payload.ts`、`src/contexts/catalog/drafts.ts`、`tests/contexts/catalog/drafts.test.ts`
- effort: high

下書きの新しい形は`{ tour, concerts }`とする。`tour`は`null`、`{ tourId }`、`{ name, merchSalesInfo, officialUrl }`のどれかで、新しいツアーの形では`name`を必須とする。`concerts`は1〜50件で、1件の形は今の単発の下書きと同じである。POSTでは`concerts`がある入力を新しい形、無い入力を旧い形として読む。新しい形のPOSTで`tour`が無ければ`null`にそろえ、`concerts`が無ければ`invalid_input`にする。PATCHでは`concerts`か`tour`がある入力を新しい形への部分更新として読む。空のobjectは、保存済みが新旧どちらでも何も変えないPATCHとして受ける。`concerts`も`tour`も無く1つ以上の欄がある入力は、旧い単発の形への部分更新として読む。旧い形のPATCHは、今の下書きが`tour: null`で`concerts`が1件のときだけ受け、ツアー付きや複数公演の下書きでは`invalid_input`にする。新しい形のPATCHで`tour`や`concerts`が無ければ今の値を残す。`tour`を送ったときはツアーの形全体を、`concerts`を送ったときは行の配列全体を置き換える。置き換えた行で無い欄は`null`か空の配列にそろえる。旧い形と新しい形の欄が混ざった入力は`invalid_input`にする。ツアー・会場・アーティストの入力で、登録済みIDと新しい名前の両方を入れたものも`invalid_input`にする。公演の欄がいちばん上にある旧い形は、APIの入力でもDBのJSONでも`tour: null`と`concerts`1件へ直す。DBに残った旧い行の一覧とPATCHでは今のコードどおり長さを緩めて読み、確定では厳しい境界で確かめる。

名前は200字、メモは1000字、URLは2048字までをコードポイントで数える。出演者は1公演20人まで。空の文字列は`null`にそろえる。`concerts`が0件または51件以上なら`invalid_input`にする。作る・直すときの入力行の誤りも、確定と同じく`errors[].path`を`concerts.<0始まりの行>.<欄>`にする。下書きを作る`id`の再送は、同じ人の同じcanonicalなpayloadなら200、別の人や別のpayloadなら`id_conflict`にする。

作る・直すときも、入っている登録済みの会場ID・アーティストID・ツアーIDが同じグループにあるかを確かめる。この読み取りも99個ずつに分け、無いIDは`not_found`にする。

確定では、下書きを読んで各行を確かめる。会場が無い、日付が無い、ツアーも公演名も無い行は`invalid_input`とし、`errors[].path`を`concerts.<0始まりの行>.<欄>`にする。登録済みの会場ID、アーティストID、ツアーID、新しいアーティスト名の`name_key`を、重なりを除いて種類ごとに集める。1つの公演の中で同じアーティストへ解決される入力が重なったら、`concerts.<行>.artists`の`invalid_input`（`code`は`duplicate`）にする。`group_id`1個を除く99個ずつに分けて`IN`で読む。登録済みのIDが1つでも無ければ`not_found`にする。1回の`batch()`に、所属とpayloadが変わっていないことの確かめ、新しいツアー・会場・アーティスト、すべての公演、出演者、下書きの削除を並べる。1つの文に結ぶ値は100個までにし、公演は1件1文、出演者は33件までの複数行INSERTに分ける。新しいツアー・会場・アーティストも、列数から100値を超えない行数までの複数行INSERTに分ける。いちばん多い入力でも、確定の読み取りと書き込みを設計書の27回の内訳に収める。

`tourId`は新しいツアーのとき必須とし、登録済みのツアーとツアーの無い下書きでは無視する。`concertIds`は下書きの行数と同じ数・同じ順のUUIDv7とする。最初の確定は201を返す。新しい会場とアーティストのIDはサーバーがUUIDv7で作る。新しいアーティストは正規化名ごとに1つへ解決し、既存と同じなら既存を使う。新しい会場は、同じ下書きの中で、保存形にそろえた名前・最寄り駅・メモが同じものだけ1つへ解決し、既存の会場とはまとめない。確かめの文で失敗したときは、所属・下書きの所有者・payloadを読み直す。payloadだけが変わっていれば3回まで確定をやり直し、3回でも変わっていれば`id_conflict`にする。下書きが無ければ冪等の成功か`not_found`を判定する。`catalog_concerts.id`の一意制約に負けたときは`id_conflict`にする。新しいツアーの`tourId`がすでに使われていたときも`id_conflict`にする。新しいアーティストの一意制約で負けたときは解決し直して3回まで試し、解決できなければ`id_conflict`にする。登録済みの会場やアーティストが読んだあとに消えて外部キーに断られたときは読み直し、無くなっていれば`not_found`にする。下書きが無いときは、`concertIds`の公演がすべてこのグループにあれば200で同じ`concertIds`を返す。この数の読み取りも`IN`を99個ずつに分け、公演の数だけ問い合わせを重ねない。DBの行数だけを数え、公演の中身までは比べない（API設計の受け入れどおり）。

完了条件: 新しい形、旧い形、50件の下書き、過去の日付、登録済みツアーへの追加、確定の送り直し、足りない欄、別グループのIDを試験で確かめる。確定の読み取りが99値ごとに分かれることを、50公演に20人ずつの試験で確かめる。
<!-- /delegation-task -->

<!-- delegation-task:masters-crud -->
### CC04 会場・アーティスト・ツアーを直す・消す（`masters-crud`）

- 主に触るファイル: `src/contexts/catalog/venues-artists.ts`、`src/contexts/catalog/tours.ts`、`tests/contexts/catalog/masters.test.ts`
- effort: medium

会場とアーティストを作るAPIのドメイン処理を足す。会場の作成のキーは`id`、`name`、`nearestStation`、`memo`。アーティストの作成のキーは`id`と`name`。PATCHのキーは作成の`id`以外と同じで、ツアーのPATCHのキーは`name`、`merchSalesInfo`、`officialUrl`とする。作成の`id`はUUIDv7だけを受け取り、1回目は201、同じグループに同じ中身の再送は200とする。同じIDが別グループにあれば中身が同じでも`id_conflict`とし、同じグループで別の中身でも`id_conflict`にする。比べる中身は、空白を削り空文字を`null`にそろえたあとの保存形とする。書き込みはAPI設計どおり`INSERT ... ON CONFLICT DO NOTHING`にし、書けなかったら読み直して中身を比べる。アーティストの色は名前から決める。IDの再送と競合を先に判定し、別IDで正規化名が同じなら`already_exists`で`existingId`を返す。

PATCHは送られた欄だけを`SET`に入れる。欄が無いときは残す。`null`で消せるのは、会場の最寄り駅とメモ、ツアーのグッズ販売時間と公式URLだけとする。会場・アーティスト・ツアーの名前とアーティストの色は必須なので、`null`は`invalid_input`にする。書き込みの`batch()`には、所属と対象の行が同じグループにあることの確かめを入れる。会場は名前、最寄り駅、メモを直せる。アーティストは名前と12色の色を直せる。名前を直すときは`name_key`も直し、自分自身を除いてグループ内で重なれば`already_exists`で`existingId`を返す。確かめのあとの競合で一意制約に断られたときも、既存の行を読み直して`already_exists`と`existingId`にする。ツアーは名前、グッズ販売時間、公式URLを直せる。一覧は同じグループだけを返す。作成とPATCHは保存後の行を返し、DELETEは204を返す。

DELETEは、会場なら`catalog_concerts`、アーティストなら`catalog_concert_artists`で使っていないことを確かめの文で見る。使っていれば409 `in_use`、対象の行が無ければ404 `not_found`、使っていなければ消して204にする。確かめのあとの競合で外部キーに断られたときも`in_use`にする。ツアーは消せない。

完了条件: 作成の再送、部分更新、`null`による消去、アーティスト名の重複、使用中の削除、別グループのIDを試験で確かめる。
<!-- /delegation-task -->

<!-- delegation-task:concert-write-notices -->
### CC05 公演を直す・消すと「変更あり」（`concert-write-notices`）

- 主に触るファイル: `src/contexts/catalog/concerts.ts`、`src/contexts/catalog/change-notices.ts`、対応試験とfast-check
- effort: high

公演のPATCHは200で更新後の公演を返す。本文のキーは`date`、`doorsOpenAt`、`startsAt`、`officialUrl`、`title`、`venueId`、`artists`とする。`artists`の1件は`{ artistId }`とする。PATCHは送られた欄だけを`UPDATE`に入れる。欄が1つも無いときは公演を変えず200を返す。空にできるのは`doorsOpenAt`、`startsAt`、`officialUrl`、`title`だけとし、`date`、`venueId`、`artists`の`null`は`invalid_input`にする。会場と出演者は、登録済みの同じグループのIDだけを受け取る。書く前に`group_id`とIDで読み、無いIDと別グループのIDは`not_found`にする。読んだあとの削除競合で外部キーに断られたときも読み直し、参照先が無ければ`not_found`にする。確かめの文で失敗したときは、所属・グループの状態・公演の順に読み直し、`not_found`か`group_closing`へ写す。新しい会場やアーティストは、CC04のAPIで先に作る。出演者を送ったときは、今の並びを消して`position`1からの連番で入れ直し、外れたアーティストが付いていた`catalog_setlist_items.artist_id`を同じ`batch()`で`null`にする。出演者は20人までで、IDの重複は`invalid_input`（`code`は`duplicate`）で断る。`title`を`null`にできるのはツアーがある公演だけとし、DBの`title_or_tour`を破る入力は`invalid_input`にする。

前の行を読み、日付が変わったらbit 1、開場または開演が変わったらbit 2、会場が変わったらbit 4を立てる。同じ値への更新では印を付けない。URLはサーバーで正規化した形が同じなら同じ値とみなす。印があれば、公演の更新と同じ`batch()`で、CC01で足した`activeMembersSelection`が返す選び方の文を`WITH active_members`へ入れ、その時点に所属とユーザーの両方が`active`な人を`INSERT ... SELECT`で選び、直した本人を除く。外側の`SELECT`には`WHERE true`を付け、SQLiteが`INSERT ... SELECT ... ON CONFLICT`の`ON`をjoinの条件と取り違えるのを避ける。`ON CONFLICT(concert_id, user_id)`では`changed`をbitごとのOR（`|`）で足し、`changed_at`を`max(changed_at + 1, 今の時刻)`にして必ず増やす。印を読むのは本人の行だけとし、ほかの人が見たかは返さない。bitを`changed`へ直すときは、常に`date`、`time`、`venue`の順で返す。

公演一覧では、一覧と同じ公演の条件で印の表を1回だけ読み、公演ごとに問い合わせを重ねずに`changed`を合わせる。公演一覧の応答には`changed`だけを足す。公演を見る応答には`changed`と`changedAt`に加え、`setlistCount`と`blockers`も足す。自分の印が無ければ`changed`と`changedAt`はどちらも`null`にする。`blockers`は`ticketApplications`と`setlistItems`の数で、申込の数はCC01で足した注入関数から読む。`clearChangeNotice`の`seenAt`は必須とし、ISO 8601の日時として読めない値や無い値は`invalid_input`にする。`seenAt`以下の`changed_at`を持つ自分の行だけを消す。公演が無ければ`not_found`にする。公演がある限り印の行が無くても204を返し、書き込みの`batch()`には所属と公演があることの確かめを入れる。あとの回で使う公開関数は`deleteChangeNoticesForUser(groupId, userId)`と`deleteChangeNoticesForGroup(groupId)`とする。退会の片づけは所属しているグループごとに`deleteChangeNoticesForUser`を呼び、抜ける・外すでも同じ関数を呼ぶ。解散では`deleteChangeNoticesForGroup`を呼ぶ。

公演のDELETEは、1つの`batch()`に所属、公演があること、`catalog_setlist_items`が0件であることの確かめ、`catalog_setlists`の削除、公演の削除を並べる。確かめの文は同じ`write_guards`の失敗になるため、失敗したら所属・公演・曲目の順に読み直し、最初に失敗した条件を`not_found`か`in_use`へ写す。曲目があれば確かめで止め、申込があれば`ticket_ticket_applications`のRESTRICTな外部キーで止める。外部キーで断られたら`in_use`にし、そのあとで申込数と曲目数を読んで`blockers`に入れる。消えたあとや別グループは404 `not_found`にする。出演者、空のセトリ、印はCASCADEで一緒に消える。ツアー、会場、アーティストは残す。

fast-checkでは、`batch()`を止められる`GroupDatabase`で読み書きの隙間を再現し、申込の作成と公演の削除をどの順で並べても、申込が残ったまま公演が消えないことを確かめる。消す要求を2回流したときのDBと応答も確かめる。印は、直した本人とあとから参加した人に出ず、開いた人の分だけ消えることを確かめる。

完了条件: P-04、P-06、E-03、E-04、E-05、E-10、B-04、B-07、AC-03、AC-04の自動試験が通る。
<!-- /delegation-task -->

<!-- delegation-task:setlist-backend -->
### CC06 セトリの読み書き（`setlist-backend`）

- 主に触るファイル: `src/contexts/catalog/setlists.ts`、`tests/contexts/catalog/setlists.test.ts`
- effort: high

GETは、公演があることとメンバーであることを確かめ、曲目を`position`順に返す。行が無ければ`version: 0`、空の配列、`updatedBy: null`、`updatedAt: null`を返す。`updatedBy`は最後に保存した人の表示名とする。曲目は`id`、`position`、`title`、`artistId`、`note`を返す。

PUTの本文は`{ version, items }`。`items`の1件は`{ title, note, artistId }`とし、`note`と`artistId`は無いか`null`なら`null`にそろえる。`title`は空にできない。`items`は0〜100件で、曲名は200字、メモは1000字まで。`artistId`は`null`か、その公演の出演者だけを許す。出演者の一意なIDが21個以上あれば、曲目の数に関係なく`invalid_input`にする。版は0以上の整数だけを許す。

保存は1つの`batch()`に、所属、公演があること、出演者の制約、版が今のままであることの確かめを入れる。保存できたら200で新しい版のセトリを返す。確かめのあとに既存の曲目を消し、版0では`catalog_setlists`の行を作り、既存の版では`version`を1増やし、そのあとで送られた曲目を配列の順に`position`1からの連番で、設計書どおり1曲1文で入れる。曲目の`id`はサーバーがUUIDv7で作る。1曲6値なので、1文に結ぶ値は100個を超えない。`updated_by`と`updated_at`も同じ`batch()`で書く。

確かめの文で失敗したときは、所属・公演・出演者・版の順に読み直し、最初に失敗した条件を`not_found`、`invalid_input`、`stale_version`へ写す。版が古ければ409 `stale_version`にし、応答に今の版の曲目を入れる。版0への同時保存では、あとの保存が必ず`stale_version`になる。送り直しでは、今の版が送った版の次で、最後に保存した人が自分で、曲名・メモ・アーティスト・順序が同じなら200で今の版を返す。サーバーが作る曲目IDが違っていても、この比較ではIDを除く。

完了条件: P-05のAPI部分、E-08、E-09、B-06、B-09、送り直し、境界の0曲と100曲を試験で確かめる。
<!-- /delegation-task -->

<!-- delegation-task:draft-screen -->
### CC09 公演の下書き画面（`draft-screen`）

- 主に触るファイル: `apps/web/src/app/concert-draft.tsx`、`apps/web/tests/app/concert-draft.test.tsx`
- effort: high

S-08を新しい下書きの形にする。上にツアーの選択（無し、新しく入れる、登録済みから選ぶ）を置き、新しいツアーではツアー名、グッズ販売時間、公式URLを入れる。下に公演の行を1行ずつ足す。「公演を足す」は前の行の会場と出演者を写す。行は消せるが、最後の1行は消せないようにし、下書きごと消すリンクへ案内する。画面では日付の順に並べ、日付の無い行は後ろに置く。同じ日付と日付の無い行は、入れた順を保つ。保存する配列も画面に出た順にそろえ、確定の`concertIds`は同じ順で作る。

確定の前に下書きを保存する。確定本文の`tourId`は、ツアーの無い下書きや登録済みツアーでも画面が1つ作って送り、サーバーが無視する形にそろえる。下書きが409や通信で不明になったときは、最初の1本と同じく同じ下書きID、`tourId`、`concertIds`を使い直す。`invalid_input`の`path`にある`concerts.<行>.<欄>`を読み、該当する行の欄に出す。50件を超える行は画面で足せないようにし、上限を出す。過去の日付もそのまま確定できる。

完了条件: P-01、P-02、P-03の画面部分、F-01〜F-09、E-02の行と欄の表示を試験で確かめる。旧い単発の形でAPIを呼ぶ既存の利用でも画面が壊れない。
<!-- /delegation-task -->

<!-- delegation-task:concert-detail-screen -->
### CC10 公演の画面（`concert-detail-screen`）

- 主に触るファイル: `apps/web/src/app/concert-detail.tsx`、`apps/web/tests/app/concert-detail.test.tsx`
- effort: medium

S-07に、ツアーのグッズ販売時間、セトリへのリンク、編集へのリンク、セトリの曲数を出す。ツアーが無い、または情報が空なら欄ごと出さない。`changed`があれば券の上に「変更あり」と、変わった項目（日付・時刻・会場）を出す。前の値は出さない。

画面を開いて`changedAt`を受け取ったら、自分の印を消すAPIを1回だけ呼ぶ。再描画や戻る操作で同じ`changedAt`を2回送ってもよいが、受け取る前の値で送らない。消すAPIが失敗しても画面は開いたままにし、次の読み込みで再び印が出ることを許す。消えた公演なら、公演が無いことを出して公演一覧へ戻す。

完了条件: F-10、F-11、F-24、F-25、E-05の画面試験が通る。印を消す呼び出しに受け取った`changedAt`が入ることを確かめる。
<!-- /delegation-task -->

<!-- delegation-task:home-list-notices -->
### CC11 ホームと公演一覧の印（`home-list-notices`）

- 主に触るファイル: `apps/web/src/app/home.tsx`、`apps/web/src/app/concert-list.tsx`、`apps/web/src/app/concert-ticket.tsx`、対応試験
- effort: medium

S-05の次の公演の券と、S-06の公演ごとに「変更あり」の小さな札を出す。項目の内訳は一覧では出さず、詳しくは公演の画面で見る形にする。`changed`が`null`なら札を出さない。既存の券の色、半券、過去の公演の見た目は変えない。

完了条件: P-04のホームと一覧の表示を試験で確かめる。札の有無だけを見る試験と、公演を開くリンクが残る試験を入れる。
<!-- /delegation-task -->

<!-- delegation-task:concert-edit-screen -->
### CC12 公演の編集画面（`concert-edit-screen`）

- 主に触るファイル: `apps/web/src/app/concert-edit.tsx`、`apps/web/tests/app/concert-edit.test.tsx`
- effort: high

S-09に、公演、ツアー、会場、アーティストの欄を置く。公演は変えた欄だけをPATCHで送る。会場とアーティストの選択は同じグループの一覧だけを使う。新しい会場とアーティストは、この画面からそれぞれの作成APIを呼んで作り、作ったIDを選ぶ。アーティストの色は12色から選ぶ。

会場とアーティストは`inUse`が偽のものにだけ消すボタンを出す。使っているものには消すボタンを出さない。消す前に、公演ではなくその会場またはアーティストだけが消えることを確かめる。ツアーは消せない。

公演を消す欄では、`blockers.ticketApplications`か`blockers.setlistItems`が1以上なら、ボタンの代わりに件数を出す。消せるときは、消える物が公演1件、出演者の並び、「変更あり」の印だけで、戻せないことを示してから消す。404 `not_found`が返ったときは、結果不明の送り直しで消えたものとして公演一覧へ戻る。`in_use`のときは応答の`blockers`で件数を出し直す。

完了条件: P-06、P-07、P-08の画面部分、E-03、E-04、E-05、E-06、E-07、F-12〜F-21の画面試験が通る。
<!-- /delegation-task -->

<!-- delegation-task:setlist-screen -->
### CC13 セトリ画面（`setlist-screen`）

- 主に触るファイル: `apps/web/src/app/setlist.tsx`、`apps/web/tests/app/setlist.test.tsx`
- effort: high

S-10に曲目の行を並べる。1曲ずつ、曲名、メモ、その公演の出演者から選ぶアーティストを入れる。行を足す、消す、上下へ並べ替える。貼り付け欄に入れた文はCC08の関数で分け、今の曲目の後ろに足す。101曲目以降は足さず、上限を出す。

保存は`version`と曲目全体を送る。保存した人と時刻を画面に出す。`stale_version`が返ったら、画面に自分が入れていた曲目を残し、サーバーが返した今の版の曲目を別に出す。利用者がどちらを残すか直してから、今の`version`で保存し直せるようにする。保存しないまま画面を離れようとしたら、入れた曲目が消えることを確かめる。

完了条件: P-05の画面部分、F-27〜F-33、E-08、B-03、B-05、B-06の画面試験が通る。iPhoneの貼り付けで必要な`textarea`と保存ボタンが画面にあることを試験で確かめる。
<!-- /delegation-task -->

<!-- delegation-task:api-wiring -->
### CC14 APIの結線と問題応答（`api-wiring`）

- 主に触るファイル: `routes/api/_group.ts`、`routes/api/_catalog-input.ts`、`routes/api/groups/[groupId]/`、`tests/contexts/catalog/api.test.ts`、`package.json`、`pnpm-lock.yaml`
- effort: high

`Operation`と`groupHandler`のresourceParamに`artistId`、`venueId`、`tourId`を足し、新しいルートを作る。operation名は、一覧の`tours`、作成の`createArtist`と`createVenue`、更新の`updateArtist`・`updateVenue`・`updateTour`・`updateConcert`、削除の`deleteArtist`・`deleteVenue`・`deleteConcert`、印を消す`clearChangeNotice`、セトリを読む`setlist`と保存する`saveSetlist`とする。既存の`artists.ts`と`venues.ts`にPOST、`concerts/[concertId].ts`にPATCHとDELETEを足す。`in_use`を409として`problems`へ足す。`blockers`は公演の削除が返す`in_use`にだけ入れ、会場とアーティストの`in_use`には入れない。セトリの`stale_version`では、`current`にAPI設計どおり`version`と`items`だけを入れる。申込の`stale_version`には`current`を足さない。`changedAt`とセトリの`updatedAt`は日本時間のISO 8601に直す。

`docs/api.md`のとおり、公演カタログのAPI入力はZodで確かめる。`zod`は直接の依存に入っていないが、版4.6.7はVoid経由ですでにロックファイルへ入っている。`pnpm add -D zod@4.6.7 --save-exact`で直接の依存として固定し、ロックファイルも入れる。`routes/api/_catalog-input.ts`にschemaを置く。`groupHandler`は`{ body, query }`の任意のschemaを受け取り、`groupRequest`へ渡す。`groupRequest`は、maintenance・オリジン・セッションの確かめより後で、操作へ進む前に`safeParse`で確かめた`body`と`query`を使う。本文は1回だけ読み、schemaのある操作では`await body(request)`をもう一度呼ばず、確かめた値をoperationへ渡す。Voidの`defineHandler.withValidator`は検査に落ちたとき400を返すので、このAPIの422 `invalid_input`に合わせるため今回は使わない。対象は、下書きを作る・直す・確定する、公演一覧の`when`と`year`、公演PATCH、印を消す`seenAt`、会場・アーティスト・ツアーの作成とPATCH、セトリPUTである。下書きのschemaは新旧どちらの形も受け、新しい形のキーと旧い形のキーが混ざった入力を断つ。新旧の判定と正規化はrouteでは行わず、ドメインの`draft-payload.ts`に残す。objectは`strictObject`にして知らないキーを断ち、入れ子のobjectにも同じことをする。文字列は空白を削って空を`null`にそろえた値で境界を見る。名前・メモ・URLの長さは、設計のとおりコードポイントで数える必要があるため、Zodの`max`だけに頼らず`superRefine`か`refine`で数える。UUIDv7、実在する`YYYY-MM-DD`の日付、`HH:mm`の時刻、`http`か`https`のURL、日本時間のISO 8601、配列の件数、整数の`version`もschemaで確かめる。Zodのissueは例外の`message`を見せず、`invalid_input`の`errors`へ`path`と`code`だけに写す。`path`の配列は、文字列と数値を`.`で結び、配列の位置を`concerts.0.title`の形にする。`code`はZodのissue名をそのまま出さず、既存APIの`required`、`too_big`、`duplicate`、`invalid`に寄せる。ドメイン内に残る検査は、旧い下書きJSONを読むためと、書き込みの不変条件を守る第2の防御とし、外部入力の形はroute側で先に確かめる。

`catalogService`にはticketの`countTicketApplicationsByConcert`を注入する。`readConcert`と公演の削除でだけ使い、一覧では申込数を読まない。すべての新しい読み取りと書き込みで、未ログイン、未登録、グループ外、別グループのIDを確かめる。DELETEは既存の`emptyBody`で本文を断る。書き込みはドメイン側の`batch()`でも所属を確かめる。

完了条件: 新しいAPIすべてを`groupRequest`経由で確かめる。P-01〜P-08とE-01〜E-11のAPI観点が`tests/contexts/catalog/api.test.ts`で通る。CE-13の知らないキーと誤った型がZodのschemaで422 `invalid_input`になる。問題応答に例外の`message`が出ない。ログに表示名、曲名、メモ、公演名を書かず、消した公演のIDとエラーの種類だけにする。
<!-- /delegation-task -->

<!-- delegation-task:web-routes -->
### CC15 画面ルートの結線（`web-routes`）

- 主に触るファイル: `apps/web/src/app/routes.tsx`、`apps/web/tests/app/routes.test.tsx`
- effort: medium

`groups/:groupId`の下に`concerts/:concertId/edit`と`concerts/:concertId/setlist`を足し、S-09とS-10へつなぐ。公演の画面からのリンク、編集から公演への戻り方、削除後の公演一覧への戻り方を確かめる。直接URLを開いたときも、ログインとグループの確認は既存の`RequireSession`に任せる。

完了条件: 6画面（S-05〜S-10）の移り方が要件のmermaidどおりになる。存在しない公演では公演一覧へ戻す。
<!-- /delegation-task -->

<!-- delegation-task:e2e-verify -->
### CC16 E2Eと`verify-first-slice`への追記（`e2e-verify`）

- 主に触るファイル: `tests/e2e/first-slice/`、`tests/support/first-slice/`、`.claude/skills/verify-first-slice/SKILL.md`、`.agents/skills/verify-first-slice/SKILL.md`
- effort: high

AC-05を`tests/e2e/first-slice/two-user.spec.ts`に足す。オーナーがツアーと2公演を確定し、2人目が会場を直し、オーナーのホームに印が出て、公演の画面を開くと消えるまでを通す。続けて2人目がセトリを貼って保存し、オーナーに同じセトリが見える。既存のX01とX02を壊さないよう、画面操作のhelperは新しい下書き画面に合わせる。

`verify-first-slice`の2つのコピーに同じ追記をする。観点ID、実行コマンド、期待する`passed`の数、証跡の残し方を現行のE2Eに合わせる。Cloudflareのアカウント、本番、結合検証へ接続する手順は足さない。

完了条件: `pnpm exec playwright test tests/e2e/first-slice/two-user.spec.ts`で既存と新しい試験が通る。`verify-first-slice`の手順どおりにログが残る。
<!-- /delegation-task -->

## 依存関係

CC01とCC02は並行できる。CC07とCC08もこの2つと並行できる。CC03〜CC06はCC01のあと、CC09〜CC12はCC02のあとに始める。CC13は貼り付け関数の戻り値を使うのでCC08のあとにする。CC05は申込作成の競合の直しを使うのでCC07のあとにする。CC14はバックエンドのCC03〜CC07がそろってから、CC15は画面のCC09〜CC13がそろってから始める。CC16は最後に行う。

CC01〜CC15はアプリ実装のPRとして進める。タスクごとにPRを分けてよいが、CC14とCC15がそろうまで新しい画面へ辿り着けない。PRを分けるときは、途中のPRで未結線の画面やAPIを見せない。CC16はE2Eと検査の変更なので、アプリの実装PRとは別のPRにする。

## テスト計画

詳細は[docs/tests/concert-catalog.md](../tests/concert-catalog.md)に置く。新しいテストは、ルートの`vitest.config.ts`のincludeに合う`**/tests/**/*.{test,spec}`の形にする。E2Eは`tests/e2e/`に置き、Vitestの対象外のままPlaywrightで動かす。

主な配置は次のとおり。

| 層 | 配置 |
|---|---|
| migration | `tests/contexts/catalog/migration.test.ts` |
| APIとドメイン | `tests/contexts/catalog/*.test.ts`、`tests/contexts/ticket/ticket-applications.test.ts` |
| fast-check | `tests/contexts/catalog/concert-delete-property.test.ts`、`tests/contexts/catalog/change-notice-property.test.ts` |
| 画面と貼り付け | `apps/web/tests/app/*.test.ts(x)` |
| E2E | `tests/e2e/first-slice/two-user.spec.ts` |

## リスク

| リスク | 避け方 |
|---|---|
| 確定で50公演と20人ずつを扱うと、文の数と結ぶ値の数を超える | CC03で値を99個ずつに分ける試験を入れ、INSERTの形を先に試験で固定する |
| 下書きの新旧の形で、PATCHの意味が読み手によってずれる | `draft-payload.ts`に変換を集め、旧い形の入力とDB行の両方を試験する |
| 公演の削除と申込の作成が重なり、外部キーの失敗を正しく`in_use`に写せない | CC05でfast-checkを入れ、例外の`message`を応答に出さない |
| セトリの送り直しで、サーバーが作る曲目IDが変わり冪等と判定できない | IDを除いた曲名・メモ・アーティスト・順序で比べる試験を入れる |
| 画面ごとの並行作業で共通部品に変更がぶつかる | CC02で共通部品を先に分け、各画面は自分のファイルだけを直す |

## ロールバック方法

3表を足すmigrationは既存の行を変えない。不具合があれば、新しいAPIと画面へ進む前の版へアプリを戻す。戻した版は3表を読まない。表を消すmigrationはこの回に作らない。

下書きのJSONは新しい形だけを書くが、旧い形も読める。前の版は新しい形を読めないため、前の版へ戻せるのは未確定の新しい形の下書きが無いときだけとする。あるときは、修正版を前へ出すか、大関さんが下書きごとに確定・削除・互換対応のどれにするかを決める。本番で戻す判断と操作は大関さんが行う。

## 後の回に渡すこと

- 参戦とグッズの回で、公演を指す列にRESTRICTの外部キーを張る。公演を消したときに行が宙に浮かないように、その回の設計書とレビューで「公演を指す列はRESTRICTか」を確かめる。`blockers`へその数を足すのも同じ回である。
- グループの管理の回で、退会・抜ける・外す・解散の処理から`catalog_concert_change_notices`の行を消す。CC05で作るユーザーとグループで消す公開関数を使う。`group_id`がRESTRICTなので、解散では`groups`の行を消す前に、そのグループの印を消す。退会では、`groups_users`の行を消す前に`catalog_setlists.updated_by`を`null`にする段も必要である。
- 旧い単発の下書きを読む処理は、本番に旧い形の下書きが無くなったあとで消せる。消す時期はこの回では決めない。

## ドキュメント更新対象

`docs/api.md`と`docs/data-model.md`には、設計書に対応するAPIと3表がすでに書かれている。この回の実装タスクでは原則として更新しない。食い違いを見つけたら実装で勝手に直さず、PRの説明と論点の記録へ返す。

CC16で`.claude/skills/verify-first-slice/SKILL.md`と`.agents/skills/verify-first-slice/SKILL.md`を同じ内容で更新する。実装で仮決定が増えたときは、その実装PRで`docs/discussions/concert-catalog.md`と決定の台帳を更新する。

## 設計の要件と担当

| 設計書の節 | 要件 | 担当タスク |
|---|---|---|
| API設計・DB設計 | F-01〜F-09、F-12〜F-32、E-01〜E-11、B-01〜B-09 | CC01、CC03〜CC07、CC14 |
| フロントエンド設計 | F-01〜F-17、F-19〜F-33、B-03、B-05 | CC02、CC08〜CC13、CC15 |
| 「変更あり」の印 | F-22〜F-26、B-07、B-08 | CC01、CC05、CC10、CC11 |
| セトリ | F-27〜F-33、E-08〜E-10、B-03、B-05、B-06、B-09 | CC06、CC08、CC13 |
| テスト方針 | AC-01〜AC-06 | CC03〜CC16 |
| 本番で人が確かめる項目 | AC-07、AC-08 | CC16のあと、大関さん |

## 未決事項

- 設計書のエラー表は確定の`invalid_input`を400と書くが、`docs/api.md`と今のAPIは`invalid_input`を422で返し、最初の1本の試験も422で固定している。どちらに合わせるかは人が決める。実装は、既存APIと同じ422を前提に進める案を推すが、400へ変える判断になったらCC14の前に設計の食い違いとして止まる。
- 設計書は確定本文の`tourId`を「新しいツアーのときに使い、登録済みのツアーでは無視する」と書く。`docs/api.md`は「登録済みのツアーを指せば、本文の`tourId`はそのツアーのID」と書く。実装は、冪等な作成用IDとして新しいツアーにだけ使う設計書の読み方を推す。`docs/api.md`の読み方を選ぶなら、登録済みツアーで`tourId`が一致しない入力をどうするかも人が決める。
- 旧い単発の形のPATCHを、ツアー付きや複数公演の下書きへ送ったときの扱いは設計に無い。1件目だけを直すと行の順で対象がずれ、下書き全体を1公演へ置き換えるとほかの行を消す。計画は、旧い形で読める下書き（`tour: null`で1公演）にだけ受け付け、ほかは`invalid_input`にする案を推す。全体を1公演へ置き換える判断なら、CC03の実装前に人が決める。
- 同じ下書きの2行に、名前・最寄り駅・メモが同じ新しい会場を入れたとき、1つの会場にまとめるか2つ作るかは設計に無い。前の行を写す画面では同じ会場になるのが自然なので、同じ下書きの中で3欄が同じものだけ1つにまとめる案を推す。既存の会場との重複まではまとめない。2つ作る判断なら、CC03の確定前に人が決める。
- `docs/api.md`は画面からAPIを`void/client`で型つきに呼ぶと書くが、今の画面は`apps/web/src/app/registration.ts`の手書きの型と`sameOriginFetch`で呼んでいる。今の形には、同一オリジン以外へ送らない、`Authorization`を外す、利用者交代のAbortSignalを合わせる、問題応答を`RegistrationError`に写す役目がある。Voidには`createRouteFetch`へfetchの実装を差し込む口があるが、公演カタログだけを移すとAPIを呼ぶ部品と問題応答の変換が2系統になる。この計画は既存の`registration.ts`へ同じ防御を保ったまま公演カタログの呼び出しを足す案にする。`void/client`へ全体を移すか、API設計を今の形に合わせて直すかは人が決める。移す判断なら、同一オリジンとAbortSignalの防御をどう保つかをCC02の実装前に決める。
