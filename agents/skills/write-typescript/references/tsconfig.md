# tsconfig の設計

## 実行と出力の担当を決める

設定をコピーする前に、JavaScript を誰が出力し、誰が実行するかを確認する。
プロジェクトで固定した TypeScript とランタイムの対応機能を調べ、framework が生成する設定は公式の拡張方法で調整する。

| 用途 | module / moduleResolution の方針 | 出力 |
| --- | --- | --- |
| tsc で出力して Node で実行 | 対象 Node の挙動に対応した node 系。NodeNext は TS 更新で挙動が変わりうる | outDir、rootDir、noEmitOnError を設定 |
| bundler が出力するアプリ | bundler が解決する import に合わせて preserve / bundler などを選ぶ | 原則 noEmit |
| Node などが TS を直接実行 | その runtime の module 解決、拡張子、型除去の制限に合わせる | 型検査は別途実施 |
| 配布ライブラリ | 利用者の runtime と公開形式を基準にする | JS と declaration の生成方法を決める |

Node 用ライブラリを bundler 解決だけで検証すると、Node で使えない拡張子省略を見逃しうる。
package.json の `type`、`exports`、`.mts` / `.cts`、出力拡張子も組み合わせて確認する。
`paths` は runtime の alias 設定や出力の書き換えを代替しない。

## 安全性と環境の型

- `strict: true` を基準にする。既存設定では違反の規模を確認し、assertion や any の追加で形だけ有効にしない。
- `noUncheckedIndexedAccess` は添字アクセスの欠損、`exactOptionalPropertyTypes` は欠落と明示的な undefined の区別に使う。どちらも strict とは別に有効化する。
- `verbatimModuleSyntax` は type import の明示と module 形式の整合に役立つ。既存の ESM / CJS と emit を確認して導入する。
- ファイル単位の変換ツールを使う場合は `isolatedModules` を検討する。runtime の型除去には `erasableSyntaxOnly` など追加の制約が必要な場合もある。
- `target` は出力構文、`lib` は利用可能な標準 API の型を選ぶ。新しい lib を指定しても polyfill や runtime の API は追加されない。
- Node、browser、worker、テストの global 型を一つへ無条件に混ぜない。用途別の lib と types で、実際には存在しない API の利用を検出する。
- `types` は自動的に読み込む型パッケージの global を制御する。import したモジュールの型まで禁止する設定ではない。
- `skipLibCheck` は依存の宣言ファイルの検査を省略する選択であり、衝突解消や型の正しさの保証にはならない。速度や既知の依存問題を根拠に判断する。
- unused 検出などは既存 linter と分担する。すべてのオプションの有効化を品質目標にしない。

## 用途を限定した例

次は Node ESM のアプリを tsc で出力する例である。
package.json は `"type": "module"`、ソースは `src/`、相対 import は出力に対応した `.js` とする。
ES2022 が対象 runtime で使えることを確認し、@types/node も対応する版を選ぶ。

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "verbatimModuleSyntax": true,
    "types": ["node"],
    "rootDir": "src",
    "outDir": "dist",
    "noEmitOnError": true
  },
  "include": ["src/**/*.ts"]
}
```

bundler へ渡すアプリでは、上記をそのまま使わず module / resolution を実際の bundler に合わせる。
`noEmit: true` とし、通常は tsc 出力用の rootDir / outDir を外す。
ファイル単位変換なら isolatedModules、環境に対応する lib と types、必要な JSX 設定を選ぶ。
framework の推奨設定がある場合はそれを起点にする。

## 対象ファイルと設定の分割

共通の厳密性は tsconfig.base.json、実行環境固有の lib / types / emit は用途別設定へ置く。
アプリ、テスト、ビルド用スクリプト、ライブラリで環境が異なる場合は、それぞれの設定と検査コマンドを用意する。

- `extends` 先の相対パスは、その設定ファイルを起点に解決される。共有設定に rootDir、outDir、include を不用意に固定しない。
- 派生設定の include / exclude / files は親の値を上書きする。配列が自動で結合されるとは扱わない。
- `exclude` は include の探索範囲を絞るもので、import されたファイルの取り込みを禁止する境界ではない。
- `rootDir` は入力の選別をしない。include / files と出力先を別々に確認する。
- project references は必要なプロジェクト境界がある場合に使う。extends だけでは依存順序を表現できない。
- references の参照先には composite と declaration などの出力契約を整え、`tsc -b` で依存順に検証する。noEmit のアプリ設定をそのまま参照先へ流用しない。
- incremental / composite の tsbuildinfo は出力先と衝突しないようにする。キャッシュがなくても検査とビルドが成立することを確認する。
- 宣言だけを別工程で出すなら declaration / emitDeclarationOnly を使う。ライブラリは出力した型と exports を利用側から検証する。

## 設定の検証

プロジェクトのローカル tsc と package manager を使い、次を用途に合わせて実行する。

```sh
tsc -p tsconfig.json --showConfig
tsc -p tsconfig.json --explainFiles
tsc -p tsconfig.json
```

型検査専用なら noEmit を設定または付与する。
複数の設定がある場合はそれぞれの入口を CI に接続する。
解決に問題がある場合だけ `--traceResolution` を使い、推測で設定を足さない。
小さな不正コードが想定どおり型エラーになること、対象ファイルが検査されること、出力した JS が対象 runtime で動くことを確認する。
型検査専用の設定では、実際の bundler / runtime の検証も別途行う。

## 公式資料

- [Choosing compiler options](https://www.typescriptlang.org/docs/handbook/modules/guides/choosing-compiler-options.html)
- [TSConfig Reference](https://www.typescriptlang.org/tsconfig/)
- [Project References](https://www.typescriptlang.org/docs/handbook/project-references.html)
- [Node.js TypeScript support](https://nodejs.org/api/typescript.html)
