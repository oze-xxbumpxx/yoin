---
name: review-devin-pr
description: >
  Devinなど他のエージェントがIssueから作ったPRを、Claude Codeがレビューし、
  指摘 → Devinの修正 → 再レビューのループを上限付きで回す手順。open-taskでIssueを作って起動した後に
  wait-for-pr.mjsでPRを待ち、見つかって呼び戻されたとき、またはwait-for-pr-update.mjsで
  呼び戻されたときに使う。「PRができた」「DevinのPRをレビューして」と言われたときにも使う。
  DevinがIssueなしで自分から出したPR（知見・スキル・blueprintなど）も、wait-for-devin-pr.mjsや
  セッション開始時のフック（delegation-status）で見つかったら同じ手順でレビューする。
  セッション開始時に進行中の委譲の「次の動き」が出たとき（待機の起動し直し・レビュー・finalize）にも使う。
  コードは直さない。must / nitの指摘は自動でPRに投稿し、security / decisionはユーザーに渡す。
---

# 他エージェントのPRのレビューと修正ループ

記録の形式: `docs/claude-code/improvements/delegations/README.md`。

## セッションをまたぐとき

待機スクリプトは、このセッションの`run_in_background`なので、セッションが終わると一緒に止まる。
次のセッションの開始時に、フック（delegation-status）が委譲の記録（リポジトリの正 ∪ 状態ディレクトリの写し）とghから、
進行中の委譲ごとの次の動き（PR待ち・初回レビュー前・再レビュー・修正待ち・ユーザー待ち・finalize）と、
記録の無いIssueなしPR、未起票の昇格候補を出す。いつでも`node .claude/scripts/delegation.mjs status`で同じものを見られる。
ユーザーの今の依頼を優先し、区切りのよいところで、その行のとおりに待機を起動し直す・レビューする・finalizeする。
記録は写しにも書かれるので、別のworktreeのセッションで作った記録も、そのまま`review` / `finalize`できる。

## 委譲の始め方

管理Issueでの共通受付は使わない（手元のDevinだけなら、専用クローンのロックで二重の起動を防げるため）。Issueは直接作り、手元のDevinを起動する。

公開計画のタスク本文は`.github/ISSUE_TEMPLATE/devin-task.md`の節に沿って書く。「やること」「やらないこと」「完了条件」「テスト」「マージに必要な証拠」を入れ、Devinが依頼範囲を読める形にする。後続の修正は「元のPR」を書く。

既知の指摘は、関係する領域だけタスク本文の「既知の指摘」へ写す。すべての委譲に共通する予防は`devin-workflow`へ置く。

| 領域 | 予防の1行                                                                                                                                         | 出典                   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| E2E  | 日付は今日から数えて作り、年や日を決め打ちしない。要素は役割・見出し・ラベルで探し、クラス名で探さない。APIを模擬したら、外す条件をPRの説明に書く | 配布元の実績 |

