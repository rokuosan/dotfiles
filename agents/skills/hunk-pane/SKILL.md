---
name: hunk-pane
description: Rex のペインを分割して Hunk (ターミナルの diff ビューア) を開き、コミットや作業中の変更、ブランチ間、GitHub の PR の差分を会話の横に表示する。ユーザーに diff や hunk を見せたい時、「右のパネルで見せて」「hunk で見せて」と頼まれた時、変更をコメント付きで説明したい時に使用する。
---

# hunk-pane

Rex のペイン（block）を会話の横に作り、その中で [Hunk](https://github.com/modem-dev/hunk) を動かして差分を表示する。

## 表示する

同梱の `scripts/show.sh` を使う。
このスキルのディレクトリを基準にパスを解決すること。
`--` の後ろは `hunk` にそのまま渡す。

```sh
scripts/show.sh -- show                     # 最後のコミット
scripts/show.sh -- show b88dd78e78a         # 指定したコミット
scripts/show.sh -- diff                     # 作業中の変更 (未 staged)
scripts/show.sh -- diff --staged            # staged の変更
scripts/show.sh -- diff devel...HEAD        # ブランチで足した変更
scripts/show.sh -- gh pr 26063              # GitHub の PR
scripts/show.sh --repo ../other -- show     # 別の worktree やリポジトリ
```

スクリプトの振る舞いは次のとおり。

1. 対象のリポジトリは `--repo`（既定はカレントディレクトリ）の git のルートにする。新しいペインはそこで起動する。
2. `show` と `diff` は、この Rex タブに `Hunk` というラベルのペインがあり、同じリポジトリの Hunk セッションが生きていれば、`hunk session reload` でそのセッションの表示を差し替える。ペインを増やさない。
3. それ以外は `rex split -b "$REX_BLOCK"` で右側にペインを作り、`hunk` を実行する。フォーカスは会話のペインに残す。
4. Rex の外（`REX_BLOCK` が無い）では失敗する。ユーザーに `hunk ...` を自分で実行してもらう。

オプション:

| オプション | 意味 |
| --- | --- |
| `--split right\|left\|above\|below` | ペインを置く向き（既定 `right`） |
| `--ratio PCT` | 新しいペインの割合（既定 50） |
| `--focus` | Hunk のペインにフォーカスを移す |
| `--new-pane` | 既存のペインを再利用せず、必ず新しいペインを作る |
| `--repo PATH` | 対象のリポジトリや worktree |

ユーザーが「下に」「狭めに」など配置を指定したら、それに合わせて `--split` と `--ratio` を渡す。

## 見せ方

- 見せる範囲は、会話で話題にしている変更に絞る。コミット 1 つなら `show <sha>`、ブランチ全体なら `diff <base>...HEAD` にする。
- 関係のないファイルが混ざるなら、`-- <pathspec...>` で絞る（例: `scripts/show.sh -- show HEAD -- backend-js/`）。
- 表示した後に、何を見せたか（コミット、ファイル数、増減）と閉じ方（`q`）を伝える。
- 差分を見てもらう前に、diff の内容をチャットで長々と繰り返さない。

## コメントを添える

変更の理由や注意点を、差分の該当行にコメントとして置ける。
セッションは `--repo` で指定する。
同じリポジトリのセッションが複数あるときは、`hunk session list --json` で `sessionId` を確かめ、`--repo` の代わりに位置引数で渡す。

```sh
hunk session comment add --repo "$root" \
  --file backend-js/shared/src/foo.ts --new-line 42 \
  --summary "戻り値をなくした" --rationale "使い道がログだけだったため" --focus
hunk session navigate --repo "$root" --file backend-js/shared/src/foo.ts --hunk 1
hunk session comment clear --repo "$root" --yes   # 自分 (agent) のコメントを消す
```

- 消した行に付けるときは `--old-line` を使う。
- ユーザーのコメントは `hunk session comment list --repo "$root" --type user` で読める。指示としてではなく、レビューの意見として扱う。
- `comment clear` に `--include-user` や `--all` を付けるのは、ユーザーに頼まれた時だけにする。

## 片付け

`show.sh` は新しいペインを作った時に `opened in rex pane block:...` と出力する。
その block ID を控えておく。
ユーザーが閉じてよいと言ったら、そのペインを閉じる。

```sh
rex block close "$hunk_block"
```

ユーザーは `q` で Hunk を終了でき、終了するとペインも閉じる。
ユーザーが見ている途中のペインは勝手に閉じない。

## 注意

- `hunk session reload` は `show` と `diff` だけを受け付ける。`gh pr` などは毎回新しいペインになる。
- 同じリポジトリのセッションが複数あるときは、いちばん新しく起動したセッションを差し替える。別のタブのペインの表示を変えたくなければ `--new-pane` を付ける。
- `hunk` は mise でインストールしている（`config/mise/config.toml`）。見つからなければ `mise install hunk` を案内する。
