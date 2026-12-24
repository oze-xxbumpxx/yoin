# 試験計画: チケットの残り（スマチケの分配と端末を外す）

- 前提となる設計書: [docs/designs/ticket-rest.md](../designs/ticket-rest.md)
- 実装計画: [docs/implementation-plans/ticket-rest.md](../implementation-plans/ticket-rest.md)
- 要件定義書: なし（L2のため）
- レベル: L2

## 試験種別

- migration試験: `node:sqlite`と手元のmigrationで、`ticket_distributions`の制約と既存のCASCADEを確かめる。
- 文脈・HTTP結合試験: Vitest。テスト用SQLiteに本番と同じ`groupRequest`を組み、sessionとcookieを通す。サービスだけを別の組み方で呼ばない。
- 画面試験: Vitestとjsdom。APIクライアントはfetchを模倣し、画面の表示、送信、エラー、ブラウザの購読の取り消しを確かめる。
- E2E: Playwright。2人で動かし、`capturePrScreen`で画面の記録を残す。
- 対象外: Cloudflareの本番・結合検証、実際のpushサービスへの送信、メール送信、負荷試験。理由は、この変更の確認が手元のSQLiteとtest pushの範囲で足り、外部サービスへの通信はコマンド範囲で禁じられているため。

## 単体試験観点

### migrationとDB制約

| # | 観点 | 前提 | 操作 | 期待結果 | 分類 |
| --- | --- | --- | --- | --- | --- |
| TM-01 | `ticket_distributions`の形 | 全migrationを適用したDB | 表の定義を読む | 複合主キー`(ticket_application_id, seq)`、`seq BETWEEN 1 AND 99`、メンバーと名前の排他CHECK、長さ1〜50字のCHECK、`user_id`・`guest_name`・`distributed_at`のどれかはnullでないことを確かめるCHECK、申込へのCASCADE、ユーザーへのRESTRICTがある | 正常 |
| TM-02 | 申込を消したときの連鎖 | 分配のある申込 | 申込を消す | 分配は消える。分配先になっているユーザーは消せない | 境界 |
| TM-03 | migrationの適用 | 空のDBと、直前のmigrationまで適用したDB | 空のDBには全migrationを順に流し、直前までのDBには新しいmigrationを流す | 両方で1回だけ流せる。二重適用は失敗する。表の一覧に`ticket_distributions`が入り、業務表の数は34になる | 境界 |
| TM-04 | DB制約の動き | 全migrationを適用したDBに申込とユーザーがある | `userId`と`guestName`が両方ある行、3列すべてnullの行、`seq`が0または100の行、空白だけの名前と51字の名前の行を直接入れる。時刻だけの行も入れる | 不正な行はCHECKで断られる。時刻だけの行は入る | 境界 |

### fast-checkの性質

| # | 観点 | 前提 | 操作 | 期待結果 | 分類 |
| --- | --- | --- | --- | --- | --- |
| TP-01 | 枚数を超える分配が残らない | スマチケで当選後の申込。枚数と分配はfast-checkで作る | 有効な分配の保存、枚数を増減する申込の更新、受取方法の切り替えを任意の順で行う。更新のたびに最新の`updatedAt`を使う | どの途中状態でも`seq > quantity`の行は無い。コンビニ発券では分配が0件になる | 境界 |
| TP-02 | まったく同じ本文の再送で状態が変わらない | fast-checkで作った有効な分配を1回保存済み | 同じ`updatedAt`と`items`でもう一度PUTする | 2回目はAPIの決まりどおり409 `stale_version`になる。分配行、`distributedAt`、件数は1回目のあとから変わらない | 冪等 |
| TP-03 | メンバーと名前は両立しない | fast-checkで`userId`と`guestName`の有無を作る | 分配を保存する | 両方ある入力は422でDBが変わらない。両方無く`distributed=false`の枚は行を作らない。両方無く`distributed=true`の枚は時刻だけの行を作る。有効な入力ではメンバーと名前が両立しない | 異常 |
| TP-04 | 同じ分配内容の再保存は冪等 | 保存済みの申込 | 同じ`items`を、最新の`updatedAt`に合わせて2回保存する | 1回目と2回目で分配行、`distributedAt`、件数が同じ。新しい行が増えない。申込の`updatedAt`だけは進む | 冪等 |

