# キャッシュの設計

## 保存対象とキー

まず setup action のキャッシュ機能を調べ、同じパスを `actions/cache` と二重管理しない。
setup action が保存する対象を確認する。たとえば npm のダウンロードキャッシュと `node_modules` は異なる。
ダウンロードキャッシュを復元しても、ロックファイルに従うインストールは毎回実行する。

キーには必要な互換性条件を含める。
OS、アーキテクチャ、ツールチェーン、ロックファイルの hash、キャッシュ形式の世代などを選ぶ。
`hashFiles` の対象が存在するかを確認し、モノレポでは実際のプロジェクトのロックファイルを指定する。
commit SHA だけのキーは毎回 miss するため、run ごとに異なる内容を保存する必要がある場合に限る。

次は `actions/cache` の `with` 部分の例である。
実際の action 参照は、確認した完全長 SHA に固定する。

```yaml
with:
  path: ~/.npm
  key: npm-v1-${{ runner.os }}-${{ runner.arch }}-${{ hashFiles('package-lock.json') }}
  restore-keys: |
    npm-v1-${{ runner.os }}-${{ runner.arch }}-
```

`restore-keys` は互換性を保証できる範囲に限定する。
ダウンロードキャッシュと違い、ビルド済み成果物の広い prefix 復元は ABI やコンパイラの不一致を招く。
既存キーの内容は上書きできないため、破損や形式変更の際は世代を変える。
キャッシュ miss や eviction があっても正常にビルドできるようにする。

## 命中判定と保存

`actions/cache` の `cache-hit` は文字列として扱い、完全一致の確認には `== 'true'` を使う。
部分一致や miss を truthy / falsy の暗黙変換で判定しない。
インストール省略が妥当なのは、必要なインストール結果全体が正しいキーで復元された場合だけである。
テストはキャッシュに命中しても実行する。

restore と save を分離する場合は、成功時かつ信頼できるイベントでの保存条件を明示する。
並列 job が同じキーを競合して保存しないよう、対象やキーを設計する。
サイズ、復元時間、保存時間を測り、再生成より遅いキャッシュは外す。

## 信頼境界

キャッシュは secret store でも成果物の真正性を保証する仕組みでもない。
fork PR からベースブランチのキャッシュを読み出せる場合があるため、token、認証設定、秘密を含むビルド成果物を保存しない。
復元した実行ファイルやスクリプトはコード実行につながる。
特権 job に未信頼の成果物を持ち込まないよう、イベントと ref のスコープを確認する。
キーに秘密文字列を含めてもアクセス制御にはならない。

GitHub.com と GHES のバージョンによって、低信頼イベントのキャッシュ書き込み制限や `cache-mode` の対応が異なる。
対象環境の公式資料と構文チェックで確認し、制限を緩める設定を高速化のためだけに追加しない。
同じ ref の別 workflow から利用できる範囲も確認する。

Docker の `gha` backend ではイメージごとに `scope` を分ける。
BuildKit のキャッシュマウントが外部キャッシュに自動保存されると仮定しない。

## 公式資料

- [Dependency caching reference](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching)
- [actions/cache](https://github.com/actions/cache)
- [Docker GitHub Actions cache](https://docs.docker.com/build/ci/github-actions/cache/)
