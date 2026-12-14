# 検証は段階で足し、自動マージは試験だけにする

yoinでは、依頼された検証の設計を4つの段階に分けて足す。利用者を選んで新しい版を先に出す配信と、誤り率で前の版に戻す仕組みは作らない。自動マージは、試験の追加と、作業の決まりではない文書から始める。これは2026-12-05の決定である（`verification-pipeline/adopt-plan`）。その後、文書のパスは許可しない。いま対象なのは試験だけである。

資料の置き場所はこのファイル。実装のコードは、このPRでは変えない。

## 2026-12-05に決めたこと

次は、すべて決定である。

| 項目 | 決めた内容 |
| --- | --- |
| 行数 | 新しく書いた行で400行。消した行と、別の場所から移した行は数えない（2026-12-13の変更）。試験、文書、LICENSEとNOTICE、lockfile、生成物、fixture、snapshot、`db/migrations/meta/`は数に入れない。例外はラベル`size-exception` |
| Issueの雛形 | 「背景」「対象ファイル」「触らない場所」「受け入れ条件」を足す。今ある節は残す |
| 隔離 | worktreeは必須にしない。ブランチと、別マシンのCIで足りる |
| 誰が書くか | Devinが書く。ClaudeとCodexが見る。Codexは自動で見る。`@codex review`は誰も呼ばない |
| 本番の戻し | 先出し配信と自動の戻しは作らない。止めは`MAINTENANCE=1`。戻しは手での配置 |
| 新しい検査役 | 合否、理由、場所だけを書く。今のClaudeの説明文は残す |
| 層 | 層と層のあいだでは止める。同じ層ではlintと型の両方を流す |
| ライセンス | MIT、Apache-2.0、ISC、BSD-2-Clause、BSD-3-Clause、0BSD、Unlicense、CC0-1.0 |
| 依存の全体 | 必須にしないジョブでauditする。Secret scanningとPush protectionは、持ち主が設定画面で有効にする任意の手順 |
| 修復 | 上限は3回。同じ失敗が2回続いたら止める。差分が400行を超えたら止める。最初の差分の2倍を超えたら止める |
| 失敗の返し方 | JSONで返す。Actionsから別のAIは呼ばない |
| 自動マージの最初 | 試験だけのPR。2026-12-07の`auto-merge-tests-only`で、決まりではない文書も対象外にした。キルスイッチは`AUTO_MERGE_ENABLED`（既定は停止）とラベル`no-auto-merge`。変数は有効にする日まで作らない |
| 範囲を広げる | 段階4の月の条件を満たしたあと、持ち主が決める。この段階では変数を作らない |
| 必須チェックの名前 | 増やさない。`Quality`に足すか、必須にしないジョブにする |

`docs/agents/review.md`は、誰も`@codex review`とコメントしない、と書いてある。

## 2026-12-07に決めたこと

監査のF3である。持ち主が承認した。2026-12-05の「決まりではない文書」は、この決定で置き換えた。下の2行は、同じ日の監査のF2である。

| 項目 | 決めた内容 |
| --- | --- |
| 自動マージの対象 | 試験だけ。`docs/**`はすべて対象外。変数`AUTO_MERGE_ENABLED`は作らない |
| 安全を守る試験 | 自動マージ、レビューの判定、hookを守る試験と、`tests/ci/`は対象外。人がマージする |
| 行を減らす変更 | ファイルを消す変更と、試験で削除行が追加行より多い変更は、人がマージする |

## 言葉

専門の語は、次の意味で使う。

| 呼び方 | 意味 |
| --- | --- |
| 取り込み | 変更の前に書く依頼。見出しの有無や行数を、機械が見られる |
| 生成 | 差分を書くAI。アプリの実装はDevin |
| 検査役 | 書いたAIとは別のモデルで、別のプロンプトを使う検査 |
| 静的検査 | アプリを動かさずに見る検査 |
| 動的検査 | 関数やアプリを動かして見る検査 |
| 意味の検査 | 差分が依頼どおりかを、AIが見る検査 |
| 修復 | 落ちた結果を書き手に返し、直して、もう一度検査すること |
| 自動マージ | 人のボタンなしで、PRを`main`に入れること |
| キルスイッチ | コードを直さずに、自動マージを止める設定 |
| カナリア | 選んだ利用者だけに、新しい版を先に出す配信 |
| 変異試験 | コードを少し壊し、試験が落ちるかで試験の強さを測ること |
| 見本 | 答えが分かっている、良い変更と悪い変更の組 |
| 見逃し | 止めるべき変更が、検査を通って`main`に入ったこと |
| 誤検知 | 止める必要が無いのに、検査が落としたこと |

## 1人の本番では、配信を分けて戻す仕組みは作らない

配信先は、`void.config.ts`のWorker`yoin`の1つである。本番の環境も1つである（`first-slice-cloudflare/fs-env`）。カナリアは、先に出す相手が分けられないので作らない。誤り率や遅延のしきい値で自動で戻す仕組みも作らない。測る人数が、持ち主の利用だけでは足りない。

