---
name: write-reusable-actions
description: GitHub Actions の再利用部品を作成、抽出、レビューするときに使用する。workflow_call による reusable workflows と composite actions の選択、入力と出力、秘密情報、権限の契約、呼び出し例を扱う。
---

# GitHub Actions の再利用部品

重複を抽出する前に、呼び出し側が管理する設定と部品が保証する動作を決める。
既存の呼び出し元を読み、必要以上に汎用的なフレームワークへ広げない。

## 部品の選択

| 要件 | 選ぶ部品 |
| --- | --- |
| 複数 job、runner、matrix、デプロイの統制を共有する | reusable workflow |
| 同じ job 内で複数 step をまとめ、前後にも処理を置く | composite action |
| API 操作や複雑なデータ処理をランタイムで実装する | JavaScript action などを検討 |

reusable workflow は `.github/workflows/*.yml` に置き、`on.workflow_call` を定義する。
呼び出しは `jobs.<id>.uses` に書く。
composite action はディレクトリ内の `action.yml` に `runs.using: composite` を定義し、`steps[].uses` で呼ぶ。
具体的な構文は [実装例と呼び出し契約](references/contracts.md) を読む。

## 入出力と責任の分担

- inputs に用途、既定値、必須条件、許容値を定める。runner ラベル、environment、任意コマンドなど、実行権限を変える入力は特に制約する。
- 入力をシェルのコードへ直接埋め込まず `env` で渡し、引用と値の検証を行う。単なる再利用のために任意 shell command を受け取らない。
- output は step、job、workflow の必要な階層で接続する。秘密値を output にしない。
- ワークスペース、checkout、ツールのセットアップ、キャッシュ、成果物の保存をどちらが担当するか明示する。
- 呼び出し側の workflow-level `env` が reusable workflow に自動伝播すると仮定しない。必要な値は inputs で渡す。
- reusable workflow 内の checkout は通常、呼び出し元のリポジトリを取得する。部品のリポジトリにあるスクリプトを使う場合は、取得元と ref を別途明示する。
- composite action の同梱ファイルは `github.action_path` を起点に参照し、呼び出し元のカレントディレクトリに依存しない。

## 権限と秘密情報の契約

reusable workflow は呼び出し元より token 権限を昇格できない。
必要な `permissions` を文書化し、呼び出し元と呼び出し先の双方で最小範囲を確認する。
ネストした呼び出しでも権限を増やせない。

secrets は原則、名前を列挙して必要なものだけ渡す。
`secrets: inherit` は共有範囲を理解した既存運用が必要な場合に限る。
ネスト先へ秘密情報が自動転送されると仮定せず、各呼び出しで明示する。
environment の secrets と保護ルールは job の environment、呼び出し元の受け渡し、対象環境の仕様を確認する。
同名 secret の優先関係や空値も検証する。

composite action には reusable workflow のような secrets 宣言や独立した job permissions はない。
必要なら呼び出し側から inputs または env として秘密値を渡し、呼び出し側 job の権限を絞る。
`required: true` の宣言だけに頼らず、実行に必要な値が空でないか検証する。

外部 action と外部 reusable workflow の参照は、提供元で確認した完全長 commit SHA に固定する。
内部で使う外部 action も対象にし、更新方法を用意する。
SHA 固定だけでは内部ダウンロードや推移的な依存は固定されない。

Docker の再利用 workflow を作る場合は [Docker ビルドの設計](../write-github-actions/references/docker-build.md) を読み、runner と platform の対応、キャッシュ scope、digest の集約、公開条件を契約に含める。

## 互換性と検証

入力、出力、既定値、必要権限、実行環境の変更は公開 API の変更として扱う。
既存利用者への影響を調べ、破壊的変更には移行方法を示す。
抽出前後でチェック名や job の依存関係が変わり、ブランチ保護を壊さないか確認する。

呼び出し例を最低一つ用意し、既定値、明示入力、不正値、空値、必要な secret がない場合を確認する。
composite action では `shell`、スクリプトの実行権限、パスに空白がある場合も確認する。
必要ならキャッシュ miss と複数呼び出しの衝突も確認する。

利用可能なら workflow を `actionlint`、action metadata とスクリプトを対応する検証ツール、セキュリティを `zizmor` で確認する。
未導入ツールや GitHub 上で未実施の動作確認は、その旨を報告する。
呼び出しテストのために秘密情報を追加したり、公開やデプロイを勝手に実行したりしない。

## 公式資料

- [Reusing workflow configurations](https://docs.github.com/en/actions/concepts/workflows-and-actions/reusing-workflow-configurations)
- [Reuse workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)
- [Action metadata syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/metadata-syntax)
- [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)
