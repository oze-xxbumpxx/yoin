# 実装計画: グッズリスト

- 前提となる設計書: [docs/designs/merch.md](../designs/merch.md)
- レベル: L3
- 実装ルート: Devin委譲。承認済みのタスクだけを`delegation.mjs open-task`でIssueに分ける
- 判断理由: 設計書で文脈の境界、10表、API、画像の道、画面の形が決まっている。ADR-0003の文脈の分け方と、ADR-0008のCloudflareの範囲から外れないためである
- 関連: [要件定義書](../requirements/merch.md)、[試験計画](../tests/merch.md)、[論点の記録](../discussions/merch.md)、[API設計](../api.md#グッズmerch)、[データモデル](../data-model.md#グッズスキーマmerch)、ADR-0008

## 前提

- 要件定義書はPR #416、設計書はPR #417のマージで承認済み。
- 画像はAPIを通して上げ下ろしする。ADR-0008の2026-12-19の追記（PR #420）に従う。`AGENTS.md`と`REVIEW.md`に残る署名付きURLの言い回しには合わせない。
- 1つのPRの新しいコードは400行を目安にする。試験、migration、型だけの行は数に入れないが、画面タスクはCSSを含めて膨らませない。
- Issue #414と#415が同時に進んでいる。`registration-screen.tsx`、`home.tsx`、`concert-detail.tsx`、`concert-edit.tsx`などの画面ファイルは、それらのPRで見た目と構造が変わる前提で書く。
- 新しい画面は、`docs/decisions/register.md`にある`studio-design/screen-merch-draft`、`screen-merch-list`、`screen-buy-list`、`screen-requested-merch`の合意だけを根拠にする。
- 既存のcatalog、attendance、ticketと同じく、文脈、API層、画面、E2Eの順に重ねる。

## 実装の進め方

裏側を先に作り、APIで端から確かめてから画面を作る。画像の道は品目の画面と別のタスクに分ける（論点mc-scope）。画面はAPIの形が決まったあとに始める。

1. 表と文脈の基礎（MC01）。
2. 画像の道と、グッズの文脈の読み書き（MC02〜MC12）。
3. APIの入力と配線（MC13、MC14）。
4. Webのクライアントと画面（MC15〜MC22）。
5. 2人のE2Eと検証手順（MC23、MC24）。

各タスクは1PRにする。400行を超えそうなときは、実装に入る前にタスクをさらに分ける。ファイルを分けて中身を移すだけの変更は、表やAPIを足す変更と混ぜない。

## タスクの分け方

| ID | キー | タスク | effort | 依存 | 主に触るファイル |
| --- | --- | --- | --- | --- | --- |
| MC01 | `merch-tables-foundation` | 10表と文脈の基礎 | high | なし | `src/contexts/merch/infrastructure/schema.ts`、`src/contexts/merch/shared.ts`、`src/contexts/catalog/concert-placement.ts`、`src/contexts/catalog/index.ts`、`db/schema.ts`、`db/migrations/`、`tests/contexts/merch/migration.test.ts` |
| MC02 | `image-upload-read` | 画像を上げる口と見る口の文脈 | high | MC01 | `src/contexts/merch/images.ts`、`src/contexts/merch/storage.ts`、`void.config.ts`、`tests/contexts/merch/images.test.ts`、`tests/ci/void-d1-setup.test.ts` |
| MC03 | `image-copy-confirmation` | 画像の確定とコピー | high | MC02 | `src/contexts/merch/image-copy.ts`、`tests/contexts/merch/image-copy.test.ts` |
| MC04 | `image-cleanup-cron` | 画像の片づけとCron | high | MC03 | `src/contexts/merch/image-cleanup.ts`、`crons/first-slice.ts`、`tests/contexts/merch/image-cleanup.test.ts`、`tests/contexts/merch/merch-r2-property.test.ts`、`tests/d1-reconciliation.test.ts`、`tests/contexts/group/registration-cleanup.test.ts` |
| MC05 | `draft-crud` | 品目の下書きCRUD | high | MC03 | `src/contexts/merch/drafts.ts`、`tests/contexts/merch/drafts.test.ts` |
| MC06 | `draft-confirm` | 下書きの確定 | high | MC05 | `src/contexts/merch/draft-confirm.ts`、`tests/contexts/merch/draft-confirm.test.ts`、`tests/contexts/merch/merch-confirm-property.test.ts` |
| MC07 | `item-update-delete` | 品目を直す・消す | high | MC03 | `src/contexts/merch/items.ts`、`tests/contexts/merch/items.test.ts` |
| MC08 | `merch-list-read` | グッズリストと入口の数 | high | MC01 | `src/contexts/merch/list.ts`、`tests/contexts/merch/list.test.ts` |
| MC09 | `merch-requests` | 欲しい数を入れる・消す | high | MC01 | `src/contexts/merch/requests.ts`、`tests/contexts/merch/requests.test.ts` |
| MC10 | `buyers-purchase-status` | 購入担当と印 | high | MC01 | `src/contexts/merch/buyers.ts`、`tests/contexts/merch/buyers.test.ts` |
| MC11 | `purchase-request-calculations` | 買う物と頼んだ物の計算 | high | MC01 | `src/contexts/merch/purchase-lists.ts`、`tests/contexts/merch/purchase-lists.test.ts` |
| MC12 | `catalog-delete-blockers` | 公演を消せない条件と下書きの片づけ | high | MC01 | `src/contexts/merch/concert-counts.ts`、`src/contexts/catalog/concerts.ts`、`src/contexts/catalog/shared.ts`、`tests/contexts/catalog/concerts.test.ts`、`tests/contexts/catalog/api.test.ts`、`tests/contexts/catalog/concert-write.test.ts`、`tests/contexts/catalog/concert-delete-property.test.ts` |
| MC13 | `api-image-draft-wiring` | 画像と下書きのAPI配線 | high | MC04、MC06 | `src/contexts/merch/index.ts`、`routes/api/_group.ts`、`routes/api/_merch-input.ts`、`routes/api/groups/[groupId]/image-uploads.ts`、`routes/api/groups/[groupId]/images/[...key].ts`、`routes/api/groups/[groupId]/merch-drafts/`、`tests/contexts/merch/api-image-draft.test.ts` |
| MC14 | `api-merch-list-wiring` | リストと品目のAPI配線 | high | MC07〜MC13 | `src/contexts/merch/index.ts`、`routes/api/_group.ts`、`routes/api/_merch-input.ts`、`routes/api/groups/[groupId]/merch-items/`、`routes/api/groups/[groupId]/concerts/[concertId]/merch-*.ts`、`tests/contexts/merch/api-list.test.ts`、`tests/contexts/merch/merch-delete-property.test.ts` |
| MC15 | `web-api-client` | WebのAPIクライアント | medium | なし | `apps/web/src/app/registration.ts`、`apps/web/src/app/merch-api.ts`、`apps/web/src/app/merch-utils.ts`、`apps/web/tests/app/merch-api-client.test.ts` |
| MC16 | `image-crop-component` | 写真の切り抜きの部品 | high | なし | `apps/web/src/components/merch/image-cropper.tsx`、`apps/web/tests/components/merch/image-cropper.test.tsx` |
| MC17 | `concert-edit-blocker` | S-09の消せない理由 | medium | MC14、MC15 | `apps/web/src/app/concert-edit.tsx`、`apps/web/src/app/registration.ts`、`apps/web/tests/app/concert-edit.test.tsx`、`apps/web/tests/app/concert-test-utils.tsx`、`apps/web/tests/app/registration.test.ts`、`apps/web/tests/ticket-home.test.tsx`、`tests/e2e/first-slice/merch-edit-blocker.spec.ts` |
| MC18 | `merch-draft-screen` | 品目の下書き（S-14） | high | MC13、MC15、MC16 | `apps/web/src/app/merch-draft.tsx`、`apps/web/tests/app/merch-draft.test.tsx` |
| MC19 | `merch-list-screen` | グッズリスト（S-15） | high | MC14、MC15、MC16 | `apps/web/src/app/merch-list.tsx`、`apps/web/tests/app/merch-list.test.tsx` |
| MC20 | `buy-list-screen` | 買う物（S-16） | medium | MC14、MC15 | `apps/web/src/app/merch-buy-list.tsx`、`apps/web/tests/app/merch-buy-list.test.tsx` |
| MC21 | `requested-list-screen` | 頼んだ物（S-17） | medium | MC14、MC15 | `apps/web/src/app/merch-requested-list.tsx`、`apps/web/tests/app/merch-requested-list.test.tsx` |
| MC22 | `web-routes` | 画面のルートとS-07の入口 | high | MC17〜MC21 | `apps/web/src/app/routes.tsx`、`apps/web/src/app/concert-detail.tsx`、`apps/web/tests/app/routes.test.tsx`、`apps/web/tests/app/concert-detail.test.tsx`、`tests/e2e/first-slice/merch-routes.spec.ts`、`tests/e2e/first-slice/merch-entry.spec.ts` |
| MC23 | `e2e` | 2人のE2E | high | MC14、MC22 | `tests/e2e/first-slice/merch.spec.ts`、`tests/support/first-slice/flows.ts` |
| MC24 | `verify-first-slice` | `verify-first-slice`への追記 | low | MC23 | `.claude/skills/verify-first-slice/SKILL.md`、`.agents/skills/verify-first-slice/SKILL.md` |

MC02〜MC04は画像の道だけを扱い、MC05〜MC12は品目とリストの文脈だけを扱う。これらは依存が無い組だけ並行して渡せる。MC13とMC14は同じ`_group.ts`と`_merch-input.ts`を触るので直列にする。MC17とMC22はIssue #415が触る`concert-edit.tsx`と`concert-detail.tsx`を触るので、#415がマージされたあとの`main`に合わせて始める。MC18〜MC21は別ファイルなので並行して渡せる。MC16〜MC21は共有の`apps/web/src/styles/app.css`を触らず、既存のutility classと部品内のstyleで作る。共有CSSが必要になった場合は並行を止めて別タスクに分ける。

## モジュールの分け方

`src/contexts/merch/`に次の公開関数を置く。返り値の時刻はミリ秒の数にし、APIの層で`+09:00`のISO 8601へ直す。時計が要る関数は`now`を引数かオプションで受ける。contextの返り値は画像の`imageKey`を持ち、`/api/.../images/...`の`imageUrl`への変換と`imageKey`の欄を外へ出さない処理は、日付の変換と同じく`routes/api/_group.ts`側で行う。

| 公開関数 | 役目 |
| --- | --- |
| `createImageUpload` | 種類、大きさ、上限を確かめて一時置き場へ置き、`uploadKey`を返す |
| `readMerchImage` | メンバーとキーの利用先を確かめてR2から読み、画像の本体とヘッダの材料を返す |
| `confirmImageCopy` | `uploads/`または`drafts/`の画像を決まったコピー先へ写す。冪等で、失敗の後始末まで行う |
| `processImageConfirmations` | 15分より前の確定中の記録を片づける |
| `processImageDeletions` | 削除待ちのキーをR2から消し、行を消す |
| `cleanupExpiredUploads` | 期限の来た一時置き場を削除待ちへ移す |
| `createMerchDraft` | 下書きを作る。作成の再送とIDの衝突を区別する |
| `listMerchDrafts` | 自分の下書きを返す |
| `updateMerchDraft` | 作った本人の下書きを直す。画像を替えたら前の画像を削除待ちに入れる |
| `deleteMerchDraft` | 作った本人の下書きを消す。画像は削除待ちに入れる |
| `confirmMerchDraft` | 下書きを品目に確定する。同じ`itemId`の再送は同じ品目を返す |
| `updateMerchItem` | 品名、価格、写真を直す。属する先は変えない |
| `deleteMerchItem` | 品目を消し、欲しい数と担当と印をCASCADEで消す |
| `getMerchItemDeletionImpact` | 品目を消したときに消える欲しい数と担当を公演ごとに返す |
| `getMerchSummary` | S-07の入口に出す品目の数と自分が買う物の数を返す |
| `listMerchList` | その公演に載せられる品目、欲しい数、担当、印、下書きの数を返す |
| `putMerchRequest` | 自分の欲しい数を入れるか直す |
| `deleteMerchRequest` | 自分の欲しい数を消す |
| `putMerchBuyer` | 購入担当を決めるか替える。担当が変わったら印を消す |
| `deleteMerchBuyer` | 購入担当を外し、印も消す |
| `putMerchPurchaseStatus` | 担当本人が印を付けるか外す |
| `listMyPurchases` | 自分が買う物と2つの合計を返す |
| `listMyRequests` | 自分が頼んだ物と合計を返す |
| `countMerchByConcert` | `blockers.merchItems`と`blockers.merchLists`に使う数を返す |
| `concertMerchDeletionStatements` | 空のグッズリストを消す文、その公演あての下書きを消す文、下書きの画像キーを`object_deletions`へ入れる文を返す |

catalogは`countMerchByConcert`と`concertMerchDeletionStatements`を注入で受け、merchの表やSQLを直接読まない。これはticketとattendanceの件数と同じ形にする。merchは公演のグループとツアーをcatalogの公開関数から受け取り、SQLでcatalogの表を読まない。

`storage.ts`では、Voidの`storage`に直接依存する薄い口と、文脈の試験で使う差し替え口を分ける。文脈の関数は`put`、`get`、`delete`、`list`だけを持つ小さいinterfaceを受ける。こうすると、R2に繋がない単体試験で、コピーと削除の失敗を再現できる。

## 変更対象ファイル

- `db/schema.ts`: merchの表をexportする。
- `db/migrations/`: MC01で生成したmigrationを足す。
- `void.config.ts`: R2バケット`STORAGE`を足す。公開設定にはしない。
- `src/contexts/catalog/concerts.ts`、`src/contexts/catalog/shared.ts`、`src/contexts/catalog/index.ts`: `blockers.merchItems`、`blockers.merchLists`、公演を消す`batch()`の守りを足す。MC01では`index.ts`に公演とツアーを読む公開関数を足す。
- `routes/api/_group.ts`: merchの操作、問題応答、`env.STORAGE`の受け渡しを足す。
- `crons/first-slice.ts`: 画像の片づけの段を足す。リマインドの段は変えない。既存のCron試験には、空で動くstorageの差し替えを渡す。
- `apps/web/src/app/registration.ts`: merchのAPI呼び出しと`ConcertBlockers`の正規化を足す。
- `apps/web/src/app/concert-detail.tsx`: S-07にグッズの入口を足す。Issue #415の変更に追従し、入口以外を戻さない。
- `apps/web/src/app/concert-edit.tsx`: S-09にグッズの消せない理由を足す。Issue #415の変更に追従する。
- `apps/web/src/app/routes.tsx`: S-14〜S-17のルートを足す。
- `tests/support/first-slice/flows.ts`: E2Eで使う補助だけを足す。Issue #414と#415が同じファイルを変える可能性があるので、マージ後の形に追従する。
- `.claude/skills/verify-first-slice/SKILL.md`、`.agents/skills/verify-first-slice/SKILL.md`: AC-07〜AC-09の手順を足す。

## 新規作成ファイル

| ファイル | 役割 |
| --- | --- |
| `src/contexts/merch/infrastructure/schema.ts` | 10表のDrizzle定義（MC01） |
| `src/contexts/merch/shared.ts` | 共有の型、キー、境界の数（MC01） |
| `db/migrations/<生成名>.sql` | 10表を作るmigration（MC01） |
| `src/contexts/merch/storage.ts` | VoidのR2と差し替え可能なstorage interface（MC02） |
| `src/contexts/merch/images.ts` | 画像を上げる・見る（MC02） |
| `src/contexts/merch/image-copy.ts` | 確定中の記録とコピー（MC03） |
| `src/contexts/merch/image-cleanup.ts` | 削除待ち・確定中・期限切れの片づけ（MC04） |
| `src/contexts/merch/drafts.ts` | 下書きCRUD（MC05） |
| `src/contexts/merch/draft-confirm.ts` | 下書きの確定（MC06） |
| `src/contexts/merch/items.ts` | 品目を直す・消す・影響を読む（MC07） |
| `src/contexts/merch/list.ts` | グッズリストと入口の数（MC08） |
| `src/contexts/merch/requests.ts` | 欲しい数（MC09） |
| `src/contexts/merch/buyers.ts` | 購入担当と印（MC10） |
| `src/contexts/merch/purchase-lists.ts` | 買う物と頼んだ物の計算（MC11） |
| `src/contexts/merch/concert-counts.ts` | 公演ごとの数、空のリストと公演あての下書きを消す文（MC12） |
| `src/contexts/catalog/concert-placement.ts` | merchが読む公演とツアーの所属（MC01） |
| `src/contexts/merch/index.ts` | merchの公開関数の出口（MC01で作り、MC13とMC14が直列に出口を足す） |
| `routes/api/_merch-input.ts` | merchのZod schema（MC13、MC14） |
| `routes/api/groups/[groupId]/image-uploads.ts` | 画像を上げる口（MC13） |
| `routes/api/groups/[groupId]/images/[...key].ts` | 画像を見る口（MC13） |
| `routes/api/groups/[groupId]/merch-drafts.ts` | 下書き一覧と作成（MC13） |
| `routes/api/groups/[groupId]/merch-drafts/[draftId].ts` | 下書きの更新と削除（MC13） |
| `routes/api/groups/[groupId]/merch-drafts/[draftId]/confirm.ts` | 下書きの確定（MC13） |
| `routes/api/groups/[groupId]/merch-items/[itemId].ts` | 品目の更新と削除（MC14） |
| `routes/api/groups/[groupId]/merch-items/[itemId]/deletion-impact.ts` | 品目を消したときの影響（MC14） |
| `routes/api/groups/[groupId]/concerts/[concertId]/merch-summary.ts` | S-07の入口の数（MC14） |
| `routes/api/groups/[groupId]/concerts/[concertId]/merch-list.ts` | グッズリスト（MC14） |
| `routes/api/groups/[groupId]/concerts/[concertId]/merch-list/requests/[itemId].ts` | 欲しい数のPUTとDELETE（MC14） |
| `routes/api/groups/[groupId]/concerts/[concertId]/merch-list/buyers/[itemId].ts` | 購入担当のPUTとDELETE（MC14） |
| `routes/api/groups/[groupId]/concerts/[concertId]/merch-list/buyers/[itemId]/purchase-status.ts` | 印のPUT（MC14） |
| `routes/api/groups/[groupId]/concerts/[concertId]/merch-list/my-purchases.ts` | 自分が買う物（MC14） |
| `routes/api/groups/[groupId]/concerts/[concertId]/merch-list/my-requests.ts` | 自分が頼んだ物（MC14） |
| `apps/web/src/app/merch-api.ts` | merchのDTO、APIのパス、TanStack Queryのキー（MC15） |
| `apps/web/src/app/merch-utils.ts` | 金額、数、写真が無いときの絵など画面共通の小さい関数（MC15） |
| `apps/web/src/components/merch/image-cropper.tsx` | 写真の切り抜き部品（MC16） |
| `apps/web/src/app/merch-draft.tsx` | 品目の下書き（S-14）（MC18） |
| `apps/web/src/app/merch-list.tsx` | グッズリスト（S-15）（MC19） |
| `apps/web/src/app/merch-buy-list.tsx` | 買う物（S-16）（MC20） |
| `apps/web/src/app/merch-requested-list.tsx` | 頼んだ物（S-17）（MC21） |
| `tests/contexts/merch/write-test-utils.ts` | merchの試験データの補助（MC01） |
| `tests/contexts/merch/migration.test.ts` | migration試験（MC01） |
| `tests/contexts/merch/images.test.ts` | 画像を上げる・見る試験（MC02） |
| `tests/contexts/merch/image-copy.test.ts` | 画像の確定とコピーの試験（MC03） |
| `tests/contexts/merch/image-cleanup.test.ts` | 画像の片づけの試験（MC04） |
| `tests/contexts/merch/drafts.test.ts` | 下書きCRUDの試験（MC05） |
| `tests/contexts/merch/draft-confirm.test.ts` | 下書き確定の試験（MC06） |
| `tests/contexts/merch/items.test.ts` | 品目の試験（MC07） |
| `tests/contexts/merch/list.test.ts` | グッズリストの試験（MC08） |
| `tests/contexts/merch/requests.test.ts` | 欲しい数の試験（MC09） |
| `tests/contexts/merch/buyers.test.ts` | 担当と印の試験（MC10） |
| `tests/contexts/merch/purchase-lists.test.ts` | 合計の試験（MC11） |
| `tests/contexts/merch/api-image-draft.test.ts` | 画像と下書きのAPI試験（MC13） |
| `tests/contexts/merch/api-list.test.ts` | リストと品目のAPI試験（MC14） |
| `tests/contexts/merch/merch-r2-property.test.ts` | R2の上限と片づけのfast-check（MC04） |
| `tests/contexts/merch/merch-confirm-property.test.ts` | 確定のfast-check（MC06） |
| `tests/contexts/merch/merch-delete-property.test.ts` | 削除と書き込みが重なるfast-check（MC14） |
| `apps/web/tests/app/merch-api-client.test.ts` | APIクライアントの試験（MC15） |
| `apps/web/tests/components/merch/image-cropper.test.tsx` | 切り抜き部品の試験（MC16） |
| `apps/web/tests/app/merch-draft.test.tsx` | S-14の試験（MC18） |
| `apps/web/tests/app/merch-list.test.tsx` | S-15の試験（MC19） |
| `apps/web/tests/app/merch-buy-list.test.tsx` | S-16の試験（MC20） |
| `apps/web/tests/app/merch-requested-list.test.tsx` | S-17の試験（MC21） |
| `tests/e2e/first-slice/merch-edit-blocker.spec.ts` | S-09の理由の撮影（MC17） |
| `tests/e2e/first-slice/merch-entry.spec.ts` | S-07の入口の撮影（MC22） |
| `tests/e2e/first-slice/merch-routes.spec.ts` | S-14〜S-17のルートと撮影（MC22） |
| `tests/e2e/first-slice/merch.spec.ts` | グッズのE2Eと画面の記録（MC23） |

テストのファイル名は、ルートの`vitest.config.ts`のincludeに合う。`tests/e2e/`だけVitestの対象外なのでPlaywrightで実行する。

## APIの形

API設計の全体の決まりを当てる。JSONはcamelCaseで、別のグループのIDは404 `not_found`にする。APIの層はZodで受け、書き込みは`batch()`の先頭の確かめの文でも確かめる。

### 画像

| 口 | 入力 | 応答 |
| --- | --- | --- |
| `POST /groups/{g}/image-uploads` | 本文は画像そのもの。`Content-Type`は`image/jpeg`、`image/png`、`image/webp`、`image/heic`。`Content-Length`があればその値と実際のバイト数は2MB以下 | 201 `{ uploadKey }` |
| `GET /groups/{g}/images/{key}` | パスのキー。キーには`/`が入るのでcatch-allのルートで受ける | 画像の本体。`Content-Type`、`X-Content-Type-Options: nosniff`、`Content-Disposition: attachment`、`Cache-Control: private, max-age=300` |

`uploadKey`は`uploads/<groupId>/<userId>/<uuid>`の形だけを受ける。パスの`groupId`と操作した人に合わないキーは404にする。品目と下書きの応答の`imageUrl`は`/api/groups/{groupId}/images/{key}`にし、キーの各段をURLエンコードする。画像を見る口は、キーが`groups/<groupId>/`の下で、今の品目か本人の下書きが使うキーだけを通す。R2に無いキー、使われていないキー、class Bの停止中も404にする。

### 下書きと品目

| 口 | 入力 | 応答 |
| --- | --- | --- |
| `GET /groups/{g}/merch-drafts` | なし | `[{ id, name, price, owner, imageUrl, createdAt }]` |
| `POST /groups/{g}/merch-drafts` | `{ id, name, price, owner, uploadKey }` | 201または200。本文は下書き |
| `PATCH /groups/{g}/merch-drafts/{draftId}` | 直す欄だけ。`price`と`uploadKey`の`null`は消す意味 | 下書き |
| `DELETE /groups/{g}/merch-drafts/{draftId}` | 空 | 204 |
| `POST /groups/{g}/merch-drafts/{draftId}/confirm` | `{ itemId }`。画面が作ったUUIDv7 | 201または200 `{ item }` |
| `PATCH /groups/{g}/merch-items/{itemId}` | 直す欄だけ。`name`、`price`、`uploadKey`。`price`と`uploadKey`の`null`は消す意味 | 品目 |
| `GET /groups/{g}/merch-items/{itemId}/deletion-impact` | なし | `{ impacts: [{ concertId, requests, buyer }] }` |
| `DELETE /groups/{g}/merch-items/{itemId}` | 空 | 204 |

`owner`は`{ kind: "tour" | "concert", id }`とする。`price`はnullか0〜999,999の整数、品名は1〜200字。作成では`id`、`name`、`price`、`owner`のキーを必須にし、`uploadKey`だけを任意にする。`POST /merch-drafts`の入力には画面が作ったUUIDv7の`id`を入れる。設計書の例には`id`が無いが、API設計の全体の決まりと、作成の再送を同じ下書きにするために要る。食い違いは「未決事項」に残す。

下書きの確定ではグッズリストの行を作らない。`merch_lists`の行は、欲しい数か購入担当を書く最初の要求で作る。品目とグッズリストのあいだに直接の外部キーは無く、欲しい数と担当の行が両方を指す形なので、確定に`concertId`は要らない。

### グッズリスト

| 口 | 入力 | 応答 |
| --- | --- | --- |
| `GET /groups/{g}/concerts/{concertId}/merch-summary` | なし | `{ itemCount, myPurchaseCount }` |
| `GET /groups/{g}/concerts/{concertId}/merch-list` | なし | `{ tourItems, concertItems, imagesPaused, myDraftCount }` |
| `PUT …/merch-list/requests/{itemId}` | `{ quantity }` | `{ itemId, quantity }` |
| `DELETE …/merch-list/requests/{itemId}` | 空 | 204 |
| `PUT …/merch-list/buyers/{itemId}` | `{ userId }` | `{ itemId, buyer, purchaseStatus }` |
| `DELETE …/merch-list/buyers/{itemId}` | 空 | 204 |
| `PUT …/merch-list/buyers/{itemId}/purchase-status` | `{ purchaseStatus }`。`bought`、`sold_out`、null | `{ itemId, purchaseStatus }` |
| `GET …/merch-list/my-purchases` | なし | `{ items, total, totalExcludingSoldOut, unpricedCount }` |
| `GET …/merch-list/my-requests` | なし | `{ items, total, unpricedCount }` |

単体の`item`には`id`、`name`、`price`、`imageUrl`、`owner`、`position`を入れる。`merch-list`の品目には、これに`totalQuantity`、`myQuantity`、`requests`、`buyer`、`purchaseStatus`を足した形を入れる。`requests`は`{ userId, displayName, quantity }`の配列。`buyer`は`{ userId, displayName }`かnull。`owner`の`id`は、ツアーグッズならtourのID、公演限定グッズならconcertのID。

買う物の`items`には`id`、`name`、`price`、`imageUrl`、`owner`、`position`、`totalQuantity`、`requests`、`purchaseStatus`、`amount`を入れる。頼んだ物の`items`には`id`、`name`、`price`、`imageUrl`、`owner`、`position`、`quantity`、`buyer`、`purchaseStatus`、`amount`を入れる。`amount`は`price`がnullならnull、あればその行の数を掛けた円の整数にする。

### エラー

`GroupError`のコードと`problem`の表に、`limit_reached`（409）、`retry_later`（409）、`unavailable`（503）を足す。R2の例外の`message`は応答にもログにも出さない。画像の口ではR2の読み書きに失敗したときだけ503 `unavailable`にし、メンバーでないことと使われていないキーは404 `not_found`にする。

## 画面のURL

既存のルートの書き方に合わせる。`itemId`や`draftId`はクエリではなくパスに置く。

| 画面 | URL |
| --- | --- |
| 品目の下書き（S-14） | `/groups/:groupId/concerts/:concertId/merch-drafts/new`と`/groups/:groupId/concerts/:concertId/merch-drafts/:draftId` |
| グッズリスト（S-15） | `/groups/:groupId/concerts/:concertId/merch` |
| 買う物（S-16） | `/groups/:groupId/concerts/:concertId/merch/buy` |
| 頼んだ物（S-17） | `/groups/:groupId/concerts/:concertId/merch/requested` |

4画面はどれも、読み込み中、無いグループ・公演・下書き、APIの失敗で真っ白な画面にしない。APIの問題応答の`code`だけを見て文言を出し、例外の`message`は出さない。画像はAPIが返した`imageUrl`をそのまま`src`に使い、再描画のたびにクエリを足したりURLを作り直したりしない。

## 実装ステップ

<!-- delegation-task:merch-tables-foundation -->

### MC01: 10表と文脈の基礎

- 目的: `merch`の10表をD1に作り、以降の文脈が同じ型と日時の決まりを使えるようにする。
- 変更内容:
  - `db/migrations/`に10表のmigrationを1本足す。表の名前は`merch_items`、`merch_lists`、`merch_buyers`、`merch_requests`、`merch_drafts`、`merch_object_deletions`、`merch_image_confirmations`、`merch_upload_grants`、`merch_r2_usage`、`merch_prefix_sweeps`とする。
  - 設計書「DB設計」の主キー、一意、CHECK、外部キー、索引をそのまま写す。`merch_items.tour_id`と`concert_id`、`merch_lists.concert_id`はRESTRICTにする。`merch_buyers`と`merch_requests`の`merch_list_id`、`merch_item_id`はCASCADEにする。データモデルの「文脈をまたぐID」の決まりに合わせ、`merch_lists.group_id`と`merch_drafts.group_id`も`groups_groups.id`へのRESTRICTにする。
  - `src/contexts/merch/infrastructure/schema.ts`に10表のDrizzle定義と行の型を置き、`src/contexts/merch/index.ts`から`db/schema.ts`へexportする。`src/contexts/merch/shared.ts`に共通のキーと境界（2MBは2×1024×1024バイト、品目200、4,000枚、80万回、800万回）を置く。`r2_usage.month`はR2の無料枠に合わせてUTCの`YYYY-MM`で作る。枚数を数えるSQLは、画像のキーを持つ`merch_items`と`merch_drafts`（`json_extract(payload, '$.imageKey')`がnullでない行）、`upload_grants`、`image_confirmations`、`object_deletions`の和にする。
  - migrationは`void db generate`で作る。実行するときは`docs/agents/command-scope.md`のとおり、クローン内の`TMPDIR`、`CF_SEND_TELEMETRY=false`、`WRANGLER_SEND_METRICS=false`、`CLOUDFLARE_CF_FETCH_ENABLED=false`を付ける。生成したSQLを読んで外部キーとON DELETEの向きを確かめ、手でSQLを足さない。
  - `src/contexts/catalog/concert-placement.ts`に`readConcertGroupAndTour(db, groupId, concertId)`と`readTourGroup(db, groupId, tourId)`を作り、`src/contexts/catalog/index.ts`から出す。1つ目は`{ groupId, tourId }`かnull、2つ目は`{ groupId }`かnullを返す。merchはこの2つで、公演のグループとツアー、ツアーが同じグループにあることを読む。
  - `tests/contexts/merch/write-test-utils.ts`に、人、グループ、公演、merchの10表へ行を入れる試験用の関数を作る。`shared.ts`とこの試験用のファイルは後続タスクで変えず、足りない小さな関数は各ファイルへ閉じて置く。
  - `src/contexts/merch/index.ts`は、このタスクでは型と共通関数だけを出す。後続の文脈タスクはこのファイルを変えず、MC13とMC14がAPIで使う公開関数を直列に足す。
- 完了条件:
  - migrationを適用したD1で、10表と索引ができる。
  - `readConcertGroupAndTour`と`readTourGroup`が、同じグループの行だけを返す。
  - `tour_id`と`concert_id`の両方が入った品目、片方も無い品目、1未満の欲しい数、2個目の同じグッズリストが入らない。
  - 親のある行を消すとRESTRICTで断られる。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: なし
- テスト: `docs/tests/merch.md`のMM-01〜MM-08
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:image-upload-read -->

### MC02: 画像を上げる口と見る口の文脈

- 目的: R2への画像の出入りを、メンバー確認と上限の数え方つきで行えるようにする。
- 変更内容:
  - `void.config.ts`の`cloudflare.r2_buckets`に`{ binding: "STORAGE", bucket_name: "yoin-storage" }`を足し、`tests/ci/void-d1-setup.test.ts`にこの1件の期待を足す。`binding`だけだとVoidの生成上のバケット名は`default`になるので、このアプリ用の`yoin-storage`をここで決める。バケットは公開にしない。ライフサイクルの設定は付けない。
  - `src/contexts/merch/storage.ts`に小さいstorage interfaceを作る。本番ではroutesとCronが`env.STORAGE`の`R2Bucket`をそのまま渡し、merchの文脈は`void/storage`のグローバルな`storage`に直接依存しない。`merch_r2_usage`の加算は、月の行を`INSERT … ON CONFLICT … DO UPDATE`で`class_a = class_a + 1`または`class_b = class_b + 1`にする1つの文で行い、アプリケーションで読んでから足さない。
  - `src/contexts/merch/images.ts`に`createImageUpload`と`readMerchImage`を作る。
  - `createImageUpload`は`Content-Type`、`Content-Length`、本文のStreamを受ける。2MB+1バイトまでを上限に順に読み、超えた時点で422にする。無制限の`arrayBuffer()`で大きな本文を先に全部読まない。先頭のバイトでJPEG、PNG、WebP、HEICを確かめる。HEICはオフセット4の`ftyp`とオフセット8のbrandで見る。`Content-Type`と先頭バイトが食い違う画像は断り、R2へputするときは確かめた種類を`contentType`として付ける。`Content-Length`が無い要求は許し、あるときはその値と実際のバイト数の両方が2MB以下のときだけR2に置く。
  - 一時置き場のキー末尾は、既存の`newUuid7`で作る。`upload_grants`に期限1日後の行を書く`batch()`の先頭で、所属、4,000枚、class A 80万回、class B 800万回を確かめる。`upload_grants`の行とclass Aの加算を同じ`batch()`に入れてからR2へputする。
  - putが失敗しても、オブジェクトだけはできている場合に備えて`upload_grants`の行は残す。
  - `readMerchImage`は、品目か本人の下書きが使うキーだけを読む。URLデコードしたキーを`/`で分け、空、`.`、`..`の段を断り、`groups/<groupId>/`の下にあることを正確に比べる。読む前にD1で利用先を確かめ、R2を呼ぶ前にclass Bを1つ足す。class Bが停止中ならR2を読まず404相当の結果を返す。応答ヘッダの材料として、種類、サイズ、etagを返す。
  - 画像の本体は文字列にせず、Streamか`ArrayBuffer`のまま次の層へ渡す。
- 完了条件:
  - JPEG、PNG、WebP、HEICの先頭バイトを持つ画像だけが通り、SVGとHTMLは断られる。
  - 2MBちょうどは通り、2MB+1バイトはR2に置かれない。
  - 上限に達したときは新しい画像を置けないが、R2の失敗で例外の`message`が外に出ない。
  - 品目の画像、本人の下書きの画像だけが読め、別の人の下書きと使われていないキーは読めない。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC01
- テスト: MI-01〜MI-10、MB-05、ME-06
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:image-copy-confirmation -->

### MC03: 画像の確定とコピー

- 目的: 一時置き場から品目と下書きの置き場へのコピーを、APIが途中で止まっても破られない形にする。
- 変更内容:
  - `src/contexts/merch/image-copy.ts`に`confirmImageCopy`を作る。
  - コピー先は`groups/<groupId>/drafts/<userId>/<joinedAt>/<draftId>/<uploadId>`と`groups/<groupId>/items/<itemId>/<uploadId>`の形にする。`joinedAt`はそのときの`members.joined_at`のUTCミリ秒、`uploadId`は一時置き場のキーの末尾のUUIDにする。同じ画像のやり直しは同じキーになり、別の画像へ替えたときは前のキーを上書きしない。
  - 手順はデータモデルR21のとおりにする。コピー元は、下書きや品目の作成・更新では`uploads/`のキー、下書きの確定では`drafts/`のキーとする。どちらも呼び出し側が権利と置き場を確かめたキーだけを受ける。
  - `image_confirmations`を書く`batch()`で、コピー先が`object_deletions`に無いこと、枚数の上限、class Aとclass Bの上限を確かめる。コピー元が`uploads/`のキーのときは、同じ`batch()`の確かめの文で、`upload_grants`の行があり、期限が来ていないこと、キーのグループと人が操作先と操作した人に合うこと、コピー元が`object_deletions`に無いことも見る。合わなければ404 `not_found`にする。
  - 確定中の行が同じキーで既にあれば、同じ操作のやり直しとしてその行を使い、重複して作らない。この行はコピー先のオブジェクト数として既に数えられているので、やり直しでは新しい1件分を要求しない。`image_confirmations`を書く同じ`batch()`で、class Bとclass Aを1つずつ足してからR2のgetとputを行う。putにはgetした`contentType`を付ける。上限に達していれば409 `limit_reached`にする。
  - 最後の`batch()`の先頭の確かめの文では、確定中の記録がまだあること、今の所属の`joined_at`が記録の`joined_at`と同じこと、グループと所属が`active`であること、コピー先が`object_deletions`に無いことを見る。枚数と操作回数は手順1でこのコピー分を確保済みなので、ここでは数え直さない。その`batch()`で、呼び出し側が用意した表の更新と`image_confirmations`の削除を一緒に行う。呼び出し側は同じ`batch()`に、画像を使う下書きや品目がコピー開始時に読んだ状態のまま残る確かめも入れる。
  - 最後の`batch()`が失敗したときの後始末もR21のとおりにする。無条件にR2を消さず、確定中の記録が自分の書いたもの（`started_at`が同じ）のままか無いこと、ほかの確定中の記録が無いこと、品目と下書きがそのキーを使っていないことを確かめてから`object_deletions`に入れる。挿入が通ったら、R2のdeleteを呼ぶ前にclass Aへ1つ足してR2から消し、消せたら行を消す。R2から消せなければ行を残してCronに任せる。
  - `confirmImageCopy`は、品目用と下書き用でコピー先と表の更新文だけを差し替えられる形にする。
  - コピー先が`object_deletions`にあるときの確定し直しは409 `retry_later`にする。コピー元が`object_deletions`にあるときは404 `not_found`にする。
- 完了条件:
  - 同じ画像の確定を2回流しても、同じコピー先と同じ結果になる。
  - 確定中に止めた状態を作っても、次の片づけでコピーが使われるか消えるかのどちらかになる。
  - 削除待ちのキーでは確定できない。
  - R2のgetまたはputを失敗させる試験で、D1とR2の状態が矛盾しない。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC02
- テスト: MI-11〜MI-18、MI-25、MI-26、MF-02
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:image-cleanup-cron -->

### MC04: 画像の片づけとCron

- 目的: 削除待ち、確定中に止まった画像、期限の来た一時置き場を1分ごとのCronで消す。
- 変更内容:
  - `src/contexts/merch/image-cleanup.ts`に`processImageDeletions`、`processImageConfirmations`、`cleanupExpiredUploads`を作る。
  - 1回の件数は、削除10件、確定中5件、期限切れ10件を初期値にする。残りは次の分に回す。
  - `processImageDeletions`はR2から消せたキーだけD1の行を消す。失敗したキーは`attempts`を足す。R2のdeleteを呼ぶ前にclass Aを数える。
  - `processImageConfirmations`は、`started_at`が15分より前の記録を対象にする。`batch()`の確かめでは、今処理している記録以外に同じキーの確定中が無く、品目と下書きもそのキーを使っていないことを見る。確かめが通った記録は、同じ`batch()`で消し、キーを`INSERT … ON CONFLICT(object_key) DO NOTHING`で`object_deletions`へ書く。この`batch()`が通ったキーだけR2から消し、そのdeleteも呼ぶ前にclass Aに数える。R2から消せたキーは`object_deletions`の行も消し、失敗したキーは行を残して`attempts`を足す。
  - `cleanupExpiredUploads`は、期限の来た`upload_grants`を消し、キーを`INSERT … ON CONFLICT(object_key) DO NOTHING`で`object_deletions`へ移す。実際のR2の削除は`processImageDeletions`に任せる。
  - `crons/first-slice.ts`の`if (open)`の中に`merch_image_cleanup_failed`の段を足し、envの`STORAGE`を渡す。ロールバックの片づけが残る間はR2を消さない。既存の`step`の形に合わせ、段の名前だけをログに出す。`tests/d1-reconciliation.test.ts`と`tests/contexts/group/registration-cleanup.test.ts`には、オブジェクトの無いstorageの差し替えを足す。
- 完了条件:
  - 削除に失敗するstorageでも行が残り、次回にやり直せる。
  - 同じ片づけを2回流しても、D1に重複した行が増えない。
  - 15分以内の確定中は消えず、15分より前のものだけ消える。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC03
- テスト: MI-19〜MI-24、MF-03、MF-07
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:draft-crud -->

### MC05: 品目の下書きCRUD

- 目的: 品目の下書きを、作った本人だけが見て直して消せるようにする。
- 変更内容:
  - `src/contexts/merch/drafts.ts`に`createMerchDraft`、`listMerchDrafts`、`updateMerchDraft`、`deleteMerchDraft`を作る。
  - `payload`は`{ name, price, owner: { kind, id }, imageKey }`のJSON文字列にする。`source`は`manual`にする。更新では品名、価格、属する先、画像を直せる。確定した品目と違い、下書きの属する先は確定前なら変えられる。
  - 作成は画面が作ったUUIDv7の`id`を使う。`INSERT … ON CONFLICT(id) DO NOTHING`で再送に耐え、同じ中身なら200、違う中身か別グループの行なら409 `id_conflict`にする。画像をコピーする前に同じ`id`を読み、既にあれば中身を比べて200か409を返し、コピーしない。写真なしの作成でも、挿入と「残った行が今回の中身か」の確かめを同じ`batch()`に入れ、同時の違う中身を後から409へ読み替えられるようにする。中身を比べるときは、入力の`uploadKey`から決まる最終的な下書き画像のキーに正規化して比べる。保存済みのpayloadに一時置き場のキーが無くても、同じ再送を同じ下書きと分かるようにする。
  - 画像つきの作成と画像の差し替えではMC03の`confirmImageCopy`を呼ぶ。`uploadKey`は形式だけでなく、`upload_grants`と期限をMC03の確かめの文で見る。更新では、`uploadKey`から決まるコピー先が今の`imageKey`と同じなら、同じ画像の再送として、`upload_grants`の確認とコピーを省き、今のキーを`object_deletions`に入れない。`confirmImageCopy`の最後の`batch()`に、下書きの挿入か更新、確定中の記録の削除、替える前の画像の`object_deletions`への追加を一緒に入れる。更新では、対象の下書きが残り、`payload`がコピー開始時に読んだ値のままである確かめも入れる。作成では`INSERT … ON CONFLICT(id) DO NOTHING`のあと、同じ`batch()`の中で残った行が今回の正規化した中身と同じかを確かめる。違う中身なら`batch()`を失敗させ、画像の後始末に回す。下書きを消すときは、下書きの削除と前の画像の`object_deletions`への追加を同じ`batch()`に入れ、R2の削除はCronに任せる。
  - 属する先が同じグループの公演かツアーかは、MC01の`readConcertGroupAndTour`と`readTourGroup`で確かめる。見つからないIDは404 `not_found`にする。
  - 下書きを見る、直す、消すのは`created_by`が操作した人のものだけにする。ほかの人の下書きは404 `not_found`にする。
- 完了条件:
  - 写真なしで保存できる。
  - 作った本人だけが一覧、更新、削除できる。
  - 同じIDと同じ中身の作成を2回送っても1件だけになる。
  - 画像を替えたあと、前の画像のキーが`object_deletions`に入る。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC03
- テスト: MP-01〜MP-05、ME-01、ME-02、ME-13、MB-01、MB-02、MF-08
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:draft-confirm -->

### MC06: 下書きの確定

- 目的: 下書きを品目に確定し、その公演やツアーのグッズリストに載せられるようにする。
- 変更内容:
  - `src/contexts/merch/draft-confirm.ts`に`confirmMerchDraft`を作る。
  - `owner.kind = "concert"`の品目はその公演に属する。`owner.kind = "tour"`の品目はツアーに属する。属する公演かツアーが同じグループにあることを、MC01の`readConcertGroupAndTour`と`readTourGroup`で確かめる。
  - 入力の`itemId`は画面が作ったUUIDv7とする。下書きが残っているときは、先に作った本人かを確かめ、他人の下書きは404にする。下書きが無く、`itemId`の品目が同じグループにあり、`source_draft_id`がパスの下書きIDなら確定済みとして200で返す。別の下書きIDなら409 `id_conflict`、nullなら404にする。下書きが本人のもので残っているのに`itemId`の品目が既にあるとき、または`itemId`が別グループの品目にぶつかるときは409 `id_conflict`にし、下書きは残す。
  - 品目が無ければ、1つの`batch()`で、確かめの文、品目の挿入、下書きの削除を行う。品目には、確定した下書きのIDを`source_draft_id`に書く。確かめの文では、読んだ下書きの`payload`が確定の最後まで変わっていないことも見る。変わっていれば品目は作らず404 `not_found`にし、利用者に最新の下書きを開き直させる。グッズリストの行はここでは作らない。属する先の品目が200件以上なら`invalid_input`にし、`errors`を`[{ path: "owner", code: "too_big" }]`にする。
  - 品目の`position`は、挿入するSQLの中で同じ属する先の今の最大値+1を計算する。先にアプリケーションで読んだ値を使わず、2件の確定が重なっても同じ`position`にしない。
  - 下書きに画像があれば、MC03の`confirmImageCopy`で`drafts/`の画像を`items/`へコピーし、品目には`items/`のキーを書く。`items/`のキーの末尾には、下書き画像のキーの末尾に残っている`uploadId`を使い、前の画像を上書きしない。`confirmImageCopy`の最後の`batch()`に、品目の挿入、下書きの削除、下書き画像の`object_deletions`への追加、確定中の記録の削除を一緒に入れる。下書きが残り、`payload`がコピー開始時に読んだ値のままである確かめも入れる。
  - 確定済みの下書きが無く、`itemId`の品目もどのグループにも見つからないときは404にする。確定の`batch()`が下書きの確かめで失敗したときも読み直す。同じ`itemId`の品目が同じグループにあり下書きが消えていれば、`source_draft_id`がパスの下書きIDなら200、別の下書きIDなら409 `id_conflict`、nullなら404にする。品目があり下書きが残っているか、品目が別グループにあれば409 `id_conflict`、どちらも無ければ404にする。
- 完了条件:
  - ツアーグッズと公演限定グッズの両方を確定できる。
  - 属する先の品目199件では確定でき、200件では`invalid_input`になる。
  - 同じ`itemId`で確定を2回送っても品目は1件で、同じ応答が返る。
  - 確定した品目の画像は`items/`の下を指し、下書きの画像は削除待ちに入る。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC05
- テスト: MP-06、MB-04、ME-11、ME-12、MF-02、MF-05
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:item-update-delete -->

### MC07: 品目を直す・消す

- 目的: 確定した品目をメンバーが直せ、消す前に影響を示せるようにする。
- 変更内容:
  - `src/contexts/merch/items.ts`に`updateMerchItem`、`deleteMerchItem`、`getMerchItemDeletionImpact`を作る。
  - `updateMerchItem`は品名、価格、写真だけを直す。属する先は変えない。PATCHの`undefined`は欄を送っていない意味、`null`は価格や写真を消す意味にする。
  - 写真を替えるときはMC03の`confirmImageCopy`で新しい画像を`items/`へ確定し、その最後の`batch()`で品目の更新、確定中の記録の削除、前のキーの`object_deletions`への追加を行う。対象の品目が残り、`image_key`がコピー開始時に読んだ値のままである確かめも入れる。`uploadKey`から決まるコピー先が今の`image_key`と同じなら、同じ画像の再送として、`upload_grants`の確認とコピーを省き、今のキーを`object_deletions`に入れない。`uploadKey`はMC03と同じく`upload_grants`と期限まで確かめる。写真を消すときは、品目の更新と前のキーの`object_deletions`への追加を同じ`batch()`で行う。
  - `getMerchItemDeletionImpact`は、その品目が載るすべてのグッズリストから、欲しい数と担当を公演ごとに返す。欲しい数にはメンバーの表示名を付ける。影響の無い公演は返さない。
  - `deleteMerchItem`は、確かめの文、画像のキーを`object_deletions`に書く文、品目を消す文を1つの`batch()`に入れる。欲しい数、担当、印は外部キーのCASCADEで消す。
  - 品目が既に無いDELETEは404 `not_found`にする。
- 完了条件:
  - メンバーなら誰でも品名、価格、写真を直せる。
  - 消す前の影響に、頼んだ人ごとの数と担当の表示名が出る。
  - 品目を消すと、すべての公演の欲しい数、担当、印が消える。
  - 消した品目の画像はすぐ読めなくなり、R2からの削除はCronに回る。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC03
- テスト: MP-07〜MP-10、ME-08、MF-01
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:merch-list-read -->

### MC08: グッズリストと入口の数

- 目的: 公演に載せられる品目を、欲しい数と担当つきで読めるようにする。
- 変更内容:
  - `src/contexts/merch/list.ts`に`listMerchList`と`getMerchSummary`を作る。
  - `listMerchList`は、MC01の`readConcertGroupAndTour`で公演のグループとツアーIDを受け取る。公演限定グッズはその公演のものだけ、ツアーグッズはそのツアーのものだけを読む。ほかの公演の公演限定グッズは読まない。品目は`position`、同じ値なら`id`の順で返す。
  - グッズリストの行が無くても品目を返せるよう、欲しい数と担当はLEFT JOINで読む。行が無いときは`myQuantity`、担当、印は空にする。
  - 品目ごとに`totalQuantity`、自分の`myQuantity`、メンバーごとの`requests`、`buyer`、`purchaseStatus`、画像の`imageKey`を返す。class Bの停止中は`imagesPaused: true`にする。
  - `myDraftCount`は、その公演かそのツアーを属する先に持つ、自分の下書きの数にする。
  - `getMerchSummary`は、`itemCount`にその公演に載せられる品目の数、`myPurchaseCount`に自分が買う物の一覧に出る品目の数を入れる。買う物の一覧には、自分が購入担当の品目を欲しい数の有無にかかわらず入れる。
- 完了条件:
  - ツアー無し、ツアーあり、公演限定だけの3パターンで正しい品目が出る。
  - 欲しい数が無い品目も出る。
  - 自分以外の下書きは`myDraftCount`に入らない。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC01
- テスト: MP-11、ME-04、MI-08
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:merch-requests -->

### MC09: 欲しい数を入れる・消す

- 目的: メンバーが自分の欲しい数だけを、公演ごとに入れられるようにする。
- 変更内容:
  - `src/contexts/merch/requests.ts`に`putMerchRequest`と`deleteMerchRequest`を作る。
  - PUTは1つの`batch()`で、確かめの文、確かめた公演の`groupId`を入れたグッズリストの`INSERT … ON CONFLICT(concert_id) DO NOTHING`、欲しい数の`INSERT … ON CONFLICT … DO UPDATE`を流す。欲しい数の`merch_list_id`は、同じ`batch()`の中で`SELECT id FROM merch_lists WHERE concert_id = ?`から読む。ON CONFLICTで既存行になったとき、作りかけの別IDを指さないようにするためである。
  - 確かめの文では、グループと所属が`active`、公演がこのグループにある、品目がその公演の公演限定グッズか公演のツアーのツアーグッズであることを見る。
  - `quantity`は1〜99。DELETEは自分の行だけを消し、無ければ404 `not_found`にする。
  - 品目が消えていて外部キーで断られたときは404 `not_found`にする。
- 完了条件:
  - 同じ品目に同じ人が2回PUTしても1行だけで、最後の数になる。
  - 同じツアーグッズでも公演が違えば別の行になる。
  - 載せられない品目には入らない。
  - 印は数の変更や削除で変わらない。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC01
- テスト: MP-12、ME-04、MB-03、MF-01
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:buyers-purchase-status -->

### MC10: 購入担当と印

- 目的: 品目ごと・公演ごとに購入担当を1人決め、担当だけが印を付けられるようにする。
- 変更内容:
  - `src/contexts/merch/buyers.ts`に`putMerchBuyer`、`deleteMerchBuyer`、`putMerchPurchaseStatus`を作る。
  - `putMerchBuyer`は、欲しい数と同じ確かめに、担当にする人の`users`と`members`が`active`であることを足す。担当にする人が同じグループの有効なメンバーでなければ422 `invalid_input`にする。グッズリストを必要なら作り、欲しい数と同じ`SELECT`の副問い合わせで`merch_list_id`を渡し、`INSERT … ON CONFLICT … DO UPDATE`で担当を書く。`user_id`が変わったときだけ`purchase_status`をnullにする。
  - `deleteMerchBuyer`は担当の行を消す。印も行ごと消える。担当の行が無ければ404 `not_found`にする。
  - `putMerchPurchaseStatus`は、欲しい数と同じ確かめで品目がその公演のリストに載ることを見た上で、担当本人だけが`bought`、`sold_out`、nullを書ける。担当のいない品目は404 `not_found`、担当でない人は403 `forbidden`にする。
  - どれも再送しても同じ結果にする。
- 完了条件:
  - 同じ人に替えただけでは印が残り、別の人に替えると印が消える。
  - 担当を外すと印も消える。
  - 担当本人以外は印を付けられない。
  - 抜けたメンバーは担当にできない。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC01
- テスト: MP-13〜MP-15、ME-05、ME-09、MF-04、MF-06
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:purchase-request-calculations -->

### MC11: 買う物と頼んだ物の計算

- 目的: 物販の当日に使う2つの一覧と合計を、保存せず今の価格と数から計算する。
- 変更内容:
  - `src/contexts/merch/purchase-lists.ts`に`listMyPurchases`と`listMyRequests`を作る。
  - 買う物は、自分が担当の行を左に、品目とそのリストの欲しい数を結ぶ。品目ごとに合計の数、頼んだ人ごとの数・表示名・`userId`、金額を返す。画面は`userId`が自分の行を「自分」と示し、ほかの人からの頼まれ物と区別する。
  - 頼んだ物は、自分の欲しい数を左に、品目と担当を結ぶ。品目ごとに自分の数、担当、印、金額を返す。印が無ければnullのまま返し、画面が「未購入」を出す。
  - `total`は全品の合計、`totalExcludingSoldOut`は売り切れを除いた合計。価格の無い品目は合計に入れず`unpricedCount`に数える。どちらの一覧も`position`、同じ値なら`id`の順で返す。
  - 担当の行がある品目は、欲しい数が無くても合計0点、内訳なしで買う物に出す。`unpricedCount`は、買う物に出る価格の無い品目の数にする。
- 完了条件:
  - 自分の分と頼まれた分が同じ品目では1行にまとまり、頼んだ人ごとの内訳が出る。
  - 売り切れを除いた合計が正しい。
  - 価格の無い品目は`unpricedCount`にだけ入る。
  - 品目の価格を直すと、保存していない合計も新しい価格で変わる。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC01
- テスト: MP-16、MP-17、MB-02、MB-06
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:catalog-delete-blockers -->

### MC12: 公演を消せない条件と下書きの片づけ

- 目的: グッズが残っている公演を消せないようにし、消える公演では空のリストとその公演あての下書きを片づけ、画面に理由を返す。
- 変更内容:
  - `src/contexts/merch/concert-counts.ts`に`countMerchByConcert`と`concertMerchDeletionStatements`を作る。
  - `countMerchByConcert`は、公演限定グッズの数と、欲しい数か担当が1つでも入ったグッズリストの数を返す。下書きは`blockers`に数えない。
  - `concertMerchDeletionStatements`は3種類の文を返す。1つ目は、その公演を`owner`に持つ下書きの画像キーを`INSERT … ON CONFLICT(object_key) DO NOTHING`で`object_deletions`へ入れる文。2つ目は、作った人に関係なくその公演を`owner`に持つ下書きを消す文。3つ目は、欲しい数も担当も無いグッズリストだけを消す文。下書きの判定は`group_id`と、`payload`の`owner.kind = "concert"`、`owner.id = concertId`で行う。画像キーは`payload`の`imageKey`を読み、nullは入れない。
  - catalogの`blockers`に`merchItems`と`merchLists`を足し、`readConcert`の応答に入れる。`CatalogServiceOptions`には`(groupId, concertId)`を受ける任意の注入を足し、注入が無いときは0を返し、merchを消す文は入れない。catalogは注入された関数を呼び、merchの表を直接読まない。本番のAPIでは、MC14が`db`を閉じ込めた関数を渡す。
  - `deleteConcert`の`batch()`では、既存のsetlist削除の前に`concertMerchDeletionStatements`の文を入れる。画像キーを削除待ちへ入れる文は下書きを消す文より前に置く。公演限定グッズか中身の入ったリストが残ればRESTRICTが断り、`handleDeleteFailure`が409 `in_use`と`blockers`を返す。このとき下書きの削除も`batch()`ごと取り消される。`handleDeleteFailure`が`in_use`へ読み替える条件には`merchItems`と`merchLists`も入れる。
  - `blockers`の表示文に使う数は、再読み込みした現在値にする。
- 完了条件:
  - 空のグッズリストだけなら公演を消せる。
  - その公演あての下書きだけなら公演を消せ、誰の下書きでも消える。画像つきの下書きのキーは`object_deletions`に入り、ほかの公演とツアーの下書きは残る。
  - 同じ片づけの文を2回流しても、`object_deletions`に同じキーが重ならない。
  - 公演限定グッズが1つでもあれば消せない。
  - ツアーグッズだけでも、その公演のリストに欲しい数か担当があれば消せない。
  - `blockers`に既存の申込、参戦と一緒にグッズの2数が入る。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC01
- テスト: MP-18、MP-19、ME-10、MB-07、MF-09
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:api-image-draft-wiring -->

### MC13: 画像と下書きのAPI配線

- 目的: 画像を上げる・見る口と、下書きの口を既存のAPI境界に載せる。
- 変更内容:
  - `routes/api/_merch-input.ts`を作り、下書きの作成・更新・確定のZod schemaを置く。schemaはすべて`strictObject`にし、知らないキーを断る。品名の200字はZodの`max`ではなく`[...text].length`で数える。画像の種類と2MBはヘッダと実際のバイトで確かめるので、Zodだけに頼らない。
  - `routes/api/_group.ts`に`limit_reached`、`retry_later`、`unavailable`を足し、Operationとwrite operationへ画像と下書きの操作を足す。`Environment`に`STORAGE`を任意項目として足し、`groupHandler`が`c.env.STORAGE`を渡すようにする。`src/contexts/merch/index.ts`に画像と下書きの公開関数を足す。merchの操作だけが`env.STORAGE`を必要にし、既存操作の試験ではstorageを用意しなくてよい形にする。
  - `groupHandler`は今の4引数の呼び出しを変えず、5つ目の任意引数`subResourceParam`を足す。`resourceParam`のunionには`itemId`と`key`を足し、公演の下にある品目だけ5つ目に`itemId`を渡す。`groupRequest`も末尾の任意引数`subResourceId`で受け、既存の試験が使う引数の順は変えない。画像のキーと品目IDをパスから渡せるようにする。
  - 画像を上げる口はJSONを読まない。`groupRequest`はこの操作で`request.body`のStreamと`Content-Type`、`Content-Length`をそのままcontextへ渡す専用の分岐を持ち、無制限の`arrayBuffer()`は呼ばない。ほかのJSON APIの入力境界を変えない。
  - 画像を見る口はJSONを返さない。contextの結果から`Response`を作り、設計書の4つのヘッダを付ける。`Cache-Control`だけは`no-store`にせず`private, max-age=300`にする。
  - catch-allルート`routes/api/groups/[groupId]/images/[...key].ts`を足し、パスのキーをcontextへ渡す。`key`が取れない場合の扱いはVoidのルート試験で確かめる。
  - 下書きの一覧、作成、更新、削除、確定のルートを足す。作成と確定は201/200を返し、更新は200、削除は204を返す。`createdAt`は`+09:00`へ直す。応答を作る場所で、contextの`imageKey`を`imageUrl`へ変換し、`imageKey`の欄は出さない。
- 完了条件:
  - 画像を上げて`uploadKey`が返り、そのキーで下書きを作れる。
  - 画像の応答に`nosniff`、`attachment`、`private, max-age=300`がある。
  - 下書きの各APIで、未ログイン、非メンバー、別グループ、他人の下書きが正しい問題応答になる。
  - zodのエラーは422 `invalid_input`で`errors`にパスが入る。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC04、MC06
- テスト: MP-01〜MP-06、ME-01、ME-02、ME-07、MB-01、MB-02、MB-04、MI-01〜MI-10
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:api-merch-list-wiring -->

### MC14: リストと品目のAPI配線

- 目的: 品目、グッズリスト、欲しい数、担当、印、買う物、頼んだ物をAPIから使えるようにする。
- 変更内容:
  - `routes/api/_merch-input.ts`に品目の更新、欲しい数、担当、印のschemaを足す。欲しい数の入力は余分な欄を受けないstrictな形にし、`requestedBy`を添えて他人の分を装う入力を422にする。`concertId`と`itemId`の両方が要る口は、MC13で足した`subResourceParam`に`itemId`を渡す。
  - `routes/api/_group.ts`に残りのmerch operationを足し、write operationへ入れる。`src/contexts/merch/index.ts`に品目、リスト、計算、catalogへ渡す公開関数を足す。`group_closing`では書き込みを断る。
  - 品目の更新、削除、削除の影響、リスト、入口の数、欲しい数、担当、印、買う物、頼んだ物のルートを足す。
  - APIの応答を「APIの形」の表に合わせる。空のDELETEは204にし、問題応答は`application/problem+json`のままにする。品目と計算の応答でも、contextの`imageKey`を`imageUrl`へ変換し、`imageKey`の欄は出さない。
  - `routes/api/_group.ts`で`catalogService`を作るところに、`countMerchByConcert`と`concertMerchDeletionStatements`を注入する。catalogがmerchをimportしない形を保つ。
  - `blockers`の`merchItems`と`merchLists`が公演の応答に載ることを、catalog側の型まで通す。
- 完了条件:
  - ブラウザが使う14本の口がすべて応答する。
  - 載せられない品目へのPUT、他人の印、別グループのID、消えた品目が正しい問題応答になる。
  - API応答にサーバーの例外文が出ない。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC07〜MC13
- テスト: MP-07〜MP-18、ME-03〜ME-10、MB-03、MB-04、MF-01
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:web-api-client -->

### MC15: WebのAPIクライアント

- 目的: 画面がmerchの14本の口を型つきで呼べるようにする。
- 変更内容:
  - `apps/web/src/app/merch-api.ts`にmerchのDTO、APIのパス、TanStack Queryのキーを置く。`apps/web/src/app/registration.ts`にAPI関数を足し、`createRegistrationApi`の内側にある`call`と同じ問題応答の処理を使う。
  - 画像を上げる関数は`Blob`か`ArrayBuffer`を受け、`Content-Type`を付けてPOSTする。JSONに変換しない。既存の`call`はJSON専用のままにし、問題応答の解析を共有するバイナリ用の小さな関数を足す。
  - 問題応答の`code`、`errors`、`blockers`を画面で読める型にする。`limit_reached`と`retry_later`を扱えるようにする。`ConcertBlockers`への2項目の追加はMC17で行う。
  - `apps/web/src/app/merch-utils.ts`に、金額と数の表示、写真が無いときの頭文字の絵、画像停止の案内を返す共有関数を置く。画面ごとに文言がずれないようにする。
  - TanStack Queryのキーは、グッズリストを`["merch-list", groupId, concertId]`、買う物を`["merch-my-purchases", groupId, concertId]`、頼んだ物を`["merch-my-requests", groupId, concertId]`、入口の数を`["merch-summary", groupId, concertId]`、自分の下書きを`["merch-drafts", groupId]`にする。画面が同じキーで読み直せるよう、無効にするキーの組を返す共有関数もここに置く。
- 完了条件:
  - 型だけの試験ではなく、`createRegistrationApi`へ渡すfetchをモックしてパス、メソッド、本文、ヘッダを確かめる。
  - 画像のPOSTでJSONの`Content-Type`を付けない。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: なし
- テスト: MW-01
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:image-crop-component -->

### MC16: 写真の切り抜きの部品

- 目的: 公式の一覧の写真から品目の部分を、依存を足さずに切り抜けるようにする。
- 変更内容:
  - `apps/web/src/components/merch/image-cropper.tsx`を作る。新しい依存は足さない。
  - `<input type="file" accept="image/*">`で写真を選び、`createImageBitmap`で読む。読めなければ「この写真は読めません」を出す。
  - 画面いっぱいに写真を出し、四角い枠を重ねる。枠の中は指で動かせ、四隅で大きさを変えられる。Pointer Eventsで作り、マウスでも試せるようにする。
  - 「切り抜く」で枠の中を`canvas`に描き、長い辺1200pxまで縮めてJPEG（質0.85）にする。2MBを超えたら質を0.7まで下げてもう一度試す。それでも超えたら断る。
  - 切り抜いたあとも同じ写真を開いたままにし、次の枠を選べる。写真は画面の記憶にだけ置き、どこにも保存しない。
  - 部品は切り抜いた`Blob`と寸法、もとの画像の`File`か`Blob`を親へ返す。親は次の品目で同じ画像を初期画像として渡し直せる。アップロードは親の画面が行う。
- 完了条件:
  - 横長、縦長、小さい写真で、枠の内側が切り抜かれる。
  - 1200pxを超える写真は長い辺1200px以下になる。
  - 読めないファイルと2MBを超える結果でエラーが出る。
  - 同じ写真で2回続けて切り抜ける。
  - `bash .claude/scripts/run-quality-gates.sh`と`pnpm build:web`が通る。
- 依存: なし
- テスト: MW-02〜MW-06
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:concert-edit-blocker -->

### MC17: S-09の消せない理由

- 目的: グッズが残る公演を消せない理由を示す。
- 変更内容:
  - `apps/web/src/app/registration.ts`の`ConcertBlockers`に`merchItems`と`merchLists`を足し、wireの古い応答では0へ正規化する。`normalizeConcertDetail`と問題応答を読む`concertBlockers`の両方で同じ既定にする。`apps/web/tests/app/concert-test-utils.tsx`、`apps/web/tests/app/concert-edit.test.tsx`、`apps/web/tests/app/registration.test.ts`、`apps/web/tests/ticket-home.test.tsx`のfixtureと期待へ2項目を足す。
  - `apps/web/src/app/concert-edit.tsx`で、`blockers.merchItems`か`merchLists`が1以上なら、消すボタンの代わりに「グッズが残っているので消せません」に、公演限定グッズの数と中身のあるグッズリストの数を添えて出す。既存の申込、参戦、セトリの理由と同じ場所に並べる。
  - Issue #415のデザインに合わせる。カウントダウンや公演の絵の帯など、#415が触る部分は戻さない。必要なら#415のマージ後にrebaseしてから実装する。
  - `tests/e2e/first-slice/merch-edit-blocker.spec.ts`を足し、APIで品目と欲しい数を用意した公演で、S-09の理由を`captureMobilePrScreen`で撮る。既存の`concert-edit`の撮影だけでは、グッズのある状態が写らないためである。
- 完了条件:
  - グッズが残る公演では消すボタンが出ず、理由が出る。
  - S-09の理由の画面の記録がPRに出る。
  - `bash .claude/scripts/run-quality-gates.sh`と`pnpm build:web`が通る。
- 依存: MC14、MC15
- テスト: MW-08、MX-03
- 新しい画面: なし
- 読む資料: `docs/designs/merch.md`のフロントエンド設計
<!-- /delegation-task -->

<!-- delegation-task:merch-draft-screen -->

### MC18: 品目の下書き（S-14）

- 目的: 写真、品名、価格、登録先を入れて品目を確定できるようにする。
- 変更内容:
  - `apps/web/src/app/merch-draft.tsx`を作る。見本`docs/design-assets/screens/studio/s14-merch-draft.jpg`と`s14-merch-draft-error.jpg`に合わせる。
  - 写真の欄からMC16の切り抜き部品を開く。写真は任意にし、無くても確定できる。
  - 既存の`concert`APIで公演とツアーの有無を読む。登録先は、ツアーのある公演では`SegmentedControl`で「ツアー」と「この公演」を出す。ツアーの無い公演では切り替えを出さず「この公演」に決める。
  - 「確定する」を押したら、画像のアップロード、下書きの作成、下書きの確定の順に呼ぶ。下書きIDと`itemId`は画面が既存の`newRequestId`で作る。途中で失敗したときは、作れた下書きを残し、再送で同じ下書きIDと`itemId`を使う。
  - 下書きの作成・更新・削除と確定のあとは、自分の下書き、その公演のグッズリスト、入口の数を読み直す。確定のあと、同じ写真のまま次の品目を切り抜くかを聞く。選んだときは写真の記憶と切り抜き部品を残し、品名と価格だけを空にする。
  - 画像の上限では「今は写真を追加できません」を出し、写真なしで確定できるようにする。`retry_later`では「しばらくしてから試してください」を出す。属する先の品目が200件に達したときは、欄の下にこれ以上増やせないことを出し、ほかの登録先を選べるようにする。
  - 下書きを開いたときは、`GET /merch-drafts`の本人の一覧からその下書きを探し、既存の写真、品名、価格、登録先を出して直して確定できる。一覧に無ければ無い下書きとして扱う。下書きを消す導線はS-15の下書き一覧に置く。
  - 品名が空のときは見本のとおり欄の下に「品名を入力してください。」を出す。375pxと390pxではみ出さないようにする。
- 完了条件:
  - 写真ありと写真なしの両方で確定できる。
  - 品名空、価格の境界、品目200件、画像の上限、R2の失敗で正しい文言が出る。
  - 確定後にS-15へ戻り、新しい品目が出る。
  - 同じスクショから次の品目へ進める。
  - `bash .claude/scripts/run-quality-gates.sh`と`pnpm build:web`が通る。
- 依存: MC13、MC15、MC16
- テスト: MW-09〜MW-13、MW-28
- 新しい画面: 品目の下書き（S-14）。デザイン合意: studio-design/screen-merch-draft
- 読む資料: `docs/design-assets/screens/studio/s14-merch-draft.jpg`、`docs/design-assets/screens/studio/s14-merch-draft-error.jpg`、`docs/ui-guidelines.md`
<!-- /delegation-task -->

<!-- delegation-task:merch-list-screen -->

### MC19: グッズリスト（S-15）

- 目的: ツアーグッズと公演限定グッズを見て、欲しい数、担当、品目の修正と削除を行えるようにする。
- 変更内容:
  - `apps/web/src/app/merch-list.tsx`を作る。見本`docs/design-assets/screens/studio/s15-merch-list.jpg`に合わせる。
  - 既存の`concert`APIでツアーの有無を読む。上に「ツアー」と「この公演」の切り替えを出す。ツアーのない公演では出さない。選んでいる側だけを出し、見出しは「ツアーグッズ」か「公演限定グッズ」にする。
  - 切り替えの下に、買う物と頼んだ物への入口を出す。右上の「品目を追加」でS-14へ進む。
  - 品目ごとに写真、品名、価格、欲しい数の合計、担当を出す。写真が無ければ`InitialAvatar`と同じ考え方で品名の頭文字の絵を出す。`imagesPaused`なら画像の口を呼ばず「今月は画像を表示できません」を出す。
  - 品目を押すと下から詳しい画面を出す。自分の欲しい数を1〜99で増減する欄、担当を決める・外す、品目を直す・消すを置く。担当の候補は`members`APIの今のメンバーにする。
  - `GET /merch-drafts`で自分の下書きを読み、その公演かそのツアーを`owner`に持つものだけを一覧の上に出す。開いて直せる。作った人以外の下書きはAPIが返さない。下書きの削除もここに置く。
  - 品目を消すときは`deletion-impact`を読む。複数の公演に影響があるときは、頼んだ人ごとに数を合算し、購入担当は重複する表示名を1回にして、「ゆき 2点、けん 1点の欲しい数と、購入担当のしろが消えます」の形で示して確かめる。無ければすぐ消す。
  - 写真を替えるときはMC16の切り抜き部品を開き、アップロードしてからPATCHする。
  - 変更後は、その公演のグッズリスト、買う物、頼んだ物、入口の数を読み直す。下書きを消したときは自分の下書きも読み直す。
- 完了条件:
  - ツアーありと無しで切り替えと見出しが正しい。
  - 担当未定、写真なし、画像停止の表示が出る。
  - 自分の欲しい数だけを入れ、直し、消せる。
  - 担当を決める、替える、外せる。
  - 削除の影響の文言に表示名と数が入る。
  - `bash .claude/scripts/run-quality-gates.sh`と`pnpm build:web`が通る。
- 依存: MC14、MC15、MC16
- テスト: MW-14〜MW-20
- 新しい画面: グッズリスト（S-15）。デザイン合意: studio-design/screen-merch-list
- 読む資料: `docs/design-assets/screens/studio/s15-merch-list.jpg`、`docs/ui-guidelines.md`
<!-- /delegation-task -->

<!-- delegation-task:buy-list-screen -->

### MC20: 買う物（S-16）

- 目的: 自分が買う物と合計を見て、物販の印を付けられるようにする。
- 変更内容:
  - `apps/web/src/app/merch-buy-list.tsx`を作る。見本`docs/design-assets/screens/studio/s16-buy-list.jpg`と`s16-buy-list-empty.jpg`に合わせる。
  - 上に売り切れを除いた合計と全品の合計を出す。価格の無い品目があるときは、合計に入っていないことを示す。
  - 品目ごとに写真、品名と合計の数、頼んだ人ごとの数、金額、印の選びを出す。頼んだ人は表示名で出し、購入担当本人の行は「自分」と示して頼まれ物と区別する。
  - 印は「買えた」「売り切れ」「印を外す」を選べる。印の変更後は買う物、頼んだ物、グッズリストを読み直す。
  - 自分が担当の品目が無ければ、見本の空の案内を出す。
  - 画像停止の判定には`merch-list`も読み、同じTanStack Queryのキーを使う。直リンクでも画像停止時はグッズリストと同じ案内を出し、画像の口を呼ばない。
- 完了条件:
  - 2人分の数の内訳と金額が正しく出る。
  - 売り切れを除いた合計が切り替わる。
  - 価格なし、空、画像停止の表示が出る。
  - 担当でない画面からは印を変えられない。
  - `bash .claude/scripts/run-quality-gates.sh`と`pnpm build:web`が通る。
- 依存: MC14、MC15
- テスト: MW-21〜MW-24
- 新しい画面: 買う物（S-16）。デザイン合意: studio-design/screen-buy-list
- 読む資料: `docs/design-assets/screens/studio/s16-buy-list.jpg`、`docs/design-assets/screens/studio/s16-buy-list-empty.jpg`、`docs/ui-guidelines.md`
<!-- /delegation-task -->

<!-- delegation-task:requested-list-screen -->

### MC21: 頼んだ物（S-17）

- 目的: 自分が頼んだ物と合計、担当、印を見られるようにする。
- 変更内容:
  - `apps/web/src/app/merch-requested-list.tsx`を作る。見本`docs/design-assets/screens/studio/s17-requested.jpg`に合わせる。
  - 上に頼んだ物の合計を出す。価格の無い品目があるときは、合計に入っていないことを示す。
  - 品目ごとに写真、品名と自分の数、担当、金額、印を出す。印が無ければ「未購入」、担当がいなければ「担当未定」を出す。
  - 画像停止の判定には`merch-list`も読み、同じTanStack Queryのキーを使う。直リンクでも画像停止時はグッズリストと同じ案内を出し、画像の口を呼ばない。
- 完了条件:
  - 自分が頼んだ品目だけが出る。
  - 担当と印の表示が正しい。
  - 価格なしの案内と合計が正しい。
  - `bash .claude/scripts/run-quality-gates.sh`と`pnpm build:web`が通る。
- 依存: MC14、MC15
- テスト: MW-25、MW-26
- 新しい画面: 頼んだ物（S-17）。デザイン合意: studio-design/screen-requested-merch
- 読む資料: `docs/design-assets/screens/studio/s17-requested.jpg`、`docs/ui-guidelines.md`
<!-- /delegation-task -->

<!-- delegation-task:web-routes -->

### MC22: 画面のルートとS-07の入口

- 目的: S-14〜S-17へアプリ内で進め、公演の画面から最初の入口へ辿り着けるようにする。
- 変更内容:
  - `apps/web/src/app/routes.tsx`に「画面のURL」の表の4系統を足す。
  - `apps/web/src/app/concert-detail.tsx`に、券の下の「グッズ」の入口を足す。`merch-summary`を読み、品目の数と自分が買う物の数を添える。タップでS-15へ進む。S-15のルートと同じPRで入れ、入口だけ先に出ないようにする。
  - S-14は新規と既存の下書きで分ける。どちらも同じ画面部品を使い、下書きIDの有無だけ変える。
  - ルートの単体試験を足す。存在しない画面へ進んだときの既存の404の振る舞いを変えない。
  - `tests/e2e/first-slice/merch-routes.spec.ts`を足し、このタスクで利用者が開けるようになるS-14〜S-17を`captureMobilePrScreen`で撮る。空でも開ける状態を撮り、2人の操作のE2EはMC23に任せる。`tests/e2e/first-slice/merch-entry.spec.ts`では、APIで品目と欲しい数を用意した公演でS-07の入口を撮る。
  - ボトムタブは`RegistrationScreen`の既存の枠を使う。Issue #414が変える枠の構造に追従し、このタスクで枠を直さない。
- 完了条件:
  - 各URLで対応する画面が出る。
  - 品目0件、自分が買う物0件でもS-07の入口が出る。数があるときは入口に数が出る。
  - 戻るボタンでS-15か公演の画面へ戻れる。
  - 直リンクでも必要なグループと公演のデータを読める。
  - S-14〜S-17とS-07の入口の画面の記録がPRに出る。
  - `bash .claude/scripts/run-quality-gates.sh`と`pnpm build:web`が通る。
- 依存: MC17〜MC21
- テスト: MW-07、MW-27、MX-04、MX-05
- 新しい画面: なし
- 読む資料: `docs/design-assets/screens/studio/s07-concert.jpg`（#415側の見本。グッズの入口は設計書の表を優先）、`docs/designs/merch.md`のフロントエンド設計
<!-- /delegation-task -->

<!-- delegation-task:e2e -->

### MC23: 2人のE2E

- 目的: 2人のブラウザで、登録から物販の印までを通し、画面の記録を撮る。
- 変更内容:
  - `tests/e2e/first-slice/merch.spec.ts`を作り、必要なら`tests/support/first-slice/flows.ts`に補助を足す。既存の`two-user.spec.ts`は変えない。
  - ownerとmemberの2コンテキストで、ツアー公演を作り、ownerがスクショから2品目を切り抜いて確定し、消す確認に使う重複したTシャツをもう1件確定する。memberがTシャツと重複したTシャツに欲しい数を入れ、Tシャツと重複したTシャツとタオルの購入担当をownerにする。ownerが買う物で「買えた」「売り切れ」を付け、memberが頼んだ物で印を見る。
  - 写真なしの品目も1件入れる。ownerは画像つきの下書きを1件確定せずに残し、memberがその下書き画像のURLへ直接行って404になることを確かめる。確定した品目の画像は、実際のR2バインディングで上げて、画像の口から200とヘッダが返ることを確かめる。
  - 品目を消す前の影響の確認と、グッズのある公演の編集画面に消せない理由が出ることを通す。
  - S-14、S-15、S-16、S-17、S-07の入口、S-09の理由で`captureMobilePrScreen`を呼ぶ。既存のhelperで390pxと375pxのはみ出しを確かめ、375pxで撮る。
  - ローカルR2の永続化は`YOIN_VOID_PERSIST_TO`の中に入るかを確かめ、入らなければE2EのVoid起動側だけを直す。本番や結合検証には接続しない。
- 完了条件:
  - `pnpm exec playwright test`がローカルで通り、既存のE2Eも回帰する。
  - 画像のアップロードと表示がモックではなくローカルR2を通る。
  - 画面の記録がPRのArtifactsに出る。
  - `bash .claude/scripts/run-quality-gates.sh`と`pnpm build:web`が通る。
- 依存: MC14、MC22
- テスト: MX-01、MX-02
- 新しい画面: なし
<!-- /delegation-task -->

<!-- delegation-task:verify-first-slice -->

### MC24: `verify-first-slice`への追記

- 目的: 人が触って確かめる手順にグッズリストを足す。
- 変更内容:
  - `.claude/skills/verify-first-slice/SKILL.md`と`.agents/skills/verify-first-slice/SKILL.md`に、グッズの手動確認を足す。
  - 確かめる項目は、スクショからの切り抜き、写真なし、欲しい数、担当、買う物の合計、売り切れ、頼んだ物、公演を消せない理由、画像停止の案内とする。
  - iPhoneで見る項目は試験計画のAH-01〜AH-03を参照する。
  - 手順だけを足し、既存の最初の1本の確認項目は削らない。
- 完了条件:
  - 2つのファイルが同じ手順になっている。
  - `bash .claude/scripts/run-quality-gates.sh`が通る。
- 依存: MC23
- テスト: AH-01〜AH-03の手順が辿れること
- 新しい画面: なし
<!-- /delegation-task -->

## 依存関係

- MC01 → MC02 → MC03 → MC04
- MC03 → MC05 → MC06 → MC13
- MC03 → MC07、MC01 → MC08〜MC12、MC04＋MC06 → MC13
- MC07〜MC13 → MC14
- MC15はAPIクライアントの型だけなので独立して始められる。MC14完了後に型の最終確認が要る。
- MC16は独立して始められる。
- MC14＋MC15 → MC17、MC20、MC21。MC13＋MC15＋MC16 → MC18。MC14＋MC15＋MC16 → MC19。
- MC17〜MC21 → MC22。MC14＋MC22 → MC23 → MC24。

## テスト計画

試験計画は[docs/tests/merch.md](../tests/merch.md)に書く。各タスクは、担当する観点IDを実装PRの説明に書く。観点IDの中には文脈・API・画面の層をまたぐものがあり、各タスクは自分の層の部分を作り、API配線のタスクで通しの試験を完成させる。P-、E-、B-、AC-の番号との対応は試験計画の表で追う。

少なくとも次は各タスクで実行する。

- バックエンド: `pnpm test tests/contexts/merch tests/contexts/catalog/concerts.test.ts`
- 画面: `pnpm test`に該当する`apps/web/tests/`のファイル指定
- 全体: `bash .claude/scripts/run-quality-gates.sh`
- 画面とE2Eのタスク: 上記に加えて`pnpm build:web`と対象のPlaywright試験

データの形を変えるのは10表を足すmigrationだけで、既存の行は変えない。古い形で保存したデータを読み込む移行試験は要らないが、migration適用前後の表と制約はMM-01で確かめる。

## 設計上の注意

- 認可: グループ配下の読み書きはメンバー確認を通し、書き込みは`batch()`の先頭の確かめの文でも見る。画像を見る口でもR2を読む前に同じ確認をする。
- 個人の情報: ログに表示名、品名、画像のキーを書かない。問題応答にも例外の`message`を出さない。
- 冪等: 下書き作成は画面がUUIDv7を作り、同じ中身の再送は200。欲しい数、担当、印は`PUT`で全体を置き換える。下書き確定の再送は同じ品目を返す。
- 境界: catalogからmerchの表を直接読まず、件数と空のリストを消す文だけを公開関数で渡す。merchはcatalogの表をSQLで読まず、公開関数で公演のグループとツアーを受け取る。
- 画像: キーはAPIが作り、画面から最終キーを受けない。画像の応答には`nosniff`と`attachment`を付け、SVGとHTMLを受けない。
- 並行作業: Issue #414と#415の画面変更を巻き戻さない。MC17、MC22、MC23は、それらのPRがマージされたあとのファイルに追従する。

## 要件との対応

| 要件 | 主なタスク |
| --- | --- |
| F-01〜F-06 | MC02〜MC06、MC13、MC16、MC18 |
| F-07〜F-09 | MC03、MC07、MC14、MC19 |
| F-10〜F-12 | MC08、MC14、MC19、MC22 |
| F-13〜F-16 | MC09、MC14、MC19 |
| F-17〜F-18 | MC10、MC14、MC19 |
| F-19〜F-24 | MC10、MC11、MC14、MC20 |
| F-25〜F-26 | MC11、MC14、MC21 |
| F-27 | MC12、MC14、MC17 |
| E-01〜E-10 | MC02〜MC14、MC18〜MC21、MC23 |
| B-01〜B-07 | MC01、MC05〜MC11、MC13、MC14、MC16、MC18〜MC21 |
| AC-01〜AC-06 | MC01〜MC23 |
| AC-07〜AC-09 | MC16、MC18、MC23、MC24。本番では人が確かめる |

## 設計書のリスクの割り当て

| 設計書のリスク | 割り当て |
| --- | --- |
| Workersの要求が増えても1日あたり無料枠の約1% | MC02で画像の本体をStreamのまま扱い、MC13でヘッダだけを足す。MC23で実際の画像を通す。本番の利用量は人が確認する |
| 品目とグッズリストの`concert_id`のRESTRICTを忘れると公演を消せる | MC01のmigration試験で親の削除が断られることを確かめ、MC12で公演削除の経路を確かめる。レビューでもmigrationを重点的に見る |
| 消した画像はR2に残るがすぐ404になる | MC07でキーを`object_deletions`へ入れることを確かめ、MC04でR2から消えることを確かめる |
| 切り抜きは自作で、ブラウザ差がありうる | MC16でPointer Eventsとcanvasの単体試験を行い、iPhone Safariは試験計画AH-01、AH-03で人が確かめる |

## 後の回に渡すこと

- 公演のツアーをあとから変えられるようにする回で、外れたツアーグッズの欲しい数と担当の扱いを決める。今のAPIではツアーを変えられないので、この回では作らない。
- グループの解散、退会、メンバーを外すときの品目と画像の片づけは、グループの管理の回で作る。この回の`object_deletions`、片づけの公開関数、`prefix_sweeps`を使う。
- 12時間後の置き場の再スキャンをQueuesへ流す受け手は、解散・退会・外すの処理と一緒に作る。表だけはこの回で作る。

## ロールバック方法

画面やAPIの途中で問題があれば、そのタスクのPRをrevertする。画像つきの版まで進んだあとにmigrationだけを取り消さない。取り消すときは、先にmerchのAPIとCronを止める版を出し、データを消さない限り10表は残す。R2の画像は公開URLが無いので、APIを止めれば外からは読めない。

## ドキュメント更新対象

この回の実装で更新するのは、MC24の2つの`verify-first-slice`だけにする。`docs/api.md`と`docs/data-model.md`は設計どおり実装したあと、実装と食い違いがあれば別の文書PRで直す。

## 計画で決めた細部

設計書とAPI設計に書かれていない、実装へ落とすための細部は次のとおり決める。要件や設計の判断を変えるものではない。

- API応答の細かいJSONの形は「APIの形」の表に決める。特に、確定は`{ item }`、削除の影響は`{ impacts }`、買う物と頼んだ物は`items`と合計、`unpricedCount`にする。合計は価格のある行だけを足した整数で、1件も無ければ0にする。買う物の頼んだ人ごとの数には、設計書どおり表示名を返し、画面が自分の分と頼まれ物を区別できるよう`userId`も添える。
- S-14〜S-17のURLは「画面のURL」の表に決める。設計書と要件には画面間の移り方だけがあり、パスは書かれていない。
- 画像を見る口は、キーに`/`が入るので`routes/api/groups/[groupId]/images/[...key].ts`のcatch-allで受ける。Voidのルートの実装で`key`がどう連結されるかは、MC13のルート試験で確かめる。
- 画像の最終キーには、一時置き場のキーの末尾のUUID（`uploadId`）を入れる。同じ画像のやり直しは同じキーになり、別の画像へ替えたときは前の画像を上書きしない。
- 欲しい数の入力schemaはstrictにし、画面が送らない`requestedBy`や`userId`を受けない。担当の入力は、API設計どおり`userId`を受ける。
- 画像の`Content-Type`は小文字に直し、`;`より前のmedia typeで比較する。本文の読み取りは2MB+1バイトで打ち切り、超えた分はR2へ置かない。
- R2の操作回数は、R2を呼ぶ前に`merch_r2_usage`へ足す。失敗した操作では多めに数えることがあるが、成功した操作の数え漏れは無い。
- 画像の片づけは`crons/first-slice.ts`で通常動作に戻ったとき（`open`）だけ動かす。ロールバックの片づけが残る間にR2のオブジェクトを消さないためである。遅れてもR2に残るだけなので、利用者への表示は変わらない。
- migrationでは、設計書の値の列挙をCHECKで固定する。`purchase_status`は`bought`、`sold_out`、nullだけ、欲しい数は1以上、片づけの`attempts`は0以上にする。
- 品目200件の上限はドメイン側の`invalid_input`なので、Zodの欄のエラーと同じ形にそろえて`errors`を`[{ path: "owner", code: "too_big" }]`にする。画面はこの`errors`で品目数の上限を表示する。

## 未決事項

1. 文書のPRで直す。設計書の`POST /merch-drafts`の例には`id`が無いが、API設計の全体の決まりでは作成のIDは画面がUUIDv7で作る。この計画は全体の決まりを優先し、`id`を必須にする。
2. `merch-summary.myPurchaseCount`は、担当品目の件数か、買う個数の合計かが文言だけでは読み分けにくい。要件の「自分が買う物の数」に合わせ、この計画では買う物の一覧に出る品目の件数（購入担当の品目。欲しい数が無くても一覧に出る）とした。設計書は`merch_buyers`を左に読むので、欲しい数0点の品目も出る形にした。0点の品目を隠したいなら、画面とAPIの決まりを別PRで変える。個数の合計がよいなら、要件の言葉とAPI名を別PRでそろえる。
3. 文書のPRで直す。`docs/api.md`の買う物と頼んだ物の説明は「価格の無い品目があるか」だが、設計書は`unpricedCount`で数を返す。この計画は設計書に従い、合計に入らない品目の件数を返す。
4. 画面見本の切り替えは「ツアー」「この公演」だが、設計書の見出しは「ツアーグッズ」「公演限定グッズ」である。要件のメモにも同じ食い違いがある。この計画は設計書のフロントエンド設計を優先し、切り替えは見本の短い言葉、見出しは「ツアーグッズ」「公演限定グッズ」にする。統一するなら別PRで要件か見本を直す。
5. `AGENTS.md`と`REVIEW.md`には署名付きURLの言い回しが残るが、PR #421で直している最中なので、この計画はADR-0008の2026-12-19の追記と設計書に従う。PR #421が変わっても、この計画は追記を変えない。
6. `merch_requests`には`updated_at`が無い。欲しい数はPUTの全体置き換えなので、この計画では足さない。2つの端末で同時に直したときはあとの書き込みが残るが、利用者へ見せる決まりは無い。版を持たせるかは人が決める。
7. `imagesPaused`は`merch-list`にだけある。買う物と頼んだ物の応答にも同じ案内が要るなら、画面は`merch-list`の値を使うか、API設計を変えるかを決める。計画では画面が`merch-list`を先に読み、その値を使う。
8. 文書のPRで直す。`docs/api.md`のグッズリストの行には自分の下書きの数が無いが、設計書のAPIの表には「自分の下書きの数も返す」とある。この計画は設計書に従い`myDraftCount`を返す。
9. 決定（論点mp-leave-cleanup、A）: この回では`prefix_sweeps`の表だけを作り、12時間後の片づけをQueuesへ流す受け手は作らない。受け手はグループの管理の回の受け入れ条件に移す。
10. 決定（論点mp-leave-cleanup、A）: この回では、担当を決める時点の`users`と`members`の確かめまでを実装し、既に担当になった人を抜ける処理で消す片づけは作らない。E-05の後半はグループの管理の回の受け入れ条件に移す。
11. 決定（論点mp-draft-concert-delete、A）: 公演を消す`batch()`で、誰の下書きでも、その公演を`owner`に持つ下書きを消す。写真があれば同じ`batch()`で画像キーを`object_deletions`へ入れる。`blockers`には数えない。確定のときに属する先が無ければ`not_found`にする扱いは、重なったときの守りとして残す。
12. B-07のうち、公演の日付を変えてもグッズリストを変えないことはこの計画で確かめる。公演のツアーをあとから変えるAPIは今無いので、外れたツアーグッズの欲しい数と担当の扱いは実装しない。ツアーを変えられるようにする回で決める。
13. 文書のPRで直す。要件の画像のAPIには署名付きURLと5分の期限が残り、データモデルとAPI設計の一部にも古い「URLを出す」前提の言い回しが残る。PR #420でADR-0008に追記済みなので、この計画はAPIを通す形に従う。
14. 文書のPRで直す。設計書には仮決定4つ（公演を消す守りと空のリストを消す文、画像は5分しまう、切り抜きは自作、画面の言い方）が残る。この計画はマージ済みの設計どおりに進める。
15. 決定（論点mp-r21-recount、A）: 確定の最後の`batch()`では枚数を数え直さない。枚数と操作回数は手順1で確保済みの予約とし、最後は`object_deletions`の有無と所属だけを確かめる。