代わりに、次の2つを使う。

アプリを止めるときは、持ち主がWorkersのsecret`MAINTENANCE`を`1`にする。APIは503を返す（`env.ts`、`routes/api/_group.ts`）。機能ごとの出し分けスイッチは、新しく作らない。

前の版に戻すときは、持ち主が手で配置し直す。D1を過去の時点に戻すのも手作業で、無料プランでは7日までである（ADR-0008）。自動では戻さない。

配置のworkflow（設計資料では`.github/workflows/deploy.yml`）は、まだファイルが無い。`ci.yml`は本番に置かない。
自動マージを有効にする前に、試験だけのマージでは`void deploy`を呼ばない条件を、配置のPRへ入れる。そのPRは高リスクで、人が見る。
トークンは既存の予定である`CLOUDFLARE_API_TOKEN`だけで、新しい秘密は足さない。

## 検査は層で分け、層の中では落ちても最後まで見る

依頼は、速い検査が落ちたら次を止める、である。yoinでは、層と層のあいだでは止める。同じ層の中では、今の品質ゲートと同じく、落ちてもその層は最後まで見る。lintが落ちたのに型のエラーが隠れると、直す回数が増えるためである。

層は次の順にする。

1. 静的検査。lint、型、整形、秘密の値の形、追加した依存のライセンスと重い脆弱性。
2. 動的検査。いま流しているVitest。性質の試験と、APIの形の試験は、依存が入ってから同じ`pnpm test`に乗せる。変異試験は、マージを止める条件にしない。
3. 意味の検査。新しく足す検査役は、OKかNGか、理由、ファイルと行だけを書く。自由な文章は書かない。今のClaudeのレビュー文は、今の決定のまま残す（論点「今のClaudeのレビュー文を、合否だけに置き換えるか」）。
4. 本番の確認。上のとおり、自動の戻しは作らない。`MAINTENANCE`と、手での配置のやり直しだけを使う。

書くAIと見るAIは分ける。実装はDevin、レビューはClaudeとCodexである。CodexはPRを自動で見る。誰も`@codex review`と呼ばない。同じ作業者が書いて、同じ作業者が合格にしただけでマージしない。この禁止を機械で見るのは、段階3の作者の許可リストである。

隔離は、`main`から切ったブランチ1つと、GitHub Actionsの別マシンで足りる。変更のたびにworktreeを必須にはしない。手元で2つの作業が重なるときだけ、今どおりworktreeを使う。

## 機械で落ちるのはlint、型、単体試験などで、自動マージは変数を作るまで止まっている

状態は、ある、途中、無い、の3つ。途中は、ファイルか決定はあるが、依頼どおりの機械の検査にはなっていない。

