# コマンドの範囲

もとはリポジトリ直下の`AGENTS.md`の「コマンドの範囲」。中身は移しただけで、決まりは変えていない。短い禁止は直下の`AGENTS.md`の「してはいけないこと」。2026-11-27に、ADR-0008（AWSとNeonからCloudflareへ移す）に合わせて、AWSとNeonの言葉をCloudflareの言葉に直した。

## コマンドの範囲

Claude Code、Devin、Codexがコマンドを実行してよい範囲は、この節に書く。
根拠はOpenAIの記事「Inside the Codex sandbox」（2026-11-18、https://openai.com/index/inside-the-codex-sandbox ）。
記事の既定は、作業フォルダの中だけを書き換え、`.git`の設定は読み取りだけにし、通信は必要なときだけ足す、というもの。
yoinは通常の作業にOSによる強制を入れず、同じ範囲を文章の決まりとして置く。
DevinにはClaude Codeの危険操作フックが効かないので、起動引数の`--permission-mode dangerous`が付いていても、この範囲は広がらない。

下の試作の例外を除き、書き込んでよいのは、今の作業クローンの作業ツリーと、下に書く状態ディレクトリだけ。
コミットと、作業ブランチへのpushに必要なgitの更新は、作業ツリーへの書き込みに含める。
次の場所は変えない。

- `.git/hooks`、`.git/config`、`core.hooksPath`、リモートのURL
- ホームディレクトリの設定（`~/.gitconfig`、`~/.ssh`、`~/.aws`、`~/.codex`、シェルの設定）
- 作業クローンの外。ただし、次の状態ディレクトリを除く

品質確認（`bash .claude/scripts/run-quality-gates.sh`）と、ハーネスが状態を残す処理は、`.claude/lib/harness-paths.mjs`が決めた状態ディレクトリへ書いてよい。
既定は`~/.local/state/<名前空間>`である。
`XDG_STATE_HOME`か`HARNESS_STATE_DIR`があれば、そちらを使う。
このディレクトリ以外を、ホームディレクトリへ確認なしに書かない。
上の設定ファイルは、この例外に含めない。
この例外は、PRの「コマンドの範囲」に書かなくてよい。

確認なしで通信してよい相手は、次の3つ。

