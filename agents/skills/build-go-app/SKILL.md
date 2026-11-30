---
name: build-go-app
description: Go アプリケーションのビルド、配布バイナリの作成、ビルド設定のレビューや最適化に使用する。ツールチェーン、依存管理、キャッシュ、クロスコンパイル、CGO、再現性、バージョン情報、Docker と CI でのビルドを扱う。
---

# Go アプリケーションのビルド

既存のビルド契約を確認し、実行先で動作する成果物を作る。
Go のバージョンや対応プラットフォームを推測せず、対象ツールチェーンの `go help` と公式資料で確認する。

## ビルド対象の確認

- `go.mod`、`go.sum`、`go.work`、vendor、Makefile、mise、CI、Dockerfile、GoReleaser などの既存設定を読む。
- `main` パッケージのパス、出力名、対象 OS / architecture、最低 CPU 要件、CGO、build tags、生成コード、埋め込みアセットを確認する。
- `go version` と `go env` の必要な項目を確認する。`GOTOOLCHAIN`、`GOFLAGS`、`GOWORK` による意図しない切り替えに注意する。
- `go.mod` の `go` は最低要求バージョンであり、使用ツールチェーンの完全固定とは区別する。配布ビルドでは patch バージョンと更新方法を定める。
- `GOTOOLCHAIN=auto` は新しいツールチェーンを取得しうる。固定環境なら事前に必要な Go を用意し、必要に応じて `GOTOOLCHAIN=local` で意図しない取得を防ぐ。

## モジュールと入力の管理

`go.mod` と `go.sum` をビルド入力に含める。
`go.sum` は依存解決のロックファイルそのものではなく、取得するモジュールのチェックサムを記録する。
ビルドを通すために `go get -u` や無条件の `go mod tidy` で依存を変更しない。

- CI でモジュール定義の意図しない変更を防ぐなら `-mod=readonly` を使い、前後の差分も確認する。`go.sum` の変更まで完全に禁止する保証として扱わない。
- vendor を使うプロジェクトでは `-mod=vendor` を選び、モジュールダウンロード方式と混在させない。
- workspace とローカル `replace` の入力を確認する。単独モジュールの配布が目的なら、`GOWORK=off` で成立するかも確認する。
- `go generate` は `go build` から自動実行されない。必要な生成処理を明示し、生成ツールのバージョンとアセットを固定する。
- private module は `GOPRIVATE` と最小限の認証を設定し、公開 proxy や checksum database に非公開パスを送らない。全体の `GOSUMDB` を無効にして対処しない。
- 認証情報を URL、ビルド引数、ログ、成果物に残さない。

## ビルドコマンドと成果物

次は `./cmd/app` が main パッケージの場合の例であり、対象のパスに合わせる。

```sh
mkdir -p dist
go build -mod=readonly -trimpath -o dist/app ./cmd/app
go version -m dist/app
```

単一の `.go` ファイルを列挙すると、同じパッケージの別ファイルを取りこぼすため、通常はパッケージパスを指定する。
`go build ./...` は全パッケージのコンパイル確認であり、配布用バイナリを指定名で保存する処理とは分ける。

- `-trimpath` はビルド元の絶対パスを除去する。単独で完全な再現性や情報秘匿を保証するものではない。
- `-ldflags='-s -w'` はサイズが要件の場合に比較する。デバッグ情報の削減と調査への影響を評価し、無条件に付けない。
- `-a`、`go clean -cache`、`go clean -modcache` は通常のビルド手順に入れない。キャッシュを無効にする必要がある理由を特定してから使う。
- `GOAMD64`、`GOARM` などは実行先の CPU 要件に合わせる。ビルド機の性能だけを基準に命令セットを引き上げない。

## バージョン情報と再現性