| 塊 | 項目 | 状態 | ある場所と、足りないもの |
| --- | --- | --- | --- |
| 1.取り込み | 変更の行数の上限 | 途中 | `AGENTS.md`はPRを小さくすると書く。行数で落とす検査は無い |
| 1.取り込み | 1つのPRは1つの目的。機能と整理と修正が混ざったら分ける | 途中 | `docs/agents/review.md`は、戻しにくい変更を誤字や見た目と混ぜないと書く。混ざりの機械検査は無い |
| 1.取り込み | 受け入れ条件を、試験できる条件で書く | 途中 | `.github/ISSUE_TEMPLATE/devin-task.md`の完了条件と、要件の`AC-`。形が試験できるかは見ていない。`merge-evidence.yml`は節が空でないことだけを見る |
| 1.取り込み | 指示の型（背景、対象ファイル、触らない場所、受け入れ条件） | 途中 | 同じ雛形に、目的、読む資料、やること、やらないこと、完了条件がある。この4見出しは無い |
| 2.生成 | 変更ごとに`main`からブランチを切る | ある | `AGENTS.md`。Devinは`devin/<内容>-<Issue番号>`（`.agents/skills/devin-workflow/SKILL.md`） |
| 2.生成 | 変更ごとにworktreeや、検査用の別環境を必須にする | 途中 | 検査は`.github/workflows/ci.yml`の別マシン。委譲の記録はworktreeをまたいで読める（`.claude/scripts/delegation.mjs`）。毎回worktreeを作る決まりは無い |
| 2.生成 | 検査役は別モデル、別プロンプト | 途中 | 実装はDevin、レビューは`.github/workflows/claude-code-review.yml`とCodex。同じ作業者の自己合格を止める検査は無い |
| 3.層 | 速い層が落ちたら、次の層を止める | 途中 | `ci.yml`は、ステップが失敗すると後のステップをしない。`.claude/scripts/run-quality-gates.sh`は、lintが落ちても型と試験まで流してからまとめる |
| 3.層 | lint | ある | `pnpm lint`、`eslint.config.mjs`（文脈の境界を含む）。Qualityが流す |
| 3.層 | 型 | ある | `pnpm type-check`。Qualityが流す |
| 3.層 | 整形 | 途中 | スクリプトはprettierを呼べる。依存にprettierが無く、CIは`--format`を付けない。`docs/claude-code/definition-of-done.md`はformatをコマンド無しと書く |
| 3.層 | 動かさずに危険な書き方を探す検査 | 途中 | ESLintと、Claudeレビューのジョブ`security`（下書きとラベル`skip-claude-review`では動かない。必須ではない）。CodeQLやSemgrepのworkflowは無い |
| 3.層 | 秘密の値の検査 | 途中 | `.claude/hooks/guard-dangerous.mjs`。成果物の試験用の印は`scripts/check-production.ts`。コミットの中の鍵をCIで探す処理は無い |
| 3.層 | 依存のライセンスと脆弱性 | 無い | auditもライセンスのworkflowも無い。`.claude/agents/security-reviewer.md`は、コマンドが無ければunknownと書く |
| 3.層 | 単体試験 | ある | `pnpm test`（Vitest）。`tests/`と`apps/web/tests/`。`.claude/tests/`はハーネス試験としてQualityが流す |
| 3.層 | 性質で確かめる試験 | 途中 | 決定は`verification-loop/property-tests`とADR-0004。`fast-check`は`package.json`にも試験にも無い |
| 3.層 | APIの形の契約試験 | 途中 | 決定`api-design/contract-source`はZodだけで、OpenAPIは作らない。入力検査は`src/contexts/`の手書き。形を突き合わせる試験は無い |
| 3.層 | 結合試験 | ある | `pnpm test:integration`（`scripts/test-integration.ts`、`tests/integration/d1.test.ts`）。`ci.yml`のQualityが、`package.json`にscriptがあるとき流す。手元のD1 |
| 3.層 | E2E | ある | `playwright.config.ts`と`tests/e2e/first-slice/two-user.spec.ts`。`ci.yml`のQualityが設定ファイルがあるとき、`pnpm exec playwright test`を流す |
| 3.層 | 変異試験 | 無い | マージを止める条件にはしない。段階4で、任意の測り方にする |
| 3.層 | 意味の検査が、OKかNGか、理由、場所だけ | 途中 | Claudeのプロンプトは表と`must`と`nit`を強制し、説明の文章も書く。その形だけの検査役は無い |
| 3.層 | レビューAIに自由な文章を書かせない | 無い | 新しく足す検査役には書かせない。今のClaudeとCodexの文章は残す |
| 3.層 | カナリア | 無い | 作らない。上の節 |
| 3.層 | 機能の出し分けスイッチ | 途中 | `MAINTENANCE`だけ。機能ごとのスイッチは無い |
| 3.層 | 誤り率や遅延での自動の戻し | 無い | 作らない。上の節 |
| 4.修復 | 落ちたら、層と内容と場所を書き手に返す | 途中 | DevinはコメントとCIを見て直す（devin-workflowの4.5）。決まったJSONは無い |
| 4.修復 | 直す回数の上限 | ある | 同じ検査は3回で人に渡す（`verification-loop/escalate-after-three`、`docs/agents/review.md`）。5回にはしない |
| 4.修復 | 同じ直しが続いたら、上限の前に止める | 無い | |
| 4.修復 | 差分が最初の上限を超えたら人に渡す | 無い | 行数の上限自体がまだ無い |
| 5.危険度 | 低リスクだけ自動マージ | 途中 | 試験だけの判定とworkflowはある。変数`AUTO_MERGE_ENABLED`は作らず、マージは人（`docs/agents/roles.md`、`.github/CODEOWNERS`） |
| 5.危険度 | 高リスクは人の承認 | ある | `docs/agents/review.md`の「人がじっくり見る変更」。認証、削除、DB、個人の情報、CIとインフラ、秘密の値。課金の処理は、資料上「いまは無い」 |
| 5.危険度 | 過去の結果で、自動で通す範囲を広げる | 途中 | 同じ型が3回で改善候補にする（`docs/agents/improvement.md`）。危険度の点数は無い |
| 6.測定 | 見逃し率と、誤って落とす率 | 無い | |
| 6.測定 | 不安定な試験の率。先に直す | 途中 | 再実行で通すことは禁止。原因が不明なら消してよい（`verification-loop/flaky-tests`）。率を数えるジョブは無い |
| 6.測定 | 良い変更と悪い変更の見本 | 無い | `docs/claude-code/improvements/evaluations/`はひな形だけ。`.claude/evals/cases/`は休眠（`.claude/AGENTS.md`） |

行数の上限は400行である（2026-12-05の決定）。数えるのは新しく書いた行で、消した行と、同じPRの中で別の場所から移した行は数えない（2026-12-13の変更。論点の記録`docs/discussions/diff-size.md`）。移した行は、消した行と同じ中身（前後の空白を除き4文字以上）の行が足されているかで見分ける。試験、文書、LICENSEとNOTICE、lockfile、生成物、fixture、snapshot、`db/migrations/meta/`は数に入れない。ラベル`size-exception`があるPRは、この検査では落とさない。1つの目的であることは、機械には見分けられない。機械は行数だけを見る。目的が混ざることは、Issueの「触らない場所」と、レビューで見る。

