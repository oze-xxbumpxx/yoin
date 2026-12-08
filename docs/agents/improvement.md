# 振り返りと改善

もとはリポジトリ直下の`AGENTS.md`の「振り返りと改善」。中身は移しただけで、決まりは変えていない。

## 振り返りと改善

tomotabiでは改善のサイクルを休眠にしたが、yoinでは回す。ただし、1回の失敗でスキルを変えない。

1. L2 / L3のPRがマージされたら、`reflect-task`で`docs/claude-code/improvements/candidates/<task-id>.md`に振り返りを書く。観測した事象と発生回数だけを短く書く。
2. 設計の工程を閉じたときも、同じ形で振り返りを1本書く。設計はclaude.aiのプロジェクトで進むので、工程を閉じるPRを出すセッションが書く。
3. 回数の根拠は、GitHubのレビューコメントである。日曜レトロでは、`sprint-review`がそのコメントを読む。委譲記録（`docs/claude-code/improvements/delegations/`）に残すことはしてよい。その件数では数えない。
4. 同じ型の事象が3回に達したら、改善候補にする。`docs/claude-code/improvements/improvement-backlog.md`に起票し、直し方をユーザーに出す。回数に達していないものは留め置きの表に回数だけ足す。日曜レトロで`REVIEW.md`の追記を提案するときも、同じ3回を使う。週次の提案はレトロに残し、バックログには重ねて起票しない。5タスク完了では始めない。セキュリティの指摘はPRに書かないので、この回数には入らない。
5. ユーザーが採用したら、`improve-harness`の手順でスキルやルールに一文足し、PRにする。足したあとに同じ型が減ったかを、次の振り返りで数える。

## 自動マージの範囲

範囲を広げるのは、測る月の条件を満たしたあとだけである。いま自動マージの対象にしている分類は、作者が許可リストにあり、baseが`main`で、同じリポジトリから出た試験だけのPRである。文書と安全を守る試験は対象外である。

ファイルの削除、試験の行を減らす変更、400行を超える変更も対象外である。下書きと、ラベル`no-auto-merge`、`size-exception`、`skip-claude-review`、`skip-merge-evidence`、`repair-stop`があるPRも対象外である。

ラベル`automerge-ok`が無いPRも対象外である。リポジトリ変数`AUTO_MERGE_REQUIRE_LABEL`が小文字の`false`のときだけ、この条件を外す。無い、空、`FALSE`、`False`を含むそれ以外では必須のままである。この資料では、その変数も作らない。

最初に変数`AUTO_MERGE_ENABLED`を作って`true`にするのは、その試験だけのPRを動かす残りである。新しい分類を足すことではない。この資料では変数を作らない。許可リストも変えない。

測る月は、数え方の資料と週次の集計が両方`main`に入った日から30日である。週次の集計は`.github/workflows/verification-report.yml`にあり、[#224](https://github.com/oze-xxbumpxx/yoin/pull/224)で`main`に入った。日曜09:00（日本時間）に動き、ラベル`verification-report`のIssueを1件作る。最初のIssueは2026-12-13である。数の定義は`docs/verification/pipeline.md`の段階4に書く。

最初に変数を作る前の試しは、`docs/verification/pipeline.md`の「案: 変数をいつ作るか」に書く。この資料では変数を作らない。

次の4つがそろったときだけ、持ち主が広げるかを決める。1つでも欠けたら、広げない。

- 見逃しが0件。候補は機械が数える。あとの`fix:`、`fix(`、`Revert`、`revert:`のPRにラベル`not-escape`が無い限り、候補は見逃しである。
- 誤検知率が20%以下。
- その月に`Quality`が失敗したPRが5件以上。
- 見本の見逃しが0件。

1か月に広げる分類は1つである。範囲を広げるPRは、自動マージしない。workflow、この資料、判定の関数を変えるためである。

広げたあとに止めるときは、次の順で戻す。

1. 変数`AUTO_MERGE_ENABLED`を`false`にするか、変数を消す。無いときはオフである。
2. 止めるPRに、ラベル`no-auto-merge`を付ける。
3. 許可リストを広げたPRをrevertする。
4. 次の1か月は、広げた分類を自動マージの対象にしない。
