# レビュー

もとはリポジトリ直下の`AGENTS.md`の「レビュー」。中身は移しただけで、決まりは変えていない。毎回のレビュー基準（`## Code Review Rules`）は直下の`AGENTS.md`に残している。2026-11-27に、ADR-0008（AWSとNeonからCloudflareへ移す）に合わせて、AWSとNeonの言葉をCloudflareの言葉に直した。

## レビュー

### 誰が見るか

- レビュアーは全員、`main`にある`REVIEW.md`を読んで見る。何を重点的に見るかと、差分で当てる確認項目はそこに書く。レビュアーを増やして見落としを減らすのでなく、`REVIEW.md`を直して減らす（2026-11-18 ユーザーの判断）。
- 検査そのもの（`REVIEW.md`、`.github/workflows/`、`docs/tests/`の試験の観点、ハーネス）を変えるときは、アプリのコードと別のPRにする。変更が自分を判定する検査を書き換えられないようにするため。
- 設計の工程（ADR・データモデル・要件と設計書）は、承認の前に反例を探す敵対的レビューを待たない（2026-12-11 ユーザーの判断）。
- コードのPRは、Claude Code本人・`reviewer`・（条件を満たすとき）`security-reviewer`を並べて見る。DevinのPRはDevin Reviewにも見せる。Devin Reviewは、最近のPR（#261〜#265）にレビューを付けている。
- 文書だけのPRは、ラベル`skip-claude-review`を付けてよい。文書だけと判定したとき、GitHub ActionsのClaudeレビューのジョブ`security`は動かない。
- 文書以外が1件でもあると、ラベルが付いていてもレビューは動く。判定はベースブランチの`.claude/scripts/skip-claude-review-docs.mjs`が行う。PRの版は使わない。
- 文書は、`docs/`の下と、コードの置き場の外にある`.md`である。コードの置き場は`apps/`、`src/`、`routes/`、`pages/`、`crons/`、`db/`、`scripts/`、`tests/`、`.github/workflows/`、`.claude/scripts/`、`.claude/hooks/`、`.claude/lib/`、`.claude/tests/`である。
- 敵対確認が無いことは、マージを止めない（2026-12-11 ユーザーの判断）。品質・セキュリティBotへの依頼が無いこと、結果が無いこと、確認したhead SHAが無いことは、マージ不可の理由にしない。Issue #267で記録した頼み忘れは、この条件をやめることで閉じる。常設のレビュアーは増やさず、pstackの`interrogate`はレビュー手順に組み込まない。
- マージ可判定は、PRの「マージに必要な証拠」に、その変更を実際に動かした記録があるかを見る。記録が無いときは「まだ（実行の記録が無い）」とする。記録は、実行したコマンドとその結果、試験の結果である。画面や操作の流れを変えたPRは、画面の記録か、E2Eか結合試験の実行結果を書く。画面の記録は、CIの「PR media」がPRのコメントに貼る画像と動きのGIFでもよい（直下の`AGENTS.md`の「ブランチとPR」）。migrationを変えたPRは、手元のD1に流した記録を書く。文書だけのPRは、品質ゲートの結果か、「対象外」と理由の短い記録で足りる。
- 同じ節に、試験が保証することと、試験が保証しないことを書く。この2行が無いときは「まだ」とする。文書だけのPRは、保証しないことを「画面とデータの動きは変えていない」と書けば足りる。見出しだけの行は、記録にしない。
- CodexはPRを自動でレビューする。レビューは付くとは限らない（best-effort）。付かないことは、マージを止めない。誰も`@codex review`とコメントしない。ボットが開いたPRも同じである。設定はリポジトリの外にあり、直下の`AGENTS.md`の「Code Review Rules」を読む。
- 見直しで新しい指摘が出たら、同じDevinが直す。同じ型の指摘がくり返し出るときは、その場の直しだけで済ませず、原因を直す。
- マージ判断をユーザーへ渡す前に、どのPRも現在headの完全SHAに対するClaudeの完了のコメントがあることを確かめる。短いSHAは完了の印にしない。`claude-review-finished`は完了の印にしない。Actionsの`claude-review-done`は、先頭行が`<!-- claude-review-done sha=<完全なSHA> base=<base branchの現在の先頭SHA> source=actions result=success run=<run id> -->`で、同じshaのメインコメントがあり、run idがそのshaへの`pull_request`の`Claude Review`実行で、workflowのpathが`.github/workflows/claude-code-review.yml`、conclusionが`success`で、run metadataの`pull_requests`が対象PRを含み（`pull_requests`が空のときは、同じリポジトリのブランチから出たPRで、runの`head_branch`とhead repositoryがPRと一致し、PRの今のheadがrunの`head_sha`と同じこと）、そのrunの完了投稿stepのログ（GitHubがstepごとのログを返さないときは、ジョブ全体のログのうち、jobs APIの時刻で前のstepの終わりの1秒あとから完了投稿stepの終わりの1秒あとまでの行）に`claude-review-receipt sha=<完全なSHA> pr=<PR番号> base=<base branchの現在の先頭SHA> run=<同じrun id> result=success`があるものだけを成功とみなす。確認には`.claude/scripts/verify-claude-review-receipt.mjs`を使う。run idやコメントの文言だけでは成功とみなさない。証明は完了コメントを投稿できたrunだけが出す。base branchが進んだあとは、同じheadでもClaude Reviewを再実行するかPRを開き直して、その時点のbase先頭の証明を取り直す。Codexのレビューが現在headに無いことは、L2 / L3も含めてマージを止めない。
- `.github/workflows/claude-code-review.yml`または`.github/workflows/claude-review-exemption.yml`を変えるPRでも、Actionsレビューの完了印を免除できるのは、変更ファイル（renameは旧パスも含む）が次の範囲だけのPRである。`.github/workflows/claude-code-review.yml`、`.github/workflows/claude-review-exemption.yml`、`.github/AGENTS.md`、`.claude/`、`.agents/`、`docs/`、`AGENTS.md`、`CLAUDE.md`、`REVIEW.md`。ほかのworkflowや`.github/CODEOWNERS`は免除しない。アプリのコード、リポジトリ直下の`scripts/`と`tests/`、`package.json`などが1件でも混ざるPRは免除しない。
- 機械事前判定は、マージ権限を持たない省力化の入力である。必須checkのrunログに出るPR番号・head・baseは、PRがworkflowや試験出力を書き換えれば偽装できるため、マージ可判定Botはその値だけを信用しない。必須checkのrun時点のbase SHAとPRの現在のbase SHAが違うときはfail closedとし、base更新後は新しいpushまたはPRの開き直しで証明を取り直す。
- 免除の確認は、PRが書き換えられない`workflow_run`の`Claude review exemption guard`で行う。マージ判断は、現在headの完全SHAと現在のファイル一覧を自分で確かめ、対象の2つのworkflowのどちらかを変えていること、アプリのコードや許可外のファイルが無いこと、そのheadでこのguardの`workflow_run`または回復用`workflow_dispatch`実行が成功し、`.claude/scripts/verify-claude-review-exemption.mjs`でrun metadataとrunログの`claude-review-exemption-receipt`が現在head・PR番号・再計算したdigest・trigger時のbase SHAと一致し、run metadataの`head_sha`もそのbase SHAであることを確かめる。guardが残す`claude-review-exemption`コメントはrunを見つける手がかりで、コメントだけを根拠にしない。`files_sha256`は、重複を除いてJavaScriptの`sort()`で並べたファイル名を`JSON.stringify`した配列文字列のSHA-256（hex）である。shaかdigestが現在と合わない、guardが失敗している、runログの証明が無い、ファイル一覧がGitHub APIの上限3000件に達する、または対象の範囲を外れるときは免除しない。`Claude Review`が起動しない変更や、fork PRで`pull_requests`が空のために自動runが無いときは、権限のある人がguardを`workflow_dispatch`で現在headに対して起動する。免除できるときは、ActionsのClaudeレビューは既定ブランチと一致するまで動かないので、この完了コメントをマージの条件にしない。代わりに、人が差分を見ることと、PRの「マージに必要な証拠」に実行の記録があることをマージ判断の条件にする（2026-12-11 ユーザーの判断）。敵対確認が無いことは、マージを止めない。

