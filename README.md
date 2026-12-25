# yoin

yoinは、いつもライブに一緒に行く仲間でグループを作り、公演ごとの記録とチケット・グッズの準備を共有する招待制のPWAである。2027年1月のプレリリースを目標に、MVPを作っている。アプリの公開URLは、このリポジトリからは確認できない。いまはプレリリース準備中の招待制MVPである。

## 何を作るか

対象は、招待リンクを受け取った本人と同行者である。規模は1年後に10人以下を見込む。iPhoneとAndroidのブラウザから、ホーム画面に追加して使う。

できることは、[PR/FAQ](docs/prfaq.md)のMVPの範囲に沿う。

- ツアー、公演、会場をグループで共有する。過去の公演も登録できる。
- 公演のあとにセトリを手で入れ、座席、同行者、ひとことを残す。
- チケットの申込から発券までの状態と期限を持ち、結果発表、受取開始、入金期限を知らせる。
- 公式のグッズ一覧の写真を品目に付け、誰が何を買うかを分担する。
- グループを作った人が招待リンクを送り、受け取った人がパスキーで参加する。

いまのコードには、招待、公演、セトリ、参戦記録、チケット申込と分配、グッズリスト、Web Pushの画面とAPIがある。グループの解散、退会、メンバーを外す、抜けるは、設計まで承認済みで、実装は途中である。ツアー情報とグッズ情報の自動取得は、MVP2で入れる。

詳しい説明は[PR/FAQ](docs/prfaq.md)と[ユーザーストーリー](docs/user-stories.md)にある。用語は[用語集](docs/glossary.md)にある。

## 技術スタックと構成

画面、API、データベース、画像、リマインド、ログインは、すべてCloudflareに置く。費用はWorkersの無料プランで0円にする。バックエンドはVoidで組み、配置は`void deploy`である。ログインはBetter Authのパスキーで、メールは送らない。

| 部品 | 使うもの |
| --- | --- |
| 画面 | ReactとViteのPWA。Workerの静的ファイルとして出す |
| API | Voidの`routes/`。Honoの書き方で置き、入力はZodで確かめる |
| データベース | D1（SQLite）。読み書きはVoidの`void/db`（Drizzle） |
| 画像 | 非公開のR2。上げ下ろしはAPIを通す |
| リマインド | 1分ごとのCronがD1を見て、Web Pushで送る |
| ログイン | Better Authのパスキー |
| 秘密の値 | Workersのsecret。リポジトリには書かない |

ドメインは6つの文脈に分ける。参戦記録、グッズ、チケットがコアで、公演カタログとグループが支援、通知が汎用である。コードは`src/contexts/`に置き、文脈の外からは`index.ts`の公開関数だけを呼ぶ。境目はeslint-plugin-boundariesで検査する。表の定義は各文脈の`infrastructure/`に置く。`domain/`があるのは、いまは`ticket`、`catalog`、`notification`である。層の分け方の設計は[ADR-0003](docs/decisions/ADR-0003-layers-in-contexts.md)にある。

構成の図と処理の流れは[アーキテクチャ](docs/architecture.md)、文脈の分け方は[文脈マップ](docs/context-map.md)にある。画面とAPIの対応は[API設計](docs/api.md)にある。

## AI駆動開発と品質の確かめ方

設計とレビューはClaude Codeが行い、実装はDevinが行う。大関さんが要件、設計の判断、レビュー、マージを担う。実装のPRは、Devinが`devin/`で始まるブランチに出す。

人が判断して先へ進めるのは、設計の承認、ADR級の決定、PRのマージである。見る基準は[REVIEW.md](REVIEW.md)と[AGENTS.md](AGENTS.md)の「Code Review Rules」にある。PRを開くと、GitHub ActionsのClaudeとCodexがレビューする。

手元とCIで動く確かめは、次のとおりである。

- ハーネス試験、lint（文脈の境目を含む）、型チェック、Vitest。まとめて動かすコマンドは`bash .claude/scripts/run-quality-gates.sh`である。
- D1の結合試験は`pnpm test:integration`である。
- 画面の流れはPlaywrightのE2Eで確かめる。設定は`playwright.config.ts`にある。
- コアの文脈とリマインドは、fast-checkで「決して破れない決まり」と「2回流しても同じ」を確かめる。
- CIは[`.github/workflows/ci.yml`](.github/workflows/ci.yml)で、PRと`main`へのpushのときに動く。本番への配置は[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)で、変数が許したときだけ行う。

進め方の全文は[進め方の決まり](docs/agents/how-we-work.md)と[作業分担](docs/agents/roles.md)にある。人が決める範囲は[大関さんが決めること](docs/agents/human-decisions.md)にある。

## 主な設計判断

判断の本文は`docs/decisions/`にある。人が決めたことの一覧は[決定の台帳](docs/decisions/register.md)にある。

| ADR | 決めたこと |
| --- | --- |
| [ADR-0001](docs/decisions/ADR-0001-bounded-contexts.md) | 6つの文脈に分ける |
| [ADR-0002](docs/decisions/ADR-0002-schema-and-functions.md) | スキーマと、解散・退会を途中から再開できる形。一部はADR-0008で置き換えた |
| [ADR-0003](docs/decisions/ADR-0003-layers-in-contexts.md) | 文脈の中の層の分け方 |
| [ADR-0004](docs/decisions/ADR-0004-dev-tools.md) | 開発の道具。一部はADR-0008で置き換えた |
| [ADR-0005](docs/decisions/ADR-0005-api-conventions.md) | APIの形の決まり |
| [ADR-0006](docs/decisions/ADR-0006-region-and-cost.md) | AWS時代のリージョンと費用。ADR-0008で置き換えた |
| [ADR-0007](docs/decisions/ADR-0007-cognito-email.md) | Cognitoの認証メール。ADR-0008で置き換えた |
| [ADR-0008](docs/decisions/ADR-0008-cloudflare.md) | インフラとDBをCloudflareに移し、Voidで組む |

プロダクトの約束は[PR/FAQ](docs/prfaq.md)にある。内部FAQの費用とAWSアカウントの節は、ADR-0008より前の記述である。いまの構成はADR-0008と[アーキテクチャ](docs/architecture.md)を見る。

## 手元での動かし方

Node.jsは24、パッケージマネージャはpnpm 12.8.1である。依存は次で入れる。

```bash
pnpm install --frozen-lockfile
```

`package.json`にあるスクリプトは次のとおりである。

| コマンド | すること |
| --- | --- |
| `pnpm lint` | ESLint。文脈の境目の検査を含む |
| `pnpm type-check` | TypeScriptの型チェック |
| `pnpm test` | Vitest |
| `pnpm format:check` | `scripts/`とworkflowの整形 |
| `pnpm build:web` | 画面のビルド |
| `pnpm build:void` | VoidのWorkerと静的ファイルのビルド |
| `pnpm db:migrate:local` | 手元のD1へマイグレーションを流す |
| `pnpm dev:void` | 手元の開発サーバーを起動する |
| `pnpm test:integration` | 手元のD1を使う結合試験 |

Cloudflareのアカウント、本番、結合検証へはつながない。決まりは[コマンドの範囲](docs/agents/command-scope.md)にある。
