#!/usr/bin/env bash
# joins the rendered halves, opens on the finished dawn (the frame every profile shows as the cover), and adds the recitation:
#   the light goes out in half a second, the voice brings it back letter by letter, and the last frame meets the first.
#   bash assemble.sh film/a.mp4 film/b.mp4 voice.m4a out.mp4
set -euo pipefail
A=$1; B=$2; VOICE=$3; OUT=$4; T=$(mktemp -d)
N=$(python3 -c "import json;print(json.load(open('scene.json'))['frames'])"); LOOP=$(python3 -c "import json;print(json.load(open('scene.json'))['loop'])"); CUT=$((N-LOOP)); LEAD=$((LOOP/2))
printf "file '%s'\nfile '%s'\n" "$(realpath "$A")" "$(realpath "$B")" > "$T/l.txt"
SECS=$(python3 -c "print(($CUT+$LEAD)/30)")
E="-c:v libx264 -preset slow -tune grain -bf 0 -g 60 -b:v 19M -maxrate 24M -bufsize 32M -pix_fmt yuv420p -profile:v high -level 4.2 -colorspace bt709 -color_primaries bt709 -color_trc bt709"
V="[0:v]split[x][y];[x]select='gte(n,$CUT)*not(mod(n-$CUT,2))',setpts=N/30/TB[p];[y]select='lt(n,$CUT)',setpts=N/30/TB[q];[p][q]concat=n=2:v=1:a=0,fps=30[v]"
ffmpeg -v error -y -f concat -safe 0 -i "$T/l.txt" -filter_complex "$V" -map "[v]" $E -pass 1 -passlogfile "$T/p" -an -f null -
ffmpeg -v error -y -f concat -safe 0 -i "$T/l.txt" -i "$VOICE" -filter_complex "$V;[1:a]afade=t=out:st=5.95:d=0.45,adelay=$((LEAD*1000/30))|$((LEAD*1000/30)),apad=whole_dur=$SECS,atrim=0:$SECS[a]" -map "[v]" -map "[a]" $E -pass 2 -passlogfile "$T/p" -c:a aac -b:a 192k -movflags +faststart "$T/o.mp4"
mv "$T/o.mp4" "$OUT"; rm -rf "$T"
ffprobe -v error -show_entries stream=codec_name,nb_frames,duration:format=duration,size -of compact "$OUT"
