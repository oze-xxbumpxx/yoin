# 実装計画: 参戦記録

参戦記録は、4表のmigrationと参戦記録の文脈を先に作り、読み書き、API、画面、E2Eの順に18タスクへ分けて実装する。参戦の`concert_id`は外部キー`RESTRICT`で守り、公演を消す条件には参戦数を足す。写しを書く処理と同行者を人数に置き換える処理は、この回では作らない。

## 前提

- 変更レベル: L3。新しい文脈、4表のmigration、公開API10本、5画面を足す。
- ユーザー承認: 必要。要件定義書はPR #349、設計書はPR #350のマージで承認済み。
- 実装ルート: Devin委譲。承認済みのこの計画のタスクだけを渡す。
- 判断理由: 既定。バックエンドは公開関数ごとに分け、API配線後の画面は並行で渡す。
- 根拠: [要件定義書](../requirements/attendance.md)、[設計書](../designs/attendance.md)、[試験計画](../tests/attendance.md)。
- この計画だけではコードを書かない。各タスクは、この計画のマージ後に別PRで実装する。
- 記録を書けるかどうかは日本時間の公演日で決める。実装と試験は時計を注入できる形にし、`Date.now()`を直接読む処理を分ける。

## 実装の進め方

1. AT01で表と文脈の基礎を作る。以降のタスクはこのPRへ依存する。
2. AT02〜AT08とAT10を並行で進める。触るファイルを重ねない。AT10はAPIクライアントとメンバーの色だけを扱う。
3. AT09でAPIへつなぐ。AT11〜AT15で画面を並行して作る。画面の単体試験はAPIを模す。AT11とAT13は到達できる既存画面を変えるので、そのPRで画面の記録を撮る。AT12、AT14、AT15の部品はAT16でルートへつなぐまで利用者が開けないので、画面の記録はAT16とAT17で撮る。
4. AT16で画面をルートへつなぐ。AT17でE2Eを通す。AT18で`verify-first-slice`へ人が見る手順を追記する。
5. 各タスクは1PRにする。1PRの差分は新規コード400行までを目安にし、試験と生成されたmigrationは数えない。超えそうならタスクをさらに分ける。

## タスクの分け方

| ID | キー | タスク | effort | 依存 | 主に触るファイル |
| --- | --- | --- | --- | --- | --- |
| AT01 | `attendance-tables-foundation` | 表と文脈の基礎 | high | なし | `src/contexts/attendance/infrastructure/schema.ts`、`src/contexts/attendance/shared.ts`、`db/schema.ts`、`db/migrations/`、`tests/contexts/attendance/migration.test.ts` |
| AT02 | `attendance-create-cancel` | 参戦する・やめる | high | AT01 | `src/contexts/attendance/attendances.ts`、`tests/contexts/attendance/attendances.test.ts` |
| AT03 | `record-save-delete` | 記録の保存・削除 | high | AT01 | `src/contexts/attendance/records.ts`、`tests/contexts/attendance/records.test.ts` |
| AT04 | `concert-attendance-list` | 公演の参戦一覧と知らせ | high | AT01 | `src/contexts/attendance/concert-attendances.ts`、`tests/contexts/attendance/concert-attendances.test.ts` |
| AT05 | `my-attendance-list` | 自分の参戦一覧と年 | high | AT01 | `src/contexts/attendance/my-attendances.ts`、`tests/contexts/attendance/my-attendances.test.ts` |
| AT06 | `my-attendance-detail` | 自分の参戦1件 | medium | AT01 | `src/contexts/attendance/attendance-detail.ts`、`tests/contexts/attendance/attendance-detail.test.ts` |
| AT07 | `artist-summary-companions` | アーティストごとと名前の候補 | medium | AT01 | `src/contexts/attendance/artist-summary.ts`、`src/contexts/attendance/companion-names.ts`、`tests/contexts/attendance/artist-summary.test.ts` |
| AT08 | `concert-delete-blocker` | 公演を消せない条件 | high | AT01 | `src/contexts/attendance/concert-counts.ts`、`src/contexts/catalog/concerts.ts`、`src/contexts/catalog/shared.ts`、`tests/contexts/catalog/concerts.test.ts` |
| AT09 | `api-wiring` | API入力と配線 | high | AT02〜AT08 | `routes/api/_group.ts`、`routes/api/_catalog-input.ts`、`routes/api/groups/`、`routes/api/me/`、`src/contexts/attendance/index.ts`、`tests/contexts/attendance/api.test.ts`、`tests/contexts/attendance/attendance-property.test.ts` |
| AT10 | `web-client-member-color` | WebのAPIクライアントとメンバーの色 | medium | なし | `apps/web/src/app/registration.ts`、`apps/web/src/app/member-color.ts`、`apps/web/tests/app/member-color.test.ts` |
| AT11 | `concert-screen-attendance` | 公演の画面（S-07） | high | AT09、AT10 | `apps/web/src/app/concert-detail.tsx`、`apps/web/tests/app/concert-detail.test.tsx` |
| AT12 | `record-screen` | 参戦記録の画面（S-11） | high | AT09、AT10 | `apps/web/src/app/attendance-record.tsx`、`apps/web/tests/app/attendance-record.test.tsx` |
| AT13 | `home-shelf-edit-blocker` | ホームの棚（S-05）と編集の消せない理由（S-09） | high | AT09、AT10 | `apps/web/src/app/home.tsx`、`apps/web/src/app/concert-shelf.tsx`、`apps/web/src/app/concert-edit.tsx`、`apps/web/src/app/members-and-invites.tsx`、`apps/web/tests/ticket-home.test.tsx`、`apps/web/tests/app/concert-edit.test.tsx`、`tests/e2e/first-slice/attendance-home-edit.spec.ts` |
| AT14 | `my-attendance-screen` | 自分の参戦（S-18） | high | AT09、AT10 | `apps/web/src/app/attendance-list.tsx`、`apps/web/tests/app/attendance-list.test.tsx` |
| AT15 | `artist-summary-screen` | アーティストごと（S-19） | medium | AT09、AT10 | `apps/web/src/app/artist-summary.tsx`、`apps/web/tests/app/artist-summary.test.tsx` |
| AT16 | `web-routes` | 画面のルート | high | AT11〜AT15 | `apps/web/src/app/routes.tsx`、`apps/web/tests/app/routes.test.tsx`、`tests/e2e/first-slice/attendance-routes.spec.ts` |
| AT17 | `e2e` | E2E | high | AT09、AT16 | `tests/e2e/`、`tests/support/` |
| AT18 | `verify-first-slice` | `verify-first-slice`への追記 | low | AT17 | `.claude/skills/verify-first-slice/SKILL.md`、`.agents/skills/verify-first-slice/SKILL.md` |

AT02〜AT08とAT10は並行して渡せる。AT11〜AT15も並行して渡せる。AT09はAPIの形を確定させるタスクなので、画面タスクはAT09の後に始める。

## モジュールの分け方

`src/contexts/attendance/`に次の公開関数を置く。返り値の時刻はミリ秒の数にし、APIの層で`+09:00`のISO 8601へ直す。時計が要る関数は`now`を引数かオプションで受ける。

