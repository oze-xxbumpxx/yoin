# レビューの比較と週次集計

1. 全履歴のある作業クローンで、設計書の5件から各版30問を作る。休眠中の配布用データは使わない。
2. 別々のセッションで1問ずつ確認し、同じモデルを使った回答を採点する。必須CIには追加しない。
3. 週次集計の末尾でPR情報を読む。既存の改善候補の回数には足さない。4週後に同じ変更区分同士で比較する。

## 比較を試す

リポジトリ直下で次を実行する。例は過去の異なるREVIEW.mdの版。出力にはソースを含むのでコミットしない。出力先は毎回新しくする。

```sh
node .claude/scripts/review-comparison.mjs prepare 920ac31 ba618bb .review-trial
node .claude/scripts/review-comparison.mjs score .review-trial/key.json .review-trial/answers.json
```

2行目を実行する前に、各txtの本文だけをレビューに渡す。採点者はkey.jsonのidとcommitを設計書の表に照らし、answers.jsonのmodelにモデルの版、flaggedに対象の問題を指摘したかを真偽値で記入する。別件の指摘は数えない。結果は旧版、新版の順。missedは修正前15件の見逃し、falsePositiveは修正後15件の誤指摘。小標本なので合否判定には使わない。

## 週次の使い方

通常は既存のsprint-summary.shで出る。単独なら次のとおり。

```sh
node .claude/scripts/weekly-review.mjs 2026-12-06 2026-12-12
```

ghでmainを取得し、手元の全履歴と照合する。再現時はREVIEW_MAIN_SHAに当時の40桁のSHAを指定できる。標準形式のマージコミットが対象。PR検索は期間の前日から最大200件。取得PR数が母数より少ない場合は期間を分割する。レビューが無いPRは中央値から除く。停止ラベルは現在値で、過去の停止回数を示さない。

原因を確認したら3番目の引数にJSONファイルを渡す。週次スクリプトではREVIEW_CAUSES_FILEを指定する。例は {"123":["a","a","b"],"124":[]} 。同じPRで別のAIが同じ原因を挙げたら同じIDにする。例では確認済み2件、原因2件。未確認PRはキーごと省く。本文や機密情報は書かない。
