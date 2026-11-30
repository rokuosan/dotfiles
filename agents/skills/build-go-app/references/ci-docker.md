# キャッシュとコンテナビルド

## Go のキャッシュ

| 対象 | 確認方法 | 内容 |
| --- | --- | --- |
| `GOMODCACHE` | `go env GOMODCACHE` | ダウンロードしたモジュール |
| `GOCACHE` | `go env GOCACHE` | コンパイル結果やテスト結果など |

パスは OS と実行ユーザーで変わるため、環境の実値を使う。
Go の build cache はソース、コンパイラ、flags などを考慮する。
通常は手動削除する必要がないが、CGO が使う外部 C library の変更は自動検知されないため、関連キャッシュの更新が必要になる。

GitHub Actions では `actions/setup-go` のキャッシュ機能と対象パスを確認し、`actions/cache` で同じパスを二重管理しない。
モノレポでは `cache-dependency-path` で対象モジュールの `go.sum` を指定する。
独自キャッシュのキーには OS、architecture、Go toolchain、依存 hash と必要な build 条件を含める。
CGO では外部 toolchain とライブラリの変更も無効化条件にする。
復元後も必要な build と test を実行し、キャッシュを配布成果物の代用にしない。
キャッシュパスには private module のソースが含まれうるため、公開 PR からの読み取り範囲も確認する。

## Docker での pure Go クロスコンパイル

次は単一モジュール、`./cmd/app`、CGO 不要という条件での例である。
`GO_VERSION` はプロジェクトが使う検証済み patch バージョンを build arg で必須指定する。
配布用ではベースイメージの digest 固定と更新方法も検討する。

```dockerfile
# syntax=docker/dockerfile:1
ARG GO_VERSION
FROM --platform=$BUILDPLATFORM golang:${GO_VERSION}-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY . .
ARG TARGETOS
ARG TARGETARCH
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -mod=readonly -trimpath -o /out/app ./cmd/app

FROM scratch
COPY --from=build /out/app /app
USER 65532:65532
ENTRYPOINT ["/app"]
```

この scratch の例は CA 証明書、タイムゾーン、設定ファイルを使わない最小アプリに限る。
必要なら対応するファイルを明示的にコピーするか、ランタイムイメージを選び直す。
CGO、workspace、local replace、vendor、生成コードを使う場合は入力と工程を調整する。
`go.sum` が存在しない依存なしモジュールには、実際にある入力だけをコピーする。

ダウンロード後の cache mount はレイヤーに保存されないため、後続の `go build` にも同じモジュールキャッシュを mount する。
CI の外部レイヤーキャッシュに命中しても cache mount が空の場合がある。
その場合は build 時に再ダウンロードできる構成にするか、永続 builder などを選ぶ。
オフラインビルドが要件なら、必要なモジュールを含む入力を別途用意する。

`BUILDPLATFORM` と `TARGETOS` / `TARGETARCH` は BuildKit の自動引数であり、Go のホストアーキテクチャをそのままターゲットとしない。
`linux/arm/v7` など variant がある場合は `TARGETVARIANT` から `GOARM` への変換も追加する。
`GOARCH=arm64` と `GOARCH=arm` を混同しない。
この構成はコンパイルをネイティブで実行するが、生成バイナリのテストは対象環境で行う必要がある。

## ビルド情報とイメージの整合性

Go の version / revision と OCI の `org.opencontainers.image.version` / `revision` は同じソース情報から決める。
Docker context に `.git` を含めない場合、VCS 自動記録がなくなることを確認し、必要なら明示的な version 変数へ渡す。
Docker の `LABEL`、Go の `-X`、配布ファイル名の値が食い違わないようにする。
ビルド時刻を含める場合は再現性への影響を評価する。

workflow やマルチアーキテクチャ manifest の統合を変更する場合は、インストール済みの `write-github-actions` スキルを併用する。
Dockerfile 全体のレイヤー配置や実行ステージを変更する場合は `write-dockerfile` スキルを併用する。

## 公式資料

- [Build and test caching](https://pkg.go.dev/cmd/go#hdr-Build_and_test_caching)
- [actions/setup-go](https://github.com/actions/setup-go)
- [Docker cross-compilation](https://docs.docker.com/build/building/multi-platform/#cross-compilation)
- [Docker cache mounts](https://docs.docker.com/build/cache/optimize/#use-cache-mounts)
