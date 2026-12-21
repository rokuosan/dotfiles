#!/bin/sh
# Show a diff in Hunk in a Rex pane beside the conversation.
#
# Usage: show.sh [--split right|left|above|below] [--ratio PCT] [--focus]
#                [--new-pane] [--repo PATH] -- HUNK_ARGS...
#
# - HUNK_ARGS are passed to `hunk` as is: `show [ref]`, `diff [target]`, `gh pr 123`, ...
# - If this Rex tab already has a Hunk pane reviewing the same repository,
#   `show` and `diff` reload that session instead of opening another pane.
# - Otherwise a Rex pane is split beside $REX_BLOCK and Hunk runs in it.
set -eu

split=right
ratio=50
focus=false
new_pane=false
repo=.
label=Hunk

while [ $# -gt 0 ]; do
	case "$1" in
	--split) split=$2; shift 2 ;;
	--ratio) ratio=$2; shift 2 ;;
	--focus) focus=true; shift ;;
	--new-pane) new_pane=true; shift ;;
	--repo) repo=$2; shift 2 ;;
	-h | --help)
		sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
		exit 0
		;;
	--) shift; break ;;
	-*) echo "unknown option: $1" >&2; exit 2 ;;
	*) break ;;
	esac
done

if [ $# -eq 0 ]; then
	echo "usage: show.sh [--split DIR] [--ratio PCT] [--focus] [--new-pane] [--repo PATH] -- HUNK_ARGS..." >&2
	exit 2
fi

if [ -z "${REX_BLOCK:-}" ] || ! command -v rex >/dev/null 2>&1; then
	echo "show.sh: not running in Rex (REX_BLOCK is not set)" >&2
	exit 1
fi

# The new pane starts in its own working directory, so pin it to the repository root.
root=$(git -C "$repo" rev-parse --show-toplevel)
hunk_bin=$(command -v hunk)

# Reuse a Hunk pane in this Rex tab when it reviews the same repository.
# `hunk session reload` only accepts `show` and `diff`.
if [ "$new_pane" = false ]; then
	case "$1" in
	show | diff)
		window=$(rex whoami --json | jq -r '.window_id')
		has_pane=$(rex block ls --json |
			jq --arg w "$window" --arg l "$label" '[.blocks[] | select(.window_id == $w and .label == $l)] | length > 0')
		# The same repository may have several sessions; reload the newest one.
		session=$(hunk session list --json 2>/dev/null |
			jq -r --arg r "$root" '[.sessions[] | select(.repoRoot == $r)] | sort_by(.launchedAt) | last | .sessionId // empty' 2>/dev/null || true)
		if [ "$has_pane" = true ] && [ -n "$session" ]; then
			hunk session reload "$session" -- "$@" >/dev/null
			echo "reloaded Hunk session $session"
			exit 0
		fi
		;;
	esac
fi

rex split -b "$REX_BLOCK" --split="$split" --ratio "$ratio" \
	--focus="$focus" --label "$label" --cwd "$root" --json \
	-- "$hunk_bin" "$@" |
	jq -r '"opened in rex pane " + .block_ids[0]'
