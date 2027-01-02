---
name: poteto-prompt
description: 「ポテトのいい感じにするプロンプト」と言われたら使う。poteto の agent-facing text 監査プロンプト原文と、その適用手順。リポジトリの AGENTS.md・skills・ルール・仕様ドキュメントを、実行可能なコード・型・lint・テストに置き換え、残すテキストは ablation eval で実証してから残す。
---

# ポテトのいい感じにするプロンプト

出典: https://x.com/poteto/status/2128595523787431957 

## プロンプト原文

> Audit all unstructured agent-facing text in this repo (AGENTS.md, skills, cursor rules, architecture/spec markdown docs) and replace as much of it as possible with executable code, types, lints, and tests. Then prove empirically what text actually earns its context window.
>
> 1. Inventory: list every doc, rule, and skill file, its byte size, and classify each claim into:
>    - Restates code or types (delete)
>    - Mechanically enforceable (convert into a linter, compiler check, typed API, or test, then delete the prose)
>    - Irreducible judgment call (candidate to keep, only if concise)
>
> 2. Prune and enforce: move enforceable rules into CI/lints/tests first, delete the dead prose, and shrink root instructions to only what automated checks cannot catch.
>
> 3. Run a blinded ablation eval before keeping any remaining instructions/skills:
>    - Pick 1 to 2 representative real tasks from this repo with an objective rubric and stress tests.
>    - Pre-register a prune rule before running (for example: drop the larger text set unless its median beats the smaller set by at least 2 points).
>    - Run 3 fresh isolated replicates per condition on clean commits that differ ONLY in the text under test:
>      - A: full current instructions/skills
>      - B: domain-only instructions
>      - C: minimal root instructions only (0 skills/extra docs)
>    - Audit transcripts for leaks (verify which files were actually opened vs just sitting in the system prompt).
>    - Grade blinded diffs + built artifacts only (strip branch names, SHAs, and notes) using a separate judge model + automated probe tests.
>
> 4. Report the scorecard, which docs/skills were never opened, where extra text hurt or helped, and delete everything that fails the pre-registered prune rule. Turn any recurring failure modes into tests or lints, not new prose.

## 適用のしかた

- 「ポテトのいい感じにするプロンプト」と言われたら、この原文を対象リポジトリに適用する。対象が指定されなければ、直近で作業しているリポジトリか、skills / AGENTS.md 一式を対象にする。
- 手順は原文の 1〜4 のとおり。Inventory では各ファイルのバイト数と主張の分類（コードの言い換え／機械的に強制可能／削減不能な判断）を表にする。
- 強制可能なルールは、先に lint / CI / テスト / 型へ移してから prose を消す。順序を逆にしない。
- ablation eval は、代表タスク1〜2件、prune rule の事前登録、各条件3回の独立実行、transcript のリーク監査、ブラインド採点まで行う。条件は A: 現行フル、B: ドメインのみ、C: 最小 root のみ。
- 繰り返す失敗は新しい prose ではなくテストか lint にする。
- 削除は取り返しがつく範囲で自律的に進める（git 履歴に残る）。ただし本人の事実・好み・履歴（MEMORY.md 等）は agent-facing text 監査の対象外で、消さない。
