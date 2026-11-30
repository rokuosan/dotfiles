---
name: write-dockerfile
description: Dockerfile の作成、レビュー、最適化に使用する。BuildKit のレイヤーキャッシュ、キャッシュマウント、CI の外部キャッシュ、Docker Buildx Bake によるビルド構成を扱う。
---

# Dockerfile の作成と最適化

既存の実行方法を維持しながら、変更時の再ビルド時間と配布イメージのサイズを改善する。
Docker BuildKit と Buildx を前提とし、利用できる機能は対象環境のバージョンと builder driver で確認する。

## 対象プロジェクトの確認

- Dockerfile、`.dockerignore`、ロックファイル、ビルドスクリプト、Compose、Bake、CI 設定を読む。
- 必要な成果物、起動コマンド、実行ユーザー、ポート、対象プラットフォーム、ネイティブ依存を確認する。
- 遅い工程をビルドログで特定する。初回、変更なし、ソース変更、依存更新を分けて評価する。
- Dockerfile だけで解決できる変更を先に行う。複数ターゲットやローカルと CI の設定共有が必要なら [Bake の構成](references/bake.md) を読む。

## レイヤーとビルドコンテキスト

変更頻度が低く高コストな依存インストールを、頻繁に変わるソースのコピーより前に置く。
依存解決には manifest とロックファイルを先にコピーし、ロックを厳密に使うコマンドを選ぶ。
ワークスペース定義、パッチ、インストールスクリプトなど、その工程が実際に読む入力も含める。

`COPY` / `ADD` の入力や命令が変わると、その工程と依存する後続工程が再実行される。
ファイルの mtime だけの変更ではキャッシュは無効にならない。
通常の `RUN` はリモートのパッケージ更新を自動検知しないため、更新が必要な場合は意図的に再実行する。

- `.dockerignore` で `.git`、ホストの依存ディレクトリ、不要な成果物、秘密ファイルを除外する。ビルドに必要な入力は残す。
- `ARG` は必要なステージと工程の近くに置く。頻繁に変わるバージョン情報などを依存インストールより前で使わない。
- レイヤー数の削減だけを目的に無関係な工程を一つの `RUN` にまとめない。キャッシュの再利用単位で分ける。
- 一時入力だけが必要なら `RUN --mount=type=bind` を検討する。マウント上の変更は残らないため、成果物はマウント外に出力する。

## キャッシュの使い分け

| 仕組み | 再利用するもの | 主な用途 |
| --- | --- | --- |
| レイヤーキャッシュ | 工程の実行結果 | 入力が変わらない工程の省略 |
| `RUN --mount=type=cache` | パッケージやコンパイラの作業キャッシュ | 工程を再実行する際のダウンロードやコンパイルの削減 |
| `cache-from` / `cache-to` | builder 外に保存したビルドキャッシュ | 使い捨て CI や別 builder での工程の再利用 |

キャッシュマウントと外部キャッシュの具体例は [キャッシュの設計](references/cache.md) を読む。
キャッシュが空でも正しい成果物を生成できる構成にする。
秘密情報は `ARG`、`ENV`、`COPY` で渡さず、secret mount や SSH mount を使う。
秘密値の変更自体はキャッシュを無効化しないため、再実行が必要なら秘密ではない入力で制御する。

## 配布イメージの構成

- マルチステージビルドでビルドツールと開発依存を分離し、実行ステージに必要な成果物だけを `COPY --from` する。
- ベースイメージはサポート期間、libc、CA 証明書、共有ライブラリを確認して選ぶ。サイズだけで Alpine や scratch に変更しない。
- 再現性が必要なら digest を固定し、更新方法も用意する。タグや digest の値は公式の提供元で確認する。
- パッケージの取得、インストール、一時ファイル削除は同じ `RUN` で行う。後続レイヤーで削除しても元のレイヤーの容量は減らない。
- Debian 系では `apt-get update` と `apt-get install --no-install-recommends` を同じ `RUN` に置き、キャッシュマウントを使わない場合は `/var/lib/apt/lists/*` を同じ工程で削除する。
- 実行ユーザーとファイル所有権を合わせ、可能なら `COPY --chown` と非 root の `USER` を使う。起動には exec 形式の `ENTRYPOINT` / `CMD` を使う。
- マルチプラットフォームではネイティブ builder、クロスコンパイル、エミュレーションを比較する。`BUILDPLATFORM` / `TARGETPLATFORM` を使う場合も、成果物とランタイムのアーキテクチャが一致することを確かめる。

QEMU は CPU 負荷が高いコンパイルや圧縮で大幅に遅くなりうる。
GitHub Actions での runner 分割と manifest 統合は [Docker ビルドの設計](../write-github-actions/references/docker-build.md) を参照する。

実行ステージの `LABEL` には OCI 標準の `org.opencontainers.image.*` キーを使う。
source、revision、version などは実際の成果物に合わせ、CI から渡す可変値は依存インストールのキャッシュを壊さない位置に置く。
labels と manifest / index annotations の使い分け、metadata-action との連携は [OCI メタデータの設計](../write-github-actions/references/docker-build.md#oci-標準のメタデータ) を読む。

## 検証と報告

既存の検証手順を優先し、利用できる場合は `docker buildx build --check .` でビルドチェックを行う。
実ビルドでは `--progress=plain` で工程ごとの実行時間と `CACHED` を確認する。
変更なしの再ビルド、ソースだけの変更、依存入力の変更で、想定した工程が再利用または再実行されることを確認する。
検証用の変更は一時コピーで行い、利用者のファイルを書き換えない。

最終イメージで起動または既存のスモークテストを行い、権限、共有ライブラリ、必要ファイルの不足を確認する。
`--no-cache` はレイヤーキャッシュを使わない検証であり、ベースイメージ更新には `--pull` が別途必要になる。
キャッシュマウントの空状態を試す場合は隔離した builder を使い、利用者の共有キャッシュを prune しない。

変更理由、実行した検証、測定できた改善、未検証の条件を報告する。
実行できなかったビルドや速度向上を確認済みと記載しない。

## 公式資料

構文や対応条件が不明な場合は、対象バージョンの公式資料を確認する。

- [Dockerfile reference](https://docs.docker.com/reference/dockerfile/)
- [Building best practices](https://docs.docker.com/build/building/best-practices/)
- [Build cache invalidation](https://docs.docker.com/build/cache/invalidation/)
- [Multi-platform builds](https://docs.docker.com/build/building/multi-platform/)
