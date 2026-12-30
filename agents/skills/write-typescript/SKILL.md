---
name: write-typescript
description: TypeScript コードの実装、リファクタリング、レビューで品質を改善するときに使用する。Valibot / Zod による境界検証、discriminated union と narrowing、型安全な API、ディレクトリ配置、index.ts による公開 API、tsconfig の設計と型検査を扱う。
---

# TypeScript の品質改善

型で表現できる制約を活用し、外部データの実行時検証と組み合わせる。
型アサーションで問題を隠さず、呼び出し側が誤用しにくく、変更範囲を追いやすいコードを書く。

## 既存環境の確認

- `package.json`、lockfile、`tsconfig` の extends、formatter / linter、テスト、package exports と周辺コードを読む。
- TypeScript のバージョン、Node / Bun / Deno / browser などの実行先、ESM / CJS、bundler、フレームワークの予約ファイル名を確認する。
- 新しい依存やディレクトリ規則を持ち込む前に、既存の validation、Result 型、path alias、公開 API を調べる。
- `strict` を基準にし、既存プロジェクトでは互換性を確認して段階的に整備する。`noUncheckedIndexedAccess` と `exactOptionalPropertyTypes` は別途検討し、`strict` に含まれると仮定しない。
- `module` / `moduleResolution` は実際の実行先に合わせる。型エラーを消すためだけに `bundler` へ変更したり、プロジェクト全体の検査を緩めたりしない。

## Web アプリケーションのフレームワーク

Web アプリケーション（HTTP サーバー、API、SSR など）を書くときは、Hono を積極的に選ぶ。
既存プロジェクトで別のフレームワークが採用されている場合はそれに従い、移行は指示がある場合だけ行う。
Hono を選ぶ場合は、実行先（Node / Bun / Deno / Cloudflare Workers など）に合った adapter と、`@hono/valibot-validator` や `@hono/zod-validator` など既存の validation ライブラリに合った validator を使う。

## tsconfig の設計

tsconfig を追加、変更、レビューする場合は [tsconfig の設計](references/tsconfig.md) を読む。
実行環境、module 解決、出力の担当、検査対象を決めてから設定し、万能なテンプレートを一律に適用しない。

## 外部データは境界で検証する

HTTP、環境変数、設定ファイル、storage、キューなどの外部入力を `unknown` として受け、Valibot または Zod の schema で検証してから内部処理へ渡す。
既存採用ライブラリを優先し、同じ用途で両方を追加しない。
schema の選択、入力と出力の型、変換の注意点は [境界検証の例](references/validation.md) を読む。

- TypeScript の型、`as`、API client の型引数は、実行時のデータ検証をしない。
- schema から型を推論し、同じデータ構造の型定義を手書きで二重管理しない。外部 DTO と内部モデルが異なる場合は明示的に変換する。
- 正常値だけでなく、欠落、空文字、範囲、未知の discriminator、余分なキー、変換失敗を要件に合わせて扱う。
- 想定される入力不正は `safeParse` の成功と失敗を分岐して扱う。例外を使う既存の境界では `parse` と適切な例外処理を選べる。
- 構造の検証と認可、存在確認、残高などの業務上の条件は分ける。schema に合うことだけで処理の許可を判断しない。
- 検証済みの内部値をすべての関数で再 parse しない。外部との境界と、値の不変条件が失われる箇所で検証する。
- 検証エラーに入力の秘密値をそのまま載せない。利用者向けの説明と内部の診断情報を分ける。

## 取りうる状態を型にする

排他的な状態を boolean の組合せや大量の optional property で表さず、共通の literal discriminator を持つ union にする。
関数の入力も、モードと必須引数の関係を同じ union にまとめる。
分岐では `switch` や早期 return で narrowing し、`!` や `as` を重ねない。

```ts
type LoadResult<T> =
  | { status: "success"; value: T }
  | { status: "failure"; error: Error };

export function describeResult(result: LoadResult<string>): string {
  switch (result.status) {
    case "success":
      return result.value;
    case "failure":
      return result.error.message;
    default: {
      const unreachable: never = result;
      throw new Error("Unhandled result status", { cause: unreachable });
    }
  }
}
```

新しい variant の追加をコンパイル時に検出できるよう、必要な分岐を `never` で網羅性検査する。
網羅性検査は外部データの検証の代替ではない。

- `typeof`、`instanceof`、`in`、literal の比較を使い、検査した条件と型の主張を一致させる。
- `if (value)` で空文字、0、false を欠損と混同しない。`??` と `||` も仕様に合わせて選ぶ。
- 独自の type predicate や assertion function は実装が正しいことを検証する。戻り型に `is` を書くだけで検査が正しくなるわけではない。
- union の値と discriminator の関係を切り離した引数や mutation で失わない。必要な情報を同じオブジェクトに保つ。
- 日時や ID のような同じ primitive の取り違えが実際に問題なら、検証済みの branded type などを検討する。brand も実行時検証そのものではない。

## 型を読みやすく使う

- ローカル値は推論を活用し、公開関数や複雑な境界では戻り値と契約を明示する。
- 設定の形を検査しつつ literal の情報を保つ場合は `satisfies`、literal の固定には必要に応じて `as const` を使う。どちらも実行時の freeze や外部入力の検証は行わない。
- `any`、二重 assertion、非 null assertion、`@ts-ignore` で検証を迂回しない。型定義のない境界は範囲を絞り、`unknown` と検証で包む。
- `Pick` / `Omit` などは実際の型の関係を表すときに使う。別の契約を持つ型を、変更の影響が広がる派生関係で無理に結び付けない。
- generic は入力と出力などの型の関係を表すために使う。複雑な conditional type より、名前のある小さな型や union で説明できないか考える。
- `readonly` は浅い静的制約であることを踏まえ、共有データの mutation と所有権を API で明確にする。
- `catch` の値を Error と決めつけない。Promise の取りこぼし、未 await の処理、意図しない逐次処理や無制限並列も確認する。

## ファイル配置と公開範囲

新しいコードや大きなファイルを分割するときは [モジュール構成](references/modules.md) を読む。
責務と変更理由から配置を決め、分割したディレクトリの `index.ts` を外向けの公開窓口にする。
内部ファイルから自分の `index.ts` を import せず、循環依存を避ける。

## 検証と報告

既存の fmt、lint、typecheck、関連テストを実行する。
transpile や bundler の成功だけで型検査済みとせず、既存の `tsc --noEmit`、`tsc -b`、framework 固有コマンドなどを使う。
単一ファイル指定で `tsc` を実行し、意図した tsconfig を外して検証しない。

schema の変更では有効値と拒否すべき値、変換後の値を確認する。
union の変更では網羅性、モジュールの分割では import 解決、公開 API、循環依存、実行時の副作用を確認する。
型の契約が重要なら `@ts-expect-error` などで不正な入力が拒否されることを狭く検証する。
既存テストと同じ保証を増やさず、実行時検証と型検査の不足を補う。

変更理由、依存追加や公開 API への影響、実施した検証と未検証の条件を報告する。

## 参考資料

- [TypeScript Handbook: Narrowing](https://www.typescriptlang.org/docs/handbook/2/narrowing.html)
- [TypeScript TSConfig Reference](https://www.typescriptlang.org/tsconfig/)
- [TypeScript 4.9: satisfies](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-9.html)
- [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html)：命名や型の可読性の参考にする。Google 固有の制約は対象プロジェクトへ一律に移植しない。
