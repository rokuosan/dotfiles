# golangci-lint の運用

## 設定とバージョン

既存の設定と Go バージョンを優先し、golangci-lint の binary が対象 Go の構文と標準ライブラリを解析できることを確認する。
設定がなければ v2 の例を起点にし、プロジェクトの問題に応じて検査を追加する。
v1 の設定を残したまま binary だけ v2 に変更しない。
移行する場合は `golangci-lint migrate` の差分と除外ルールを確認する。

```yaml
version: "2"
linters:
  default: standard
  enable:
    - errorlint
    - nolintlint
formatters:
  enable:
    - gofmt
    - goimports
```

`standard` は固定した golangci-lint バージョンの既定セットを使う。
更新時は既定の変更も確認する。
検査セットを厳密に管理する運用なら `default: none` と明示的な enable を選ぶ。
`gofumpt` は既存の規約があるか、厳しい整形の導入が目的の場合に選ぶ。
formatter 同士で矛盾する設定を重ねない。

追加候補は、たとえば HTTP の `bodyclose`、キャンセルの `contextcheck`、冗長な変換の `unconvert` などである。
対象バージョンの一覧と設定を読み、実際の指摘と修正コストを確認して有効にする。
`modernize` linter が利用できる場合は継続チェックの候補になるが、`go fix` と解析結果が同一とは仮定しない。

## ローカル修正と CI 検証

```sh
golangci-lint config verify
golangci-lint fmt
golangci-lint run ./...
go test ./...
```

`config verify` は設定の schema 検証であり、実際の package 解析の代用ではない。
`run --fix` は修正可能な指摘に限った変更を行うため、明示的に適用し、通常の check に混ぜない。

CI の整形確認には `golangci-lint fmt --diff` を使える。
差分検出時の終了コードは固定したバージョンで検証する。
出力するだけで終了コードが変わらない場合は、出力の有無を検査する。
次は Bash の例であり、formatter の実行失敗も保持する。

```sh
format_diff=$(golangci-lint fmt --diff) || exit "$?"
if [ -n "$format_diff" ]; then
  printf '%s\n' "$format_diff"
  exit 1
fi
```

別の方法として、一時 checkout で fmt 後に `git diff --exit-code` を実行できる。
利用者の既存変更がある作業ツリーでは、無関係な差分を整形失敗と判定しない。
いずれも意図的に未整形のファイルを用意した一時ディレクトリで、check が失敗することを確認する。

## 再現可能な入口

mise や Makefile の `fmt`、`check` から同じ固定バージョンと設定ファイルを使う。
CI と editor で異なる formatter を使い、保存のたびに差分が往復する構成を避ける。
新規コードとプロジェクト全体の modernize を同じタスクに押し込まない。

モノレポと workspace は対象モジュールごとに実行範囲を確認する。
`./...` がすべてのモジュールを覆うとは仮定しない。
build tags、CGO、OS 別コード、テストファイルの解析対象を製品と合わせる。
生成コードや vendor の除外は既存方針に沿って限定する。

既存違反が多い場合は、新規差分の検査から段階導入してよい。
`--new-from-rev` などを使う場合は基準 ref を CI で取得し、定期的に全体も検査する。
終了コードの無視、広い `nolint`、過大な timeout で失敗を隠さない。

## 公式資料

- [CLI](https://golangci-lint.run/docs/configuration/cli/)
- [Configuration](https://golangci-lint.run/docs/configuration/file/)
- [Linters](https://golangci-lint.run/docs/linters/)
- [Formatters](https://golangci-lint.run/docs/formatters/)
- [Go version compatibility](https://golangci-lint.run/docs/welcome/faq/)