## 段階1は、取り込みと静的・動的の穴である

この資料のPRは、段階の前の設計である。段階1の実装は、マージのあと、下の順で1つのPRずつ出す。新しいモデルのAPIキーは足さない。秘密の値は足さない。新しい必須チェックの名前は増やさない。検査は、いま必須の`Quality`に足すか、必須にしないジョブにする。

変異試験、fast-checkの最初の試験、APIの形を1つの関数に寄せる作業は、段階1に入れない。それらは製品の試験で、この検査の穴を埋めるPRとは分ける。CIは、その依存が無いあいだ「未接続」と要約に書く。

| 順 | PRの題 | 目的 | 触りそうなファイル | 受け入れ条件 | 危険 | 持ち主の設定 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `docs: Issueの依頼に、背景と受け入れ条件の見出しを足す` | 指示の型を雛形に固定する | `.github/ISSUE_TEMPLATE/devin-task.md`、`.claude/tests/`の新しい試験 | 雛形に「背景」「対象ファイル」「触らない場所」「受け入れ条件」がある。受け入れ条件のコメントに「確かめること」と「期待する結果」がある。4見出しのどれかが無いと試験が落ちる。目的、やらないこと、マージに必要な証拠は残る | 低 | 不要 |
| 2 | `ci: 差分が400行を超えたPRをQualityで落とす` | 行数の上限を機械で見る | `scripts/check-diff-size.mjs`、その試験、`.github/workflows/ci.yml` | 400行以下は終了コード0、401行は1、の試験がある。`pnpm-lock.yaml`と`db/migrations/meta/`は数に入れない試験がある。ラベル`size-exception`がある入力は0になる試験がある。Qualityの中で流す。必須チェックの名前は増やさない | 中。すべてのPRのQualityが、この行数で落ちるようになる | 不要。rulesetは変えない |
| 3 | `ci: Prettierの検査をQualityに足す` | 整形を、落とす検査にする | `package.json`、`pnpm-lock.yaml`、整形で変わるファイル、`ci.yml` | `pnpm format:check`が終了0。Qualityがそれを流す。製品の動きは変えない。行数が400を超えるときは、このPRにだけ`size-exception`を付ける | 低。差分は大きくなりやすい | 不要 |
| 4 | `ci: 秘密の値の形をQualityで探す` | 鍵の形がコミットに無いことを見る | `scripts/check-secrets.mjs`、その試験、`ci.yml` | 試験は、関数に渡した文字列で落ちる。鍵の見本ファイルはコミットしない。`BEGIN PRIVATE KEY`と、GitHubのトークンの接頭辞で落ちる。既存の`tests/`の`fixture-`では落ちない。新しい秘密は足さない | 中。誤って試験の文字列を鍵と見ると、PRが止まる | 任意。公開リポジトリの設定で、Secret scanningとPush protectionを有効にする。トークンは作らない。有効かは、この実行では読めていない |
| 5 | `ci: 追加した依存のライセンスと重い脆弱性を見る` | PRが新しく足した依存だけを見る | `ci.yml`か、同じQualityに足すstep | `actions/dependency-review-action`を使う。重い脆弱性で落ちる。許可するライセンスはMIT、Apache-2.0、ISC、BSD-2-Clause、BSD-3-Clause、0BSD、Unlicense、CC0-1.0。秘密は足さない。`GITHUB_TOKEN`だけで動く | 中。許可外のライセンスを足すPRが止まる | 不要 |
| 6 | `ci: 依存全体のauditを、必須にしないジョブで流す` | いま入っている依存の脆弱性を、マージの外で見る | `.github/workflows/ci.yml` | ジョブ名は`audit`。`pnpm audit --audit-level=high`を流す。Qualityには入れない。失敗しても必須チェックにはしない。PRの説明に、終了コードを書く | 低。赤く見えても、rulesetを変えない限りマージは止まらない | 終了0が続くまで、rulesetには足さない |
| 7 | `ci: lintか型が落ちたら試験を始めない` | 静的の層が落ちたら、動的の層を始めない | `.claude/scripts/run-quality-gates.sh`、`.claude/tests/run-quality-gates.test.mjs` | lintが落ちた記録では`pnpm test`を呼ばない試験がある。lintが落ちても型は流す試験がある。両方が成功したときだけ試験を流す。`ci.yml`のあとのビルドは、いまどおり前のstepが失敗すると始まらない | 低 | 不要 |
| 8 | `ci: 未接続の動的検査を要約に出す` | 性質、契約、変異、E2Eが未接続だと、実行の要約に残す | `.github/workflows/ci.yml` | 要約に、性質、契約、変異、E2Eの各行がある。ファイルや依存が無いときは未接続と書く。いまあるVitestは、今までどおりQualityで流れる | 低 | 不要 |