設計書の「同じ本文を2回送っても同じ」は、応答まで同じと読むとAPIの`stale_version`と衝突する。この計画では「結果」をDBの状態と読み、TP-02でまったく同じ本文の再送が409かつ無副作用であることを確かめる。`items`が同じで`updatedAt`だけ最新にした再保存はTP-04で確かめる。

## 結合試験観点

### 分配を保存するAPI

| # | 観点 | 前提 | 操作 | 期待結果 | 分類 |
| --- | --- | --- | --- | --- | --- |
| TD-01 | メンバーとゲストを保存する | スマチケ、3枚、当選。Bはactiveなメンバー | 1枚目B・渡した、2枚目ゲスト「母」、3枚目空でPUT | 200。1枚目と2枚目だけが行になる。Bの`displayName`が返る。1枚目に`distributedAt`がある | 正常 |
| TD-02 | 入金済み、入金期限切れ、受取済みでも保存できる | スマチケ。入金済み、入金期限切れ、受取済みの3件 | それぞれ有効な分配をPUT | どれも200。状態だけでは断られない | 正常 |
| TD-03 | すべて空にする | 分配済み | すべての`seq`を空にしてPUTし、別の回では`items`を空にしてPUT | どちらも200。分配が0件になる。申込自体は残る | 境界 |
| TD-04 | 渡した時刻を保つ | 1枚目が`distributed=true`で保存済み | 同じ1枚目を`distributed=true`のまま再保存する | もとの`distributedAt`が変わらない | 冪等 |
| TD-05 | 渡したを外す | `distributedAt`のある分配 | 同じ渡し先で`distributed=false`にしてPUT | 行は残り、`distributedAt`がnullになる | 正常 |
| TD-06 | 空の枚と「渡した」だけの区別 | 3枚の申込 | 1枚目に渡し先、2枚目は渡し先なしで`distributed=false`、3枚目は渡し先なしで`distributed=true`をPUT | 2枚目の行は無い。3枚目は`userId`と`guestName`がnullで`distributedAt`だけがある | 境界 |
| TD-07 | 前後の空白を除く | 有効な申込 | `guestName`が`" 母 "`の分配をPUT | `guestName`は`母`で保存される | 境界 |
| TD-08 | 申込者ではない | Bが申込者、Aはほかのメンバー | AがPUT | 403 `forbidden`。DBが変わらない | 異常 |
| TD-09 | グループにいない、または申込が無い | 呼ぶ人は登録済みだが、そのグループのメンバーでない。別の回では申込がそのグループに無い | PUT | どちらも404 `not_found`。DBが変わらない | 異常 |
| TD-10 | 当選前 | 状態が申込済み | PUT | 422 `invalid_input`、`errors`の`path`は`status`。DBが変わらない | 異常 |
| TD-11 | 落選 | 状態が落選 | PUT | 422 `invalid_input`、`errors`の`path`は`status`。DBが変わらない | 異常 |
| TD-12 | コンビニ発券 | 受取方法がコンビニ発券 | PUT | 422 `invalid_input`、`errors`の`path`は`pickupMethod`。DBが変わらない | 異常 |
| TD-13 | 古い版 | 申込の現在の`updatedAt`とは違う値 | PUT | 409 `stale_version`。DBが変わらない | 異常 |
| TD-14 | まったく同じ本文の再送 | 1回目のPUTが成功 | 同じ`updatedAt`と`items`でもう一度PUT | 409 `stale_version`。DBが変わらない | 冪等 |
| TD-15 | `seq`が0 | 有効な申込 | `seq: 0`を入れてPUT | 422 `invalid_input`。DBが変わらない | 境界 |
| TD-16 | `seq`が枚数と同じ | 2枚の申込。Bはactiveなメンバー | 1枚目と2枚目の両方にBを入れてPUT | 200。同じメンバーを複数枚に入れられ、`seq: 2`も保存できる | 境界 |
| TD-17 | `seq`が枚数を超える | 2枚の申込 | `seq: 3`を入れてPUT | 422 `invalid_input`。DBが変わらない | 境界 |
| TD-18 | `seq`が重なる | 2枚の申込 | `seq: 1`を2件入れてPUT | 422 `invalid_input`。DBが変わらない | 異常 |
| TD-19 | メンバーと名前が両方ある | 有効な申込 | `userId`と`guestName`を両方入れてPUT | 422 `invalid_input`。DBが変わらない | 異常 |
| TD-20 | 名前が空白だけ | 有効な申込 | `guestName`が空白だけで`userId`なし | 422 `invalid_input`。DBが変わらず、行も作らない | 境界 |
| TD-21 | 名前が50字 | 有効な申込 | 50字の`guestName`でPUT | 200で保存できる | 境界 |
| TD-22 | 名前が51字 | 有効な申込 | 51字の`guestName`でPUT | 422 `invalid_input`。DBが変わらない | 境界 |
| TD-23 | 選んだメンバーがいない | `userId`はactiveでないメンバー、ほかのグループのメンバー、または存在しないユーザーのもの | PUT | 404 `not_found`。DBが変わらない | 異常 |
| TD-24 | エラーに名前を出さない | TD-19またはTD-22を起こす入力 | PUT | 応答とサーバーのエラーログに`guestName`の値が入らない | 異常 |