Go が記録する build info は `go version -m`、アプリ内では `runtime/debug.ReadBuildInfo` で確認できる。
VCS 情報の自動記録は `-buildvcs` の条件に依存するため、Git がないコンテキストや dirty tree でも実際の出力を調べる。
`-buildvcs=false` は VCS 情報を落とす選択であり、再現性のためだけに既存の追跡情報を無条件に削らない。

独自 version command が必要なら、既存の string 変数へ linker の `-X importpath.name=value` で渡す。
変数が存在し、定数でなく、文字列定数式による初期化など `-X` の条件を満たすことを確認する。
たとえば `main.version` がある場合は `go build -ldflags="-X main.version=$VERSION" ...` の形にできる。
入力は許容形式を検証し、引用する。秘密値を埋め込まない。

再現可能ビルドが要件なら、同じソース、Go、依存、CGO toolchain、flags、生成物で独立した作業ディレクトリから作り、バイナリの hash を比較する。
毎回の現在時刻やランダム値を埋め込むと一致しなくなるため、日時と VCS 情報の方針も決める。
配布アーカイブはファイル順、mtime、権限も再現性に影響する。
必要なチェックサム、署名、provenance は配布工程で用意する。

## クロスコンパイルと CGO

pure Go では、たとえば `CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build ...` で別ターゲット向けにコンパイルできる。
これはビルド機の Go compiler が動くため、コンパイル自体に QEMU を必要としない。
実行先に依存するファイル選択や build tags が変わるため、対象ごとに確認する。

`CGO_ENABLED=0` は配布を簡単にするためだけに強制しない。
CGO 専用依存が使えなくなったり、DNS やユーザー情報の解決方法などが変わったりする。
CGO が必要なクロスコンパイルには対象向けの C / C++ compiler、headers、libraries が必要で、`CC` なども適切に設定する。
設定が複雑なら対象アーキテクチャのネイティブ runner を選ぶ。

CGO を有効にしたバイナリは glibc / musl、dynamic loader、共有ライブラリの対応を確認する。
`CGO_ENABLED=0` の指定だけで配布要件がすべて満たされると判断せず、`file` や ELF の `readelf` などで成果物を検査する。
静的バイナリでも CA 証明書、タイムゾーン、設定、アセットが必要な場合がある。

## キャッシュと CI / Docker

CI や Docker を変更する場合は [キャッシュとコンテナビルド](references/ci-docker.md) を読む。
ダウンロードキャッシュとコンパイルキャッシュを区別し、キャッシュが空でも正常にビルドできる構成にする。
既存のビルドスクリプトをローカル、CI、Docker から共用し、flags や version 値の食い違いを防ぐ。

## 検証と報告

既存のテストと linter を優先し、通常は `go test ./...` と対象アプリのビルドを確認する。
workspace、build tags、CGO の条件は製品と合わせる。
テストの再実行が必要な検証では `go test -count=1` を使い、コンパイルキャッシュまで削除しない。
`-race` は対応 platform と CGO の要件、負荷を確認して別の検証として実施する。

クロスターゲットはコンパイル成功と実行成功を分けて報告する。
`go test` はテストバイナリを実行するため、別アーキテクチャ向けのままホスト上で実行しない。
実行できる対象環境で起動や version command、主要機能のスモークテストを行う。
`go test -c` は単一テストバイナリの生成に使え、実行テストの代わりにはならない。

実際の Go バージョン、対象 platform、CGO、flags、成果物の場所、テスト結果、未実行の対象を報告する。
ビルド性能の改善は cold / warm cache を分けて測定し、未測定の倍率を記載しない。

## 公式資料

- [go command](https://pkg.go.dev/cmd/go)
- [Go modules reference](https://go.dev/ref/mod)
- [Go toolchains](https://go.dev/doc/toolchain)
- [cgo](https://pkg.go.dev/cmd/cgo)
- [linker flags](https://pkg.go.dev/cmd/link)
- [Build information](https://pkg.go.dev/runtime/debug#ReadBuildInfo)