1. 承認済みの計画（mainにマージされた`docs/implementation-plans/<機能名>.md`）に、`<!-- delegation-task:<タスク名> -->`から`<!-- /delegation-task -->`までの区間を1つずつ置く。本文には秘密や非公開の指摘を入れない。
2. `node .claude/scripts/delegation.mjs open-task docs/implementation-plans/<機能名>.md <機能名>:<タスク名> --title <題> --model <SWE-2.1の名前>`でIssueと委譲の記録を作る（名前は`devin models list`に出るもの。effortの付け方もその出力に合わせる）。本文の先頭に印（タスク名と本文のdigest）が入り、同じ印の開いたIssueがあれば作らずにその番号を返す。digestが違えば止まるので、計画を変えたら古いIssueを閉じてから作り直す。`--title`は`【実装・API】<やること>`の形にする（直下の`AGENTS.md`の「ブランチとPR」）。形が違うと作らずに止まる。
3. 専用クローンに前のプロセスや変更が残っていないか先に確認する。残っていたら捨てずにユーザーへ渡す。非公開prompt fileを0600で作る。SWE-2.1のeffortは難しさで選び、依頼時にユーザーへ伝える。
4. `node .claude/scripts/delegation-launch.mjs <Issue番号> --runner local --model <SWE-2.1の名前> --prompt-file <非公開ファイル> --clone <専用クローン>`で起動する。runner/modelは省かない。手元の起動はDevinのフォルダの信頼の確認を飛ばす（`--respect-workspace-trust false`）ので、新しい専用クローンでも人が`devin`を開いて信頼しなくてよい。クラウドは起動の確かめが済むまで使えない（`cloud_launch_verified:false`）。
   手元の起動は、Rexに「devin-<Issue番号>」のセッションを作り、その端末で対話の形のDevinを起動する（2026-12-25 大関さんの依頼でcmuxから移した）。大関さんはRexのサイドバーか⌘Kでそのセッションを選び、進み具合を見て、途中で話しかけられる。ブロックを閉じるかセッションを消すとDevinも止まる。Rexのサーバーが止まっていれば`rex new`が起動する。Rexに断られたときは、委譲を止めず、裏で起動し（`-p`）、結果の`surface_reason`に理由を残す。同じ端末の裏で`.claude/scripts/rex-close-on-merge.mjs`も動かす。これは2分ごとにIssueに紐づくPRを確かめ、見張りの起動のあとにマージされていて、紐づく開いたPRが無ければ、そのブロックを閉じる（2026-12-13 大関さんの依頼）。セッションに自分のブロックしか無ければ、セッションごと消す。ほかのブロックは閉じない。閉じるとクローンのロックは次の起動で取り直せる。マージせずに閉じたPRでは閉じない。14日たつと見張りだけが止まる。Devinが自分で終わると空のセッションが残ることがあり、次の起動のときに`devin-<番号>`の空のセッションを消す。
5. promptにはリポジトリ内での作業、`docs/agents/command-scope.md`（作業クローンの外への書き込み、`.git`のフックと設定の変更、AWS・Neon・Cognito・SSM・本番・結合検証への通信を、確認なしにしないこと。`--permission-mode dangerous`はこの範囲を広げない）、force push・ブランチ削除・履歴改変・mainへのpushの禁止、PR後の監視を含める。裏で起動したときの生ログは状態の置き場の`devin-logs/issue-<n>.log`（0600）に残る。Rexで起動したときは画面に出るので、このログは空になる。
6. 起動の結果は1行のJSONで出る。`running`ならセッションのIDが確定している。`surface`は起動した場所（`rex`か`background`）で、`rex`なら`rex_session`にセッションのIDが入る。`background`のときは、ユーザーに画面が無いことを伝える。`launch_unknown`やエラーでは、自動で起動し直さず、`devin list`とログで確かめてからユーザーに渡す。
7. `wait-for-pr.mjs <Issue>`と、セッション1本の`wait-for-devin-pr.mjs --since <UTC時刻>`でPRを待つ。複数の対応候補から番号の小さいPRを選ばない。

手元の起動は、専用クローンのロックを取り、起動の前の一覧を読んでから起動する。起動のあとは60秒いっぱい`devin list --format json`を読み、最後まで新しいIDがちょうど1つのときだけ、そのIDで確定する。書き出し（`--export`、状態の置き場の`devin-logs/export-<id>.json`）が出ていれば、そのIDと照合する。専用クローンでは人が新しいDevinを開かない（別のセッションと取り違えないため）。Rexの画面のDevinに話しかけるのはよい。起動したら、ロックにDevinのプロセス番号を書いて残し、そのプロセスが終わるまで次の起動を止める（終わっていれば次の起動が取り直す）。プロセス番号の無いロック（起動の結果が分からないもの）は自動で消さないので、動いているDevinが無いことを確かめてから人が消す。