段階1が終わっても、fast-checkと、APIの形を突き合わせる試験は無い。それらは製品の試験のPRで、検査のworkflowとは分ける（`docs/agents/review.md`の、検査とアプリを混ぜない決まり）。

## 段階2は、落ちた理由を決まった形で返す

新しいモデルの鍵は足さない。直すのは、今のDevinか、PRを出した作業者である。Actionsから別のLLMは呼ばない。

修復は次で止める。数は既存の3回に合わせ、5回にはしない。

- 同じ検査名と、ログの最初のerror行が、2回続いたら止める。
- 新しく書いた行が400行を超えたら止める（品質確認と同じ数え方。2026-12-13の変更）。ラベル`size-exception`があっても、自動の修復は止める。
- 最初に出した差分の行数の2倍を超えたら止める。
- 直した回数が3回になったら止める。

止めたら、PRに1件だけコメントし、人に渡す。

| 順 | PRの題 | 目的 | 触りそうなファイル | 受け入れ条件 | 危険 | 持ち主の設定 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `ci: 失敗を層と場所のJSONでPRに書く` | 落ちた結果を、書き手が読める形にする | `.github/workflows/ci.yml`、`scripts/format-failure.mjs`、その試験 | JSONに`layer`、`check`、`message`、`path`がある。自由な説明文の欄は無い。試験は、見本のログからこの4つだけが出ることを見る。コメント権限は、そのworkflowの`GITHUB_TOKEN`だけ。新しい秘密は無い | 中。workflowの権限に、PRへのコメントが増える。人が見る | 不要 |
| 2 | `ci: 同じ失敗と、差分の増えすぎで修復を止める` | 無限に直させない | `.agents/skills/devin-workflow/SKILL.md`、停止を判定する純粋関数とその試験 | 上の4つの停止が、見本の入力で真になる試験がある。3回、2連続、400行、最初の2倍、を別の例にする。スキルは、JSONを読んで直すことと、止まったら人に渡すことを書く | 中。ハーネスの手順が変わる。人が見る | 不要 |

## 2026-12-06の自己修復は、prettierだけが自分のPRで直った

Issue #228の試験では、Devinが自分のPRでprettierの崩れを直した。時刻は日本時間である。

| 時刻 | 起きたこと |
| --- | --- |
| 18:00:54 | Devinの最初のcommit`83438b6`。意図して整形を崩した |
| 18:02:21 | Devinが#229を閉じた |
| 18:02:29 | 同じブランチ`devin/self-repair-trial-228`で#230を開いた |
| 18:03:02 | 修復のJSONが付いた。直し方は`pnpm exec prettier --write scripts/trial-devin-self-repair.mjs` |
| 18:05:30 | Devinが直しのcommit`91a90fa`を自分でpushした。JSONから2分28秒後 |

`Quality`、`マージに必要な証拠`、`security`、`audit`は通った。

マージの判断は「まだ」だった。Issueがマージしないと書いていたためで、想定どおりである。

自己修復のpushは、Devin自身のPRでだけ起きた。Devin以外が出した#222と#227では、判断のコメントだけで、直しのpushは無かった。

DevinはPRを作り直すことがある。見るときはPR番号ではなく、ブランチを追う。

ここまで直した範囲はprettierだけである。

## 段階3は、試験だけを自動マージできる

自動マージしてよいのは、次のすべてが真のときだけである。1つでも外れたら、人に残す。判定の関数は、マージを呼ばない試験で先に固定する。

1. 作者は`oze-xxbumpxx`か`devin-ai-integration[bot]`だけである。ほかのボットで出すなら、そのログイン名を許可リストに足すPRを、人がマージしてからにする。
2. 実行者は`github-actions[bot]`で、作者と同じではない。
3. headのリポジトリは`oze-xxbumpxx/yoin`である。forkからはマージしない。
4. baseは`main`である。マージの直前にもbaseを読み直し、`main`でなければ人に残す。下書きではない。ラベル`no-auto-merge`、`size-exception`、`skip-claude-review`、`skip-merge-evidence`が無い。
5. 変更したパスが、許可リストだけである。名前を変えたり複写したりしたファイルでは、前のパスも同じリストで見る。
6. 許可する試験は、`tests/**`、`apps/web/tests/**`、`.claude/tests/**`のうち、拡張子が`.ts`、`.tsx`、`.js`、`.mjs`のもの。`tests/e2e/**`、`tests/support/**`、`tests/ci/**`は除く。
   自動マージ、レビューの判定、hookを守る試験も除く。具体的には、`scripts/auto-merge-eligibility.mjs`の`GUARDED_TEST_PREFIXES`にある名前で始まる`.claude/tests/`の直下のファイルである。
