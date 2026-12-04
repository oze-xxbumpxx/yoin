# エージェントのGitHubアカウント

エージェント用のGitHubアカウントは、`oze-xxbumpxx-codex`の1つだけである。Codexがこれを使う。Devinは自分のアカウントを持たない。承認とマージは、持ち主`oze-xxbumpxx`だけが行う。

## なぜ1つか

GitHubの利用規約のB.3は、アカウントの数の決まりである。無料のアカウントを、1人でいくつも持ってはいけない。機械用（自動化だけに使うアカウント）は、1つだけ追加してよい。だからエージェント用は1つにする。

Devinは「Open PRs as Devin」にする。これは、PRとコメントをDevinのボット`devin-ai-integration[bot]`から出す設定である。人のアカウントを増やさない。

Codexは`oze-xxbumpxx-codex`から出す。このログインは、レビューのコメントとして読む。持ち主と同じ信頼には入れない。信頼する印（前のレビューの印）は、Claudeと持ち主だけである。場所は`.github/workflows/claude-code-review.yml`。

## 人が手で行うこと

アカウントの作成と、GitHubの設定は、ここではできない。

1. GitHubで`oze-xxbumpxx-codex`を作る。すでに作ってあれば、新しくは作らない。
2. `oze-xxbumpxx/yoin`に共同作業者として招待する。権限はWriteにする。Adminにはしない。Writeは、ブランチへpushし、PRを出せる。Adminは、設定や秘密の値も変えられる。
3. Codexを、このアカウントに接続する。CodexのPRとレビューが、持ち主から出ないようにする。
4. Devinの設定を「Open PRs as Devin」にする。Devin用のアカウントは作らない。
5. `main`にブランチ保護を付ける。ブランチ保護は、条件を満たすまで`main`へ入れない設定である。必須のチェックは`Quality`と`マージに必要な証拠`。Code Ownersからのレビューを必須にする。Code Ownersは、`CODEOWNERS`に書いた承認者で、ここでは持ち主である。
6. 管理者の迂回は、PRの承認の条件だけにする。`Quality`と`マージに必要な証拠`は、管理者でも飛ばせないようにする。

## このリポジトリに置いたもの

- `.github/CODEOWNERS`。すべてのファイルの承認者は`@oze-xxbumpxx`。
- `.github/workflows/claude-code-review.yml`。`oze-xxbumpxx-codex`と`devin-ai-integration[bot]`のコメントは、エージェントのレビューとして読む。信頼する印の一覧には入れない。
- `AGENTS.md`と`.agents/skills/devin-workflow/SKILL.md`。誰が誰かを書いた。

秘密の値（トークンやパスワード）は、リポジトリにも、この文書にも書かない。
