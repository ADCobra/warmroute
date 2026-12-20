#!/bin/bash
# Cuts a raw AWS console recording (2934x1660) into video/clips/live.mp4 for the "live" scene.
#   bash video/console.sh <recording.mov>
# Every crop starts below y = 97, where the top bar with the ACCOUNT NUMBER ends. Keep the raw file out of the repository.
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p clips
T="${FILM_WORK:-work}/timing.json"
# Each part lasts as long as its line of the voice-over. A part that runs out holds its last frame.
read -r A B C D <<<"$(node -p "const s=JSON.parse(require('fs').readFileSync('$T')).scenes.find(s=>s.id==='live'),c=[0,...s.lines.slice(1).map(l=>l.start-.1),s.duration+.3];c.slice(1).map((x,i)=>(x-c[i]).toFixed(2)).join(' ')")"
part() { echo "[0:v]fps=30,trim=$1:$2,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=9,trim=0:$3,setpts=PTS-STARTPTS,crop=$4,scale=1920:1080:flags=lanczos,setsar=1[$5]"; }
ffmpeg -v error -y -i "$1" -an -filter_complex "
$(part 4 14 $A 2336:1314:565:184 a);$(part 19 21.3 $B 1740:978:575:340 b);$(part 28 31.4 $C 1990:1119:910:480 c);$(part 40 49 $D 2300:1293:600:184 d);
[a][b][c][d]concat=n=4:v=1[v]" -map '[v]' -map_metadata -1 -c:v libx264 -crf 12 -preset medium -pix_fmt yuv420p clips/live.mp4
