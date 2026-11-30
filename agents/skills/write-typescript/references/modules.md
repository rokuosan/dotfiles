# モジュール構成

## コードの置き場所と名前

既存の feature / domain の境界、package exports、framework のルーティング規約を読んでから置き場所を決める。
利用箇所に近い場所から始め、複数の独立した利用側に共有する意味ができたら上位へ移す。
`utils.ts`、`helpers.ts`、`common/` に無関係な処理を集めず、検索したときに役割が分かる名前を付ける。
ファイル名の case と suffix はリポジトリの規約に合わせ、OS の大文字小文字の扱いの違いにも注意する。

schema、DTO、内部モデル、永続化の処理は変更理由と依存方向で分ける。
型定義を機械的に一つの `types.ts` へ集めず、原則としてその契約を所有するモジュールに置く。
サーバー専用の秘密情報や Node 依存を、browser に import される共有モジュールから到達可能にしない。

## 大きなファイルの分割

行数の閾値だけで分けず、責務、独立した変更理由、副作用、テストの境界を手掛かりにする。
関連する実装をディレクトリにまとめ、`index.ts` で外向けの API を明示する。
小さなファイル一つしかない機能に、空に近いディレクトリ階層を先回りして作らない。

```text
users/
  index.ts
  create-user.ts
  user-schema.ts
  user-repository.ts
  create-user.test.ts
```

公開する関数と型だけを列挙する。
次は export の形の例であり、実際の名前と import 拡張子は実行環境に合わせる。

```ts
export { createUser } from "./create-user.js";
export type { CreateUserInput, User } from "./user-schema.js";
```

- 外部の利用側は公開窓口を使い、内部ファイルへの deep import を増やさない。既存の package subpath exports がある場合は、その契約を維持する。
- 同じディレクトリ内の実装は互いのファイルを直接 import する。自分の `index.ts` を経由して循環依存を作らない。
- `export *` で全内部構造を公開せず、追加や削除が利用側の API 変更になる範囲を限定する。
- 型だけの依存は `import type` / `export type` で表す。型 import は実行時の値として使えない。
- index は薄い再 export の窓口にし、環境変数の読み取り、DB 接続、登録処理などの副作用を混ぜない。
- server / client、重い任意依存の境界を一つの index で束ねない。別の窓口や既存の framework の境界を使う。

index.ts にまとめる方針は、関連するモジュールの公開境界を作るために使う。
プロジェクト全体の巨大な barrel や多段の再 export を作らず、変更後は循環、bundle、初期化順序への影響を確認する。

## Import 解決とパッケージの境界

Node ESM に直接出力する場合は、実行時に必要な `.js` 拡張子などをソースの import に記述する構成がある。
bundler の解決規則と混同せず、実際の tsconfig と実行方法に従う。
相対パスのディレクトリ import が Node ESM で自動的に index.js へ解決されると仮定しない。
必要なら `./users/index.js` または定義された package exports を参照する。

`paths` は TypeScript の解決設定であり、出力 JavaScript の import を自動で書き換えない。
実行側や bundler と同じ alias を用意する。
分割後は export の利用側も含めて typecheck と実行時の import を確認する。

## 公式資料

- [TypeScript: Choosing compiler options](https://www.typescriptlang.org/docs/handbook/modules/guides/choosing-compiler-options.html)
- [TypeScript: Modules reference](https://www.typescriptlang.org/docs/handbook/modules/reference.html)
- [Node.js: Packages](https://nodejs.org/api/packages.html)