### 人がじっくり見る変更

間違えたときに戻しにくい変更は、人が差分を見る。すぐ戻せる変更は、Devin ReviewやCodexのレビューと、実在する検査に任せる。マージするかどうかは、これまでどおり人が判断する（`docs/agents/roles.md`のゲート）。

見る範囲は、触ったファイルで決める。説明に書いていなくても、ファイルが下の範囲なら人が見る。

根拠は`docs/reviews/human-review-sources.md`。

人が差分を見るのは、次である。2026-11-27にADR-0008でAWSとNeonをCloudflareに替えたので、各項目もCloudflareの言葉で書く。

- 認証と権限。Better Authのパスキーとセッション、`users.status`の確認、グループのメンバーであることの確認（`docs/architecture.md`、`docs/api.md`）。招待リンクを通らないログインだけでは、ユーザーは作られない。将来は`src/contexts/group/`と、VoidのAPIの置き場所`routes/`。
- お金を受け取る処理。いまは無い。PR/FAQの「やらないこと」に、決済と割り勘の精算がある。足すときは、その変更を人が見る。
- DBの構造を変える変更と、データを消す処理。D1へ流すdrizzle-kitのSQL。テーブル定義は各文脈の`infrastructure/`（例は`src/contexts/group/infrastructure/`）。SQLのファイルは`src/contexts/`の外に置く（ADR-0004の決定2）。SQLを置くディレクトリの名前は、まだ決めていない。D1で過去の時点に戻せるのは、無料プランの7日までである（ADR-0008）。戻すときの手順は`docs/data-model.md`の「D1を過去の時点に戻したとき」。解散・退会・外すは、将来`src/usecases/disband-group/`、`src/usecases/withdraw-user/`と、Queuesの受け手（処理の分け方はADR-0002の決定5、決定6、動かし方はデータモデルのR23）。
- 個人の情報。`groups.users`の表示名、Better Authのユーザーとパスキー、通知先の`endpoint`（`docs/data-model.md`）。ログに名前、メールアドレス、内容を書かない決まりも、ここである。
- CI、デプロイ、インフラの設定。`.github/workflows/`には、Claudeのレビュー（`claude-code-review.yml`）と品質確認（`ci.yml`）がある。品質確認はPRと`main`へのpushで動く。ハーネス試験、lint（文脈の境界を含む）、型チェック、Vitestを実行する。対象があればPWAをビルドし、成果物に試験専用のコードや値が入っていないかも調べる。本番には配置しない。Voidの設定と、D1・R2・Queues・Cronの定義、無料プランの上限とR2の費用（データモデルのR25）も、ここに含める。`infra/terraform/`と`scripts/`のAWS向けのファイルは片付け済みである（`docs/agents/current-state.md`）。
- 秘密の値の置き方。Web PushのVAPIDの秘密鍵、招待リンクのトークンを作る値、Better Authの秘密の値は、Workersのsecretに置く（ADR-0008。招待リンクの値はADR-0005）。CIが使う`CLOUDFLARE_API_TOKEN`はGitHubのSecretsに置く。VAPIDの公開鍵は配置のときに置く公開の設定ファイルで画面に渡し、秘密の値ではない（`docs/api.md`）。値そのものは、リポジトリにも設定ファイルにもPRにも書かない。secretの名前や、トークンの権限を変える変更を人が見る。

