"""
星雲・銀河・星団の名前の表（src/data/dsoLabels.json）を OpenNGC から作る（ユーザーの指摘 2026-12-12「天体の名前に星雲や銀河の名前がない」）。
  入力：OpenNGC（Mattia Verga ほか、CC BY-SA 4.0）の database_files/NGC.csv と addendum.csv
        https://github.com/mattiaverga/OpenNGC
  使い方：python scripts/buildDsoLabels.py <NGC.csv> <addendum.csv>
  出力：[id, 赤経 deg, 赤緯 deg（J2000）, 等級, 日本語名, 英語名] の配列。メシエ天体 110 個（M102 は NGC 5866 とする）と、南天などの有名な天体。
  日本語の通称はこの表の JA。英語は OpenNGC の通称の最初のもの（なければ空）。等級は V（なければ B、どちらもなければ 8）
"""
import csv, json, sys

JA = {
    'M1': 'かに星雲', 'M6': 'バタフライ星団', 'M7': 'トレミー星団', 'M8': '干潟星雲', 'M11': '野鴨星団', 'M13': 'ヘルクレス座球状星団',
    'M16': 'わし星雲', 'M17': 'オメガ星雲', 'M20': '三裂星雲', 'M24': 'いて座スタークラウド', 'M27': 'あれい星雲', 'M31': 'アンドロメダ銀河',
    'M33': 'さんかく座銀河', 'M42': 'オリオン大星雲', 'M44': 'プレセペ星団', 'M45': 'プレアデス星団（すばる）', 'M51': '子持ち銀河',
    'M57': '環状星雲', 'M63': 'ひまわり銀河', 'M64': '黒眼銀河', 'M76': '小あれい星雲', 'M81': 'ボーデの銀河', 'M82': '葉巻銀河',
    'M83': '南の回転花火銀河', 'M87': 'おとめ座A', 'M97': 'ふくろう星雲', 'M101': '回転花火銀河', 'M102': 'つむ銀河', 'M104': 'ソンブレロ銀河',
    'NGC5139': 'オメガ星団（ケンタウルス座ω）', 'NGC0104': 'きょしちょう座47', 'NGC3372': 'イータカリーナ星雲', 'NGC7000': '北アメリカ星雲',
    'NGC0869': 'ペルセウス座h 星団', 'NGC0884': 'ペルセウス座χ 星団', 'NGC7293': 'らせん星雲', 'NGC0253': 'ちょうこくしつ座銀河',
    'NGC5128': 'ケンタウルス座A', 'NGC2237': 'ばら星雲', 'B033': '馬頭星雲', 'NGC6960': '網状星雲（西）', 'NGC6992': '網状星雲（東）',
    'NGC1499': 'カリフォルニア星雲', 'NGC2070': 'タランチュラ星雲', 'ESO056-115': '大マゼラン雲', 'NGC0292': '小マゼラン雲', 'IC1396': 'IC 1396（象の鼻）',
}
EXTRA = ['NGC5139', 'NGC0104', 'NGC3372', 'NGC7000', 'NGC0869', 'NGC0884', 'NGC7293', 'NGC0253', 'NGC5128', 'NGC2237', 'B033',
         'NGC6960', 'NGC6992', 'NGC1499', 'NGC2070', 'ESO056-115', 'NGC0292', 'IC1396']


def deg(s, hours):
    sign = -1 if s.startswith('-') else 1
    p = [float(x) for x in s.lstrip('+-').split(':')]
    v = p[0] + p[1] / 60 + p[2] / 3600
    return sign * v * (15 if hours else 1)


rows = []
for f in sys.argv[1:3]:
    rows += list(csv.DictReader(open(f, encoding='utf-8'), delimiter=';'))
by_name = {r['Name']: r for r in rows}


def entry(key, r):
    mag = r['V-Mag'] or r['B-Mag'] or '8'
    en = (r['Common names'] or '').split(',')[0]
    return [key, round(deg(r['RA'], True), 5), round(deg(r['Dec'], False), 5), float(mag), JA.get(key, ''), en]


out = []
# 同じメシエ番号の行が複数あるもの（星団と星雲など）は、通称のある行、なければ明るい行を使う
best = {}
for r in rows:
    if r['M']:
        m = int(r['M'])
        key = (1 if r['Common names'] else 0, -float(r['V-Mag'] or r['B-Mag'] or 99))
        if m not in best or key > best[m][0]:
            best[m] = (key, r)
for m, (_, r) in best.items():
    out.append(entry(f"M{m}", r))
out.append(entry('M102', by_name['NGC5866']))
names = {
    'NGC5139': 'NGC 5139', 'NGC0104': 'NGC 104', 'NGC3372': 'NGC 3372', 'NGC7000': 'NGC 7000', 'NGC0869': 'NGC 869', 'NGC0884': 'NGC 884',
    'NGC7293': 'NGC 7293', 'NGC0253': 'NGC 253', 'NGC5128': 'NGC 5128', 'NGC2237': 'NGC 2237', 'B033': 'B 33', 'NGC6960': 'NGC 6960',
    'NGC6992': 'NGC 6992', 'NGC1499': 'NGC 1499', 'NGC2070': 'NGC 2070', 'ESO056-115': 'LMC', 'NGC0292': 'SMC', 'IC1396': 'IC 1396',
}
for k in EXTRA:
    e = entry(k, by_name[k])
    e[0] = names[k]
    e[4] = JA[k]
    if k == 'NGC0292':
        e[5] = 'Small Magellanic Cloud'
    out.append(e)
out.sort(key=lambda e: e[3])
assert len({e[0] for e in out}) == len(out)
json.dump(out, open('src/data/dsoLabels.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(out))
