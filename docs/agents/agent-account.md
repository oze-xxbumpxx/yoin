# エージェントのGitHubアカウント

Codex用のGitHubアカウントは作らない。CodexはPRを自動でレビューする。誰も`@codex review`とコメントしない。Devinは自分のアカウントを持たない。承認とマージは、持ち主`oze-xxbumpxx`だけが行う。

## なぜアカウントを増やさないか

2026-12-05に、Codex用のアカウントは作らないと決めた。レビューは、今のGitHub連携（`chatgpt-codex-connector`）が自動で付ける。

Devinは「Open PRs as Devin」にする。PRとコメントは、Devinのボット`devin-ai-integration[bot]`から出る。人のアカウントは増やさない。

Codexのコメントは`chatgpt-codex-connector[bot]`として読む。持ち主と同じ信頼には入れない。信頼する印（前のレビューの印）は、Claudeと持ち主だけである。場所は`.github/workflows/claude-code-review.yml`。

## 人が手で行うこと

GitHubの設定は、ここではできない。

1. Devinの設定を「Open PRs as Devin」にする。Devin用のアカウントは作らない。
2. `main`にブランチ保護を付ける。ブランチ保護は、条件を満たすまで`main`へ入れない設定である。必須のチェックは`Quality`と`マージに必要な証拠`。Code Ownersからのレビューを必須にする。Code Ownersは、`CODEOWNERS`に書いた承認者で、ここでは持ち主である。
3. 管理者の迂回は、PRの承認の条件だけにする。`Quality`と`マージに必要な証拠`は、管理者でも飛ばせないようにする。

## このリポジトリに置いたもの

- `.github/CODEOWNERS`。すべてのファイルの承認者は`@oze-xxbumpxx`。
- `.github/workflows/claude-code-review.yml`。`chatgpt-codex-connector[bot]`と`devin-ai-integration[bot]`のコメントは、エージェントのレビューとして読む。信頼する印の一覧には入れない。
- `AGENTS.md`と`.agents/skills/devin-workflow/SKILL.md`。誰が誰かと、`@codex review`をコメントしないことを書いた。

秘密の値（トークンやパスワード）は、リポジトリにも、この文書にも書かない。
