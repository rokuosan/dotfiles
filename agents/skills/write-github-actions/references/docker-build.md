# Docker イメージのビルドとマルチアーキテクチャ

## ビルド方式の選択

QEMU は別アーキテクチャの命令をエミュレーションするため、コンパイルや圧縮などの CPU 負荷が高い工程ではネイティブ実行より大幅に遅くなりうる。
[build-push-action Issue #1348](https://github.com/docker/build-push-action/issues/1348) には、amd64 が数秒、arm64 が約20分という報告がある。
これは個別環境の報告であり、一般的な速度比として扱わない。
キャッシュ miss、ネットワーク、runner の CPU とメモリ、エミュレーションをログで切り分ける。

| 方式 | 適する条件 | 確認事項 |
| --- | --- | --- |
| ネイティブ runner の matrix | 各アーキテクチャの実行環境を用意できる | runner の提供条件、費用、manifest 統合 |
| マルチノードの Buildx builder | ネイティブのビルド基盤を共有する | 接続認証、ノードの隔離、可用性 |
| クロスコンパイル | ツールチェーンがターゲット向け出力に対応する | CGO、共有ライブラリ、対象環境でのテスト |
| QEMU | 導入を簡単にしたい、対象が軽量、ネイティブ runner がない | CPU 負荷、実行時間、互換性 |

重い arm64 ビルドに QEMU を既定で追加せず、ネイティブ runner またはクロスコンパイルを先に比較する。
QEMU を使う場合は必要なプラットフォームだけ登録し、通常は Buildx のセットアップより前に行う。
runner を Arm に変えただけで、単一 runner 上の amd64 と arm64 が両方ネイティブになるわけではない。

GitHub-hosted runner の例は amd64 が `ubuntu-24.04`、arm64 が `ubuntu-24.04-arm` である。
ラベルの提供状況、リポジトリの可視性、プラン、GHES の制約は実装時に公式資料で確認する。
self-hosted runner を使う場合も未信頼 PR の隔離条件を維持する。

## ネイティブ runner で分割する構成

次は job の matrix 部分であり、完全な workflow ではない。
各 job の Buildx には `matrix.platform` の一つだけを渡し、ネイティブビルドでは QEMU を追加しない。

```yaml
strategy:
  fail-fast: false
  matrix:
    include:
      - platform: linux/amd64
        runner: ubuntu-24.04
        arch: amd64
      - platform: linux/arm64
        runner: ubuntu-24.04-arm
        arch: arm64
runs-on: ${{ matrix.runner }}
```

実装では次の契約を満たす。

1. 同じ commit とビルド設定を各 job に渡す。checkout、Buildx、login、build-push などの外部 actions は、提供元で確認した完全長 SHA に固定する。
2. 各 job は一つの platform をビルドし、信頼できる公開イベントではレジストリへ digest 単位で push する。build-push-action の `outputs` なら `type=image,name=<image>,push-by-digest=true,name-canonical=true,push=true` を使える。
3. 各 build の `digest` output を、その run とアーキテクチャに固有の artifact 名で渡す。matrix job の単一 output を全要素の digest 一覧として使わない。
4. merge job は `needs` で全 build の成功を待ち、現在の run の期待する digest だけを集める。形式、件数、対象イメージを検証して manifest を作る。
5. 最終タグの更新は merge job だけが行う。各 build job が同じ最終タグを push して上書きし合わないようにする。

検証済み digest を環境変数に受け取った場合の統合例:

```sh
docker buildx imagetools create \
  --tag "$IMAGE:$TAG" \
  "$IMAGE@$AMD64_DIGEST" \
  "$IMAGE@$ARM64_DIGEST"
docker buildx imagetools inspect "$IMAGE:$TAG"
```

provenance / SBOM を付けると、各 digest が attestation を含む image index を指す場合がある。
統合時に attestation を落とさず、最終 index に期待する実行対象の platform と関連情報があるか確認する。
単純に manifest の総数だけを2件と判定しない。
各アーキテクチャで起動やスモークテストを行い、誤ったバイナリの混入や共有ライブラリ不足を確認する。

公式の [Docker GitHub Builder](https://docs.docker.com/build/ci/github-actions/build-workflow/) のように分散ビルドと統合を提供する reusable workflow も候補になる。
採用時は固定した ref の実装、必要権限、runner 対応、署名、キャッシュ、入力と出力の契約を確認する。
独自 matrix と同じ責任をどこまで引き受けるかを比較し、既存構成に合う方を選ぶ。

## OCI 標準のメタデータ

OCI Image Spec で定義された `org.opencontainers.image.*` キーを使い、イメージの由来とバージョンを追跡できるようにする。
標準キーのメタデータ付与と、manifest / config / layer の media type を含む OCI Image 形式への適合は別に確認する。
labels を付けただけで OCI Image Spec 全体に準拠したと断定しない。

| キー | 値の決め方 |
| --- | --- |
| `org.opencontainers.image.source` | 実際のソースリポジトリ URL |
| `org.opencontainers.image.revision` | 実際にビルドしたソースの commit SHA |
| `org.opencontainers.image.version` | パッケージ化したソフトウェアのバージョン |
| `org.opencontainers.image.created` | ビルド日時を RFC 3339 形式で表した値 |
| `org.opencontainers.image.title` / `description` | イメージ名と説明 |
| `org.opencontainers.image.licenses` | 実際の配布条件を表す SPDX license expression |
| `org.opencontainers.image.documentation` | ドキュメント URL。存在する場合に付与 |

ライセンスや公開 URL を推測で補わない。
独自キーは自分の reverse-domain namespace を使い、予約された `org.opencontainers` 配下に追加しない。
すべて公開情報として扱い、秘密値や内部 URL を含めない。

`docker/metadata-action` で tags、labels、annotations を生成し、`docker/build-push-action` の対応する入力へ渡す。
両 action は検証した完全長 commit SHA に固定する。
次は build-push-action の `with` に追加する部分であり、先行する metadata step の `id` を `meta` とする。

```yaml
labels: ${{ steps.meta.outputs.labels }}
annotations: ${{ steps.meta.outputs.annotations }}
```

タグの生成ルール、`latest` の付与条件、version の選択を明示し、metadata-action の既定値を実際の出力で確認する。
PR の merge commit と head commit、別 ref の checkout を区別し、`revision` が実際のビルド対象と一致するよう上書きする。
metadata の文字列も `run` に直接埋め込まず、action input や引用した環境変数として渡す。

**labels** は image config の `config.Labels`、**annotations** は manifest、index、descriptor に保存される。
同じ標準キーでも格納場所が異なり、一方を設定しても他方へ自動複製されるとは扱わない。
レジストリの UI や利用ツールが読む場所に合わせて選ぶ。
metadata-action の `DOCKER_METADATA_ANNOTATIONS_LEVELS` では `manifest`、`index` などの出力先を指定できるが、選んだ exporter がその階層を生成することも確認する。

分散ビルドでは source、revision、version と採用する created の値を全 platform で揃える。
共通値は prepare job などで決め、後続 job へ明示的に渡す。
新しい index を作る merge job では index annotations を明示的に付与し、子 manifest の値が自動で引き継がれると仮定しない。
たとえば検証した値を使い、`imagetools create --annotation "index:org.opencontainers.image.source=$SOURCE_URL"` の形で指定できる。
created の更新は digest と再現性に影響するため、再現可能ビルドでは日時の方針も決める。

公開後は `docker buildx imagetools inspect --raw` で index と子 manifest の annotations を確認し、各 platform の config labels も確認する。
必要ならネイティブ runner で対象 digest を pull し、`docker image inspect` の `.Config.Labels` を読む。
OCI 形式が要件なら exporter の `oci-mediatypes` 対応と実際の media type も検証する。
メタデータは自己申告であり、署名、provenance、SBOM の代替にはならない。

## キャッシュと Dockerfile

- BuildKit の `gha` backend では、例として `scope=app-amd64` と `scope=app-arm64` のようにイメージと platform ごとに分ける。registry cache でも書き込み参照先を分ける。
- 同じアーキテクチャの再実行で使える安定した scope にし、commit SHA だけで毎回新しいキャッシュを作らない。異なる信頼境界からの読み込みは別途制御する。
- `mode=max` の転送量と保存時間を含めて測定する。キャッシュがあっても QEMU の再コンパイルの遅さが解消すると仮定しない。
- build-push-action の既定 Git context は先行 step が変更したローカルファイルを反映しない。コード生成などを行う場合は checkout と明示的な `context: .` を使う。
- `FROM --platform=$BUILDPLATFORM` と `TARGETOS` / `TARGETARCH` を使うクロスコンパイルでは、コンパイラをネイティブで動かし、出力をターゲット向けにする。ターゲットの `RUN` が残れば QEMU が必要になる場合がある。
- CGO やネイティブ拡張、libc の互換性を確かめ、クロスコンパイルできない部分はネイティブ runner へ分ける。
- Bake はターゲットと設定の共有に使う。Bake で platform を列挙するだけでは、別のネイティブ runner に自動分散されない。

## 公開権限と PR 検証

PR は原則 login、push、公開タグの更新をせずビルドとテストを行う。
フォーク由来のコードを、レジストリへ書き込める特権 job へ持ち込まない。
公開用の per-platform build は digest の push にも認証が必要になる。
GHCR の場合、必要な build job と merge job に限って `packages: write` を付ける。
OIDC や attestation で必要な権限は、その機能を使う job だけに追加する。
Dockerfile に認証情報を `ARG` や `COPY` で渡さず、BuildKit の secret / SSH mount を使う。

同時実行で古い run が最終タグを上書きしないよう、公開処理の concurrency とタグ方針を決める。
部分成功では最終タグを公開しない。
`--load` のマルチプラットフォーム対応は image store に依存するため、通常は各 runner で単一 platform を読み込み、統合結果はレジストリで検証する。

## 検証と測定

cold / warm cache ごとに、各 platform の build、cache 転送、テスト、manifest 統合、全体の所要時間を比較する。
ネイティブ runner は待ち時間やリソースも異なるため、改善倍率を推測で記載しない。
PR の非公開ビルド、片方の build 失敗、再実行、最終 index の内容も確認する。
実行していない公開や性能測定は未検証と報告する。

## 公式資料

- [Multi-platform builds](https://docs.docker.com/build/building/multi-platform/)
- [Multi-platform image with GitHub Actions](https://docs.docker.com/build/ci/github-actions/multi-platform/)
- [GitHub-hosted runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)
- [build-push-action](https://github.com/docker/build-push-action)
- [imagetools create](https://docs.docker.com/reference/cli/docker/buildx/imagetools/create/)
- [Manage tags and labels](https://docs.docker.com/build/ci/github-actions/manage-tags-labels/)
- [docker/metadata-action](https://github.com/docker/metadata-action)
- [OCI predefined annotation keys](https://github.com/opencontainers/image-spec/blob/main/annotations.md)
- [Docker annotations](https://docs.docker.com/build/metadata/annotations/)
