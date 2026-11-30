# cf と Void の選定

## Cloudflare 公式 cf

Workers の entrypoint、bindings、assets などを `cloudflare.config.ts` で直接管理したい場合に検討する。
新規プロジェクトは公式資料と `cf init --help` を読み、対象バージョンの生成構成を起点にする。
型付き設定の API を推測で書かず、公式の config と build の手順を確認する。
`cf dev` / `cf build` でローカル検証し、必要な bindings の型生成も typecheck 前に接続する。

`cf` の設定ロードには対応する Node.js が必要であり、Bun runtime では実行しない。
Bun を package manager に使うことは可能でも、CLI の実行は mise で管理した Node にする。
Node の最低バージョンは対象 cf の公式資料で確認する。
cf は beta のため、config とコマンドの互換性も固定バージョンで検証する。

利用可能なら `cf-cli` スキルを読み、コマンドを help や schema で確かめる。
既存 Wrangler プロジェクトは、新規構築と同じ扱いで cf の config を追加しない。
移行が依頼された場合に限って、既存 bindings と環境設定を比較しながら移行する。

## VoidZero の Void CLI

Void の full-stack SDK や生成機能、Cloudflare への統合された構成が要件に合う場合に検討する。
同名の別 CLI と混同せず、公式の void.cloud の資料とプロジェクト内の `void` package を使う。
CLI と runtime のバージョンを揃え、`void init --help` と Quickstart で初期化オプションを確認する。
初期化だけならデプロイしない選択を使い、リソース作成や認証を暗黙に実行しない。

Void も対応する Node が必要で、package manager に Bun を使っても Node の要件を満たす必要がある。
生成する設定と対象 framework、bindings、デプロイ先の対応を確認する。
Void が生成管理する Cloudflare 設定を手書きで二重管理せず、公式の拡張方法を使う。
Vite+ starter が選んだ package manager は確認し、Bun 優先または理由を伴う pnpm 選定に揃える。
必要な生成型や tsconfig は `void prepare` など対象版の手順で生成してから CI の typecheck を行う。

## 選定の記録

どちらを選んだか、必要な Node、設定の所在、bindings、生成処理、dev / build の入口を記録する。
Vite+、mise、24時間ポリシー、CI の必須検査は選択した CLI にかかわらず維持する。
採用した設定の管理者を一つにし、認証情報を構成ファイルへ書き込まない。

## 公式資料

- [Cloudflare cf: First Worker](https://developers.cloudflare.com/cf/get-started/first-worker/)
- [cloudflare.config.ts](https://developers.cloudflare.com/cf/projects/cloudflare-config/)
- [cf projects](https://developers.cloudflare.com/cf/projects/)
- [Void Quickstart](https://void.cloud/guide/quickstart)
- [Void CLI](https://void.cloud/reference/cli)
- [Void Project Setup](https://void.cloud/reference/cli/setup)