- このリポジトリのGitHub。`git fetch`、作業ブランチへの`git push`、このリポジトリを見る`gh`
- パッケージの取得先。依存を新しく足してよいのは、依頼がその依存を含めているときだけ
- 手元のテストが使うlocalhost
  - この変更が`main`に入ったら、作業クローン内で`void@1.12.2`を起動できる。できるのは、配置しない初期化（`void init --deploy none`）、手元の開発サーバー、配置しないビルド、手元のD1の操作に限る。
  - D1のマイグレーションやSQLの実行は、手元のD1だけを対象にする。`--remote`やリモートの接続先は指定せず、リモートにも接続するコマンドは使わない。本体用と送信記録用の2つのD1を扱う手順は、[VoidとD1の準備（C04、`void-d1-setup`）](../implementation-plans/first-slice.md#voidとd1の準備void-d1-setup)で決める。
  - Voidでは、`void db migrate`と`void db execute`は`--remote`を付けないと手元のD1を使う（`void@1.12.2`の`dist/db-BSuWV1PI.mjs:2140,2354`）。`void db generate`は移行用のSQLを作るだけ。これらのVoidコマンドに`--local`は付けない。
  - wranglerを使う場合は、`wrangler d1 migrations apply <DB>`と`wrangler d1 execute <DB>`に`--local`を付ける（[D1のコマンド一覧](https://developers.cloudflare.com/d1/wrangler-commands/)）。`<DB>`には対象のDB名またはバインディング名を指定する。
  - 開発サーバーはlocalhostだけで待ち受け、D1・R2・Queuesは手元のものだけを使う。Voidと子プロセスの通信も、上で許可した3つに限る。それ以外へ通信しようとする場合は、通信を止められなければ起動しない。
  - 開発サーバーや手元のD1など、Miniflareが起動しうる手元の操作では、Voidでもwranglerでも毎回`CLOUDFLARE_CF_FETCH_ENABLED=false`を渡す。取得を再び有効にする`cf`オプションは明示しない。取得先の`workers.cloudflare.com/cf.json`は、許可した3つに含まれない。
  - Voidの別の版は、利用状況を送信しないか、送信を止める方法を確かめるまで起動しない。一般ルールでVoidを起動するときは、子プロセスにも`CF_SEND_TELEMETRY=false`と`WRANGLER_SEND_METRICS=false`を渡す。wranglerを直接動かす場合も`WRANGLER_SEND_METRICS=false`にする。
  - 一般ルールでVoidを起動するたびに、`TMPDIR`には作業クローン内のGitが無視するディレクトリの絶対パスを渡す。Miniflareなどが一時ファイルをクローンの外に書かないようにする。作業クローンのルートでの例:

    ```bash
    void_tmp="$(pwd -P)/node_modules/.cache/void-tmp"
    mkdir -p "$void_tmp" &&
      TMPDIR="$void_tmp" CF_SEND_TELEMETRY=false WRANGLER_SEND_METRICS=false \
        CLOUDFLARE_CF_FETCH_ENABLED=false void db generate
    ```

  - cf CLIは、大関さんがこの手順の変更を承認し、その変更が`main`に入ってから起動できる。起動するたびに環境変数`CF_SEND_TELEMETRY`を`false`にする。確認した版は`cf@0.15.0`、`cf@1.0.0-rc.5`、`cf@1.0.0-rc.6`。ほかの版は、止め方を確かめるまで起動しない。
  - [VoidのIssue #946](https://github.com/voidzero-dev/void/issues/946)で開発元は、Void自身は利用状況を収集しないと回答した。[CLIの調査（C02）](../reviews/first-slice-cli-telemetry.md)は、この回答を根拠に完了とした。通信を観測して確かめたわけではない。
  - この手順は、Cloudflareのアカウントなどへの接続の禁止を変えない（ADR-0008）。
  - AWS Emulator（ADR-0004の2026-11-25の追記）は、ADR-0008でAWSをやめたので使わない

Cloudflareのアカウント（D1、R2、Queues、Workers、secret）、本番、結合検証には繋がない。もとのAWSとNeonにも繋がない。
`void deploy`、`void secret put`、`wrangler login`、D1のマイグレーションの適用（`--remote`）、D1を過去の時点に戻す操作もしない。危険操作のフック（`.claude/hooks/guard-dangerous.mjs`）はこのうちよく使うものを止めるだけで、全部ではない。フックが止めなくても、Cloudflareのアカウントに触れる操作はしない。`terraform apply`、`terraform destroy`もしない。
リポジトリのファイルや環境変数を、上の3つ以外へ送らない。

### 外へ通信できない環境でだけVoidの試作を許す

オーナーは2026-11-28に、[Voidの試作（#114、C03）](https://github.com/oze-xxbumpxx/yoin/issues/114)に限って例外を承認した。この見直しが`main`に入った後、この例外を使うのは、オーナーが作業クローンの外で実ブラウザのパスキーを再試験するときだけとする。再試験には、次の条件をすべて満たす必要がある。

- 外への通信を遮断した使い捨ての環境を使う。Void、子プロセス、試作の確認に使うブラウザの通信は、環境内のループバックと同じ機械のアドレスだけに限る。外への名前解決とIP接続は拒否されるようにする。
- `HTTP_PROXY`、`HTTPS_PROXY`、`ALL_PROXY`などのプロキシ設定は引き継がない。外へ通信を中継するサービスにはつながない。
- 起動の前に、Voidを使わず、試作と同じ遮断の下で、外への接続が遮断によって失敗することを確かめる。確認には、遮断しなければ届くと分かっている宛先を使う。設定、接続先、結果を[試作の記録](../reviews/first-slice-void-spike.md)に残す。遮断を確かめられなければ起動しない。
- 起動の前に、同じ機械で待ち受けているサービスを一覧にし、試作の記録に残す。
- 認証情報を持ち込まない。試作と起動前の確認は`env -i`で環境変数を空にしてから始める。`PATH`、`HOME`（空の一時ディレクトリ）、`TMPDIR`、`LANG`など、動かすのに要る変数だけを渡す。`CLOUDFLARE_*`は渡さない。試作の記録には、渡した変数の名前だけを残し、値は残さない。ホストの認証情報や設定ファイルを環境から読める状態にしない。
- ホストの認証情報の置き場は、遮断のプロファイルでも読み取りを拒否する。対象はホストの`~/.ssh`、`~/.aws`、`~/.config`、`~/.npmrc`、`~/.gitconfig`、Gitの認証情報の保存先、`~/.wrangler`、キーチェーンなどとする。
- 起動の前に、試作と同じプロファイルで認証情報の置き場を読めないことを確かめ、試作の記録に残す。確認できなければ起動しない。中身は記録しない。
- 試作は作業クローンの外で行い、試作物は製品コードにもリポジトリにも入れない。遮断したまま試作が動かなければ、遮断を緩めず中止して報告する。

Cloudflareへの接続、`void deploy`、`void secret put`、D1のリモートマイグレーション（`--remote`）は引き続き禁止する。

通常のVoidの起動には、上の「手元のテストが使うlocalhost」のルールを使う。この例外を後続の作業には使わない。

## 作業クローンの扱いと報告

Gitが追跡しないディレクトリ（`node_modules`など）を書き換えて、不具合を直したことにしない。
その変更はPRに含まれず、次にコマンドを実行する人の手元の道具だけが変わる。
依存を変えるときは、リポジトリに入るロックファイルを変える。

範囲を超えるコマンドが要るときは、実行せずに止める。
何が要るかと、そうする理由を、ユーザーか呼び出し側に渡す。

品質コマンドを通したと書くときは、このセッションで実行したコマンドと終了コードを、PRの「確かめたこと」に書く。
PRの「コマンドの範囲」には、上の禁止に触れたものを書く。
無ければ「なし」と書く。
