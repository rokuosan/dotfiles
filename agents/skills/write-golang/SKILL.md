---
name: write-golang
description: Go コードの実装、リファクタリング、レビューで品質を改善するときに使用する。golangci-lint の整備、fmt と check、go fix による modernize、標準ライブラリの活用、API 設計、エラーと並行処理、振る舞いの検証を扱う。配布用ビルド設定は build-go-app を使う。
---

# Go コードの品質改善

既存の仕様と互換性を保ち、標準ライブラリとツールで表現できる処理を簡潔にする。
基本文法の説明や一律の規則の追加より、実際の変更で不具合と保守負担を減らす判断を優先する。

## 変更前の確認

- `go.mod` の最低 Go バージョン、実際の toolchain、workspace、build tags、生成コードを確認する。新 API を使うためだけに最低バージョンを引き上げない。
- 周辺コードと既存テストから、公開 API、エラー、nil と空値、順序、並行実行の契約を読む。
- `.golangci.*`、mise / Makefile、CI、editor の設定を調べ、fmt と check の入口を確認する。
- 既存の書き方を尊重しつつ、新しく書く処理では対応する標準 API と新しい idiom を調べる。古い慣習をそのまま複製しない。

## fmt と check の整備

コードを変更したら、既存の fmt、check、テストを実行する。
入口がなければ、利用中のタスクランナーに役割を分けて用意する。

- **fmt**：formatter を実行してファイルを更新する。
- **check**：整形差分、静的解析、必要なテストを検出し、問題があれば非ゼロで終了する。CI でソースを自動修正して成功扱いにしない。
- **modernize / fix**：意味のある書き換えを明示的に適用し、差分をレビューする。通常の fmt と分ける。

golangci-lint は既存の固定バージョンを使い、Go の解析対象バージョンに対応しているか確認する。
未整備なら v2 系の最小構成から始める。
`golangci-lint fmt` は formatter、`golangci-lint run` は lint として使い、`run` だけで整形まで検証されると仮定しない。
具体的な設定と check の例は [golangci-lint の運用](references/tooling.md) を読む。

lint 指摘を消すために正しさや公開 API を壊さない。
全 linter の一括有効化や大域的な除外を避け、追加する検査の目的と誤検知を確認する。
`nolint` は対象 linter と理由を絞り、既存の障害を隠す用途で追加しない。

## go fix による modernize

Go 1.26 以降の `go fix` は modernizer を含む。
まず `go version`、`go help fix`、`go tool fix help` を確認し、対応する環境では次のように使う。

```sh
go fix -diff ./...
go fix ./...
```

`-diff` は書き換えずに候補を表示する。終了コードの扱いも使用バージョンで確認する。
実際の適用は利用者の未コミット変更と混ざらない範囲で行い、機械的変更を機能変更と別の差分やコミットにする。
大量の候補がある場合は `go tool fix help <analyzer>` を読み、たとえば `go fix -any ./...` のように対象を絞る。

最低 Go バージョンと build constraints に応じた修正を選び、OS / architecture / tags ごとに解析対象が異なることを確認する。
生成コードの問題は generator 側で直す。
適用後はコメントの欠落、評価回数、副作用、公開 API の変化をレビューし、fmt、check、テストを実行する。
Go 1.26 未満では同じ機能を前提にせず、Go の更新か対応ツールの採用をタスクの範囲内で判断する。
対象を modernize するために `@latest` のツールで toolchain と依存を無条件に更新しない。

## 標準ライブラリによる表現

新しい依存や独自 helper を足す前に、対応 Go バージョンの標準ライブラリで要件を満たせるか確認する。
標準 API を積極的に使いつつ、既存依存の置換は意味と性能を比較して判断する。

| 用途 | まず確認する API |
| --- | --- |
| slice の検索、比較、ソート | `slices`、`cmp` |
| map のコピー、キーや値の列挙 | `maps`、`slices`、`iter` |
| 文字列の区切りや前後の除去 | `strings.Cut`、`CutPrefix`、`CutSuffix`、対応する `bytes` API |
| エラーの判定と合成 | `errors.Is`、`errors.As`、`errors.Join`、`fmt.Errorf` の `%w` |
| HTTP のルーティングとテスト | `net/http.ServeMux`、`net/http/httptest` |
| 構造化ログ | `log/slog` |
| ファイル操作とテスト用 FS | `io/fs`、`os`、`testing/fstest` |
| テストの一時資源 | `testing.T` の `TempDir`、`Cleanup`、対応バージョンの `Context` |

