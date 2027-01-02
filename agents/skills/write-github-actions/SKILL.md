---
name: write-github-actions
description: GitHub Actions ワークフローの作成、レビュー、改善に使用する。依存キャッシュ、SHA pinning、信頼境界、最小権限、OIDC、Docker のマルチアーキテクチャビルド、CI の実行時間を扱う。再利用部品自体の設計は write-reusable-actions を使う。
---

# GitHub Actions ワークフローの作成

対象リポジトリの実行手順を CI に反映し、未信頼コードの検証と秘密情報を使う処理を分離する。
GitHub.com と GitHub Enterprise Server、runner のバージョンで機能が異なるため、新しい構文や action の対応条件は公式資料で確認する。

## 既存構成とイベントの確認

- `.github/workflows`、利用中の actions、ロックファイル、CI 用スクリプト、Dependabot / Renovate の設定を読む。
- 実行したいイベント、fork PR の扱い、必要なチェック名、runner、公開先、使用する認証を確認する。
- PR 検証には原則 `pull_request` を使い、公開やデプロイは信頼できる ref のイベントに限定する。
- `paths` やブランチフィルターで必須チェックが実行されず、マージ待ちにならないか確認する。merge queue を使う場合は `merge_group` も検討する。
- 同じ run 内の成果物受け渡しには artifact、run をまたぐ再生成可能なデータには cache を選ぶ。

## 最小権限と認証

workflow の `permissions` を明記し、`{}` または必要なら `contents: read` を基準にする。
追加権限は必要な job だけに付与し、`write-all` を使わない。
権限を列挙すると未指定の権限は `none` になるため、各 job の実処理と照合する。

- リポジトリ変更には `contents: write`、PR 操作には `pull-requests: write` など、API の要求する scope を確認する。
- `id-token: write` は OIDC が必要な job に限る。クラウド側でも repository、ref、environment、audience などの claim を制限する。
- 長寿命のクラウド鍵より OIDC、`GITHUB_TOKEN` で足りない場合は用途を絞った GitHub App token などを検討する。
- checkout 後の Git 認証が不要なら `persist-credentials: false` にする。
- secrets は必要な step にだけ渡す。ログ、キャッシュ、artifact、job output に秘密値を保存しない。マスキングを漏えい防止の保証として扱わない。
- デプロイには environment の保護ルールと信頼できる ref の条件を組み合わせる。workflow の条件だけで外部サービス側の認可を代替しない。

## 依存の固定と更新

外部の `uses:` は、公式リポジトリで確認した完全長の commit SHA に固定する。
公式 actions と外部 reusable workflows も対象にし、コメントに対応するリリースを残す。
SHA を推測したり、タグ名を SHA の代わりとして扱ったりしない。
annotated tag は commit まで解決し、実際の提供元とコードを確認する。
ローカル参照には `@SHA` を付けない。

SHA 固定はトップレベルの参照を固定するもので、内部の actions、ダウンロードするバイナリ、コンテナまで自動で固定するわけではない。
重要な依存は推移的な参照、整合性検証、Docker image digest も確認する。
対象環境が workflow dependency lockfile を提供している場合は、その対応範囲と既存の運用を調べて採用を検討する。

既存の Dependabot / Renovate で `github-actions` の更新を維持し、更新差分とリリースノートを確認できる構成にする。
固定のために更新が止まる構成を避ける。

## 信頼境界とスクリプト

PR のタイトル、本文、ブランチ名、inputs、外部 artifact、キャッシュは未信頼入力として扱う。
`${{ ... }}` を `run:` のコードに直接埋め込まず、`env` などでデータとして渡す。
シェルでは引用し、`eval` や生成したコマンド文字列の実行を避ける。
値を引用しても、オプション注入やパストラバーサルの対策は別途必要になる。

```yaml
- name: Inspect title
  env:
    PR_TITLE: ${{ github.event.pull_request.title }}
  shell: bash
  run: printf '%s\n' "$PR_TITLE"
```

`pull_request_target` で PR head の checkout、依存インストール、スクリプト実行をしない。
そのイベントはメタデータ操作などに限定し、未信頼コードは非特権の検証 workflow に分ける。
`workflow_run` も権限が変わる境界であり、先行 run の成功だけでコードや artifact の安全性を判断しない。
公開リポジトリの fork PR を永続的な self-hosted runner で実行しない。
必要なら隔離された使い捨て runner とネットワーク制限を設計する。

## キャッシュと実行時間

キャッシュを追加、変更する場合は [キャッシュの設計](references/cache.md) を読む。
Docker のレイヤーキャッシュは BuildKit の `cache-from` / `cache-to` として扱い、依存パッケージのキャッシュと区別する。

- `timeout-minutes` を job の用途に合わせる。
- PR の古い実行を止める場合は workflow と ref を含む `concurrency` group を使う。デプロイ中断は公開先の整合性を確認して判断する。
- matrix は互換性の検証に必要な軸に絞り、`fail-fast` と `max-parallel` を用途に合わせる。
- `fetch-depth: 0`、巨大 artifact、不要な job 依存を避ける。ただし履歴が必要なツールには必要な範囲を取得する。
- artifact の保存対象と保持期間を絞り、秘密ファイルを含めない。

## Docker イメージのビルド

GitHub Actions で Docker をビルドする場合は [Docker ビルドの設計](references/docker-build.md) を読む。
CPU 負荷が高いマルチアーキテクチャビルドでは、QEMU を使う前にネイティブ runner の matrix とクロスコンパイルを比較する。
platform ごとの digest を収集し、全 build の成功後に manifest を統合する構成を検討する。
metadata-action で OCI 標準の labels / annotations を生成し、実際の source と revision を記録する。
manifest 統合後も index と各 platform のメタデータを確認する。

## 検証と報告

利用可能なら **`arbitre`**（`jdx/arbitre`）を優先してワークフロー、composite action、Dependabot 設定の検査とセキュリティ確認を行う。
`arbitre` は `shellcheck` を呼び出すため、ローカルや CI の再現性が必要なら `mise.toml` に `arbitre` と `shellcheck` を固定する。
`arbitre` によるワークフロー検査はアプリ検証（CI）の job に混ぜず、専用の workflow に分離する。
`jdx/mise-action` を使う場合は `install_args` で各 workflow が実際に使うツールだけをインストールする。
`paths` フィルターを付ける場合は、必須チェックに設定してマージ待ちにならないか確認する。
`arbitre` が使えない環境では `actionlint` や `zizmor` で代替・補完する。
既存の formatter と linter を優先し、ツール未導入なら未実施と報告する。
単なる YAML parse では式、イベント、権限、action の互換性までは検証できない。

正常系に加え、fork PR、空のキャッシュ、依存更新、キャンセル、秘密情報のない実行を確認する。
ローカル実行ツールだけで GitHub の権限や OIDC の動作を検証済みとしない。
検証のために公開やデプロイを勝手に発火させない。
変更理由、必要権限、固定した依存の出典、実施した検証と未検証の条件を報告する。

## 公式資料

- [Workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
- [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)
- [OIDC](https://docs.github.com/en/actions/concepts/security/openid-connect)
- [Dependabot configuration](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference)
