---
name: create-typescript-project
description: 新しい TypeScript プロジェクトやモノレポを初期構築するときに使用する。Vite+ と Oxfmt / Oxlint、Bun 優先のパッケージ管理、mise、CI、公開後24時間を待つ依存選定、Cloudflare cf または Void CLI の構成を扱う。既存コードの実装は write-typescript を使う。
---

# TypeScript プロジェクトの初期構築

新規プロジェクトでは Vite+ を使い、Oxfmt、Oxlint、typecheck、build をローカルと CI で再現できるようにする。
ツールの最新の対応条件を公式資料で確認し、以下の選定方針を構成ファイルと実行コマンドに反映する。
既存プロジェクトの修正だけを依頼された場合は、パッケージマネージャーや構成を無断で移行しない。

## 構成の選定

- アプリケーションか配布用ライブラリかを確認し、それぞれの実行環境と配布先を決める。アプリケーションでは browser、Node.js、Cloudflare Workers などの実行環境を、ライブラリでは利用側の対応環境と公開形式を確認する。
- パッケージマネージャーは Bun を優先する。必要なツールや workspace 運用の互換性、チームや CI の制約がある場合は pnpm を選び、理由を残す。
- Bun を選ぶことと、すべてのツールを Bun runtime で実行することを区別する。Node.js が必要なツールには対応する Node を用意する。
- Node、Bun、pnpm などの runtime / CLI は mise.toml で管理し、具体的なバージョンを固定する。CI でも同じ設定を使う。
- Vite+ とアプリの依存はプロジェクト内に固定し、lockfile をコミットする。packageManager の宣言も選んだ manager と一致させる。
- ライブラリは互換性を満たす最新の安定版を優先し、原則として公開後24時間を経過したバージョンを選ぶ。詳細は [依存管理と workspace](references/dependencies.md) を読む。
- Web アプリケーション（HTTP サーバー、API、SSR など）のフレームワークは Hono を積極的に選ぶ。実行先に合った adapter を使い、別のフレームワークを選ぶ場合は理由を残す。

## Vite+ と品質チェック

公式の starter と対象バージョンの `vp create --help` を確認して初期化する。
create コマンド自体と、そこから取得される template / dependencies にも24時間の方針を適用する。
未検証の `@latest` やインストールスクリプトをそのまま実行しない。
Vite+ の CLI は `vp` であり、Oxfmt / Oxlint を使うために `vp oxfmt` や `vp oxlint` というコマンドを推測しない。

`vite.config.ts` の `fmt` と `lint` を共通設定にし、editor と CI の設定を揃える。
型対応 lint と型検査を Vite+ で実行する場合は、対応バージョンで次を有効にする。

```ts
import { defineConfig } from "vite-plus";

export default defineConfig({
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
});
```

| 入口 | 役割の例 |
| --- | --- |
| fmt | `vp fmt` で Oxfmt による整形 |
| fmt:check | `vp fmt --check` で整形違反を検出 |
| lint | `vp lint` で Oxlint による検査 |
| typecheck | `tsc --noEmit`、framework 固有コマンド、または検証済みの Vite+ 型検査 |
| check | `vp check` による fmt / lint / typecheck の統合検査 |
| test | `vp test`（Vitest、`vite-plus/test` から import）によるテスト実行 |
| pack | `vp pack`（tsdown）によるライブラリの JS / `.d.ts` ビルド |
| build | アプリなら `vp build`、ライブラリなどは `vp pack` または対象に合う build コマンド（モノレポ全体は `vp run -r build`） |

