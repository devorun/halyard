#!/usr/bin/env bash
# Loudness (-15 LUFS, two passes), the final mp4 and the contact sheet: scripts/finish.sh [name]   (after rendering out/<name>-raw.mp4)
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=${1:-halyard-demo-v2}
RAW=out/$NAME-raw.mp4 OUT=out/$NAME.mp4 SHEET=out/$NAME-contact-sheet.png T="I=-15:TP=-1.5:LRA=11"
m=$(ffmpeg -nostdin -hide_banner -i $RAW -vn -af "loudnorm=$T:print_format=json" -f null - 2>&1 | sed -n '/^{/,/^}/p')
v() { echo "$m" | grep "\"$1\"" | grep -oE -- '-?[0-9.]+' | tail -1; }
ffmpeg -nostdin -v error -y -i $RAW -c:v copy \
  -af "loudnorm=$T:measured_I=$(v input_i):measured_TP=$(v input_tp):measured_LRA=$(v input_lra):measured_thresh=$(v input_thresh):offset=$(v target_offset):linear=true" \
  -ar 48000 -c:a aac -b:a 256k -map_metadata -1 -metadata title="Halyard demo" -movflags +faststart $OUT
# contact sheet: two frames of every scene, one of every chapter title
node -e '
const {scenes}=JSON.parse(require("fs").readFileSync("out/timeline.json"));
const pick={s0:[.1,.36,.55,.72,.86],s1:[.3,.85],s2:[.27,.88],s4:[.52,.93],s6:[.17,.45,.68,.93],s8:[.27,.93],s9:[.85]};
const at=scenes.flatMap(s=>(s.title?[.6]:pick[s.id]??[.42,.85]).map(k=>s.start+s.length*k));
console.log(at.map(t=>`eq(n,${Math.round(t*60)})`).join("+"))' > out/select.txt
ffmpeg -nostdin -v error -y -i $OUT -vf "select='$(cat out/select.txt)',scale=640:-1,tile=5x6:margin=16:padding=12:color=0x0A0B0D" -frames:v 1 $SHEET
rm out/select.txt
ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate,sample_rate,channels:format=duration,size,bit_rate -of default=nw=1 $OUT
ffmpeg -nostdin -hide_banner -nostats -i $OUT -vn -af ebur128=peak=true:framelog=quiet -f null - 2>&1 | grep -E "I:|LRA:|Peak:"
