#!/usr/bin/env bash
# Word-by-word timestamps for every reciter in config/channel.json (reciters[].folder = EveryAyah folder) from
# quran-align (CC BY 4.0, github.com/cpfair/quran-align, release 2016-11-24), into data/timing/<id>.json.
set -euo pipefail
mkdir -p data/timing
need=$(node -e "const c=require('./config/channel.json'); const r=c.reciters||[{id:'minshawi-murattal',folder:'Minshawy_Murattal_128kbps'}]; console.log(r.filter(x=>!require('fs').existsSync('data/timing/'+x.id+'.json')).map(x=>x.id+'='+x.folder).join(' '))")
if [ -z "$need" ]; then echo "word timing present for every reciter"; exit 0; fi
tmp=$(mktemp -d)
for i in 1 2 3; do gh release download release-2016-11-24 -R cpfair/quran-align -D "$tmp" --clobber && break || sleep 10; done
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
for pair in $need; do
  id=${pair%%=*}; folder=${pair#*=}; out="data/timing/$id.json"
  src=$(find "$tmp" -type f -iname "${folder}*" | grep -iv '\.zip$' | head -1)
  if [ -z "$src" ]; then echo "::warning::no quran-align timing for $folder"; continue; fi
  case "$src" in *.gz) gunzip -c "$src" > "$out" ;; *) cp "$src" "$out" ;; esac
  node -e "const fs=require('fs'); try { const d=JSON.parse(fs.readFileSync('$out','utf8')); const ok=d.filter(r=>r.segments&&r.segments.length).length; console.log('$id: rows', d.length, 'with segments', ok, '← $src'); if(ok<6000) throw new Error('incomplete'); } catch (e) { fs.rmSync('$out',{force:true}); console.log('::warning::$id timing unusable ('+e.message+') from $src'); }" || true
done
# the old single-reciter path, still read by the per-ayah pipeline
[ -s data/timing/minshawi-murattal.json ] || true