| 公開関数 | 役目 |
| --- | --- |
| `createAttendance` | 参戦を作る。作成の再送、同じ公演への重複、別グループを区別する |
| `cancelAttendance` | 本人の参戦を消す。記録と同行者は外部キーの`CASCADE`で消える |
| `saveAttendanceRecord` | 記録を全体置き換えで保存する。同行者も置き換える |
| `deleteAttendanceRecord` | 記録だけを消し、参戦は残す |
| `listConcertAttendances` | 公演ごとのメンバー、参戦、記録、`invitedBy`を返す |
| `listMyAttendances` | 自分の参戦を、`when`、`year`、`groupId`で絞って返す |
| `listAttendanceYears` | 自分の参戦がある年と件数を返す |
| `getMyAttendance` | 自分の参戦1件と、写しがあれば写しを返す |
| `getArtistSummary` | 行った参戦を正規化したアーティスト名でまとめる |
| `listCompanionNames` | 自分が書いた同行者の名前の候補を返す |
| `countAttendancesByConcert` | 公演を消せない条件に使う参戦数を返す |

catalogは`countAttendancesByConcert`を注入で受け、attendanceの表やSQLを直接読まない。これはticketの申込数と同じ形にする。

公開関数は認証側の`authUserId`を受け、`readGroup`か`requireUser`が返す`actor.id`を`user_id`に使う。`authUserId`をattendanceの表へ直接書かない。

## 変更対象ファイル

- `db/schema.ts`: attendanceの表をexportする。
- `db/migrations/`: AT01で生成したmigrationを足す。
- `src/contexts/attendance/`: 表、共有の型、読み書き、公開関数を足す。
- `src/contexts/catalog/concerts.ts`、`src/contexts/catalog/shared.ts`: `blockers.attendances`と削除の守りを足す。
- `routes/api/_group.ts`、`routes/api/_catalog-input.ts`、`routes/api/groups/`、`routes/api/me/`: 参戦記録の10本をつなぐ。
- `apps/web/src/app/registration.ts`: APIの型と呼び出しを足す。
- `apps/web/src/app/member-color.ts`: メンバーの色の関数を足す。
- `apps/web/src/app/home.tsx`、`concert-shelf.tsx`、`concert-detail.tsx`、`attendance-record.tsx`、`concert-edit.tsx`、`attendance-list.tsx`、`artist-summary.tsx`、`members-and-invites.tsx`、`routes.tsx`: 5画面とS-09の理由を作る。
- `tests/e2e/`、`tests/support/`: E2Eを足す。
- `.claude/skills/verify-first-slice/SKILL.md`、`.agents/skills/verify-first-slice/SKILL.md`: AC-07とAC-08の手順を足す。

## 新規作成ファイル

| ファイル | 役割 |
| --- | --- |
| `src/contexts/attendance/infrastructure/schema.ts` | 4表のDrizzle定義（AT01） |
| `src/contexts/attendance/shared.ts` | 共有の型、確かめ、日付と文字列の処理（AT01） |
| `db/migrations/<生成名>.sql` | 4表を作るmigration（AT01） |
| `tests/contexts/attendance/write-test-utils.ts`、`tests/contexts/attendance/migration.test.ts` | 試験データの補助とmigration試験（AT01） |
| `src/contexts/attendance/attendances.ts` | 参戦を作る・やめる（AT02） |
| `src/contexts/attendance/records.ts` | 記録を保存する・消す（AT03） |
| `src/contexts/attendance/concert-attendances.ts` | 公演の参戦一覧と知らせ（AT04） |
| `src/contexts/attendance/my-attendances.ts` | 自分の参戦一覧と年（AT05） |
| `src/contexts/attendance/attendance-detail.ts` | 自分の参戦1件（AT06） |
| `src/contexts/attendance/artist-summary.ts`、`src/contexts/attendance/companion-names.ts` | アーティストごとの集計と名前の候補（AT07） |
| `src/contexts/attendance/concert-counts.ts` | 公演ごとの参戦数（AT08） |
| `src/contexts/attendance/index.ts` | attendanceの公開関数の出口（AT09） |
| `routes/api/groups/[groupId]/concerts/[concertId]/attendances.ts`、`routes/api/groups/[groupId]/attendances/[attendanceId].ts`、`routes/api/groups/[groupId]/attendances/[attendanceId]/record.ts` | グループ配下の参戦API（AT09） |
| `routes/api/me/attendances.ts`、`routes/api/me/attendances/[attendanceId].ts`、`routes/api/me/attendance-years.ts`、`routes/api/me/artist-summary.ts`、`routes/api/me/companion-names.ts` | 自分の参戦API（AT09） |
| `apps/web/src/app/member-color.ts` | メンバーの色と仲間の輪の計算（AT10） |
| `apps/web/src/app/attendance-record.tsx` | 参戦記録の画面（AT12） |
| `apps/web/src/app/attendance-list.tsx` | 自分の参戦の画面（AT14） |
| `apps/web/src/app/artist-summary.tsx` | アーティストごとの画面（AT15） |
| `tests/e2e/first-slice/attendance-home-edit.spec.ts` | S-05の棚とS-09の消せない理由のE2Eと撮影（AT13） |
| `tests/e2e/first-slice/attendance-routes.spec.ts` | S-11、S-18、S-19のルートと撮影（AT16） |
| `tests/e2e/first-slice/attendance.spec.ts` | 参戦と知らせのE2E（AT17） |

## APIの形

API設計の10本をそのまま実装する。設計書に無い応答の細かい形は、次の形にそろえる。画面と試験はこの形を使う。

- 参戦は`{ id, userId, groupId, concertId, createdAt }`。`createdAt`は`+09:00`のISO 8601。`POST`の1回目は201、同じ中身の再送は200で同じ形を返す。
- 記録は`{ seat, comment, hiddenCompanionCount, companions }`。同行者は`{ userId, displayName }`か`{ name }`の配列。`recorded_at`は同行者の名前の並びに使う内部の値で、APIへは返さない。保存は200で保存後の記録を返し、削除は204。
- 公演の参戦一覧は`{ attendances: [...], invitedBy: [...] }`。`attendances`は有効なメンバー全員を参加順で返し、各要素は`{ userId, displayName, attendanceId, record }`。参戦が無ければ`attendanceId`と`record`は`null`。`invitedBy`は`{ userId, displayName }`の配列で、メンバーの参加順にする。
- 自分の参戦一覧は`[{ attendanceId, title, date, venueName, concertId, groupId, groupName, hasRecord, snapshot }]`。写しでは`concertId`、`groupId`、`groupName`が`null`で`snapshot`が`true`。
- 自分の参戦の年は`[{ year, upcomingCount, pastCount }]`。`year`は`2026`のような文字列ではなく数にし、新しい年の順で返す。
- 自分の参戦1件は一覧の項目に`artistNames`、`setlist`、`record`を足した形。写しでなければ`setlist`は`null`にする。写しでは写しの`setlist`を返す。写しの`record`は`companions`を空の配列にし、同行者の総数を`companionCount`へ入れる。`companionCount`は`hiddenCompanionCount`と残っている同行者の行数を足した数にする。
- アーティストごとの参戦は`[{ nameKey, displayName, count, dates }]`。`dates`は`YYYY-MM-DD`の配列で新しい順。行った参戦だけを数える。
- 同行者の名前の候補は文字列の配列で返す。
- 公演日の前に記録を保存したときは422 `invalid_input`で、`errors`は`[{ path: "concert", code: "not_started" }]`にする。設計書と`docs/api.md`の`reason`は、エラーの全体の決まりと今の実装が使う`code`に読み替える。

## 実装ステップ

<!-- delegation-task:attendance-tables-foundation -->
### AT01 表と文脈の基礎（`attendance-tables-foundation`）

#### 目的

参戦、参戦記録、同行者、公演の写しの4表をmigrationとDrizzleの表で使えるようにし、後続タスクが重ならない共有の型と試験の基礎を作る。

#### 変更内容

