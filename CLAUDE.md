# yoin

@AGENTS.md
@docs/agents/current-state.md
@docs/agents/how-we-work.md
@docs/agents/roles.md
@docs/agents/human-decisions.md
@docs/agents/review.md
@docs/agents/improvement.md
@docs/agents/session.md
@docs/agents/command-scope.md
@.claude/AGENTS.md
@.agents/AGENTS.md
@.github/AGENTS.md
@docs/AGENTS.md

毎回守る決まりは、直下の`AGENTS.md`。長い手順と背景は、その索引の先で、上の取り込みでも読む。前回の作業はlogs/の最新。
PRを開いたときの自動レビューは、Codex（設定はリポジトリの外）とGitHub ActionsのClaudeが行う。Claudeはpushのたびにも動く。見る基準は`AGENTS.md`の「Code Review Rules」と`REVIEW.md`。
実装はDevinが行う。Claude Codeは設計とレビューを行う。実際の流れは、Devinが`devin/`で始まるブランチにPRを出すことである。直近60件のPRのうち45件が、この形だった。Issueの`devin`ラベルでBotへ渡す流れは、使っていない。そのラベルが付いたIssueは無い。設計は`develop-feature`スキル、DevinのPRのレビューは`review-devin-pr`スキルで進める。子エージェントは検証（`reviewer`、条件を満たすとき`security-reviewer`）と、広い探索（`Explore`）だけ。例外として、impeccableの`critique`は、手順のとおり子エージェントを2つ起動してよい（2026-12-30 大関さんの判断）。
人が読む文章は`.claude/rules/writing-style.md`。
フックは`.claude/settings.json`。危険な操作はフックが止める。
Devinへ渡したIssueのあとは`.claude/scripts/wait-for-pr.mjs`と`review-devin-pr`スキル。
確認の止め方: 変更した範囲のテストは1回、全体のテストは最後に1回だけ回す。頼まれた範囲外の改善に気づいても触らず、最後にメモだけ残す。
他Botへの向き合い方: DevinやCodexなど他Botの指摘をうのみにせず、自分でコードや一次情報を裏取りしてから採否を判断する。
