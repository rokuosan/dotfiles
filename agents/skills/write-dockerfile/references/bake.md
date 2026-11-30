# Buildx Bake の構成

Bake は複数のビルドターゲットとオプションを宣言し、独立したターゲットを並列に実行する。
キャッシュの命中は Dockerfile の入力と BuildKit の設計に依存するため、Bake の導入だけで高速化すると説明しない。
単一ビルドで設定の重複もなければ、`docker buildx build` を維持してよい。

## 共通設定とターゲット

次の例は、Dockerfile に `test` と `runtime` ステージがあることを前提とする。
`test` ステージでは `RUN` でテストを実行し、失敗時にはビルドも失敗させる。

```hcl
group "default" {
  targets = ["test", "app"]
}

target "_common" {
  context    = "."
  dockerfile = "Dockerfile"
}

target "test" {
  inherits = ["_common"]
  target   = "test"
  output   = ["type=cacheonly"]
}

target "app" {
  inherits = ["_common"]
  target   = "runtime"
  tags     = ["app:dev"]
}
```

`target "app"` は Bake のターゲット名、`target = "runtime"` は Dockerfile のステージ名である。
グループはテスト完了後の app ビルドを保証する順序制御ではない。
公開前にテストを必須にするなら、CI でテスト成功を確認してから公開処理へ進む。
テストレイヤーがキャッシュに命中すればテストも再実行されないため、毎回必要なら `no-cache-filter = ["test"]` などで対象ステージを指定する。

```sh
# 解決後の設定を確認する。ビルドは実行しない。
docker buildx bake --print
# Dockerfile のビルドチェック。対応する Buildx が必要。
docker buildx bake --check
# テストをビルドし、実行レイヤーでテストする。
docker buildx bake test --progress=plain
# 単一プラットフォームのイメージをローカルに読み込む。
docker buildx bake app --load
```

`cacheonly` はイメージを配布せずキャッシュを残す出力である。
`docker-container` driver などでは、出力指定なしの結果がローカルのイメージ一覧に現れないことがある。
用途に応じて `--load`、レジストリ出力、ローカル成果物出力を明示する。
マルチプラットフォームの `--load` は利用する image store の対応を確認する。

## CI 固有の設定

外部キャッシュ、タグ、プラットフォームは共通設定と CI の override ファイルに分けられる。
次を `docker-bake.ci.hcl` とする場合、キャッシュ設計は [cache.md](cache.md) に従う。
例の参照先とブランチ名は対象環境に合わせる。

```hcl
target "app" {
  cache-from = [
    "type=registry,ref=registry.example.com/team/app:buildcache-branch",
    "type=registry,ref=registry.example.com/team/app:buildcache-main",
  ]
  cache-to = [
    "type=registry,ref=registry.example.com/team/app:buildcache-branch,mode=max",
  ]
}
```

```sh
docker buildx bake -f docker-bake.hcl -f docker-bake.ci.hcl --print app
```

複数ファイルや `--set` の上書き後は `--print` で最終的な設定を確認する。
公開が依頼された場合は、対象タグ、platforms、出力先を確認してから `--push` を使う。
ローカル確認用の既定グループに、意図しない公開設定を含めない。

同じ Dockerfile の共通ステージで共有できる依存は、まずその方法で表現する。
別 Dockerfile 間で成果物を渡す必要がある場合は `contexts = { base = "target:base" }` のような named context を検討する。
独立したビルドをシェルで順番に呼ぶより、Bake で依存関係を表現できる。

## 公式資料

- [Introduction to Bake](https://docs.docker.com/build/bake/introduction/)
- [Bake file reference](https://docs.docker.com/build/bake/reference/)
- [Bake targets](https://docs.docker.com/build/bake/targets/)
- [Additional contexts](https://docs.docker.com/build/bake/contexts/)