- `src/contexts/attendance/infrastructure/schema.ts`を作る。物理名は`attendance_attendances`、`attendance_attendance_records`、`attendance_companions`、`attendance_concert_snapshots`にする。
- `attendance_attendances`は、`id`をtextのPK、`user_id`を必須のtext、`group_id`と`concert_id`をnull可のtext、`created_at`を必須でミリ秒のintegerとする。`user_id`は`groups_users.id`へ`RESTRICT`、`group_id`は`groups_groups.id`へ`RESTRICT`、`concert_id`は`catalog_concerts.id`へ`RESTRICT`。`(user_id, concert_id)`に一意索引、`(group_id, concert_id)`に索引を付ける。`group_id`と`concert_id`はnull可。
- `attendance_attendance_records`は、`attendance_id`をtextのPK、`seat`と`comment`をnull可のtext、`hidden_companion_count`を必須で初期値0のinteger、`recorded_at`を必須でミリ秒のintegerとする。`attendance_id`は`attendance_attendances.id`へ`CASCADE`。`hidden_companion_count`は0以上で初期値0。
- `attendance_companions`は、`id`をtextのPK、`attendance_id`を必須のtext、`user_id`と`name`をnull可とする。`attendance_id`は`attendance_attendance_records.attendance_id`へ`CASCADE`。`user_id`は`groups_users.id`へ`RESTRICT`。`user_id`と`name`のどちらか一方だけが入るCHECKを付け、`user_id`に索引を付ける。
- `attendance_concert_snapshots`は、`attendance_id`をtextのPK、`title`、`date`、`venue_name`、`artist_names`、`artist_name_keys`、`setlist`を必須のtext、`taken_at`を必須でミリ秒のintegerとする。配列とセトリはJSON文字列で保持する。`attendance_id`は`attendance_attendances.id`へ`CASCADE`。
- `db/schema.ts`へexportを足し、`void db generate`でmigrationを作る。実行するときは`docs/agents/command-scope.md`のとおり、クローン内の`TMPDIR`、`CF_SEND_TELEMETRY=false`、`WRANGLER_SEND_METRICS=false`、`CLOUDFLARE_CF_FETCH_ENABLED=false`を付ける。migrationは`db/migrations/`に置き、生成したSQLを読んで外部キーとON DELETEの向きを確かめる。手でSQLを足さない。
- `src/contexts/attendance/shared.ts`に、`Query`の型、行と応答の型、`readGroup`、確かめの文の失敗の判定、日本時間の日付比較、空文字列を`null`へそろえる関数、コードポイントで数える関数、JSON配列の読み書きを置く。後続タスクはこのファイルを変えず、足りない小さな関数は各ファイルへ閉じて置く。
- `tests/contexts/attendance/write-test-utils.ts`に、ユーザー、グループ、メンバー、会場、アーティスト、公演、参戦、写しを入れる試験用の関数を作る。写しは`group_id`と`concert_id`が`null`の参戦と一緒に直接入れられるようにする。
- `tests/contexts/attendance/migration.test.ts`で、migrationが連番どおり適用でき、4表、索引、外部キー、CHECKがあることを確かめる。

#### 完了条件

- migrationを空のデータベースへ適用でき、既存のmigration試験が通る。
- `concert_id`の外部キーが`RESTRICT`であることをmigrationとDrizzleの表の両方で確かめられる。
- 後続タスクが`shared.ts`と試験用の関数をそのまま使える。

#### 依存

なし。

#### テスト

試験計画AM-01〜AM-03。
<!-- /delegation-task -->

<!-- delegation-task:attendance-create-cancel -->
### AT02 参戦する・やめる（`attendance-create-cancel`）

#### 目的

本人が公演への参戦を1つだけ作れて、本人だけがやめられるようにする。

#### 変更内容

- `src/contexts/attendance/attendances.ts`に`createAttendance`と`cancelAttendance`を作る。
- `createAttendance`は、最初に`readGroup`で操作先グループのメンバーかつ書ける状態かを確かめる。入力`id`がUUIDv7でなければ`invalid_input`。公演が操作先グループに無ければ`not_found`。作成は`INSERT ... ON CONFLICT DO NOTHING`で行う。
- 作成できなかったときは、まず同じIDの行を読み直す。同じID・同じ本人・同じグループ・同じ公演なら200相当の結果を返し、同じIDで中身、グループ、本人のどれかが違うなら`id_conflict`にする。同じIDが無ければ本人と公演で読み、同じ公演への別IDの参戦があれば`already_exists`で既存の参戦のIDを`existingId`に入れる。内部の返り値は`{ attendance, created }`にし、新しく作ったときだけ`created`を`true`にする。
- 作成の`batch()`の先頭に、グループと所属が`active`なこと、公演がそのグループにあることを見る確かめの文を置く。公演の削除と重なって外部キーで断られたときは`not_found`にする。
- `cancelAttendance`も、最初に`readGroup`で操作先グループのメンバーかつ書ける状態かを確かめ、本人の参戦で`group_id`が操作先グループのものだけを消す。写し（`group_id`がnull）は`not_found`にし、消せない。消す`batch()`の先頭に、グループと所属が`active`で参戦がこのグループにある確かめの文を置く。
- 確かめの文には、参戦が本人のものであることも入れる。確かめの文が失敗したときは読み直し、参戦が無い・別グループ・写しなら`not_found`、同じグループのほかのメンバーの参戦なら`forbidden`にする。
- 参戦を消すと記録、同行者、写しが外部キーの`CASCADE`で消えることを試験で確かめる。写しの参戦はこのAPIから消せないため、CASCADEの試験は通常の参戦で行う。

#### 完了条件

- 同じ作成要求を何度送っても参戦は1つで、再送では本文の同じ応答を200で返せる。
- 公演とグループが変わる作成は`id_conflict`か`not_found`になり、行を見せない。
- 本人以外は参戦をやめられない。

#### 依存

AT01。

#### テスト

試験計画AP-01、AP-03、AP-04、AE-01、AE-02、AE-09。
<!-- /delegation-task -->

<!-- delegation-task:record-save-delete -->
### AT03 記録の保存・削除（`record-save-delete`）

#### 目的

本人が公演日の当日から記録を全体置き換えで保存でき、記録だけを消せるようにする。

#### 変更内容

- `src/contexts/attendance/records.ts`に`saveAttendanceRecord`と`deleteAttendanceRecord`を作る。
- `saveAttendanceRecord`と`deleteAttendanceRecord`は、最初に`readGroup`で操作先グループのメンバーかつ書ける状態かを確かめる。保存の入力は`seat`、`comment`、`companions`。座席100字、ひとこと1000字、同行者20人、同行者の名前50字までをコードポイントで数える。空文字列は`null`にそろえる。
- 同行者は`{ userId }`か`{ name }`のどちらか一方にする。名前は前後の空白を削ってから比べる。自分自身の`userId`は`invalid_input`。同じ`userId`や同じ名前は1つにまとめ、20人の上限は重複を除いたあとの人数で数える。`userId`と名前の両方がある、両方が無い入力も`invalid_input`。
- 保存の`batch()`の先頭に、グループと所属が`active`、参戦が本人のものでこのグループにあり、公演日（日本時間）が今日以前、同行者の`userId`がすべてこのグループの`active`なメンバーで本人以外であることを見る確かめの文を置く。`recorded_at`は保存ごとに現在時刻へ入れる。
- 確かめの文のあとで、記録を`INSERT ... ON CONFLICT ... DO UPDATE`で置き、同行者を消してから入れ直す。`hidden_companion_count`は保存では変えない。
- 確かめの文が失敗したときは読み直し、参戦が無い・別グループ・写しなら`not_found`、同じグループのほかのメンバーの参戦なら`forbidden`、公演日の前なら`invalid_input`（`path: "concert"`、`code: "not_started"`）、同行者が今のメンバーでない、または自分なら`invalid_input`に分ける。
- `deleteAttendanceRecord`は本人の記録だけを消す。消す`batch()`の先頭にも、グループと所属が`active`で参戦が本人のものである確かめの文を置く。参戦は残す。記録が無いときは`not_found`にする。同じ要求を送り直して404になっても、副作用は重ならない。参戦そのものが無い、別グループの、写しのときは`not_found`、ほかのメンバーの参戦なら`forbidden`にする。