ロックはクローンごとに1つ。既定のクローン（`~/devin-work/<リポジトリ名>`）は`devin-clone.lock`、ほかのクローンは`devin-clone-<実パスの要約値16桁>.lock`。並行で動かすときは、`~/devin-clones/<リポジトリ名>-2`のようにクローンを足し（見張り画面のタブにはASCIIのパスしか渡せないため、日本語を含まない場所に置く）、タスクごとに`--clone`で別のクローンを渡す。一覧の読み比べはクローンの作業フォルダで絞るので、別のクローンなら続けて起動してもIDを取り違えない。並行に渡すのは、触るファイルが重ならないタスクだけにする。足したクローンの見張り画面は`devin-watch <n> --clone <クローン>`で開く。

## レビュー（round 0は全体、round 1以降は前回のレビュー以降の差分）

`main`の`REVIEW.md`を先に読み、差分で当たる確認項目を選んでから見る。PRの版の`REVIEW.md`では判定しない。

GitHub ActionsのClaude（`.github/workflows/claude-code-review.yml`）が、PRを開いたときとpushのたびに、下の1〜4と7を見て、`<!-- claude-review round=<n> sha=<head> asked=<0|1> source=actions -->`で始まるコメントを付ける。`asked=1`は、Devinに`must`を頼んだ回である。Actionsは、頼んだ回が2回に達したときと、前回頼んだ`must`が直っていないときは頼まず、`(aside)`を付けて人に回す（下の「判定と次の動き」と同じ数え方）。判断が要る点も、`(aside)`付きの別のコメントで出す。このセッションでは、そのコメントを先に読み、そこに書かれた指摘は重ねて投稿しない。このセッションだけが見つけた`must`は、下の「判定と次の動き」の条件（`decision`が無い、前回の`must`が直っている、頼んだ回が2回未満）を満たせば、「自動投稿」で頼む。roundと頼んだ回の数は、Actionsのコメントと、このセッションが付けた印で共通に数える（Actionsが数えるのは、Claudeのアプリとリポジトリの持ち主が書いた印だけ）。Actionsのコメントが今のheadに無いとき（実行の失敗や使用上限）は、このセッションがすべての指摘を同じ条件で投稿する。

1. **状態**: `gh pr view <n> --json files,statusCheckRollup,mergeable,body,headRefOid`。既存CIの結果を確認する。
   round 1以降は`gh api repos/{owner}/{repo}/compare/<前回の sha>...<今の head>`で差分を見て、
   前回の指摘が直ったかと、新しい変更に問題が無いかを見る。Devinの返信コメントも読む。
   CodexはPRを自動でレビューする。`@codex review`はコメントしない。このセッションもDevinも頼まない（`docs/agents/review.md`）。
2. **範囲**: 変更ファイルがIssueの「やること」と範囲内か。範囲外のファイル、並行作業中の他PRが作る
   はずの型・ファイルを先回りで作っていないか。本文に`Closes #<Issue>`があるか。
3. **中身**: 設計書・試験計画と突き合わせる。名前・置き場所・型・エラーコード・応答の形。
   Issueに書いた申し送り（前のPRからの持ち越し）が守られているか。
   新しい画面を作るPRは、デザイン合意の番号が台帳の「大関さんの決定」にあり、見本の画像（`docs/design-assets/screens/<機能名>/`）とPRの「画面の記録」が、色・部品・並び・状態で食い違わないか。合意の無い新しい画面と、見本との食い違いは`must`にする（`docs/agents/screen-design.md`）。
4. **テスト**: 試験計画の観点IDがすべてあるか。テストが本当に本番と同じ組み立てで、その経路を通っているか
   （例: 素のHTTPサーバーで試して、フレームワークの例外の経路を通っていなかった。テストと本番で本文の読み取りの設定が違った）。
