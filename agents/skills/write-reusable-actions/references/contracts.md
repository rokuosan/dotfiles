# 実装例と呼び出し契約

## Reusable workflow

次は文字列入力と output の接続だけを示す最小例である。
実際の lint や build は対象リポジトリのコマンドへ置き換え、必要な checkout やセットアップを追加する。

`.github/workflows/reusable-label.yml`:

```yaml
name: Reusable label
on:
  workflow_call:
    inputs:
      label:
        description: Label to return
        type: string
        required: true
    outputs:
      label:
        description: Validated label
        value: ${{ jobs.label.outputs.label }}
permissions: {}
jobs:
  label:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    outputs:
      label: ${{ steps.validate.outputs.label }}
    steps:
      - id: validate
        env:
          LABEL: ${{ inputs.label }}
        shell: bash
        run: |
          if [[ ! "$LABEL" =~ ^[a-zA-Z0-9_-]+$ ]]; then
            printf '%s\n' 'Invalid label' >&2
            exit 1
          fi
          printf 'label=%s\n' "$LABEL" >> "$GITHUB_OUTPUT"
```

同じリポジトリからの呼び出し例:

```yaml
name: Check reusable label
on: workflow_dispatch
permissions: {}
jobs:
  call:
    uses: ./.github/workflows/reusable-label.yml
    with:
      label: example
  verify:
    needs: call
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - env:
          LABEL: ${{ needs.call.outputs.label }}
        run: test "$LABEL" = example
```

ローカル参照では呼び出し元と同じ commit の workflow を使い、ref を付けない。
GitHub.com と GHES で参照構文の推奨が異なる場合は対象環境の仕様に合わせる。
別リポジトリへの参照では `owner/repo/.github/workflows/file.yml@<verified-full-commit-sha>` の形を使う。
この表記の SHA は説明用であり、実際の提供元で解決した値へ置き換える。

呼び出し job に通常の `steps` や `runs-on` を混在させない。
後続処理は `needs` を持つ別 job に置き、成果物を渡す必要があれば artifact を使う。
matrix から呼ぶ場合、単一 workflow output を各 matrix 要素の結果一覧として扱わない。
必要なら要素ごとの artifact などで明示的に集約する。
ネスト数などの上限は固定値を覚え込まず、対象環境の最新の制限を確認する。

## Composite action

`.github/actions/validate-label/action.yml`:

```yaml
name: Validate label
description: Validate and return a simple label
inputs:
  label:
    description: Label to validate
    required: true
outputs:
  label:
    description: Validated label
    value: ${{ steps.validate.outputs.label }}
runs:
  using: composite
  steps:
    - id: validate
      env:
        LABEL: ${{ inputs.label }}
      shell: bash
      run: |
        if [[ ! "$LABEL" =~ ^[a-zA-Z0-9_-]+$ ]]; then
          printf '%s\n' 'Invalid label' >&2
          exit 1
        fi
        printf 'label=%s\n' "$LABEL" >> "$GITHUB_OUTPUT"
```

呼び出し側は checkout でローカル action のファイルを取得してから、次の step を置く。
checkout 自体の参照も確認した SHA に固定し、必要なら job に `contents: read` を付ける。

```yaml
- id: label
  uses: ./.github/actions/validate-label
  with:
    label: example
- env:
    LABEL: ${{ steps.label.outputs.label }}
  shell: bash
  run: test "$LABEL" = example
```

composite action の inputs は文字列として扱い、boolean のつもりで文字列 `false` を truthy 判定しない。
`INPUT_*` 環境変数の自動生成に頼らず、`inputs` context から明示的に渡す。
複数行 output が必要なら `$GITHUB_OUTPUT` の delimiter 形式を使い、入力と衝突しない delimiter を選ぶ。
`$GITHUB_ENV` で呼び出し元に影響する設定を書き込むより、output や step-local の env を優先する。

## 公式資料

- [Reuse workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)
- [Metadata syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/metadata-syntax)
- [Workflow commands](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands)
