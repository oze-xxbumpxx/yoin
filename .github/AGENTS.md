# .github

毎回守る決まりは、リポジトリ直下の`AGENTS.md`。レビューの手順の全文は`docs/agents/review.md`。

- `.github/workflows/`とPRの雛形は、検査そのものである。アプリのコードと別のPRにする。
- `claude-code-review.yml`は、PRを開いたとき、下書きを解除したとき、追加のpushのたびに動く。pushのあとは前回のレビューからの差分を見る。下書きとforkは除く。ラベル`skip-claude-review`は、文書だけのPRに付けてよい。文書以外が1件でもあると、ラベルが付いていてもレビューは動く。文書の範囲は`docs/agents/review.md`。
- `.github/workflows/claude-code-review.yml`または`.github/workflows/claude-review-exemption.yml`を変えたPRでは、actionは既定ブランチと内容が一致するまでレビューを飛ばす。飛ばしているあいだ、ジョブは成功になるが、レビュー成功の完了印にはしない。完了印の免除が使えるのは、変更ファイルがworkflowと検査まわりだけのPRに限る。範囲と確認方法は`docs/agents/review.md`。このPRのマージ判定は、`Claude review exemption guard`の成功と範囲の再計算、人レビュー、PRの「マージに必要な証拠」の実行の記録で行う。敵対確認が無いことは、マージを止めない。
- `merge-evidence.yml`は、PR本文の「マージに必要な証拠」の節が無い、または空なら失敗する。中身の正しさは見ない。HTMLコメントだけは空とみなす。`<!-- CURSOR_AGENT_PR_BODY_END -->`より後と、cursor.comへの自動の末尾リンクは、節の中身に数えない。
- `app-harness-separation.yml`は、アプリの変更と検査・ハーネス・CIの変更が同じPRに混ざっていたら失敗する。判定は`workflow_run`で既定ブランチのworkflowとスクリプトを使い、PRのheadは実行しない。`pull_request_target`は使わない。
- Issueにその節が無いときは、`.github/ISSUE_TEMPLATE/devin-task.md`の項目を結果つきで書く。該当しなければ「対象外」と理由を書く。これで節は空にならない。
- 元のIssueにその節が無く、このPRにも節を置けないときは、ラベル`skip-merge-evidence`を付ける。検査は失敗しない。