`maps.Keys` などの iterator と slice を混同しない。
map の走査順は保証されないため、順序が必要なら明示的にソートする。
`maps.Clone` や `slices.Clone` は浅いコピーであり、参照先の所有権まで分離しない。
置換時は nil と空 slice の JSON 表現、ソートの安定性、NaN、Unicode、正規表現との差を確認する。
`errors.Join` による複数エラーと単一の wrap も、呼び出し側の扱いに合わせて選ぶ。

最新 API を把握するには対象 Go の release notes と `go doc` を使う。
Effective Go は基礎の参考になるが、generics 以降の API や新しい idiom の網羅的な資料として扱わない。
標準ライブラリで不足する機能には、既存の保守された依存を使ってよい。
たとえば `errgroup` のために、キャンセルとエラー集約を行う仕組みを独自実装しない。

## API とエラーの設計

- interface は利用側が必要とする小さな契約として定義し、実装ごとに機械的に interface を作らない。
- 汎用化や generics は、実際に共有する振る舞いと型安全性がある場合に使う。単一用途の処理を抽象化だけで複雑にしない。
- slice / map / pointer の所有権、変更の可否、戻り値の nil、順序を呼び出し側から予測できるようにする。
- 失敗した操作が分かる文脈をエラーに添える。wrap は下位エラーを API として公開する判断でもあるため、呼び出し側の `Is` / `As` 契約を確認する。
- エラー文字列で分岐せず、必要なら sentinel や型で分類する。内部関数で log と return を重ねず、処理境界で記録する。
- 通常の入力不正や外部障害に panic を使わず、型付き nil を `error` として返す問題にも注意する。

## キャンセルと資源の寿命

`context.Context` を必要な呼び出しへ伝播し、原則として第一引数に置く。
既存 context を `Background` に置き換えてキャンセルを切らず、生成した cancel は対応するスコープで呼ぶ。

- goroutine を開始する場合は、終了条件、キャンセル、待ち合わせ、共有状態の所有者を明示する。
- 無制限の goroutine 起動より処理数と同時実行数を分けて制御する。エラー後の処理を止めるかも決める。
- `defer` の寿命がループ全体に伸びて file / body を保持しないか確認する。`Close` のエラーを扱う必要がある資源では明示的に処理する。
- HTTP response body、SQL rows、transaction を全経路で完了させる。外部 I/O には context、timeout、入力サイズの制約を要件に合わせて設定する。
- HTTP client / transport は再利用し、global な既定設定を局所変更のために書き換えない。

## 振る舞いを検証する

変更の契約に対して、境界値、失敗、キャンセルなど不具合が表れる条件を選ぶ。
実装の呼び出し回数だけを固定する mock や、同じロジックを期待値に写したテストを増やさない。
`httptest`、一時ディレクトリ、注入可能な時計などで外部依存と時間を制御し、sleep に頼る同期を避ける。
共有状態や環境変数を使うテストに無条件で `t.Parallel` を付けない。

解析や入力処理では fuzz test、並行処理の変更では対応環境で `go test -race` を検討する。
race detector の成功は実行されなかった経路の安全性まで保証しない。
性能改善は benchmark と profile で確認し、計測なしの preallocation、pool、unsafe 導入を避ける。

変更後は関連テストから始め、既存の fmt / check と必要な範囲のテストを完了する。
golangci-lint に `govet` が含まれる場合は重複実行の必要性を判断する。
依存の追加や更新では必要に応じて `govulncheck` を実行し、lint を脆弱性検査の代替にしない。

改善した判断、機械的変更の範囲、実行した検証、未検証の条件を報告する。
配布バイナリやクロスコンパイルは `build-go-app`、CI の変更は `write-github-actions` を必要に応じて併用する。

## 公式資料

- [Go Code Review Comments](https://go.dev/wiki/CodeReviewComments)
- [Standard library](https://pkg.go.dev/std)
- [Go release notes](https://go.dev/doc/devel/release)
- [go fix modernizers](https://go.dev/doc/go1.26#tools)
- [modernize analyzers](https://pkg.go.dev/golang.org/x/tools/go/analysis/passes/modernize)
- [Go diagnostics](https://go.dev/doc/diagnostics)
- [govulncheck](https://go.dev/doc/tutorial/govulncheck)