7. 文書は許可しない。`docs/**`は対象外である。
8. 上以外のファイルが1つでもあれば、対象外である。`docs/**`、`AGENTS.md`、`CLAUDE.md`、`REVIEW.md`、`.github/**`、`.agents/**`、`.claude/**`（試験以外）、`src/**`、`routes/**`、`apps/web/src/**`、`db/**`、`package.json`、lockfileも対象外である。
9. 追加と削除の合計が400行以下である。lockfileと`db/migrations/meta/`以外は、試験の行も含めて数える。
10. このPRの`Quality`と`マージに必要な証拠`が、今のheadで成功している。この判定では`skipped`と`neutral`も成功に含める。ブランチの最近20件の`pull_request`workflowに`failure`がなく、ラベル`repair-stop`も無い。
11. リポジトリ変数`AUTO_MERGE_ENABLED`が、小文字の`true`である。`TRUE`や`True`は停止である。
12. 今のheadのレビューが終わっている。`scripts/request-auto-merge.mjs`が、マージの直前に見る。1つでも外れたら、人に残す。
    - Claudeの成功印は、`github-actions[bot]`のコメントにある`claude-review-done`で、`sha`が今のhead、`base`が今のbaseの先頭、`result=success`の行だけである。同じheadでもbaseが進んでいたら拒否する。印だけでは通さず、`.claude/scripts/verify-claude-review-receipt.mjs`が、今のbaseとrunのログの証明まで一致したときだけ通す。`claude-review-finished`は成功にしない。`failure`、`skipped`、`reason=claude-not-run`は拒否する。自動マージ用の免除は無い。`workflow-harness-only`のskippedも拒否する。
    - そのshaのcheck runに、`completed`でないもの（`queued`、`in_progress`など）が無い。commit statusに`pending`が無い。コメントかcheck runの一覧が100件に達したら、見えない分があるので拒否する。
    - Devin Reviewは、commit statusのcontextが`Devin Review`のものが1件あり、stateが`success`、`failure`、`error`のどれかである。`pending`や、statusが無いときは拒否する。
    - Codexは、`chatgpt-codex-connector[bot]`のコメントにある`codex-review-state:v1`だけを見る。`code_review.commit_sha`が今のheadで、`status`が`completed`のときだけ終わったとみなす。`security_review.status`が`running`か`pending`なら拒否する。コメントが無い、JSONが読めない、shaが違うときは拒否する。手元の自動レビューは、実行中かをこのトークンで読めないので、Codexの完了にはしない。
13. ファイルを1つも消していない。試験ファイルで、削除行が追加行より多いものも無い。どちらかがあれば、人がマージする。
14. ラベル`automerge-ok`がある。リポジトリ変数`AUTO_MERGE_REQUIRE_LABEL`が小文字の`false`のときだけ、この条件を外す。変数が無い、空、`FALSE`、`False`を含むそれ以外では、ラベルは必須である。

止めるラベルと、必須のラベルの名前は`scripts/pr-labels.mjs`にある。文書やworkflowにだけ足すと、試験が落ちる。

headが変わっていたら、コメントもマージAPIも呼ばない。マージAPIがheadの変化で拒否されたときも、コメントは足さない。それ以外でGitHubがマージを拒否したときは、`自動マージはしなかった。GitHubがマージを拒否した。人がマージする。`を1件だけ残す。

マージに成功したら、`このPRは自動マージした。`を1件だけ残し、ラベル`auto-merged`を付ける。同じworkflowが`merged=true`を見て、`repository_dispatch`の`auto-merge-main`で`main`のCIを起動する。`GITHUB_TOKEN`のmergeではpushのCIが起きないためである。

自動マージの判定は、`CI`、`Merge evidence`、`Claude Review`のworkflowが成功して終わったときに走る。CodexかDevin Reviewがそれよりあとに終わることがある。

外部レビューを追うため、`AUTO_MERGE_ENABLED`が小文字の`true`のときは、10分ごとの定期実行でもopen PRを読み直す。定期実行は各PRの一覧時点のheadを保持し、読み直したheadと違えば何もしない。

実行するコードは既定ブランチだけである。`workflow_run`と`schedule`は既定ブランチのworkflowで動き、checkoutも既定ブランチだけである。PRのheadのスクリプトは実行しない。同時に動かすのは1本だけである。

CIか`マージに必要な証拠`だけが先に終わっても、上の12が外れていればマージしない。`Claude Review`が成功して終わったときも、同じ判定をもう一度行う。CodexとDevin Reviewは、10分ごとの読み直しで追う。

文書は自動マージしない。作業の決まりを読む文書も、それ以外の文書も、対象外である。

キルスイッチは2つある。両方とも、コードの修正は要らない。

- 変数`AUTO_MERGE_ENABLED`を、`true`以外にする。未作成、空、`false`、`TRUE`は、どれも停止である。停止が既定である。
- ラベル`no-auto-merge`を付ける。変数が`true`でも停止である。

ラベル`automerge-ok`は、上の2つとは逆である。リポジトリ変数`AUTO_MERGE_REQUIRE_LABEL`が小文字の`false`のときだけ、ラベルが無くてもこの条件では止めない。変数が無い、空、`FALSE`、`False`を含むそれ以外では、ラベルは必須である。この資料では、その変数も作らない。