#### 完了条件

- 公演日の前の保存は1行も書かずに断る。
- 同行者の置き換えで、消えた同行者が知らせの対象から外れる。
- メンバーが抜ける処理と重なった形を模した試験で、抜けた人が同行者に残らない。

#### 依存

AT01。

#### テスト

試験計画AP-05、AP-06、AE-03、AE-04、AE-05、AE-09、AB-01、AB-02、AB-03、AB-07。
<!-- /delegation-task -->

<!-- delegation-task:concert-attendance-list -->
### AT04 公演の参戦一覧と知らせ（`concert-attendance-list`）

#### 目的

公演の画面が、メンバーごとの参戦と記録、同行者に入れられた本人への知らせを1回で読めるようにする。

#### 変更内容

- `src/contexts/attendance/concert-attendances.ts`に`listConcertAttendances`を作る。最初に`readGroup`で操作先グループのメンバーかを確かめる。
- 操作先グループの有効なメンバー全員をグループへの参加順で読み、その公演の参戦と記録を外部結合する。参戦が無いメンバーにも`attendanceId: null`、`record: null`を返す。
- 記録の同行者は、メンバーなら表示名を付け、名前なら入力された名前を返す。`hidden_companion_count`も返す。`userId`以外の個人の情報は返さない。
- 呼んだ本人を同行者に持つ記録を探し、本人の参戦がこの公演に無いときだけ、その記録の書き手を`invitedBy`に入れる。同じ書き手が重なったら1件にし、メンバーの参加順で返す。本人の参戦があれば空の配列にする。
- 知らせの判定は1回の読み取りで行い、通知表は作らない。別グループの写しや、ほかの公演の記録を混ぜない。

#### 完了条件

- 公演の画面に必要なメンバー、記録、知らせを1回の呼び出しで返せる。
- 同行者から外れた人に`invitedBy`が出ない。
- 参戦を作った人に`invitedBy`が残らない。

#### 依存

AT01。

#### テスト

試験計画AP-07、AP-17、AB-08。
<!-- /delegation-task -->

<!-- delegation-task:my-attendance-list -->
### AT05 自分の参戦一覧と年（`my-attendance-list`）

#### 目的

グループをまたぐ自分の参戦を、これからと行ったに分け、年とグループで絞って返せるようにする。

#### 変更内容

- `src/contexts/attendance/my-attendances.ts`に`listMyAttendances`と`listAttendanceYears`を作る。最初に`requireUser`で本人を確かめる。
- 一覧は1つのSELECTで、参戦を左に、公演・会場・ツアー・グループと`attendance_concert_snapshots`を外部結合する。`COALESCE`で題名、日付、会場名をそろえ、`when`と`year`はそろえた日付で絞る。題名は公演の`title`を優先し、無ければツアー名にする。`when=upcoming`は公演日の近い順、`when=past`は新しい順に返す。同じ日付は`attendanceId`でそろえる。`when`を付けなければ`upcoming`にそろえる。
- `when=upcoming`は公演日（日本時間）が今日以降、`when=past`は昨日以前にする。`year`は公演日の年で絞る。`groupId`を付けたときは、そのグループの通常の参戦だけを返し、写しは返さない。`groupId`のメンバーでなければ`not_found`。
- 一覧の各項目は`attendanceId`、`title`、`date`、`venueName`、`concertId`、`groupId`、`groupName`、`hasRecord`、`snapshot`を返す。写しの`groupName`は`null`にする。
- `listAttendanceYears`は年ごとの`upcomingCount`と`pastCount`を返す。今日は`upcoming`に入れる。新しい年の順にする。

#### 完了条件

- 日本時間の0時の前後で、今日の公演が「これから」、昨日の公演が「行った」に入る。
- 解散や脱退を模した写しが、グループ名なしで一覧に出る。
- `groupId`を付けた一覧に写しと別グループの参戦が出ない。

#### 依存

AT01。

#### テスト

試験計画AP-09、AP-10、AE-01、AB-04、AB-05、AB-06。
<!-- /delegation-task -->

<!-- delegation-task:my-attendance-detail -->
### AT06 自分の参戦1件（`my-attendance-detail`）

#### 目的

自分の参戦1件を本人だけが読め、写しでは写しのセトリと自分の記録を読めるようにする。

#### 変更内容

- `src/contexts/attendance/attendance-detail.ts`に`getMyAttendance`を作る。最初に`requireUser`で本人を確かめる。
- `attendance_id`と本人の`user_id`で参戦を読む。無い、他人の、消えた参戦は同じ`not_found`にする。
- 通常の参戦は公演、会場、グループ、出演者の名前を出演順に外部結合で読む。題名は公演の`title`を優先し、無ければツアー名にする。写しの参戦は写しの題名、日付、会場、アーティスト名、セトリを読む。写しのセトリの項目は`{ title, position, artistName, note }`にそろえ、`artistName`と`note`は`null`を許す。
- 記録があれば、座席、同行者、ひとこと、`hidden_companion_count`を返す。写しでも自分の記録は読めるが、写しの同行者は個別に返さず、`companionCount`の人数にそろえる。
- 直す・消すAPIは作らない。写しでも`GET`だけを返す。

#### 完了条件

- 写しの参戦で、写しのセトリと自分の記録が同じ応答に入る。
- 他人の参戦を開いても、存在することを示す情報を返さない。

#### 依存

AT01。

#### テスト

試験計画AP-11、AP-12、AE-07、AE-08。
<!-- /delegation-task -->

<!-- delegation-task:artist-summary-companions -->
### AT07 アーティストごとと名前の候補（`artist-summary-companions`）

#### 目的

行った参戦をアーティストごとにまとめ、同行者の名前の候補を自分の記録だけから返せるようにする。

#### 変更内容

- `src/contexts/attendance/artist-summary.ts`に`getArtistSummary`を作る。最初に`requireUser`で本人を確かめる。
- 通常の参戦は`catalog_concert_artists`と`catalog_artists`を読み、写しの参戦は`artist_name_keys`を`json_each`で展開し、同じ配列の位置にある表示名を`artist_names`から`json_extract`で取る。`catalog`の表を読むが、書き込みはしない。設計書がこの読み取りをSQLで行うと決めているため、このタスクではその方針に従う。
- 行った参戦（公演日が昨日以前）だけを数える。正規化した名前`name_key`でまとめ、表示名、回数、日付を返す。表示名は、その`name_key`で最後に行った参戦のものにする。写しは写しの表示名と正規化した名前を使う。
- 並びは回数の多い順、同じ回数なら最後に行った日が新しい順。日付は新しい順にする。
- `src/contexts/attendance/companion-names.ts`に`listCompanionNames`を作る。最初に`requireUser`で本人を確かめる。自分の記録の`name`だけを読み、同じ名前は1つにし、最後に使った記録の新しい順に20件まで返す。

#### 完了条件

