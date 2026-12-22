set -e
OUT=/home/user/racex/public/assets/textures/flora
mkdir -p $OUT /tmp/bakeS
echo "[" > /tmp/bakeS/manifest.jsonl.tmp
bake() { # model node w h ss
  local ss=$5
  node bake.mjs $1 $2 $(($3*ss)) $(($4*ss)) 0,90 /tmp/bakeS 2>&1 | grep "^{" >> /tmp/bakeS/manifest.txt
  for a in 0 90; do convert /tmp/bakeS/$2-$a.png -resize $3x$4 -strip PNG32:$OUT/$2-$a.png; done
}
: > /tmp/bakeS/manifest.txt
for n in a b c; do bake fir_tree_01 fir_tree_01_${n}_LOD0 512 1024 3; done
bake island_tree_02 island_tree_02_LOD0 512 512 3
for n in a b c d; do bake shrub_02 shrub_02_$n 256 256 3; done
for n in c d e; do bake grass_medium_02 grass_medium_02_$n 128 128 4; done
python3 -I -c "
import json
rows=[json.loads(l) for l in open('/tmp/bakeS/manifest.txt')]
out={r['node']:{'w':round(r['plane'][0][0],3),'h':round(r['plane'][0][1],3),'cy':round(r['centerY'],3)} for r in rows}
json.dump(out,open('$OUT/impostors.json','w'),indent=1)
print(out)"
du -sh $OUT
