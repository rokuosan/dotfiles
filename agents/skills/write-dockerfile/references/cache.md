# キャッシュの設計

## 依存レイヤーとキャッシュマウント

npm の例では、ロックファイルの変更で依存レイヤーが再実行されても、ダウンロード済みのパッケージを再利用できる。
次は依存インストール部分の例であり、配布用 Dockerfile 全体ではない。

```dockerfile
# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
```

ランタイムのバージョンは対象プロジェクトに合わせる。
インストール時にソースを読むスクリプトやワークスペースがあれば、その入力も先に用意する。
`node_modules` のような必須成果物をキャッシュマウントに置くと、レイヤーに保存されない。
マウント先は成果物と分け、パッケージマネージャーの実際のキャッシュディレクトリに合わせる。
非 root でビルドする場合は、キャッシュのパスと `uid` / `gid` も合わせる。

Go では `/go/pkg/mod` と `/root/.cache/go-build`、pip では `/root/.cache/pip` が候補になる。
同じツールでも設定で場所が変わるため、実際の実行ユーザーと設定を確認する。
キャッシュ保存を無効にするオプションは、キャッシュマウントと併用しない。
APT では `/var/cache/apt` と `/var/lib/apt` に `sharing=locked` を指定し、ベースイメージの自動削除設定も確認する。
並行書き込みに排他制御が必要なツールでは `sharing=locked` を使う。

キャッシュは builder ごとに保持され、GC によって消えることがある。
`id` を共有する場合はツールの互換性を確認し、必要ならプラットフォームやツールチェーンごとに分離する。
レジストリへのレイヤーキャッシュの export だけで、キャッシュマウントの内容も移送されるとは扱わない。
特に GitHub Actions のキャッシュには、キャッシュマウントは既定で保存されない。

## CI の外部キャッシュ

使い捨て builder では、前回のキャッシュを import し、今回の結果を export する両方の設定が必要になる。
レジストリの例は次のとおり。
`registry.example.com/team/app` は実際の保存先に置き換える。

```sh
docker buildx build \
  --cache-from type=registry,ref=registry.example.com/team/app:buildcache-main \
  --cache-to type=registry,ref=registry.example.com/team/app:buildcache-branch,mode=max \
  --load -t app:dev .
```

このコマンドはキャッシュをレジストリへ書き込むため、認証と書き込み先の権限を確認して使う。
`mode=max` は中間ステージも保存するため、転送量と容量も評価する。
最終イメージのタグとキャッシュの参照先は分ける。
ブランチの再ビルドではブランチと main の双方から読み、書き込み先はブランチごとに分ける。
複数ジョブが同じ参照先へ書き込む構成は、キャッシュを上書きし合うため避ける。

- `registry`：環境をまたぐ共有に使う。builder driver の対応とレジストリ認証を確認する。
- `gha`：GitHub Actions で使う。認証用のランタイム環境と対応バージョンを確認し、イメージごとに `scope` を分ける。
- `inline`：イメージと一緒にメタデータを配布できるが、`mode=min` に限られる。
- `local`：永続ディスクがある場合に使う。容量の増加と保持方針も決める。

既定の `docker` driver では外部キャッシュの対応に containerd image store が必要になる。
利用できなければ、既存環境に合う `docker-container` driver などを選ぶ。
外部キャッシュにも中間レイヤーのファイルが含まれうるため、秘密ファイルをコピーして後で削除する方法は使わない。

## 公式資料

- [Optimize cache usage](https://docs.docker.com/build/cache/optimize/)
- [Cache storage backends](https://docs.docker.com/build/cache/backends/)
- [GitHub Actions cache mounts](https://docs.docker.com/build/ci/github-actions/cache/#cache-mounts)
- [RUN mount reference](https://docs.docker.com/reference/dockerfile/#run---mount)
- [Build secrets](https://docs.docker.com/build/building/secrets/)