- 同じアーティストの2回の参戦が1行にまとまり、回数と2つの日付が出る。
- 写しだけのアーティストも数えられる。
- 他人の記録に書いた名前が候補に出ない。

#### 依存

AT01。

#### テスト

試験計画AP-13、AP-14、AB-04。
<!-- /delegation-task -->

<!-- delegation-task:concert-delete-blocker -->
### AT08 公演を消せない条件（`concert-delete-blocker`）

#### 目的

参戦が1件でも残る公演を消せないようにし、画面とAPIへ残っている件数を返す。

#### 変更内容

- `src/contexts/attendance/concert-counts.ts`に`countAttendancesByConcert`を作る。`group_id`と`concert_id`が一致し、`concert_id`がnullでない参戦の数を返す。
- catalogの公演を読む応答の`blockers`へ`attendances`を足す。既存の`setlistItems`と`ticketApplications`は変えない。
- catalogの公演削除では、catalogのSQLからattendanceの表を読まない。`CatalogServiceOptions`に任意の`countAttendances`を足し、入っていないときは0件とみなす。catalogはこの関数だけを呼び、attendanceの実装をimportしない。`batch()`の中の守りは外部キー`RESTRICT`に任せ、外部キーで断られたときはこれまでどおり409 `in_use`にする。応答を作る読み直しで`countAttendances`を呼び、`blockers.attendances`に件数を入れる。確かめの文で断られたときの読み直しでも、`setlistItems`だけでなく`attendances`を見る。
- 参戦を作る要求と公演を消す要求が重なったときは、公演削除が`in_use`になるか、参戦作成が`not_found`になるかのどちらかにする。参戦が残ったまま公演だけ消える状態にしない。外部キー`RESTRICT`を最後の守りにする。
- `blockers`の型はcatalogの共有の型とAPIクライアントの両方へ足す。APIクライアント側の変更はAT10が行うので、このタスクでは`apps/web`を触らない。

#### 完了条件

- 参戦のある公演を消すと409 `in_use`になり、応答に参戦数が入る。
- 参戦が無い公演は、セトリ曲目と申込の条件が0件ならこれまでどおり消せる。
- 重なりの試験で、参戦が残ったまま公演が消えない。

#### 依存

AT01。

#### テスト

試験計画AP-15、AE-06。
<!-- /delegation-task -->

<!-- delegation-task:api-wiring -->
### AT09 API入力と配線（`api-wiring`）

#### 目的

参戦記録の10本をAPIとして公開し、エラー、時刻、入力の形を全体の決まりにそろえる。

#### 変更内容

- `src/contexts/attendance/index.ts`を作り、AT02〜AT08の公開関数をまとめる。
- `routes/api/_catalog-input.ts`に`attendanceInputSchemas`を足し、参戦作成、記録保存、自分の参戦一覧のクエリのZod schemaを置く。知らないキーは`invalid_input`にする。`id`はUUIDv7、`year`は4桁の文字列、`when`は`upcoming`か`past`、`groupId`はUUIDv7にする。`companions`の型と知らないキーはZodで見て、20人の上限は重複を除いたあとの人数でAT03が見る。routeはcatalogと同じように使うschemaを明示して渡す。
- `routes/api/_group.ts`の`Operation`に`concertAttendances`、`createAttendance`、`cancelAttendance`、`saveAttendanceRecord`、`deleteAttendanceRecord`、`myAttendances`、`attendanceYears`、`myAttendance`、`artistSummary`、`companionNames`を足す。参戦の作成・やめる・記録の保存・削除は、解散を始めたグループでは`group_closing`にする。`catalogWriteOperations`とは別に`attendanceWriteOperations`を作り、同じ判定へ入れる。catalog側の名前は変えない。
- `groupHandler`の`resourceParam`に`attendanceId`を足し、次のrouteを作る。
  - `routes/api/groups/[groupId]/concerts/[concertId]/attendances.ts`（GET、POST）
  - `routes/api/groups/[groupId]/attendances/[attendanceId].ts`（DELETE）
  - `routes/api/groups/[groupId]/attendances/[attendanceId]/record.ts`（PUT、DELETE）
  - `routes/api/me/attendances.ts`（GET）
  - `routes/api/me/attendances/[attendanceId].ts`（GET）
  - `routes/api/me/attendance-years.ts`（GET）
  - `routes/api/me/artist-summary.ts`（GET）
  - `routes/api/me/companion-names.ts`（GET）
- グループ配下の読み書きでは`requireGroup`を通す。`/me`の読み取りでは`requireUser`を通す。`groupHandler`は`param === "groupId"`かどうかを`groupRequest`へ渡し、schemaのあるoperationや書き込みoperationを事前に`requireGroup`へ通す分岐は、そのときだけ動かす。`/me`のクエリにschemaを付けても、空の`id`で`requireGroup`を呼ばないようにする。`groupId`付きの自分の参戦一覧は、AT05の関数が付けたグループのメンバーかを確かめる。
- 作成の再送は201と200を返す。削除成功は204。参戦をやめるAPIと記録を消すAPIは、既存の削除APIと同じく空の本文だけを受ける。応答の`createdAt`は`+09:00`のISO 8601にする。
- catalogを作る箇所で`catalogService`の`countAttendances`へAT08の関数を渡し、公演を読む応答と`in_use`に`attendances`を載せる。
- ルートの試験を`tests/contexts/attendance/api.test.ts`に置き、問題応答の`code`、状態コード、時刻の形を確かめる。fast-checkはこのタスクの`tests/contexts/attendance/attendance-property.test.ts`にまとめ、AT02とAT03の並行タスクで同じファイルを触らないようにする。

#### 完了条件

- API設計の10本がすべて動き、知らないキーと不正なクエリを422で断る。
- 別グループ、退会中、解散中の扱いが既存APIと同じになる。
- `in_use`の応答に`attendances`が入る。参戦が2件ある公演を読むと`blockers.attendances`が2になり、`countAttendances`の配線漏れで0のまま返らないことをAP-15で確かめる。

#### 依存

AT02〜AT08。

#### テスト

試験計画AP-01〜AP-17、AE-01〜AE-09、AB-01〜AB-08のAPI側。fast-checkのAF-01〜AF-06はこのタスクにまとめる。
<!-- /delegation-task -->

<!-- delegation-task:web-client-member-color -->
### AT10 WebのAPIクライアントとメンバーの色（`web-client-member-color`）

#### 目的

画面が使う型とAPI呼び出しを先にそろえ、メンバーの色を1つの関数で決められるようにする。

#### 変更内容

- `apps/web/src/app/registration.ts`に、参戦、記録、同行者、公演の参戦一覧、自分の参戦、年、アーティストごとの型とAPI呼び出しを足す。呼び出し名は`concertAttendances`、`createAttendance`、`cancelAttendance`、`saveAttendanceRecord`、`deleteAttendanceRecord`、`myAttendances`、`attendanceYears`、`myAttendance`、`artistSummary`、`companionNames`にする。
- `ConcertBlockers`へ`attendances`を足し、問題応答を読む`concertBlockers`関数と`normalizeConcertDetail`の既定値も同じ形にする。既存の`setlistItems`と`ticketApplications`は変えない。
- `apps/web/src/app/member-color.ts`に`memberColor(userId)`と`memberRingGradient(userIds)`を作る。`memberColor`は、ユーザーIDの文字列をUTF-8の列と見て、FNV-1a（32ビット、初期値`0x811c9dc5`、掛ける値`0x01000193`）で数にし、12で割った余りで`docs/ui-guidelines.md`の12色から選ぶ。保存はしない。`memberRingGradient`は、受け取った順にメンバーへ等しい角度を割り、`memberColor`を並べた`conic-gradient`の文字列を返す。
- 12色の配列はアーティストの色と同じ値を使う。既存の`concertColor`とは分け、メンバー用の名前にする。
- `memberColor`の試験で、同じIDなら同じ色、違うIDで12色のどれか、時刻の近いUUIDv7でも末尾だけを見ていないことを確かめる。`memberRingGradient`の試験で、メンバーの順と色が輪へ反映されることを確かめる。

