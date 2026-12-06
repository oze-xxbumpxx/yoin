# 論点の記録: 検証パイプライン

- 機能名: verification-pipeline
- 確認のページ: （まだ無い）
- 進み具合: docs/discussions/verification-pipeline.progress.json
- 置き換えた論点: adopt-plan（verification-pipeline/auto-merge-tests-only）

## 背景

依頼された検証の設計を、yoinの1つの本番に合わせて段階にする。資料は`docs/verification/pipeline.md`。本番のWorkerは1つで、マージは人が行っている。選んだ利用者だけに先に出す配信と、率を見て戻す仕組みは、この規模では作らない。文書を自動マージの対象にする部分は、2026-12-07の`auto-merge-tests-only`で置き換えた。

## 前提

- 必須にしている検査の名前は、依頼のとおり`Quality`と`マージに必要な証拠`。この実行では、rulesetの一覧APIは0件で、ブランチ保護のAPIは403だった。
- リポジトリは公開（`visibility`は`public`）。
- 実装はDevin、レビューはClaudeとCodex、マージは持ち主（`docs/agents/roles.md`）。
- 同じ検査を3回直しても落ちたら人に渡す決定は、そのまま使う（`verification-loop/escalate-after-three`）。
- APIの形はZodだけで、OpenAPIは作らない（`api-design/contract-source`）。性質の試験にfast-checkを使う決定はある（`verification-loop/property-tests`）。どちらも、依存にも試験にもまだ無い。
- 本番は1つ（`first-slice-cloudflare/fs-env`）。配置の設計は`void deploy`だが、`.github/workflows/deploy.yml`はまだ無い。

## 論点

### 検証の次の案を、どの範囲にするか

<!-- id: adopt-plan -->

- 工程: 設計
- 種類: 設計
- 優先度: 中
- 状態: 決定
- 領域: 設計判断
- なぜ今: 検査を足す前に、作らないものと、最初の自動マージの範囲を1つの資料に固定する。
- 根拠: 上の前提。戻しにくい変更は人が見る（`docs/agents/review.md`）。2026-12-05に、持ち主が資料の既定の答えをすべて採用した。
- 選択肢:
  - A) `docs/verification/pipeline.md`の段階で進める。選んだ利用者だけに先に出す配信と、自動の戻しは作らない。自動マージは試験と、決まり以外の文書から始める。新しい検査役は、合否と理由と場所だけを書く。今のClaudeのレビュー文は残す。Codexは自動で見て、`@codex review`は呼ばない
    - 利点: 今のQualityと、人のマージを壊さずに足せる
    - 欠点: 発表の形より、自動で通る範囲が狭い
  - B) 発表の形のまま、先出しの配信と自動の戻しも作り、今のClaudeのレビュー文を合否だけに置き換える
    - 利点: 依頼の項目を一度に揃える
    - 欠点: 配信先が1つのWorkerしか無く、今のレビューの決定と食い違う
  - C) 資料は置かず、今のQualityと人のマージのままにする
    - 利点: 変えるファイルが無い
    - 欠点: 行数の上限も、自動マージの条件も、リポジトリに残らない
- 推奨: A（配信先が1つで、マージはいま人がしているため）
- 決定: A
- 推奨と同じか: 同じ
- 選ばなかった理由: B（配信先が1つしか無く、今のレビュー文の置き換えが今の決定と食い違う）、C（行数の上限も自動マージの条件も残らない）
- 反映先: docs/verification/pipeline.md
- 決めた日: 2026-12-05

### 自動マージの対象を、試験だけにするか

<!-- id: auto-merge-tests-only -->

