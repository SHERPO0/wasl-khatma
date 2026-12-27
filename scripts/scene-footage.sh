#!/usr/bin/env bash
# Brings one licensed stock clip straight from the library to the runner, keeps the piece of the frame we need, and leaves it
# encrypted in out/review (the raw file is never published, and nothing passes through anyone's own connection).
#   SRC = the download link, encrypted with the brand key and base64   CROP = w:h:x:y   FONT_KEY = the brand key
set -euo pipefail
: "${FONT_KEY:?}" "${SRC:?}" "${CROP:?}"
work=$(mktemp -d); mkdir -p out/review "$work/pack"
url=$(printf '%s' "$SRC" | openssl enc -d -aes-256-cbc -pbkdf2 -a -A -pass env:FONT_KEY)
echo "::add-mask::$url"
curl -fsSL --retry 3 --retry-delay 5 -o "$work/src" "$url"
if file -b "$work/src" | grep -qi '^zip'; then unzip -q -o "$work/src" -d "$work/x"; src=$(find "$work/x" -type f \( -iname '*.mov' -o -iname '*.mp4' \) ! -path '*__MACOSX*' -printf '%s %p\n' | sort -nr | head -1 | cut -d' ' -f2-); else src="$work/src"; fi
ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,profile,width,height,pix_fmt,r_frame_rate,nb_frames,duration,color_space,color_transfer,color_primaries,color_range -of json "$src" | tee "$work/pack/probe.json"
# the whole frame, small, once a second: to choose the moment and the crop
ffmpeg -y -hide_banner -loglevel error -i "$src" -vf "fps=1,scale=640:-2,tile=4x5" -frames:v 1 -q:v 3 "$work/pack/sheet.jpg"
for q in 14 18 22; do
  ffmpeg -y -hide_banner -loglevel error -i "$src" -an -vf "crop=$CROP" -c:v libx264 -profile:v high10 -pix_fmt yuv420p10le -crf "$q" -preset slow -tune grain "$work/pack/clip.mp4"
  size=$(stat -c %s "$work/pack/clip.mp4"); echo "crf $q: $((size / 1000000)) MB"
  [ "$size" -lt 90000000 ] && break
done
tar -C "$work/pack" -cf - . | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:FONT_KEY -out out/review/footage.tar.enc
ls -la out/review