#### 完了条件

- 画面タスクがAPIクライアントの型をそのまま使える。
- メンバーの色を決める場所が1つになる。

#### 依存

なし。APIの実装が無くても型と呼び出しを作れる。

#### テスト

試験計画AW-01。
<!-- /delegation-task -->

<!-- delegation-task:concert-screen-attendance -->
### AT11 公演の画面（S-07）（`concert-screen-attendance`）

#### 目的

公演の画面で、誰が行くか、自分の参戦の切り替え、記録へのリンク、メンバーの記録、同行者に入れられた知らせを出す。

#### 変更内容

- `apps/web/src/app/concert-detail.tsx`へ、公演の参戦一覧の読み込みと表示を足す。
- 券の下に、メンバーの色の丸を最大5つと人数を出す。公演日が未来なら「n人が行く」、今日か過去なら「n人が行った」にする。色はAT10の`memberColor`を使う。
- 自分の参戦が無ければ黄色の丸いボタンを出し、未来は「行く」、今日か過去は「行った」とする。押すと既存の`newRequestId`でUUIDv7を作って`POST`する。自分の参戦があれば、もう一度押してやめられるようにする。
- 記録がある参戦をやめるときだけ「書いた記録も消えます」と確かめる。記録が無ければ確かめずに`DELETE`する。
- 公演日が今日以前で自分の参戦があれば、参戦記録の画面へのリンクを出す。前の日には出さない。
- 過去の公演では、参戦しているメンバーごとに座席、同行者、ひとことを出す。記録の無いメンバーは名前だけを出す。記録のあるメンバーで`hiddenCompanionCount`があれば「ほかn名」を添える。
- `invitedBy`が空でなければ、「<表示名>さんが同行者に入れました」と「行ったにする」を出す。ボタンを押したら参戦を作り、知らせを消す。複数人いるときは、表示名を`、`でつなぐ。
- APIの再読み込みは、参戦を作る・やめる・記録の保存後に行う。既存の申込やセトリの表示は変えない。

#### 完了条件

- Aが「行く」を押すと、Bの画面でAの色の丸と人数が出る。
- 同行者に入れられた人だけに知らせが出て、参戦を作ると消える。
- 記録の有無で、やめる前の確かめが変わる。

#### 依存

AT09、AT10。

#### テスト

試験計画AW-02〜AW-07。S-07は既存のX01が`concert-detail`で撮っているので、このタスクでは新しい撮影用specを足さず、CIの画面の記録に差分が出ることを確かめる。
<!-- /delegation-task -->

<!-- delegation-task:record-screen -->
### AT12 参戦記録の画面（S-11）（`record-screen`）

#### 目的

本人が座席、同行者、ひとことを保存し、記録だけを消せる画面を作る。

#### 変更内容

- `apps/web/src/app/attendance-record.tsx`を作る。開いたらまず`/me/attendances/{attendanceId}`で自分の参戦を読み、写しなら書けない案内にする。通常の参戦なら、応答の`concertId`で対象の公演を読み、あわせてメンバーと同行者の名前の候補を読む。
- 座席とひとことの入力欄を置く。同行者は、自分を除く有効なメンバーを`memberColor`の丸で選ぶ欄と、名前を書く欄に分ける。選んだ同行者は一覧で見せ、外せるようにする。
- 名前の欄は`/me/companion-names`の候補を新しい順で出す。候補は20件までにする。
- 保存は記録全体を置き換える`PUT`にする。保存後は公演の画面へ戻る。公演日の前や写しの参戦で開いたときは、記録を書けない案内を出し、入力を送らない。
- 記録を消すボタンは記録があるときだけ出し、消しても参戦が残ることを説明する。消したあとは公演の画面へ戻る。
- 入力の上限は画面でも案内するが、サーバーの`invalid_input`を正とする。サーバーが返した`errors`の`path`に応じて欄の下へ出す。

#### 完了条件

- 当日の公演で記録を保存でき、保存した内容が公演の画面に出る。
- 記録を消しても参戦は残る。
- 同行者の名前の候補から1つ選んで入力できる。

#### 依存

AT09、AT10。

#### テスト

試験計画AW-08〜AW-11。
<!-- /delegation-task -->

<!-- delegation-task:home-shelf-edit-blocker -->
### AT13 ホームの棚（S-05）と編集の消せない理由（S-09）（`home-shelf-edit-blocker`）

#### 目的

ホームの「行った公演」の棚を自分の参戦に替え、公演の編集画面に参戦が残っている理由を出す。

#### 変更内容

- `apps/web/src/app/home.tsx`で`/me/attendances?when=past&groupId=<groupId>`を読み、新しい順に棚へ渡す。今の`data.past`をそのまま棚へ渡す形はやめる。仲間の輪は、メンバー一覧の`userId`から`memberRingGradient`を作って使う。`members-and-invites.tsx`の輪も同じ関数にそろえる。
- `apps/web/src/app/concert-shelf.tsx`を参戦の半券に合わせて直す。地の色は公演のアーティストの色を使い、公演の日から日本時間の今日までの日数を`d`として`min(d / 365, 0.7)`の割合で`--fade-to`へ近づける。近づける計算はRGBの各要素を割合で線形に混ぜ、混ぜ先は明るい表示の`#ece9e3`と暗い表示の`#1c1c1c`にする。文字の色は、地とのコントラスト比が4.5:1以上なら白、下回れば黒を選ぶ。写真は使わない。
- 半券の色は、グループの過去の公演一覧に同じ`concertId`があるときは、券と同じ`concertColor`で先頭のアーティストの色を使う。見つからないときは既定色`#C2185B`にする。色の計算は`concert-utils.ts`か`concert-shelf.tsx`に閉じて置き、`member-color.ts`と混ぜない。
- 記録の無い半券に「記録を書く」の印を出す。半券を押すと公演の画面へ行く。
- 棚の右端の「すべての半券」はS-18の「行った」のタブ（`/me/attendances?tab=past`）へ行くリンクに替える。行った公演が無ければ、棚の代わりに短い案内を出す。
- 既存の`concert-album.tsx`はこの回では使わない。S-18が半券の一覧を受け持つ。削除はせず、参照を外すだけにする。不要になったことが確定したら、別PRで消す。
- `apps/web/src/app/concert-edit.tsx`の消せない理由に参戦数を足す。`in_use`が返ったら、応答の`blockers.attendances`を使って最新の人数へ直し、「参戦が2人あるので消せません」の形で出す。
- `tests/e2e/first-slice/attendance-home-edit.spec.ts`を足し、参戦のある公演でS-05の棚とS-09の消せない理由を開き、`capturePrScreen`で撮る。S-09は既存のE2Eが撮っていないので、このタスクで撮影対象へ足す。

#### 完了条件

- 自分が行ったこのグループの公演だけが棚に並ぶ。
- 別グループの参戦と、参戦していない過去の公演は棚に出ない。
- 参戦がある公演の編集画面で、件数つきの理由が出る。

#### 依存

AT09、AT10。

#### テスト

試験計画AW-12〜AW-15、AW-22。
<!-- /delegation-task -->

