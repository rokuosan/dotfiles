# 依存管理と workspace

## 最新版と公開後24時間

互換性を満たす安定版のうち、公開から24時間以上経過した最新バージョンを原則として選ぶ。
直接依存だけでなく、解決される推移的依存にも manager の制限を適用する。
Bun と pnpm の単位は異なるため、次を取り違えない。

Bun の `bunfig.toml`:

```toml
[install]
minimumReleaseAge = 86400
```

pnpm の `pnpm-workspace.yaml`:

```yaml
minimumReleaseAge: 1440
```

既定値はバージョンで変わりうるため、プロジェクトに明示する。
設定を導入しても既存 lockfile の全依存を再審査できるとは仮定しない。
特に Bun の最低公開期間は新しい解決に適用され、既存 lockfile の内容を変更しない。
初期生成直後の lockfile と、更新ツールが作る変更も確認する。

create / init 用 CLI、Vite+、runtime、mise が取得するツールにも公開日と提供元を確認する。
package manager の年齢制限だけで npm 外のダウンロードまで制御されるとは扱わない。
24時間未満のリリースが指定された場合は、互換性を満たす一つ前の版を検討する。
重大な脆弱性修正などで例外が必要なら、対象バージョンと理由を明示し、広い package 単位の恒久的除外を避ける。

24時間の待機は攻撃や欠陥を発見する猶予であり、安全性の保証ではない。
lockfile、提供元、install scripts、既知の脆弱性、更新差分も確認する。
必要な lifecycle script だけを許可し、失敗の回避目的で全 script を許可しない。
更新 bot でも同じ待機期間と CI を適用する。

## Workspace 設定

Bun のルート package.json の例:

```json
{
  "name": "workspace-root",
  "private": true,
  "workspaces": ["apps/*", "packages/*"]
}
```

pnpm のルート package.json も private とし、pnpm-workspace.yaml に対象とポリシーをまとめる。

```yaml
packages:
  - apps/*
  - packages/*
minimumReleaseAge: 1440
```

各 workspace は固有の package 名と scripts を持ち、共有パッケージへの依存を明記する。
root の install と一つの lockfile で管理し、apps ごとに別 manager の lockfile を作らない。
選定済み manager とバージョンを packageManager と mise.toml で一致させる。
Vite+ のラッパーや starter が manager を選ぶ場合も、生成後に Bun / pnpm の選択と公開期間設定が維持されているか確認する。

## 公式資料

- [Bun install: Minimum release age](https://bun.sh/docs/pm/cli/install)
- [Bun workspaces](https://bun.sh/docs/pm/workspaces)
- [pnpm settings](https://pnpm.io/settings)
- [pnpm workspaces](https://pnpm.io/workspaces)