設計資料や説明の誤字、画面の見た目だけの調整は、すぐ戻せる。人が差分をじっくり見なくてよい。下の表の「要約で足りる」に入れる。上の範囲のファイルを触る変更は、中身が誤字だけでも人が見る。誤字で「要約で足りる」になるのは、その範囲の外の設計資料や説明だけである。検査そのもの（`REVIEW.md`、`.github/workflows/`、`docs/tests/`の試験の観点、ハーネス、直下の`AGENTS.md`、このファイル）を変えるときは、下の表のとおり人が差分を見る。

上の範囲を含むPRは、説明の冒頭（雛形の「重点的に見てほしいところ」）に、どの範囲を触ったかを書く。その変更は、誤字や見た目と混ぜず、小さいPRに分ける。分けたあとも、上の範囲を触ったことは各PRの冒頭に書く。

下の表の「必ず見る」は、この節と合わせて使う。この節の範囲は「必ず見る」に入れる。リマインドの送信時刻と再送、設計書との食い違い、検査そのものの変更と試験の削除・assertを弱めた箇所も、表のとおり人が差分を見る。

### ユーザーが読むところ（重みづけ）

ユーザーは重大なところを中心に読む。上の「人がじっくり見る変更」に当たる差分は、「必ず見る」に入れる。Claude CodeはPRの説明の先頭と、完了のコメントの本文の先頭（`review-devin-pr`の完了の印`<!-- claude-review-done … -->`の直後）に「重点的に見てほしいところ」を書き、次の2段に分ける。
完了の印は、`claude-review-done`で`result=success`のときだけである。Claudeが実行されていないときは`claude-review-finished`で`reason=claude-not-run`とし、本文は「未実施（Claudeが動かなかった）」とする。これは完了ではない。このときのマージ判断は「まだ（Claude未実施のため人が見る）」とする。CodexとDevin Reviewの結果を要約して添える。「マージ可」にはしない。動かなかったときは、同じジョブの中で同じheadをもう一度だけ実行する。再実行も動かなければ、Claude Reviewのジョブ`security`は失敗のまま赤くなる。これは分かっている表示で、差分のセキュリティの問題ではない。実行結果の形は理由コードでジョブの要約に残す。利用上限かログインの失敗かは、そのコードだけでは分からない。`claude-review-exemption`は完了の印にしない。Devinはこの印に反応しない。