<!-- delegation-task:my-attendance-screen -->
### AT14 自分の参戦（S-18）（`my-attendance-screen`）

#### 目的

グループをまたいだ自分の参戦を、これからと行ったに分けて見られるようにする。

#### 変更内容

- `apps/web/src/app/attendance-list.tsx`を作る。`/me/attendances?when=upcoming`、`/me/attendances?when=past`、`/me/attendance-years`を読み、「これから」と「行った」のタブに分けて出す。
- 参戦ごとに題名、日付、会場名、グループ名、記録があるかを出す。写しはグループ名を出さず、行に「写し」と分かる短い印を付ける。
- 行った公演は年代でまとめ、その中を年で区切る。年代は画面が年から作る。年を選ぶのは「行った」のタブだけとし、そのタブの読み込みに`year`を付ける。「これから」の一覧は年で絞らない。選択はURLのクエリに残す。開いているタブも`tab`のクエリに残す。
- グループのある参戦を押したら公演の画面へ行く。写しの参戦を押したら`/me/attendances/{attendanceId}`を読み、同じ画面の中で写しの詳細を開き、題名、日付、会場、アーティスト名、セトリ、自分の記録を出す。写しの同行者は`companionCount`の人数だけを出し、名前とメンバーの丸は出さない。写しには編集ボタンを出さない。
- アーティストごとの画面（S-19）へのリンクを置く。

#### 完了条件

- 2つのグループの参戦が1つの一覧に出て、年で絞れる。
- 写しの参戦で、写しのセトリと自分の記録が読める。

#### 依存

AT09、AT10。

#### テスト

試験計画AW-16〜AW-18。
<!-- /delegation-task -->

<!-- delegation-task:artist-summary-screen -->
### AT15 アーティストごと（S-19）（`artist-summary-screen`）

- 新しい画面: アーティストごと（S-19）。デザイン合意: attendance/screen-artist-summary

見本は、大関さんのデザイン（PDF）のアーティストごとの画面。書き出しは`docs/design-assets/screens/studio/s19-artist-summary.jpg`（PR #406）。回数の棒で描き、暗い表示で差し色は #ffcb5a。見た目の決まりは`docs/ui-guidelines.md`の書き直しに従う。


#### 目的

行った参戦をアーティストごとの回数と日付で見られるようにする。

#### 変更内容

- `apps/web/src/app/artist-summary.tsx`を作る。`/me/artist-summary`を読み、表示名、回数、日付を出す。回数の多い順はサーバーの並びを使い、画面で並べ替えない。
- 自分の参戦の画面（S-18）へ戻る導線を置く。

#### 完了条件

- アーティストごとの回数と日付が出る。
- S-18とS-19を行き来できる。

#### 依存

AT09、AT10。

#### テスト

試験計画AW-19、AW-20。
<!-- /delegation-task -->

<!-- delegation-task:web-routes -->
### AT16 画面のルート（`web-routes`）

- 新しい画面: なし


#### 目的

新しい画面へ、要件の画面遷移どおりに進めるようにする。

#### 変更内容

- `apps/web/src/app/routes.tsx`に、S-11、S-18、S-19のルートを足す。パスは、S-11を`/groups/:groupId/attendances/:attendanceId/record`、S-18を`/me/attendances`、S-19を`/me/artist-summary`にする。`/me`の2つも`RequireSession`の中に置く。写しの詳細はS-18の`?attendance=<attendanceId>`で開く。
- 公演の画面からS-11へ、ホームの「すべての半券」からS-18の「行った」のタブへ、S-18とS-19のあいだを行き来できるようにする。`groups/:groupId`のindexへ置くwrapperで、今のホームのURLに`?stub=<concertId>`が付いているときは、その公演の画面`/groups/:groupId/concerts/:concertId`へ移す。`?album`だけが付いているときは、S-18の「行った」のタブ`/me/attendances?tab=past`へ移す。`q`と`year`は新しい画面へ持ち込まない。
- 画面の境界では、無い参戦や消えた公演を開いたときに、既存の画面と同じように案内して戻す。
- ルートの試験で、URLを直接開いたときと戻る操作を確かめる。
- `tests/e2e/first-slice/attendance-routes.spec.ts`を足し、このタスクで利用者が開けるようになるS-11、S-18、S-19を`capturePrScreen`で撮る。記録を書ける参戦、行った参戦、アーティストごとの集計に出る行を用意して撮る。

#### 完了条件

- 要件の画面遷移図にある線をすべてたどれる。
- 直接URLを開いても、読み込み中とnot_foundの表示が崩れない。

#### 依存

AT11〜AT15。

#### テスト

試験計画AW-21。
<!-- /delegation-task -->

<!-- delegation-task:e2e -->
### AT17 E2E（`e2e`）

- 新しい画面: なし


#### 目的

2人の利用者で参戦と知らせの流れを通し、画面の記録を残す。

#### 変更内容

- `tests/e2e/first-slice/attendance.spec.ts`にAC-05のE2Eを足す。contextを2つ使い、未来の公演でAが「行く」を押し、Bの公演の画面に「1人が行く」が出ることを確かめる。
- 別に用意した今日の公演で、Aが記録を保存してBを同行者に入れ、Bに知らせが出て、Bが押すと「2人が行った」になるまでを通す。
- S-07、S-11、S-05の棚、S-18、S-19、S-09で`capturePrScreen`を呼ぶ。棚は空の状態だけでなく、昨日の公演へ「行った」を押した半券が出た状態でも撮る。S-09は参戦が残る公演の編集画面で撮り、S-19は行った参戦がある状態で撮る。画面の記録が変わったときだけPRへ出る既存の仕組みに乗せる。
- 既存のX01とX02を回帰として実行する。招待、申込、通知の流れを壊していないことを確かめる。

#### 完了条件

- AC-05がChromiumで通る。
- 画面の記録がPRに出る。

#### 依存

AT09、AT16。

#### テスト

試験計画AX-01、AX-02。
<!-- /delegation-task -->

<!-- delegation-task:verify-first-slice -->
### AT18 `verify-first-slice`への追記（`verify-first-slice`）

- 新しい画面: なし


#### 目的

本番で人が確かめるAC-07とAC-08の手順を、実装後の確認手順へ残す。

#### 変更内容

- `.claude/skills/verify-first-slice/SKILL.md`と`.agents/skills/verify-first-slice/SKILL.md`に、AC-07とAC-08に対応するAH-01とAH-02を足す。自動で動かす範囲は変えず、大関さんが本番で確かめる人だけの項目として書く。要るデータと誰が作るかは[試験計画](../tests/attendance.md)の「本番で人が確かめる項目」と同じにする。
- アプリのコードとE2EはこのPRに入れない。検査そのものの変更としてレビューしてもらう。

#### 完了条件

- 2つのファイルにAH-01とAH-02の見出し、要るデータ、作る人、期待結果がある。
- 2つのファイルの手順が同じ内容になっている。

#### 依存

AT17。

#### テスト

文書の差分を読み、AH-01とAH-02が試験計画と同じであることを確かめる。
<!-- /delegation-task -->

## 依存関係

AT01を先に行う。AT02〜AT08はAT01のあとで並行でき、AT10も独立して並行できる。AT09はAT02〜AT08のあと、AT11〜AT15はAT09とAT10のあとに始める。AT16はAT11〜AT15のあと、AT17はAT09とAT16のあと、AT18はAT17のあとに行う。

AT18の`verify-first-slice`追記はハーネスの文書を変える。アプリの実装PRとは別PRにし、レビューで検査そのものとして見てもらう。

## テスト計画

