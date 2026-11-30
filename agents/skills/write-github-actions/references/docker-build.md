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