コマンドとフラグは固定した Vite+ の help で確認する。
`vp check` が型検査するには対応する設定が必要であり、名前だけで有効と判断しない。
また、`vp check` は各ファイルの最も近い `tsconfig.json` を読むため、ビルド成果物からテストを除外したい場合に `tsconfig.json` へ `exclude: ["**/*.test.ts"]` を書くとテストファイルの型検査でモジュール解決に失敗することがある。
その場合はテスト込みで検査する `tsconfig.json`（`noEmit: true`）と、ビルド・project references 用の `tsconfig.build.json` を分ける。
テストコードにも `lint.overrides` で `plugins: ["vitest"]` を有効にできる。
CI の check では `--fix` を使わず、不正なコードと未整形コードで非ゼロ終了することを確認する。
formatter や linter、テストランナーを別途重複導入せず、Vite+ に統合されたツールを優先する。

TypeScript の構文、schema 検証、narrowing は `write-typescript` スキルを併用する。
tsconfig は実行先と出力担当に合わせて設計し、bundler の成功を typecheck の代替にしない。
framework 固有の template 型検査や生成型も対象にする。

## Workspace とディレクトリ

モノレポが必要なら Bun workspaces または pnpm workspaces を使い、manager を混在させない。
ルートの workspace に `apps/*` と `packages/*` を登録する。

```text
apps/
  web/
  api/
packages/
  domain/
  config/
```

`apps/` は起動、デプロイするアプリ、`packages/` は共通パッケージや独立したモジュールを置く。
複数アプリで共有する規則や、明確な契約で切り出せる処理を packages に抽出する。
単一アプリの局所処理まで先回りしてパッケージ化しない。

- 内部依存には `workspace:*` など manager が対応する workspace protocol を使い、package.json と公開 API で依存を表す。
- 別アプリの src への直接 import を避け、共有する処理は packages に移す。
- 各 package の exports、型、build の要否と順序を明示し、必要なら project references を使う。
- 一つのルート lockfile を使い、単体 package と workspace 全体の check / build の入口を用意する。
- root のコマンドだけ成功して未検査の package が残らないよう、すべての対象を列挙して検証する。

## Cloudflare Workers のアプリ

Workers を使うなら、[cf と Void の選定](references/workers.md) を読む。
Cloudflare の公式 `cf` と `cloudflare.config.ts`、または VoidZero の `void` CLI による構成を比較する。
必要な bindings、framework、運用、生成される設定の責任範囲から一方を選び、同じ構成を複数の CLI で二重管理しない。
新規構築の依頼だけでリソース作成や本番デプロイまで実行しない。

## CI の必須条件

CI で次をすべて検査し、一つでも失敗したら workflow を失敗させる。

1. mise で固定したツールを準備する。
2. Bun なら `bun install --frozen-lockfile`、pnpm なら `pnpm install --frozen-lockfile` で lockfile を変更せず依存を入れる。
3. 必要な型生成などを行い、Oxfmt の整形チェック、Oxlint、typecheck を実行する。
4. 対象アプリと package を build する。生成したテストがある場合はそのテストも実行する。

統合した `vp check` でもよいが、上の三種類の静的検査をすべて含むことを実証する。
CI の cache は再生成可能なデータに限り、lockfile、toolchain、platform との互換性を確認する。
GitHub Actions は `write-github-actions` の方針に従い、SHA 固定と最小権限を設定する。
検証用 workflow に公開やデプロイ用の権限と secrets を持たせない。

## 完了条件

クリーンな一時 checkout 相当の環境から、mise、依存 install、fmt check、lint、typecheck、build を実行する。
型生成が必要な構成は生成物なしから成立することも確認する。
workspace の解決と依存順序、開発サーバーまたは成果物の起動を用途に合わせて確認する。

manager と CLI の選定理由、固定バージョン、24時間ポリシー、実行コマンド、CI、未検証の条件を報告する。
外部サービスの設定が必要な場合も、ローカルで作成できる構成と検証を先に完了する。

## 公式資料

- [Vite+: Getting Started](https://viteplus.dev/guide/)
- [Vite+: Check](https://viteplus.dev/guide/check)
- [Vite+: Format](https://viteplus.dev/guide/fmt)
- [Vite+: Lint](https://viteplus.dev/guide/lint)
- [mise configuration](https://mise.jdx.dev/configuration.html)