試験計画は[docs/tests/attendance.md](../tests/attendance.md)に書く。各タスクは、担当する観点IDを実装PRの説明に書く。P-、E-、B-、AC-の番号との対応は試験計画の表で追う。

少なくとも次は各タスクで実行する。

- バックエンド: `pnpm test tests/contexts/attendance tests/contexts/catalog/concerts.test.ts`
- 画面: `pnpm test`に該当する`apps/web/tests/`のファイル指定
- 全体: `bash .claude/scripts/run-quality-gates.sh`
- AT17: 上記に加えて`pnpm build:web`と対象のPlaywright試験

## リスクと対策

| リスク | 対策 |
| --- | --- |
| 参戦の`concert_id`を`RESTRICT`にすると、消せるはずの公演まで消せなくなる | AT08で参戦数0件の条件を明示し、既存の申込・セトリの削除試験を回帰する |
| 写しを書く処理が無いので、本番データでは写しがまだ出ない | 読む側だけ先に作り、試験では行を直接入れる。後の回に渡すことを下に書く |
| 同行者を人数に置き換える処理が無いので、メンバーが抜けたあとの表示を本番で確かめられない | 抜ける処理はまだ無い。`hidden_companion_count`を読む試験だけ先に作る |
| 日本時間の日付でUTCとずれる | `japanToday`と同じ考え方を使い、0時の前後の例を試験へ固定する |
| 既存の棚はグループの過去の公演を出している | AT13で自分の参戦へ替える。既存の半券テストは壊れるので、同じPRで新しい期待へ直す |

## ロールバック

- AT01のmigrationだけが入った状態では、APIも画面も変わらない。問題があれば新しい表を使う後続PRを止める。
- AT09まで進んだあとに問題があれば、画面のルートを塞ぐPRで利用を止められる。表は残し、データを消すmigrationはすぐに入れない。
- AT13以降に画面の問題があれば、対象画面のルートか表示を戻すPRで切り戻す。データは読み取り中心なので、画面を戻しても参戦と記録は残る。

## 後の回に渡すこと

- 公演の写しを書く処理。解散、退会、メンバーを外す、抜ける処理で、過去の参戦に写しを作り、`concert_id`と`group_id`をnullにする。
- 同行者を人数に置き換える処理。抜けた・退会した同行者の行を消し、その数を`hidden_companion_count`へ足す。
- `concert-album.tsx`の削除。AT13で参照を外したあと、本当に不要かを確認して別PRで消す。

## ドキュメント更新の対象

この回では要件、設計、論点、API設計、データモデルを変えない。実装中に設計と食い違う事実が見つかったら、コードで独断に直さず、実装PRの説明と必要なら論点へ分けて書く。

## 設計上の注意

- 認可: グループ配下の読み書きはメンバー確認を通し、書き込みは`batch()`の先頭の確かめの文でも見る。写しは本人だけが読める。
- 個人の情報: `invitedBy`と同行者には`userId`と表示名だけを返す。ログに表示名、同行者の名前、座席、ひとことを書かない。
- 冪等: 参戦作成は画面がUUIDv7を作り、同じ中身の再送は200。記録保存は`PUT`で全体を置き換える。記録削除の再送は404になるが、副作用は重ならない。
- 境界: catalogからattendanceの表を直接読まず、公演を消す件数だけを公開関数で渡す。AT07のアーティスト集計だけは設計どおりcatalogの表を読む。ほかの文脈へ書き込まない。
- 色: メンバーの色はユーザーIDから計算し、保存しない。同じ人はどの画面でも同じ色にする。

## 要件との対応

| 要件 | 主なタスク |
| --- | --- |
| F-01〜F-03 | AT02、AT09、AT11 |
| F-04〜F-05 | AT04、AT10、AT11、AT13 |
| F-06 | 対象外。チケットと結び付けないことを確認するだけ |
| F-07〜F-12 | AT03、AT04、AT09、AT11、AT12 |
| F-13〜F-16 | AT04、AT09、AT11 |
| F-17〜F-20 | AT05、AT09、AT13 |
| F-21〜F-24 | AT05、AT06、AT09、AT14 |
| F-25〜F-27 | AT07、AT09、AT15 |
| F-28 | AT08、AT09、AT13 |

## 未決事項

- 設計書は参戦記録のAPIを9本と書くが、`docs/api.md`の参戦記録には10行ある。この計画では、同行者の名前の候補を含む10本すべてを実装する。
- API設計は応答の細かいJSONの形を書いていない。この計画の「APIの形」で、参戦、記録、一覧、年、1件、アーティストごと、名前の候補、写しの`setlist`の項目の形を決める。実装中に変えるときは、設計の判断としてPRへ書く。
- 設計書は「ホームの棚はまだ置いていない」と書くが、mainには公演カタログの過去の公演を出す`ConcertShelf`と`ConcertAlbum`がすでにある。この計画では、既存の棚を参戦記録の要件へ合わせて作り替える。`concert-album.tsx`は参照を外し、削除は別PRにする。
- 設計書と`docs/api.md`は公演日前の`errors`を`reason: "not_started"`と書く。全体のエラーの決まりと今の実装は`code`を使うので、実装計画では`code: "not_started"`に読み替えた。設計の意図は変えていない。
- 設計書は記録保存の確かめに失敗したとき、他人の参戦を`not_found`に読み分けるように書く。`docs/api.md`の全体の決まりは、メンバーに見えるが操作できない行を`forbidden`にする。この計画では、同じグループのほかのメンバーの参戦への書き込みと削除を`forbidden`にする。
- 要件の制約は「公演を消すときも、参戦が無いことを確かめの文で見る」と書く。設計と論点は外部キー`RESTRICT`を最後の守りにする形を選んだので、この計画では設計に従う。
- アーティストごとの集計で、通常の参戦はcatalogの表をSQLで読む。contextの境界としては例外的なので、実装中によりよい分け方が見つかったら設計の判断としてPRへ書く。
- `GET /me/attendances`で`when`を省いたときの挙動は書かれていない。既存の公演一覧に合わせ、`upcoming`と同じにする。
- 同行者20人の上限を重複を除く前の件数にするかは書かれていない。「同じ人・同じ名前は1つにまとめる」に合わせ、重複を除いたあとの人数で数える。
- AC-05は、公演日を今日にした公演で「2人が行った」と出ることを求める。F-01は過去の公演でボタンを「行った」にすると書き、今日の文言は明示していない。この計画ではAC-05に合わせ、今日か過去の公演では人数とボタンを「行った」にする。S-18の「これから」「行った」の分け方はB-03どおりに変えない。朝など公演の前から「行った」に見えることは意図確認が要るので、PRで人に見てもらう。
- 既存の`?album`と`?stub`のURLをどこへ移すかは要件に無い。`stub`は公演IDなので公演の画面へ、`album`だけならS-18の「行った」のタブへ移す。
- 要件と`docs/api.md`は、写しの参戦では同行者を人数で出すと書くが、参戦を見るAPIの細かいJSONの形は書いていない。この計画では、写しの`record.companions`を空にし、同行者の総数を`companionCount`へ入れる。`hiddenCompanionCount`は人数に置き換え済みの数のまま返し、`companionCount`はその数と残っている同行者の行数を足した総数にする。個別の同行者を出さない解釈はプライバシーに関わるので、PRで人に見てもらう。
- 画面のパスは要件と設計に書かれていない。この計画では、S-11を`/groups/:groupId/attendances/:attendanceId/record`、S-18を`/me/attendances`、S-19を`/me/artist-summary`に決める。S-18のタブは`?tab=past`で開き、写しの詳細はS-18の`?attendance=<attendanceId>`で開く。
