"""
電波・X 線・ガンマ線の全天図を作る（ADR 0090）。

  python -I scripts/buildAllSkyMaps.py <作業フォルダ>

入力：NASA の SkyView（https://skyview.gsfc.nasa.gov/）の全天の画像（FITS）。銀河座標・正距円筒（CAR）・1024 × 512（0.35°/画素）、
平均の再標本化（Sampler=Clip）。作業フォルダになければ取りに行く：
  - radio：Haslam et al. 1982（408 MHz、輝度温度 K、ビーム 51′）SkyView の「408MHz」
  - xray：ROSAT 全天サーベイ（RASS、0.1〜2.4 keV、露出で割った強度）SkyView の「RASS-Int Broad」
  - gamma：Fermi LAT（300 MeV〜1 GeV）SkyView の「Fermi 3」
出力：public/data/allsky-<名前>.png（8 ビットの濃淡、上が銀緯 +90°、左が銀経 +180°（FITS の向き、銀経は右へ減る））・
public/data/allsky.json（名前ごとに log10 の値の範囲 lo・hi、単位、出典）。
画素の値 v（0〜255）→ log10(値) = lo + (hi − lo) v / 255。
X 線：走査で露出の欠けた所（0 以下）は周り 5 × 5 の中央値で埋める。ガンマ線：0 以下は範囲の下限に。
"""
import json
import os
import sys
import urllib.request

import numpy as np
from PIL import Image
from scipy.ndimage import median_filter

MAPS = {
    'radio': {'survey': '408MHz', 'unit': 'K', 'credit': 'Haslam et al. 1982 (408 MHz), via NASA SkyView', 'lo_pct': 0.5},
    'xray': {'survey': 'RASS-Int Broad', 'unit': 'counts/s/arcmin^2 (relative)', 'credit': 'ROSAT All-Sky Survey (MPE), via NASA SkyView', 'lo_pct': 45},
    'gamma': {'survey': 'Fermi 3', 'unit': 'counts (relative)', 'credit': 'NASA/DOE/Fermi LAT Collaboration, via NASA SkyView', 'lo_pct': 35},
}
URL = 'https://skyview.gsfc.nasa.gov/current/cgi/runquery.pl?Survey={s}&Projection=Car&Coordinates=Galactic&Position=0,0&Size=360,180&Pixels=1024,512&Sampler=Clip&Return=FITS'


def read_fits(fn):
    raw = open(fn, 'rb').read()
    hdr = {}
    i = 0
    while True:
        card = raw[i:i + 80].decode('ascii')
        i += 80
        k = card[:8].strip()
        if k == 'END':
            break
        if card[8:10] == '= ':
            hdr[k] = card[10:].split('/')[0].strip().strip("'").strip()
    start = ((i + 2879) // 2880) * 2880
    w = int(hdr['NAXIS1'])
    h = int(hdr['NAXIS2'])
    a = np.frombuffer(raw[start:start + w * h * 4], dtype='>f4').reshape(h, w).astype(np.float64)
    return hdr, a


def main():
    work = sys.argv[1]
    os.makedirs(work, exist_ok=True)
    out_dir = os.path.join(os.path.dirname(__file__), '..', 'public', 'data')
    meta = {}
    for name, m in MAPS.items():
        fn = os.path.join(work, f'skyview-{name}.fits')
        if not os.path.exists(fn):
            url = URL.format(s=urllib.request.quote(m['survey']))
            print('fetch', url)
            urllib.request.urlretrieve(url, fn)
        hdr, a = read_fits(fn)
        assert hdr['CTYPE1'] == 'GLON-CAR' and hdr['CTYPE2'] == 'GLAT-CAR', hdr
        assert float(hdr['CRVAL1']) == 0 and float(hdr['CRPIX1']) == 512.5 and float(hdr['CDELT1']) < 0, hdr
        a = np.nan_to_num(a, nan=0.0)
        if name == 'xray':
            med = median_filter(np.where(a > 0, a, np.nan_to_num(np.median(a[a > 0]))), size=5)
            a = np.where(a > 0, a, med)
        pos = a[a > 0]
        lo = float(np.log10(np.percentile(pos, m['lo_pct'])))
        hi = float(np.log10(np.percentile(pos, 99.98)))
        L = np.log10(np.clip(a, 10 ** lo, None))
        v = np.clip((L - lo) / (hi - lo), 0, 1)
        # FITS の 1 行目は銀緯 −90°。画像は上を +90° に
        img = Image.fromarray(np.round(v[::-1] * 255).astype(np.uint8), mode='L')
        img.save(os.path.join(out_dir, f'allsky-{name}.png'), optimize=True)
        meta[name] = {'lo': round(lo, 4), 'hi': round(hi, 4), 'unit': m['unit'], 'credit': m['credit'], 'survey': m['survey']}
        print(name, meta[name])
    meta['_frame'] = 'galactic CAR 1024x512: x = 511.5 - l/0.3515625 (mod 1024), y = 255.5 - b/0.3515625 (row 0 = b +90)'
    with open(os.path.join(out_dir, 'allsky.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)


if __name__ == '__main__':
    main()