| 順 | PRの題 | 目的 | 触りそうなファイル | 受け入れ条件 | 危険 | 持ち主の設定 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `ci: 試験だけのPRを、自動マージできるか判定する` | 上の条件を関数にする。まだマージしない | `scripts/auto-merge-eligibility.mjs`、その試験 | 許可パスだけ、作者が許可リスト、行数400以下、ブランチの最近20件の失敗0、変数が小文字の`true`、の見本は真。fork、下書き、`no-auto-merge`、`size-exception`、`docs/agents/`、`src/`、変数が無い、の見本は偽。関数はマージ用のAPIを呼ばない | 中。条件の間違いが、あとでマージの範囲になる。人が見る | 不要 |
| 2 | `ci: キルスイッチがonのときだけ自動マージを頼む` | 判定が真のときだけ、GitHubにマージを頼む | `.github/workflows/ci.yml`か、専用のworkflow | 変数が小文字の`true`でない実行は、マージのAPIを呼ばない試験か、workflowの条件で分かる。対象外のPRは成功のまま「人がマージする」と要約する。新しい必須チェックの名前は増やさない。秘密のトークンは足さない。GitHubが拒否したら、断られたことをPRに1件書いて、人に残す | 高。`main`に入る条件が変わる。人が見る | 下の一覧。設定の前は、変数を作らない |

持ち主が、段階3の2本目をマージしたあとに画面で見ること。

1. この実行では、rulesetの一覧は0件、ブランチ保護のAPIは403だった。設定画面で、必須の承認が1件以上あるかを見る。必須の承認があると、workflowの`GITHUB_TOKEN`では承認を満たせず、自動マージは動かない。そのときは変数を`true`にしない。判定だけが残る。
2. SettingsのPull Requestsで、Allow merge commitsをオンにする。この実装はGitHubのauto-merge機能ではなくマージAPIを直接呼ぶため、Allow auto-mergeは要らない。
3. 変数`AUTO_MERGE_ENABLED`は、動かすと決めた日まで作らない。作るときは値を`true`にする。止めるときは`false`に戻すか、変数を消す。
4. 個人のアクセストークンや、マージ専用の秘密は作らない。
5. 配置のworkflowを足すPRでは、許可リストのパスだけのマージでは`void deploy`を呼ばない。`CLOUDFLARE_API_TOKEN`以外の秘密は足さない。

自動マージのAPIは`merge_method=merge`を使う。人がマージするときの仕方は、この資料では決めない。

## 段階4は、数を見てから範囲を広げる

数は機械が数える。持ち主がIssueを書くことや、ラベルを付けることは、任意の訂正だけである。何もしない月は、範囲を広げない。条件を緩めることにはしない。

いま必須の検査は`Quality`と`マージに必要な証拠`である。`audit`、`repair-note`、`auto-merge-consider`は必須にしない。変数`AUTO_MERGE_ENABLED`は作っていない。この段階でも作らない。自動マージの許可リストも、この段階では変えない。

範囲を広げるPRは、それ自体を自動マージしない。workflowか、この資料か、判定の関数を触るためである。広げるかは、条件を満たした月でも、持ち主が決める。1か月に1分類までとする。

### 見逃し

見逃しは、止めるべき変更が検査を通って`main`に入ったことである。

マージされたPRは、次のとき見逃しの候補になる。そのPRのマージから14日以内に、別のPRがマージされ、同じファイルを1つ以上変え、題が次のどちらかである。

- `fix:`または`fix(`で始まる。大文字小文字は区別しない。
- `Revert`または`revert:`で始まる。

候補は、そのまま見逃しに数える。あとのPRにラベル`not-escape`が付いたときだけ、その候補は数えない。ラベルが無いときは数える。

規則では見えない見逃しは、人が任意でIssueを1件書ける。雛形は`.github/ISSUE_TEMPLATE/verification-escape.md`である。そのIssueも見逃しに数える。同じ元のPRは1件にする。

見逃しのあとの既定は、同じ抜けを落とすlint、試験、または不変条件の検査を足すことである。機械にできないときだけ、`REVIEW.md`の「差分で当てる確認項目」に1行足す（2026-12-11 ユーザーの判断）。

### 誤検知

誤検知は、止める必要が無いのに検査が落としたことである。

必須の検査`Quality`が、あるコミットで失敗し、同じコミットの再実行で成功したとき、1件と数える。コードは変わっていない。ラベル`false-positive`が付いたPRも、上に含まれていなければ1件と数える。同じPRは1件までとする。ラベル`size-exception`は数えない。

誤検知率は、その月の誤検知の件数を、その月に`Quality`が一度でも失敗したPRの件数で割ったものである。分母が0の月は、率を出さない。

`Quality`の中で、落ちた試験を再実行して成功にはしない。再実行で通った失敗は、誤検知として残り、範囲を広げる前に直す。

### 見本

見本は`docs/verification/golden/`に置く。良い変更と悪い変更を、小さい差分で残す。見本を置くPRは、この資料の次のPRである。見本が`main`に無い月は、見本の見逃し0件を満たしたことにしない。

