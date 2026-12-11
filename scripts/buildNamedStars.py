"""
固有名のある明るい星（望遠鏡の自動導入の目標、ADR 0056）。
  python -I scripts/buildNamedStars.py <hygdata_v41.csv>
HYG データベース v4.1（CC BY-SA 4.0、public/data/LICENSE-HYG.txt）の proper（IAU の固有名）がある星のうち V ≤ 2.1 と、
二重星の名所（ミザール・アルビレオ）。位置は J2000 の赤経・赤緯 [deg]（固有運動は入れない）。
出力：src/data/namedStars.json（[HIP, 赤経, 赤緯, 等級, 英語名]、明るい順）。日本語名は i18n の stars.{英語名}（なければ英語名）。
"""
import csv
import json
import sys

EXTRA = {'Mizar', 'Albireo'}
rows = []
with open(sys.argv[1], encoding='utf-8') as f:
    for r in csv.DictReader(f):
        name = r['proper']
        if not name or name == 'Sol' or not r['mag']:
            continue
        mag = float(r['mag'])
        if mag <= 2.1 or name in EXTRA:
            rows.append([int(r['hip']) if r['hip'] else 0, round(float(r['ra']) * 15, 5), round(float(r['dec']), 5), round(mag, 2), name])
rows.sort(key=lambda x: x[3])
names = [x[4] for x in rows]
assert len(names) == len(set(names)), 'duplicate names'
with open('src/data/namedStars.json', 'w', encoding='utf-8') as f:
    f.write('[\n' + ',\n'.join(json.dumps(x, ensure_ascii=False) for x in rows) + '\n]\n')
print(len(rows))
