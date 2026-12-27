#!/usr/bin/env bash
# After the factory: light copies and sheets for review on the `previews-scenes` branch, and (live) the list of what is ready on main.
#   bash scripts/scene-shelf.sh live|dry
set -euo pipefail
shopt -s nullglob
mode=${1:-live}; new=(out/scenes/*.mp4); [ ${#new[@]} -gt 0 ] || { echo "nothing new"; exit 0; }
url="https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"
git config --global user.name "khatma-bot"; git config --global user.email "khatma-bot@users.noreply.github.com"
if [ "$mode" = live ]; then
  git add state/scenes.json && { git diff --cached --quiet || { git commit -qm "scenes: ${#new[@]} new, ready to post"; for i in 1 2 3 4 5; do git pull -q --rebase && git push -q && break || sleep $((i * 4)); done; }; }
fi
d=$(mktemp -d); cp out/scenes/*.jpg state/scenes.json "$d/"
for f in "${new[@]}"; do ffmpeg -y -v error -i "$f" -vf scale=720:-2 -c:v libx264 -crf 24 -preset veryfast -c:a copy -movflags +faststart "$d/$(basename "$f")"; done
cd "$d" && git init -q && git checkout -q -b x && git add . && git commit -qm "scenes for review" && git push -qf "$url" x:refs/heads/previews-scenes
