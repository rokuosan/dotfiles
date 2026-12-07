#!/bin/sh
# Show a URL, HTML file, or Markdown file in a terminal-browser pane.
#
# Usage: show.sh [--split right|left|above|below] [--ratio PCT] [--focus] [--new-pane] TARGET
#
# - If a terminal-browser is already open in this terminal tab, TARGET opens
#   as a new tab in it (unless --new-pane is given).
# - Otherwise a Rex pane is split beside $REX_BLOCK and terminal-browser runs in it.
# - Markdown files are served by k1LoW/mo, and the URL it returns is opened.
set -eu

split=right
ratio=50
focus=false
new_pane=false

while [ $# -gt 0 ]; do
	case "$1" in
	--split) split=$2; shift 2 ;;
	--ratio) ratio=$2; shift 2 ;;
	--focus) focus=true; shift ;;
	--new-pane) new_pane=true; shift ;;
	-h | --help)
		sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
		exit 0
		;;
	--) shift; break ;;
	-*) echo "unknown option: $1" >&2; exit 2 ;;
	*) break ;;
	esac
done

if [ $# -ne 1 ]; then
	echo "usage: show.sh [--split DIR] [--ratio PCT] [--focus] [--new-pane] TARGET" >&2
	exit 2
fi

target=$1

# Resolve local files to absolute paths, because the new pane may start
# in a different working directory.
if [ -e "$target" ]; then
	target="$(cd "$(dirname "$target")" && pwd)/$(basename "$target")"
	case "$target" in
	*.md | *.markdown | *.MD)
		# mo returns every file in its session; pick the one we just added.
		if ! mo_json=$(mo --no-open --json "$target"); then
			echo "show.sh: mo failed for $target" >&2
			exit 1
		fi
		target=$(printf '%s' "$mo_json" |
			jq -er --arg p "$target" '[.files[] | select(.path == $p)][0].url // .url')
		;;
	esac
fi

# Reuse a browser that is already open in this terminal tab.
if [ "$new_pane" = false ]; then
	key=$(terminal-browser ls --json 2>/dev/null |
		jq -r '[.browsers[] | select(.inCurrentTab)][0].key // empty' 2>/dev/null || true)
	if [ -n "$key" ]; then
		terminal-browser new-tab --browser "$key" "$target"
		exit 0
	fi
fi

if [ -n "${REX_BLOCK:-}" ] && command -v rex >/dev/null 2>&1; then
	rex split -b "$REX_BLOCK" --split="$split" --ratio "$ratio" \
		--focus="$focus" --label Browser --json \
		-- terminal-browser open "$target" |
		jq -r '"opened in rex pane " + .block_ids[0]'
else
	# Not in Rex: let terminal-browser split the pane itself.
	case "$split" in
	above) split=up ;;
	below) split=down ;;
	esac
	terminal-browser open "$target" --split "$split"
fi