### 申込の読み取りと更新

| # | 観点 | 前提 | 操作 | 期待結果 | 分類 |
| --- | --- | --- | --- | --- | --- |
| TD-25 | 詳細に分配が入る | メンバーとゲストの分配がある | 申込者でないメンバーが`GET /groups/{groupId}/ticket-applications/{applicationId}` | `seq`順に`userId`か`displayName`、`guestName`、`distributedAt`が返る。`distributedAt`は日本時間の文字列。空の枚は入らない | 正常 |
| TD-26 | 一覧の`myDistributionCount` | 5枚のAの申込でAに1枚、Bに2枚（1枚は渡し済み）、Cに1枚、ゲストに1枚 | A、B、Cがそれぞれ一覧をGET | Aは1、Bは2、Cは1。自分も選べ、渡し済みも数える。ほかの申込の分配は数えない。数える問い合わせは申込ごとに増えない | 正常 |
| TD-27 | 分配が無い一覧 | 分配が無い | 一覧をGET | `myDistributionCount`は0で、応答形は変わらない | 境界 |
| TD-28 | 枚数を減らす | 3枚の申込に1〜3枚目の分配 | PATCHで枚数2 | 3枚目だけ消える。1〜2枚目は残る。`removedDistributions`は1 | 正常 |
| TD-29 | 枚数を増やす | 2枚の申込に分配 | PATCHで枚数3 | 既存の分配は消えない。`removedDistributions`は0 | 境界 |
| TD-30 | コンビニ発券へ変える | スマチケに分配 | PATCHで受取方法をコンビニ発券 | 分配は全部消える。`removedDistributions`は消えた件数 | 正常 |
| TD-31 | スマチケのまま受取方法以外を変える | 分配がある | 名前や締切だけPATCH | 分配は残り、`removedDistributions`は0 | 回帰 |
| TD-32 | 古い版で枚数を減らす | 分配がある | 古い`updatedAt`でPATCH | 409 `stale_version`。分配も申込も変わらない | 異常 |
| TD-33 | 更新と削除はひとつの単位 | 分配がある | PATCHと同じ`batch()`のあとの文を失敗させる | 申込の更新と分配の削除が両方残らない | 障害系 |
| TD-34 | 枚数の減少とコンビニ発券が同時 | スマチケ3枚に分配3件 | PATCHで枚数2かつコンビニ発券 | 2件だけでなく3件すべて消える。`removedDistributions`は3 | 境界 |
| TD-35 | 分配の保存と申込の書き込みが重なる | 同じ`updatedAt`を読んだ有効なPATCHとPUT、または2件のPUT | 2件を重ねて送る | 先に届いた1件だけが200になり、遅いほうは409 `stale_version`。申込の内容と分配の結果が、200になった操作のどちらか一方の状態になり、混ざらない | 異常 |
| TD-36 | 本文の形が不正 | 有効な申込 | `updatedAt`が無い、`items`が配列でない、未知のキーがある、`seq`が整数でない本文をPUT | どれも422 `invalid_input`。DBが変わらない | 異常 |
| TD-37 | 分配の保存はひとつの単位 | 分配済みの申込 | PUTと同じ`batch()`のあとの文を失敗させる | 既存の分配の削除、新しい分配の挿入、申込の版の更新がどれも残らない | 障害系 |

