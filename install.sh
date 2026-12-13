#!/bin/sh
set -eu
cd "$(dirname "$0")"
mods="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods"
mkdir -p "$mods"
dest="$mods/notebook"
if [ -e "$dest" ]; then echo "Already installed: $dest" >&2; exit 1; fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git clone -q --no-checkout https://github.com/lypsoty112/herdr-notebook.git "$tmp/source"
git -C "$tmp/source" checkout -q b4afd7b9ddc0ace0ac64fce9652cf38d71dfa8f2 -- mods/notebook
work="$tmp/source/mods/notebook"
for file in main.js open.js kernel.js; do
  ed -s "$work/$file" < "$file.ed"
done
cp environments.js *.test.mjs "$work/"
herdr-app check "$work"
mkdir "$dest"
cp -R "$work"/* "$dest/"