5. **セキュリティ**（認証・ログ・外部入力を触るPR）: 迂回できないか、秘密がログや応答に出ないか、
   テスト用の仕組みが本番に混ざらないか。疑わしければ一時的なworktreeで**実際に動かして再現**する。
   再現用のテストはコミットしない。worktreeは`git worktree remove`で片付ける。
   Testcontainersがイメージ取得で止まるときは、空の`config.json`を置いた`DOCKER_CONFIG`を指定し、
   サンドボックス外で実行する（Dockerの認証ヘルパーを避けるため）。
6. **衝突**: 並行PRが同じファイルを触っていないか。マージ順を提案する。
   DevinのPRに`logs/`の変更があれば、`scope-creep`の`must`にする（`devin-workflow` §5。並行PRの衝突の元）。
7. **検査の変更**: アプリのタスクのPRが`REVIEW.md`・`.github/workflows/`・`docs/tests/`を変えていたら`scope-creep`の`must`にする。既存の試験を消した・assertを弱めた箇所は、理由があっても「必ず見る」に挙げる。

## IssueなしPR（Devinが自分から出したPR）

クラウドのDevinは、作業の終わりに学んだことをスキルやblueprintに残すPRを自分から出すことがある。
対象は、`devin/`で始まるブランチのPRのうち、委譲の記録があるIssueに紐づかないもの。

1. **見つける**: `wait-for-devin-pr.mjs`が終了コード0で呼び戻したとき（出力のJSON行に`pr`）、
   またはセッション開始時のフック（delegation-status）が一覧を出したとき。終了コード3（時間切れ）は何もしない。
   待機は見つけると終わるので、見つかったPRの記録を下の2で作ってから、**同じ`--since`** で`run_in_background`で起動し直す
   （同じセッションで後から出るPRを拾うため。記録があるPRは通知しない）。
2. **記録**: `pr-<n>.yml`が無ければ`node .claude/scripts/delegation.mjs init pr-<n>`（題・作成日時・作成者をghから取る。
   作成者によるrunnerの推定は旧履歴の表示だけに使う）。
   既にあって`reviews`が空なら、前のセッションが中断したレビューなのでinitせずにその記録で続ける
   （セッション開始時の表示では「初回レビュー前」として出る）。
   以降の`review` / `finalize`も`pr-<n>`で指定する。
3. **レビュー**: 上の「レビュー」の1・5・6はそのまま。2〜4はIssueの代わりに次で見る。

   | 観点                                                                    | 見ること                                                                                                                                                                    |
   | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | 説明                                                                    | 何を・なぜ、どのタスク（Issue / PR）から得た知見か                                                                                                                          |
   | 範囲                                                                    | 説明と変更ファイルが合っているか。目的外の行を変えていないか（説明コメントを英語の定型文に置き換えるなど）。アプリのコードが混ざっていないか                           |
   | ハーネス（`.claude/`・`.agents/`・`.devin/`・`AGENTS.md`・`CLAUDE.md`） | **重点レビュー**。既存の規則・スキルと食い違わないか、重複していないか。blueprintのknowledgeは環境のコマンド参照だけで、規約や手順を書いていないか |
   | 事実                                                                    | 書かれたコマンド・環境変数・ポート・ファイルが実在し、正しいか                                                                                                              |
   | 秘密                                                                    | 秘密・環境変数の値・ローカルのパスが入っていないか（入っていたら`security`）                                                                                                |
   | 他リポジトリ                                                            | 他のリポジトリ専用のスキルや存在しない成果物を前提にしていないか                                                                                                                   |

4. **分類**: 既存の規則そのものを変える・食い違う内容は`decision`。事実の誤り（`knowledge-inaccurate`）・
   重複や置き場所の誤り（`harness-conflict`）・目的外の変更（`scope-creep`）は`must`。`Closes #N`が無いことは指摘しない。
5. 以降の「判定と次の動き」「自動投稿」「完了」は同じ（記録の指定は`pr-<n>`）。

## 指摘の分類

指摘ごとにseverityとcategory（kebab-case。語彙はdelegations/README.md。合うものがあれば新しく作らない）を付ける。