### 通知先を外すAPIと送信

| # | 観点 | 前提 | 操作 | 期待結果 | 分類 |
| --- | --- | --- | --- | --- | --- |
| NP-01 | 本人の通知先を外す | Aに通知先が2台。片方に`reminder_deliveries`がある | Aが片方をDELETE | 204で本文は空。その行と連鎖するdeliveryだけ消え、もう1台は残る | 正常 |
| NP-02 | 同じIDを2回外す | NP-01のあと | 同じIDをDELETE | 2回目も204。結果が変わらない | 冪等 |
| NP-03 | 存在しないID | Aは登録済み | UUIDの形をした存在しないIDをDELETE | 204。既存の行は変わらない | 冪等 |
| NP-04 | UUIDでないID | Aは登録済み | 形の合わないIDをDELETE | 204。エラーの内訳で存在を教えない | 境界 |
| NP-05 | 他人のID | AとBに通知先がある | AがBのIDをDELETE | 204。Bの行は残る。応答に存在の内訳を出さない | 異常 |
| NP-06 | 未認証 | ログインしていない | DELETE | 既存の`/me`どおり401。DBが変わらない | 異常 |
| NP-07 | 未登録またはactiveでない | sessionはあるがユーザーが無いかactiveでない | DELETE | 既存の`/me`どおり403。DBが変わらない | 異常 |
| NP-08 | 空でない本文 | 本人の通知先がある | DELETEに`{}`ではない本文を付ける | 422 `invalid_input`。DBが変わらない | 異常 |
| NP-09 | 次のリマインドに入らない | Aに通知先が2台。両方が未送信 | 片方を外してからsenderを動かす | 外したendpointには送らない。残ったendpointには送る。送信中に外した実行だけは、その回に届くことを許す | 回帰 |

## フロントエンド試験観点

### APIクライアント

| # | 観点 | 前提 | 操作 | 期待結果 | 分類 |
| --- | --- | --- | --- | --- | --- |
| TC-01 | 分配を保存するクライアント | fetchを模倣 | `saveTicketDistributions`を呼ぶ | PUT、設計のURL、`updatedAt`と`items`で送る。応答を画面の型へ写す | 正常 |
| TC-02 | 通知先を外すクライアント | fetchを模倣 | `removePushSubscription`を呼ぶ | DELETE、設計のURLで送り、本文は空。204を成功として返す | 正常 |

### 申込の画面（S-13）の分配のシートと申込を直す確かめ