| 段 | 何が入るか | ユーザーの読み方 |
| --- | --- | --- |
| 必ず見る | DBの表とmigration、グループのメンバー確認などの認可とBetter Auth、データを消す処理（解散・退会・外す）、リマインドの送信時刻と再送、IaC・費用・秘密の値、設計書との食い違いの判断、検査そのものの変更と試験の削除・assertを弱めた箇所 | 差分を読む |
| 要約で足りる | それ以外 | Claudeの要約と完了のコメントを見てマージする |

設計書と実装計画（L2 / L3）は中身を読む。

### CIと指摘の追跡（2026-11-10 ユーザーの指示）

- PRを出したClaude Code（またはDevin）は、マージか閉じるまで、そのPRのCIとレビューのコメントを自分で追い、直す。ユーザーに見張りを頼まない。
- CIが落ちたら、このPRの変更が原因かを確かめ、原因なら直してpushする。`main`でも落ちるなど原因がほかにあるときは、その旨をPRに1回書き、ユーザーに伝える。試験を飛ばしたり、assertを弱めたりして通さない。
- 同じ検査を3回直しても落ちるときは、止めてユーザーに渡す。何を試して、どこで落ちているかを書く（2026-11-18 ユーザーの判断）。
- CIが落ちたら、`<!-- repair-failure-json -->`の次のJSONを読む。層、検査、理由、ファイル、行だけがある。Actionsは別のAIを呼ばない。直すのは実装担当である（2026-12-05の決定）。
- 次のどれかなら、直さず人に渡す。コメントに`stop: repair-stop`と書き、ラベル`repair-stop`を付ける。同じ失敗が2回続く。差分が最初の2倍を超える。直した回数が3回になる。
- 通ったり落ちたりする試験は、再実行・待ち時間の追加・スキップで通さない。原因を調べても分からなければ、その試験を消してよい。消すときは、理由と、何を確かめなくなったかをIssueに残し、PRの「必ず見る」に入れる（2026-11-18 ユーザーの判断）。
- 人の指摘と、Claude Codeが追う指摘（Codex、Devin Review、`reviewer`を含む）には、直したか、直さない理由を各スレッドに返し、直したスレッドは解決にする。Devinが自分のPRでボットの指摘を直すときだけ、スレッドごとに長い返信を書かない。1回の直しのあと、PRに要約を1件書く。直したもの、飛ばしたものと理由、著者への問いをそこに入れる。セキュリティの中身と、セキュリティ指摘があることも、その要約に書かない。手順は`.agents/skills/devin-workflow/SKILL.md`の「4.5」。設計判断が要る指摘とセキュリティの指摘は、直す前にユーザーに渡す。
- ユーザーに知らせるのは、追跡が一回りして結果が出たとき、止まったとき、判断が要るときだけ。

### 指摘の扱い

- 複数のレビュアーの指摘は、修正に入る前に重なりをまとめる。2つ以上の独立したレビュアーが同じ不具合を指したものを先に直す。1つだけの指摘は、変更していないファイル（呼び出し側や既存の防御を含む）まで確かめ、再現できるものは確かめてから直すか、直さない理由を返す（2026-12-01 ユーザーの判断）。レビュアーは増やさない。
- コードレビューの指摘タイトル・本文・レビュー要約は日本語で書く。コード、識別子、ファイルパス、API名、優先度表記（`[P1]`など）は原文のまま保つ。
- 指摘の重さは、次の一つだけにする。1から10の頻度と深刻さは使わない。
  - `must`（🔴）。直さないとマージできない。Codexの`[P0]`と`[P1]`は`must`と同じ。
  - `nit`（🟡）。直した方がよいが、マージは止めない。
  - `decision`（🟣）。設計の判断。自動では直さない。
  - セキュリティは重さの名前ではない。公開せず、人に渡す。
- 自動で直すかは、直下の`AGENTS.md`の「レビュー指摘の自動対応」に従う。`must`は`asked=1`のとき直す。`(aside)`の無い`nit`は、`asked=0`でも直す。点数で「直さない」とはしない。
- DevinのPRへの`must`の指摘（と同じ回の`nit`）は自動でPRに投稿する。自動の投稿は2回まで。超えたらユーザーに渡す。セキュリティ指摘と設計判断が要る指摘は投稿せず、ユーザーに渡す。手順は`.claude/skills/review-devin-pr/SKILL.md`。

