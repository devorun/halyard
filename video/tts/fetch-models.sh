#!/usr/bin/env bash
# Resumable download of the voice models: a stalled transfer is dropped after 15 s and continued.
#   fetch-models.sh <target dir>
set -u
ROOT="$1"
get() { # model-dir repo file size
  local out="$ROOT/$1/$3" have
  mkdir -p "$(dirname "$out")"
  for _ in $(seq 200); do
    have=$(stat -c %s "$out" 2>/dev/null || echo 0)
    [ "$have" = "$4" ] && { echo "OK $3"; return 0; }
    [ "$have" -gt "$4" ] && { echo "TOO LARGE $3"; return 1; }
    curl -sfL -C - --connect-timeout 15 --speed-limit 20000 --speed-time 15 -o "$out" \
      "https://huggingface.co/$2/resolve/main/$3" || sleep 2
  done
  echo "FAILED $3"; return 1
}
export -f get; export ROOT
list() { # dir repo
  curl -s "https://huggingface.co/api/models/$2?blobs=true" | python3 -c "
import json,sys
for f in json.load(sys.stdin)['siblings']:
    n = f['rfilename']
    if not n.startswith(('.', 'audio', 'img', 'samples')): print('$1', '$2', n, f['size'])"
}
{ list supertonic Supertone/supertonic-3; list qwen Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice; } |
  sort -k4 -n | xargs -P 3 -L 1 bash -c 'get "$@"' _