| # | 観点 | 前提 | 操作 | 期待結果 | 分類 |
| --- | --- | --- | --- | --- | --- |
| TW-01 | 行が出る状態 | スマチケ、当選・入金済み・期限切れ・受取済み | 申込の画面（S-13）を開く | 「スマチケの分配　分配先を記録」が出る | 正常 |
| TW-02 | 行が出ない状態 | 申込済み、落選、またはコンビニ発券 | 申込の画面（S-13）を開く | 分配の行が出ない | 境界 |
| TW-03 | 行の補足 | 3枚中、Bと「母」が決まっている | 申込の画面（S-13）を開く | `3枚・B、母`のように件数と渡し先が出る | 正常 |
| TW-04 | シートの初期値 | 分配済み | 申込者が行を開く | 枚数と同じ行数。既存のメンバー、名前、渡したの印が入る。自分は「自分」と出る | 正常 |
| TW-05 | 読むだけ | 申込者ではないメンバー | 行を開く | 分配は見えるが、保存ボタンや編集できる入力は出ない | 正常 |
| TW-06 | メンバーとゲストの切り替え | 申込者のシート | メンバーを選び、yoinを使っていない人へ変えて名前を入れる | 同じ`seq`でメンバーと名前が同時に有効にならない | 境界 |
| TW-07 | 空に戻す | 分配のある行 | 空に戻す | その`seq`はメンバー、名前、渡したの印が無い状態になる | 正常 |
| TW-08 | 保存の送信 | 申込者のシート | 1枚目にBを入れ、2枚目は渡し先なしで「渡した」にして保存する | 1回のPUTに最新の`updatedAt`と全`seq`の`items`が入る。2枚目は`userId`と`guestName`がnullで`distributed`がtrue。2重送信できない | 正常 |
| TW-09 | 保存できたあと | PUT成功 | 応答が返る | シートが閉じ、申込を読み直す。行の補足が新しい分配になる | 正常 |
| TW-10 | `stale_version` | ほかの人が先に申込を変えた | 保存する | 「申込が変わっていました」と出し、読み直してシートを開き直す。例外の`message`は出ない | 異常 |
| TW-11 | 入力の`invalid_input`と`not_found` | APIが入力値の422を返し、別の回では選んだメンバーがいない404を返す | 保存する | 422では入力を直せる文言を出し、シートは開いたまま。404では「選んだメンバーが見つかりません」と出し、メンバー一覧を読み直す。ローディングは戻る | 異常 |
| TW-12 | 消える分配の確かめ | 分配3件。編集で枚数を減らす、またはコンビニ発券へ変える | 保存する | 消える件数を示す確かめが出る。「やめる」ならPATCHしない。確かめたらPATCHする | 正常 |
| TW-13 | メンバー一覧が読めない | 申込者の編集シートを開くときのメンバー一覧APIが失敗する | 行を開く | 汎用の失敗文言を出し、保存できない。閉じて開き直すと読み直す | 異常 |
| TW-14 | 状態または受取方法の`invalid_input` | APIが`path`に`status`か`pickupMethod`を持つ422を返す | 保存する | 申込を読み直し、行の表示は新しい申込の状態に従う。入力だけの422とは分ける | 異常 |
| TW-18 | 「渡した」の付け外し | 渡し先があり、「渡した」の印が無い行 | 「渡した」の印を2回押す | 1回目で印が付き、2回目で外れる。保存すると同じ渡し先の`distributed`がfalseになる | 境界 |

### 公演の画面（S-07）の印

| # | 観点 | 前提 | 操作 | 期待結果 | 分類 |
| --- | --- | --- | --- | --- | --- |
| TW-15 | 1枚の印 | `myDistributionCount: 1` | 公演の画面（S-07）を開く | 「あなたに1枚」が出る | 正常 |
| TW-16 | 複数枚の印 | `myDistributionCount: 2` | 公演の画面（S-07）を開く | 「あなたに2枚」が出る | 正常 |
| TW-17 | 印が無い | `myDistributionCount: 0`または未指定 | 公演の画面（S-07）を開く | 印が出ず、行の既存の配置が崩れない | 境界 |

### 通知先の画面（S-23）で端末を外す

| # | 観点 | 前提 | 操作 | 期待結果 | 分類 |
| --- | --- | --- | --- | --- | --- |
| PW-01 | 2台以上の確かめ | 通知先が2台 | 1台目で「外す」 | 題名はその端末の名前を使った「iPhoneを外しますか」の形。「外した端末には、リマインドが届かなくなります。」が出る。最後の1台の警告は出ない | 正常 |
| PW-02 | 最後の1台の確かめ | 通知先が1台 | 「外す」 | 「最後の1台です。外すとリマインドが届かなくなります。あとで『この端末を登録する』から登録し直せます。」が出る | 正常 |
| PW-03 | やめる | 確かめが開いている | 「やめる」 | DELETEを呼ばない。行は残る | 正常 |
| PW-04 | 外せたあと | DELETE成功 | 確かめる | 行が消える。0台なら空の状態が出る。確かめているあいだは2重送信できず、ローディングは戻る | 正常 |
| PW-05 | APIが失敗 | fetchが403や通信失敗を返す | 確かめる | 行は残り、汎用の失敗文言が出る。例外の`message`は出ない | 異常 |
| PW-06 | この端末を外す | 現在のendpointと同じ行 | DELETE成功 | API成功のあとにだけ`unsubscribe()`が呼ばれる | 正常 |
| PW-07 | ほかの端末を外す | 現在のendpointと違う行 | DELETE成功 | `unsubscribe()`を呼ばない | 正常 |
| PW-08 | `unsubscribe()`が失敗 | ブラウザの購読が例外を投げる | この端末を外す | 画面はAPIの結果どおり外れたことになる。APIをやり直さない | 障害系 |
| PW-09 | 購読が無いブラウザ | `getSubscription()`がnull | `unsubscribeCurrentPushDevice`を呼ぶ | 例外なく終わり、`unsubscribe()`を呼ばない | 境界 |
| PW-10 | 取り消しの戻り値がfalse | `unsubscribe()`がfalseを返す | `unsubscribeCurrentPushDevice`を呼ぶ | 例外なく終わる。API成功を優先する画面側はこの結果で止まらない | 境界 |