| severity   | 意味                                                                                                         | 扱い                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `must`     | 直さないとマージできない（設計書・試験計画との食い違い、テストが経路を通っていない、規約違反、`Closes`漏れ） | 自動投稿                                                                                     |
| `nit`      | 直した方がよいがマージを止めない                                                                             | `must`があれば同じコメントに入れる。`nit`だけなら投稿せず、後続Issueの案としてユーザーに渡す |
| `security` | 迂回・秘密の漏れ・権限の不備など、公開すると悪用の手がかりになる                                             | **投稿しない**。ユーザーに渡す                                                               |
| `decision` | 設計・範囲の判断が要る                                                                                       | 投稿しない。ユーザーに判断を仰ぐ                                                             |

- 認証・ログ・外部入力に関わる指摘は、まず`security`に当たるかを確かめる。**迷ったら`security`**。

## 複数レビューの突き合わせ

- Claude、`reviewer`、`security-reviewer`、Codex、Devin Reviewの指摘は、投稿前に根本原因と影響で重なりをまとめる。文言が違っても同じ不具合なら1件にし、最初に出したレビュアーと重なったレビュアーを記録する。
- 2つ以上の独立したレビュアーが同じ不具合を指したものを先に直してもらう。1つだけの指摘は、変更していないファイル（呼び出し側や既存の防御を含む）まで確かめ、再現できるものは確かめてから、指摘の分類の表の扱いで出す。確かめて根拠が無いものは投稿しないが、`security`に当たるものは既存の手順どおりユーザーに渡す。
- 投稿前にPRのコメントと差分を読み、既に同じ指摘が修正依頼として出ているものは重ねて投稿しない。Devin Reviewだけが出していて、まだ実装担当へ返っていないものは既出に数えない。Devin Reviewが直した指摘を、別の指摘として数えない。

## 判定と次の動き

上から順に見て、**最初に当てはまった行**に従う（上限と再指摘の判定を、投稿より先にする）。
自動投稿は`must`を頼んだ回（印の`asked=1`）で数えて2回まで。`must`の無いroundは数えない。

| 状況                             | verdict    | 動き                                                                                                                                                     |
| -------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `security`がある                 | `escalate` | 投稿しない。「セキュリティ指摘」の手順でユーザーに渡す。他の指摘の投稿も止める                                                                           |
| `decision`がある                 | `escalate` | 投稿しない（Actionsが`(aside)`で出していても、重ねて書かない）。選択肢と推奨を付けてユーザーに渡す                                                       |
| 前回投稿した`must`が直っていない | `escalate` | 投稿しない。モデルを上げる／Claudeが直す／Issueを分ける、の案を付けてユーザーに渡す                                                                      |
| `must`がある・頼んだ回が2回に達した | `escalate` | 同上（自動投稿の上限2回に達した）                                                                                                                     |
| `must`がある・頼んだ回が2回未満  | `fix`      | 下の「自動投稿」→ 更新を待つ                                                                                                                             |
| `must`なし                       | `merge`    | 下の「レビュー完了のコメント」を付ける。現在headへのClaudeのレビューを確認してから、ユーザーへマージ判断を渡す（`nit`は後続Issueの案として添える） |

`.github/workflows/claude-code-review.yml`または`.github/workflows/claude-review-exemption.yml`を変えるPRでは、`must`なしでも完了の印をマージの条件にしない。人が差分を見てマージする。PRの「マージに必要な証拠」に実行の記録が無いときは、呼び出し側へ「まだ」と返す。敵対確認が無いことは、マージを止めない（2026-12-11 ユーザーの判断）。

どの場合も、記録に追記する:
`node .claude/scripts/delegation.mjs review <Issue> --round <n> --sha <レビューした head> --verdict <merge|fix|escalate> [--posted] --finding '<severity>:<category>:<summary>' …`。
`security`のsummaryは自動で`(非公開)`になる。
summaryの先頭には、最初にその指摘を出したレビュアーを`[claude]` `[reviewer]` `[codex]` `[devin-review]`の形で付ける。誰の指摘が採用されたかを数え、3回続けて新しい指摘を出さないレビュアーを外すかどうかの材料にする（`docs/agents/review.md`）。再現手順を記録やログに書かない（公開リポジトリのため）。

