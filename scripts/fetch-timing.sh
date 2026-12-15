#!/usr/bin/env bash
# Word-by-word timestamps for Sheikh Minshawi's murattal (EveryAyah recordings) from quran-align (CC BY 4.0,
# github.com/cpfair/quran-align, release 2016-11-24). Fetched at build time into data/timing/.
set -euo pipefail
out=data/timing/minshawi-murattal.json
if [ -s "$out" ]; then echo "word timing present: $out"; exit 0; fi
tmp=$(mktemp -d)
for i in 1 2 3; do gh release download release-2016-11-24 -R cpfair/quran-align -D "$tmp" --clobber && break || sleep 10; done
ls -la "$tmp"
mkdir -p "$tmp/x"
for f in "$tmp"/*; do
  case "$f" in
    *.zip) unzip -q -o "$f" -d "$tmp/x" ;;
    *.tar.gz|*.tgz) tar xzf "$f" -C "$tmp/x" ;;
    *.tar.bz2) tar xjf "$f" -C "$tmp/x" ;;
    *.tar.xz) tar xJf "$f" -C "$tmp/x" ;;
    *.7z) 7z x -y -o"$tmp/x" "$f" > /dev/null ;;
  esac
done
src=$(find "$tmp" -type f -iname '*minshawy*murattal*' | head -1)
if [ -z "$src" ]; then echo "::warning::Minshawy_Murattal timing not found in quran-align release"; find "$tmp" -type f | head -50; exit 0; fi
echo "found: $src"
case "$src" in *.gz) gunzip -c "$src" > "$out" ;; *) cp "$src" "$out" ;; esac
node -e "const d=JSON.parse(require('fs').readFileSync('$out','utf8')); const ok=d.filter(r=>r.segments&&r.segments.length).length; console.log('word timing rows:', d.length, 'with segments:', ok); if(ok<6000) process.exit(1)"