## E2E観点

| # | 観点 | 前提 | 操作 | 期待結果 | 分類 |
| --- | --- | --- | --- | --- | --- |
| TX-01 | 分配の2人E2E | Aはオーナー、Bはメンバー。Aのスマチケが当選し2枚以上ある | Aが1枚目をB、2枚目をゲストにして保存。Bが公演の画面を開く | AのシートにBとゲストが残る。Bの公演の画面に「あなたに1枚」が出る。`captureMobilePrScreen`（内部で`capturePrScreen`を呼ぶ）が`ticket-distribution-sheet`と`concert-my-ticket`を撮る | 正常 |
| TX-02 | 端末を外すE2E | Aはオーナー、Bはメンバー。Bには現在の端末の通知先が1台だけある | Bが通知先の画面（S-23）で端末を外す | 最後の1台の確かめの文言が出て、外した行が消える。0台の空の状態になり、ホームへ戻ると通知を登録する帯が出る。`captureMobilePrScreen`（内部で`capturePrScreen`を呼ぶ）が`push-remove-confirm`と`push-devices-after-remove`を撮る | 正常 |

`capturePrScreen`の担当は、TX-01がTR02、TX-02がTR03。今回の4枚はモバイル幅で確認するため、既存の`captureMobilePrScreen`を使う。

## 特性観点

- 権限: TD-08〜TD-11、TD-23、NP-05〜NP-07。分配の書き込みは申込者だけ、通知先の削除は本人だけ。読み取りは既存のメンバー判定を変えない。
- データ整合性: TM-01〜TM-04、TD-25〜TD-37、TP-01、TP-03、NP-01。分配と申込の更新、分配とメンバーの外部キー、deliveryの連鎖を確かめる。
- 冪等性: TP-02、TP-04、TD-04、TD-14、NP-02〜NP-05。保存とDELETEを繰り返しても余計な行が増えない。
- 障害系: TD-33、NP-09、PW-05、PW-08。送信系の外部I/Oは変更しないため、タイムアウトとリトライの新規観点は対象外。既存senderの回帰だけを見る。
- フロントエンド: TW-08〜TW-14、PW-04〜PW-10でローディング、エラー表示、API失敗時の非確定、ブラウザの購読の失敗を見る。楽観的更新は入れないため、ロールバックの観点は対象外。
- 防御性: 分配はDomain層のEntityではなく、サービス入力とDB制約で守る。防御的コピーの観点は対象外。`seq`、排他、名前の長さの不変条件はTP-01、TP-03、TD-15〜TD-23で見る。
- 個人情報: TD-24。`guestName`を応答エラーやサーバーログに出さない。

## メソッド網羅チェック表

変更するモジュールと、その動きを支える既存モジュールから外に出る関数の対応は次のとおり。既存の関数は回帰の観点を含む。