## 自動投稿（`must` / `nit`）

`must`と同じ回の`nit`は、ユーザーの了承を都度取らずに投稿してよい。

1. 1回のレビューで1コメント。先頭に`<!-- claude-review round=<n> sha=<完全なhead SHA> asked=1 source=session -->`を入れる（Actionsが次の差分の起点と、頼んだ回の数を読むため）。指摘ごとに「何が起きるか → 期待 → 直し方の案」。
2. 本文に`(aside)`を入れない（Devinが対応しなくなる）。秘密・環境変数の値・ローカルのパスを書かない。
3. 範囲外の気づきは投稿しない（ユーザーに渡す）。
4. `gh pr comment <n> --body-file <file>`で投稿し、投稿時刻（`date -u +%Y-%m-%dT%H:%M:%SZ`）を控える。
5. Devinが監視中なら、投稿に対する修正を待つ。反応が無い場合もセッションを自動再起動しない。既存プロセス／セッションを読み取りで確かめ、結果不明はユーザーへ渡す。
6. `run_in_background`で`node .claude/scripts/wait-for-pr-update.mjs <PR> --since <投稿時刻> --sha <レビューした head>`を起動する。
   - 終了コード0: 更新あり。`ciConclusion`が`failure`なら、DevinがCIを直している途中のことがあるので、
     `--sha <その head>`でもう一度待つ（1回まで。続けて失敗したらユーザーに伝える）。`success` / `none`なら次のroundのレビューへ
   - 終了コード3: 時間切れ（既定4時間）→ ユーザーに伝える。Devinの反応（返信・コミット）が無いときは、監視が止まっている可能性も伝える
   - 終了コード4: PRが閉じた / マージされた → 「完了」へ

## レビュー完了のコメント

対象スレッドの解決と、行外指摘の確認を全件確かめる。`.github/workflows/claude-code-review.yml`または`.github/workflows/claude-review-exemption.yml`を変えるPRでは、`docs/agents/review.md`の免除条件を満たすときだけ、この完了の印をマージの条件にしない。`claude-review-finished`は完了の印にしない。免除範囲の再計算とguardの成功、人レビュー、実行の記録でマージ判断へ渡す。敵対確認が無いことは、マージを止めない（2026-12-11 ユーザーの判断）。

1. 完全な40桁のhead SHAを取得する。
2. `<!-- claude-review-done sha=<完全なSHA> verdict=<merge|fix|escalate> -->`を先頭に入れたコメントを`gh pr comment <PR> --body-file <ファイル>`で新規投稿する。指摘本文やsecurityの有無は書かない。
3. 間違いの修正やpush後の再レビューでは、前の完了を編集せず、新しい完了を投稿する。短いSHAは完了の印にしない。
4. マージ判断をユーザーへ渡す前に、現在のheadが完了の印のSHAと同じで、既存CIが通っていることを確かめる。Actionsの`claude-review-done`を使うときは、`.claude/scripts/verify-claude-review-receipt.mjs`でrun metadataと同じrunのログ証明を確かめる。ただし、`.github/workflows/claude-code-review.yml`または`.github/workflows/claude-review-exemption.yml`を変えるPRでは完了の印のSHA照合をせず、`docs/agents/review.md`の免除条件を自分で再計算し、そのheadで`Claude review exemption guard`の成功を`.claude/scripts/verify-claude-review-exemption.mjs`で確かめること、人が差分を見ること、PRの「マージに必要な証拠」に実行の記録があることを確かめる。敵対確認が無いことは、マージを止めない。PRのマージはユーザーが行う。
5. 完了の印の前に、Codexが今のheadを見たかを確かめる。PRのCodexの要約コメント（`<!-- codex-review-state:v1 … -->`）の`commit_sha`が、今のheadを指していること。CodexはPRを自動でレビューする。`@codex review`はコメントしない。このセッションもDevinも頼まない。指していなければ、完了の印を出さない。Codexが使用上限の返事を返したときは、ユーザーに一言知らせる。L0 / L1はClaude Codeと`reviewer`のレビューで進め、L2 / L3は上限が戻って自動のレビューが付くまで待つ（`docs/discussions/codex-review.md`の仮決定）。

