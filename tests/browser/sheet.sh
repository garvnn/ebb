#!/bin/sh
# Contact sheet of named shots: sheet.sh dir cols width a b c ...
d="$1"; c="$2"; w="$3"; shift 3; n=$#; i=0; in=""; f=""; l=""; t=""
h=$(ffprobe -v error -select_streams v -show_entries stream=width,height -of csv=p=0 "$d/$1.png" | awk -F, -v w="$w" '{printf "%d", w*$2/$1}')
for a in "$@"; do in="$in -i $d/$a.png"; f="$f[$i]scale=$w:$h[a$i];"; t="$t[a$i]"; l="$l$([ $i -gt 0 ] && echo '|')$((i % c * w))_$((i / c * h))"; i=$((i+1)); done
ffmpeg -y -loglevel error $in -filter_complex "$f${t}xstack=inputs=$n:layout=$l:fill=black" -frames:v 1 -update 1 "$d/sheet.png"