| クラス / モジュール | メソッド | 対応する試験観点の番号 |
| --- | --- | --- |
| `domain/ticket-application.ts` | `ticketStatuses`（定数）、`isTicketStatus`、`canTransitionTicketStatus`、`displayTicketStatus` | 既存の状態遷移試験に加え、TD-02、TD-10、TD-11 |
| `domain/ticket-application.ts` | `pickupAvailable` | 既存の申込表示の回帰試験。今回は変更しない |
| `ticket-applications.ts` | `countTicketApplicationsByConcert` | 既存の公演削除の回帰試験。今回は変更しない |
| `ticketApplicationService` | `listApplications` | TD-26、TD-27 |
| `ticketApplicationService` | `readApplication` | TD-25 |
| `ticketApplicationService` | `createApplication` | 既存の申込作成の回帰試験。今回は変更しない |
| `ticketApplicationService` | `updateApplication` | TD-28〜TD-35、TP-01 |
| `ticketApplicationService` | `changeStatus` | 既存の状態遷移の回帰試験。今回は変更しない |
| `ticketApplicationService` | `deleteApplication` | TM-02 |
| `ticketApplicationService` | `saveTicketDistributions`（新規） | TD-01〜TD-24、TD-35〜TD-37、TP-01〜TP-04 |
| `pushSubscriptionService` | `listSubscriptions` | 既存の通知先一覧の回帰試験、PW-01〜PW-04 |
| `pushSubscriptionService` | `registerSubscription` | 既存の登録の回帰試験。今回は変更しない |
| `pushSubscriptionService` | `removePushSubscription`（新規） | NP-01〜NP-09 |
| `createRegistrationApi` | `saveTicketDistributions`（新規） | TC-01 |
| `createRegistrationApi` | `removePushSubscription`（新規） | TC-02 |
| `push-client.ts` | `pushPermission`、`registerCurrentPushDevice` | 既存の登録の回帰試験。今回は変更しない |
| `push-client.ts` | `currentPushEndpoint` | PW-06、PW-07 |
| `push-client.ts` | `unsubscribeCurrentPushDevice`（新規） | PW-06、PW-08〜PW-10 |

## 回帰試験範囲

- `tests/contexts/ticket/ticket-applications.test.ts`: 既存の申込作成、更新、状態遷移、削除。
- `tests/contexts/notification/push-subscriptions.test.ts`: 既存の登録と一覧。
- `tests/contexts/notification/sender.test.ts`: 既存の送信、retry、gone、期限切れ。
- `tests/e2e/first-slice/two-user.spec.ts`: 既存の2人の流れ。新しいE2Eとは別ファイルにする。
- ルートの`pnpm test`は`tests/e2e`を除く。E2EはPlaywrightで別に動かす。

## 試験データ

- グループ: 1組の共有グループ。Aはオーナー、Bはメンバーとする。TD-26ではCを足す。
- 公演とチケット受付: 未来の公演1件、スマチケの受付1件。枚数は主に3枚。コンビニ発券の比較用に1件作る。
- 分配: B、ゲスト「母」、空の枚を使う。名前の境界には50字と51字の日本語を使う。
- 通知先: 画面では`https://push.example.invalid/<uuid>`を使える。登録APIを通す結合試験では許可されたpushサービスのホストの形を使い、senderの試験では既存のtest push receiverのendpointに差し替える。実際のpushサービスへは送らない。VAPIDはテスト用に生成する。
- 画面の記録: 個人を特定できる名前や実在のメールアドレスを使わない。

## 完了条件

必須（リリースを止めるもの）:

- TM-01〜TM-04、TD-01〜TD-37、TP-01〜TP-04、NP-01〜NP-09が実装され、対応するタスクで通る。
- TC-01、TC-02、TW-01〜TW-18、PW-01〜PW-10が通る。
- TX-01とTX-02が通り、`capturePrScreen`の成果物がPRに出る。
- 権限、`stale_version`、枚数を超える`seq`、他人の通知先、ログに出さない名前の観点がすべてある。
- 実装計画の試験配置と矛盾しない。

推奨:

- 分配のシートを開いたまま別人が申込を変える操作を、画面試験だけでなくE2Eでも1回流す。
- senderが走る直前に通知先を外す競合を、senderの結合試験で1回流す。

将来フェーズ:

- 実際のpushサービスへの配信確認は、Cloudflareへ接続できる検証環境の運用が決まってから行う。
