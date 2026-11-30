# 境界検証の例

## Schema と推論した型

既存のライブラリとバージョンを優先する。
Valibot はモジュール単位の API、Zod はメソッドをつなぐ API を持ち、対応する統合、bundle サイズ、チームの慣れを比較して選ぶ。
次の二つは代替例であり、同じプロジェクトへ両方導入する指示ではない。

```ts
import * as v from "valibot";

const CreateUserSchema = v.object({
  name: v.pipe(v.string(), v.trim(), v.minLength(1)),
  age: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

type CreateUser = v.InferOutput<typeof CreateUserSchema>;

export function parseUser(input: unknown): CreateUser | undefined {
  const result = v.safeParse(CreateUserSchema, input);
  if (!result.success) return undefined;
  return result.output;
}
```

```ts
import * as z from "zod";

const CreateUserSchema = z.object({
  name: z.string().trim().min(1),
  age: z.number().int().min(0),
});

type CreateUser = z.output<typeof CreateUserSchema>;

export function parseUser(input: unknown): CreateUser | undefined {
  const result = CreateUserSchema.safeParse(input);
  if (!result.success) return undefined;
  return result.data;
}
```

ここでは単純な拒否の例として undefined を返している。
利用者へ項目別のエラーを返す場合は、検証結果を適切なエラー型へ変換する。
Valibot の成功値は `output`、Zod は `data` であり、API を混同しない。

## 入力、出力、変換

変換や既定値を使う schema では入力と出力の型が異なりうる。
Valibot の `InferInput` / `InferOutput`、Zod の `input` / `output` を使い分け、内部処理は検証後の出力を受け取る。
元の入力に対して型 assertion を付けて使い続けない。
async の検証や変換を使う場合は対応する async parse API を使い、必ず await する。

- 環境変数と query parameter は通常文字列である。数値や boolean への変換規則を明示し、空文字や文字列 `false` の単純な truthiness 変換を避ける。
- object schema の未知キーを除去、保持、拒否する設定を確認する。厳密な API が必要なら Valibot の `strictObject` や Zod の `strictObject` など、利用バージョンに合う API を選ぶ。
- `optional`、`nullable`、既定値を区別し、欠落した値を自動補完してよいか判断する。
- discriminator を持つ入力には Valibot の `variant`、Zod の `discriminatedUnion` を検討する。内部の union と同じ状態の関係を表現する。
- schema の parse は認可、入力サイズ制限、HTML sanitization、SQL のパラメータ化を代替しない。

## 公式資料

- [Valibot: Parse data](https://valibot.dev/guides/parse-data/)
- [Valibot: Infer types](https://valibot.dev/guides/infer-types/)
- [Valibot: Unions](https://valibot.dev/guides/unions/)
- [Valibot: Objects](https://valibot.dev/guides/objects/)
- [Zod: Basic usage](https://zod.dev/basics)
- [Zod: API](https://zod.dev/api)