- 工程: 設計
- 種類: 設計
- 優先度: 中
- 状態: 決定
- 領域: 設計判断
- なぜ今: 文書を除外リストで一部だけ止めると、`docs/AGENTS.md`や`docs/claude-code/`や`docs/data-model.md`が自動マージに残る。
- 根拠: 2026-12-07に、持ち主が監査のF3を承認した。2026-12-05の`adopt-plan`のうち、文書を対象にする部分を置き換える。
- 選択肢:
  - A) 自動マージの対象は試験だけにする。`docs/**`はすべて対象外である。先出しの配信と自動の戻しは作らない。新しい検査役は、合否と理由と場所だけを書く。今のClaudeのレビュー文は残す。Codexは自動で見て、`@codex review`は呼ばない。変数`AUTO_MERGE_ENABLED`は作らない
    - 利点: あとからAIが読む文書を、自動では入れない
    - 欠点: 決まり以外の文書も、人がマージする
  - B) 2026-12-05のまま、決まり以外の文書は自動マージする
    - 利点: 文書だけのPRを人が見なくてよい
    - 欠点: 作業の決まりに近い文書が、除外リストの外に残る
- 推奨: A（文書は人が見るため）
- 決定: A
- 推奨と同じか: 同じ
- 選ばなかった理由: B（`docs/AGENTS.md`などが自動マージに残る）
- 反映先: docs/verification/pipeline.md、scripts/auto-merge-eligibility.mjs、docs/agents/improvement.md
- 決めた日: 2026-12-07

### 見逃しと誤検知を、どう数えるか

<!-- id: count-escapes -->

- 工程: 設計
- 種類: 設計
- 優先度: 中
- 状態: 決定
- 領域: 設計判断
- なぜ今: 範囲を広げる前に、数を人が書かなくても残る形に固定する。
- 根拠: 2026-12-05に、持ち主が数え方を承認した。`docs/verification/pipeline.md`の段階4。
- 選択肢:
  - A) 機械が数える。見逃しの候補は、マージから14日以内の`fix:`、`fix(`、`Revert`、`revert:`で、同じファイルを1つ以上変えたPRである。ラベル`not-escape`が無い限り数える。規則で見えない分は、任意のIssueも数える。誤検知は、同じコミットで`Quality`が失敗したあと再実行で成功したものと、ラベル`false-positive`である。`size-exception`は数えない。広げる月は、見逃し0件、誤検知率20%以下、`Quality`が失敗したPRが5件以上、見本の見逃し0件である。見逃し0件の判定は、測る月が終わってから14日後にする。月の終わりにマージされたPRも、14日を全部数える。広げるかは持ち主が決める。この段階では変数を作らない
    - 利点: 何もしない月は、範囲を広げない
    - 欠点: 題が`fix`で始まらない直しは、人がIssueを書かないと残らない
  - B) 人がIssueとラベルを付けたものだけを数える
    - 利点: 機械の規則が要らない
    - 欠点: 人が書かないと、見逃しが0件のまま範囲が広がる
  - C) 見本の率だけを数え、マージ済みのPRは見ない
    - 利点: 数える対象が小さい
    - 欠点: 通ってマージされた変更を、見逃しにできない
- 推奨: A（何もしない月でも、見逃しを残すため）
- 決定: A
- 推奨と同じか: 同じ
- 選ばなかった理由: B（人が書かないと数が残らず、何もしない月が緩む）、C（通ってマージされた変更を見逃しにできない）
- 反映先: docs/verification/pipeline.md、.github/ISSUE_TEMPLATE/verification-escape.md
- 決めた日: 2026-12-05

### 今のClaudeのレビュー文を、合否だけに置き換えるか

<!-- id: claude-review-shape -->

- 工程: 設計
- 種類: 設計
- 優先度: 低
- 状態: 後の工程へ
- なぜ今: 段階3の前に、今のレビュー文をこの資料では変えないと残す。
- 根拠: `docs/discussions/codex-review.md`の`claude-auto-scope`。`.github/workflows/claude-code-review.yml`は日本語の説明を書く。
- 反映先: 置き換えは、段階3のあとで別の問いとして出す
