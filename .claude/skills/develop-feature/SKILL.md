---
name: develop-feature
description: >
  機能の追加・仕様変更・バグ修正の設計とレビューを、このセッションで進める。
  変更レベルの分類、問い、要件、設計までを同じ文脈で行う。実装はDevinが行う。
  検証だけ reviewer と（条件を満たすとき）security-reviewer に渡す。
  調査だけの質問、文言だけの修正、DevinのPRレビュー、セッションの締めでは使わない。
---

# 機能をこのセッションで進める

実装はDevinが行う。Claude Codeは設計とレビューを行う。L0は読んで答える。問い、要件、設計書と、DevinのPRのレビューは、このセッションが進める。L1のコードも、L2 / L3の実装計画・試験計画・実装も、Devinに渡す（`docs/agents/how-we-work.md`）。子エージェント（`reviewer`、`security-reviewer`、広い探索）に渡すのは、検証と探索だけである。振り返りは、L2 / L3のPRがマージされたあと、このセッションが書く。

役割の一覧は[agent-responsibilities.md](../../../docs/claude-code/agent-responsibilities.md)。検証役を起動する条件と、契約の節を書く条件は[orchestration-policy.md](../../../docs/claude-code/orchestration-policy.md)。完了の定義は[definition-of-done.md](../../../docs/claude-code/definition-of-done.md)。

## 起動してよい子エージェント

- `reviewer`。実装のあと。品質と整合性。コードは直させない。
- `security-reviewer`。orchestration-policyの「必ず起動する」に当たるとき。`reviewer`と並行してよい。
- 広い探索。ファイルを広く探すときだけ。当たった場所と結論だけを持ち帰らせる。起動方法は下の「ツールごとの起動方法」に従う。

`orchestrator`、`architecture-designer`、`implementation-planner`、`test-designer`、`implementer`、`reflection-agent`、`agent-evaluator`、`agent-improvement-manager`は定義が無い。起動しない。

## 手順

1. [classify-change](../classify-change/SKILL.md)でレベルを決める。判定、理由、ユーザー承認の要否、作らない成果物を短く示す。
2. `feature-name`（kebab-case）を決める。L2/L3だけ`.claude/state/current-feature`に1行で書く。続けて`node .claude/scripts/discussion.mjs init <feature-name> --level L2|L3 --title <機能の名前>`を実行する。
3. L0は読んで答える。実装しない。子に渡せるのは広い探索だけ。
4. L1は設計書を作らない。コードはDevinが実装する。このセッションは、直す範囲をIssueに書いて渡し、PRは[review-devin-pr](../review-devin-pr/SKILL.md)でレビューする。`security-reviewer`は起動しない。
5. L2/L3はコードを変える前に、次をこのセッションで書く。
   - [ask-questions](../ask-questions/SKILL.md)。優先度が高い問いを出して、答えが来るまで該当の節を書かない。
   - L3は[create-requirements-document](../create-requirements-document/SKILL.md)。
   - [create-design-document](../create-design-document/SKILL.md)。契約が変わる条件はorchestration-policy。外部入出力か大量データを扱うL3は、設計書の性能の節を厚く書く。
   - 新しい画面があれば、設計の承認の前に、見本の絵つきのボードで大関さんとデザインを合意する。合意は論点の記録に「決定」で残し、見本の画像を`docs/design-assets/screens/<機能名>/`に置いて、設計書と同じPRに入れる（`docs/agents/screen-design.md`）。
   - ユーザーの設計承認を待つ。承認の前にアプリのコードを変えない。
6. L2/L3は設計の承認のあと、実装計画・試験計画・実装をDevinに委譲する（`docs/agents/how-we-work.md`）。承認済みの設計書を起点に、実装計画と試験計画を頼むIssueを作る。Issueには、[create-implementation-plan](../create-implementation-plan/SKILL.md)と[create-test-plan](../create-test-plan/SKILL.md)の手順で書くこと、分け方の表にタスクごとの主に触るファイルとeffortを書くこと、委譲する各タスクの本文を`<!-- delegation-task:<タスク名> -->`と`<!-- /delegation-task -->`で囲むこと（`delegation.mjs open-task`が読む区間）、各タスクの本文に「- 新しい画面:」の1行を書くこと（`docs/agents/screen-design.md`）、PRの本文に`Closes #<Issue番号>`を書くことを入れる。Issueを作ったら`node .claude/scripts/delegation.mjs init <Issue番号> --model <SWE-2.1の名前>`で委譲の記録を作る（名前は`devin models list`に出るもの）。計画がマージされたら、実装のタスクを[review-devin-pr](../review-devin-pr/SKILL.md)の手順で委譲し、DevinのPRも同じ手順でレビューする。
7. 実装のあとのレビューは[review-devin-pr](../review-devin-pr/SKILL.md)に従う。このセッションはコードを直さない。
8. `security-reviewer`を起動しなかったL2は、省略理由を報告に1行書く。判断に迷うときは起動する。
9. 改善サイクルは`docs/agents/improvement.md`に従う。L2/L3のPRがマージされたら、このセッションが[reflect-task](../reflect-task/SKILL.md)を読んで振り返りを書く。
10. 品質コマンドは実在するものだけ。報告の粒度は`docs/agents/roles.md`の作業分担（L2/L3は何を・なぜ・別案、L1は3行、L0は省略）。

## 検証役への渡し方

目的、対象範囲、対象外、参照ファイル、返してほしい形（指摘の表と、見なかった範囲）だけを渡す。設計の全文や調査の経過は貼らない。検証役はコードを直さない。

## ツールごとの起動方法

- Claude Codeは`.claude/agents/reviewer.md`と`security-reviewer.md`の定義を起動し、モデルは各定義の`model`に従う。広い探索は組み込みの`Explore`を`haiku`で起動する。`CLAUDE_CODE_SUBAGENT_MODEL`は設定しない。L3の方針決めではFableへの切り替えを提案してよい。切り替えはユーザーが行う。
- 子エージェント機能が利用できなければ、その制約と自己点検の範囲を報告する。独立レビュー済みとは扱わない。広い検索を検証役にやらせない。