見本の見逃しは、悪い見本のうち、検査が通した件数である。見本の誤検知は、良い見本のうち、検査が落とした件数である。

### 広げる月

測る月は、この資料と、週次の集計が、両方`main`に入った日から30日である。

見逃し0件の判定は、その30日が終わってから14日後にする。月の遅い日にマージされたPRも、マージから14日の窓を全部待つ。14日が終わる前には、見逃し0件とは決めない。

その判定のあと、次の4つがそろったときだけ、広げるかを持ち主に尋ねる。

- 見逃しが0件。
- 誤検知率が20%以下。
- `Quality`が失敗したPRが5件以上。
- 見本の見逃しが0件。

週次の報告は、日曜の09:00（日本時間、協定世界時00:00）にIssueを1件作る。リポジトリには書かない。ラベルは`verification-report`である。名前、メールアドレス、通知の本文は書かない。このIssueを作るworkflowは、必須の検査にしない。workflowは`.github/workflows/verification-report.yml`で、[#224](https://github.com/oze-xxbumpxx/yoin/pull/224)が`main`に入っている。最初のIssueは2026-12-13である。

### ラベル

次の4つは、このPRでは作っていない。持ち主が [Labels](https://github.com/oze-xxbumpxx/yoin/labels) で作る。

| 名前 | 説明 | 色の例 |
| --- | --- | --- |
| `verification-escape` | 規則では見えない見逃しのIssue | `#5319E7` |
| `not-escape` | あとのfixまたはrevertを、見逃しに数えない | `#C5DEF5` |
| `false-positive` | 誤検知として数える。`size-exception`とは別 | `#FBCA04` |
| `verification-report` | 週次の検証の報告Issue | `#0E8A16` |

### この段階のPR

| 順 | PRの題 | 目的 | 触りそうなファイル | 受け入れ条件 | 危険 | 持ち主の設定 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `docs: 見逃しと誤検知の数え方を決める` | 数える規則を資料と雛形に書く | `docs/verification/pipeline.md`、`.github/ISSUE_TEMPLATE/verification-escape.md` | 見逃し、誤検知、広げる月、4つのラベル名が書いてある。雛形に見出しがある。許可リストと必須の検査名は変えない | 低 | 上の4ラベル。変数は作らない |
| 2 | `docs: 検査の見本（良い変更と悪い変更）を置く` | 規則を変える前の採点の材料を置く | `docs/verification/golden/`、`scripts/score-golden.mjs`、その試験 | 見本が1件以上、良いと悪いの両方がある。スクリプトが、見逃しの件数と、誤って落とした件数を終了コード0で出す。見本は製品の秘密を含まない | 低 | 不要 |
| 3 | `ci: 週に1回、見逃しと誤検知をIssueに書く` | 上の規則で数を集め、日曜にIssueを1件作る | `.github/workflows/`の週次。必須の検査にはしない | 日曜09:00（日本時間）にIssueを1件作る。本文はコミットしない。`Quality`の成否は変えない。再実行でPRを通す処理は足さない | 中。定期実行が増える | 4ラベルが先。秘密は足さない |
| 4 | `docs: 数を見てから自動マージの範囲を広げる手順を書く` | 広げてよい月の手順を、週次の資料に書く | `docs/agents/improvement.md`か、sprint-reviewのスキル | 手順に、見逃し0件、誤検知率20%以下、失敗PRが5件以上、見本の見逃し0件、1か月に1分類、と書いてある。許可リストは変えない | 低 | 変数は作らない |

## 対象外

アプリの画面、API、DBのコードは、この資料では変えない。

OpenAPIは作らない。契約試験を足すときは、Zodの決定に合わせ、手書きの検査を1つの関数に寄せる製品のPRにする。

変異試験は、マージの必須にしない。

カナリア、機能ごとのスイッチ、誤り率での自動の戻しは、作らない。

今のClaudeのレビューが書く日本語の説明は、この資料では変えない。

本番のCloudflare、secretの追加、個人のアクセストークンは、どの段階でもリポジトリに置かない。

## 範囲を広げる判断と戻し方

判断と戻し方は`docs/agents/improvement.md`の「自動マージの範囲」に書く。数の定義は、このファイルの段階4に書く。この節は段階4の表を直さない。

### 案: 変数をいつ作るか

これは案である。持ち主がレビューで直す。

いま変数`AUTO_MERGE_ENABLED`は無い。`.github/workflows/auto-merge.yml`はCIなどの完了で判定を記録するが、マージのAPIを呼ぶのは、その変数が小文字の`true`のときだけである。この文書では変数を作らず、workflowも変えない。

案では、週次の報告で見逃し0件と見本の見逃し0件が4週続いたあと、持ち主が試験だけのPRに限って試す。変数を`true`にするのは、持ち主が手で行う。見逃しが1件出たら、すぐ戻す。戻し方は`docs/agents/improvement.md`の「自動マージの範囲」に書いた順である。広げる月の条件も、その節に書く。4週は、その月の条件とは別の、最初に変数を作る前の試しである。