## 直ったスレッドを解決済みにする

ユーザーがPRを開いたときに、どの指摘を見終わったかがわかるようにする。
GitHubは、解決済みにしたスレッドをチェックの印で表示する。

1. round 1以降のレビューで、行に付いたレビューのスレッド（Devinのレビューなど）を読み、直ったことを差分で確かめたものを解決済みにする。
   直っていないもの、確かめられないものは開いたままにする。ユーザーが自分で書いたスレッドは、ユーザーに任せて触らない。
2. スレッドの一覧（100件を超えても全部取るため`--paginate`で続きを読む）: `gh api graphql --paginate -f query='query($o:String!,$r:String!,$n:Int!,$endCursor:String){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:100,after:$endCursor){pageInfo{hasNextPage endCursor} nodes{id isResolved comments(first:1){nodes{author{login} path body}}}}}}}' -f o=<owner> -f r=<repo> -F n=<PR> --jq '.data.repository.pullRequest.reviewThreads.nodes[]'`。
3. 解決: `gh api graphql -f query='mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}' -f id=<スレッドのid>`。
4. 自分（Claude Code）のPRで指摘を直して返信したときも、返信のあとに同じ手順で解決済みにする。
5. 行に付かない指摘は解決済みにできない。全件を読んで確かめたことを、完了のコメントの前に確認する。

## セキュリティ指摘

PR・Issue・コメント・記録のどこにも詳細を書かない。`security`の指摘があることも書かない。ユーザーに渡し、経路を決めてもらう。推奨の順:

1. 未マージ（mainに入っていない）なら、ユーザーが復旧を判断した後、`delegation-launch.mjs`で修正のセッションを起動する。指摘の中身は非公開prompt fileだけで渡す。ログは0600で残す。
2. Devinの監視が止まっているか直せないときは、Devinの作業が終わっているのを確かめてから、Claudeが同じブランチにcommitする。
3. mainに入っている問題なら、GitHubのSecurity Advisory（非公開）で扱う。

修正がpushされたら、`wait-for-pr-update.mjs`で待って再レビューする（roundを1つ進める）。

## 完了（マージ・クローズの後）

1. `node .claude/scripts/delegation.mjs finalize <Issue>`（PRが見つからなければ`--pr <n>`。IssueなしPRは`finalize pr-<n>`）。
2. 記録はDevinのブランチにcommitしない。その日の締め（close-session）のPRに、finalizeした記録（`outcome`がmerged / closed）だけを入れる。
   進行中の記録は写しで次のセッションに引き継ぐので、コミットしない（別のworktreeのセッションと同じ記録を二重にコミットして、
   closeのPRどうしが衝突するのを避けるため）。写しが残らないクラウドのセッションでは、今までどおり進行中の記録もコミットする。
3. 改善候補の回数は、GitHubのレビューコメントで数える（`docs/agents/improvement.md`）。`delegation.mjs summary`の件数では候補にしない。同じ型が3回なら、`improvement-cycle.md`の手順で起票する。5タスク完了では始めない。

## 報告

- PRごとに「マージ可 / 手直し中（round n）/ ユーザーの判断が必要」を先に書き、根拠・再現結果・後続への申し送りを続ける。
- マージはユーザーが行う。Claude Codeはマージしない。
- 衝突の解消を頼まれたら、worktreeでmainを取り込み、両方の記述を残して解消し、lint・型・テストを通してからpushする。
  修正中のエージェントがいるブランチには、同時にコミットしない。
