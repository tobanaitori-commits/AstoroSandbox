"""
深宇宙天体の画像のアトラスを作る（ADR 0028 追記 2）。

  python -I scripts/buildDsoAtlas.py reproject <画像のフォルダ> <作業フォルダ> [hygdata_v41.csv]   # 1. 投影し直したタイル（星あり）と確認用の重ね描き
  （PixInsight の StarNet2 で <作業フォルダ>/tile_*.tif の星を除き、tile_*_starless.tif に保存する）
  python -I scripts/buildDsoAtlas.py pack <作業フォルダ>                         # 2. 背景を引いてアトラスと目録へ

入力：ESO・ESA/Hubble・NOIRLab の公開画像（CC BY 4.0）の publicationjpg（なければ large）。画像に埋め込まれた AVM（Astronomy Visualization Metadata 1.2）の
Spatial.*（参照値・参照画素・縮尺・回転・参照の寸法、投影は TAN）で天球に合わせる。FITS の規約（画素は 1 始まり・左下が原点、
CDELT と CROTA2）。
出力：public/data/dso-atlas.jpg（4096×2048、512 px のタイル 8×4）・public/data/dso-atlas.json（目録）。
タイルは src/physics/starCatalog.ts の dsoTileBasis / dsoTileUv と同じ規約（天体の中心を接点にした TAN、北が上・東が左）。
値は線形の光 L を (L / max)^(1/2.2) で 8 ビットにしたもの。目録の gain は表示の単位への係数（max を含む）。
"""
import json
import math
import os
import re
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import map_coordinates

Image.MAX_IMAGE_PIXELS = None
# 投影し直しと星の除去は 1024 px、アトラスへは 512 px に縮めて 8×4（4096×2048、GPU のメモリを抑える）
TILE = 1024
OUT_TILE = 512
GRID_X = 8
GRID_Y = 4

# ESO の画像 id、表示名、元の画像の出典の表記（画像に埋め込まれた photoshop:Credit のとおり）。
# Centaurus A は可視光にサブミリ波（APEX）と X 線（Chandra）を重ねた合成の画像
SOURCES = [
    ('eso1723a', 'Orion Nebula (M42)', 'ESO/G. Beccari'),
    ('eso1403a', 'Lagoon Nebula (M8)', 'ESO/VPHAS+ team'),
    ('eso0926a', 'Eagle Nebula (M16)', 'ESO'),
    ('eso0930a', 'Trifid Nebula (M20)', 'ESO'),
    ('eso0925a', 'Omega Nebula (M17)', 'ESO'),
    ('eso1250a', 'Carina Nebula', 'ESO. Acknowledgement: VPHAS+ Consortium/Cambridge Astronomical Survey Unit'),
    ('eso1424a', 'Triangulum Galaxy (M33)', 'ESO'),
    ('eso0907a', 'Helix Nebula (NGC 7293)', 'ESO'),
    ('eso1152a', 'Sculptor Galaxy (NGC 253)', 'ESO/INAF-VST. Acknowledgement: A. Grado/L. Limatola/INAF-Capodimonte Observatory'),
    ('eso0903a', 'Centaurus A (NGC 5128)', 'ESO/WFI (Optical); MPIfR/ESO/APEX/A.Weiss et al. (Submillimetre); NASA/CXC/CfA/R.Kraft et al. (X-ray)'),
    ('eso0825a', 'Southern Pinwheel (M83)', 'ESO'),
    ('eso1340a', 'Prawn Nebula (IC 4628)', 'ESO. Acknowledgement: Martin Pugh'),
    ('eso1105a', 'Messier 78', 'ESO/Igor Chekalin'),
    ('eso1135a', 'Running Chicken Nebula (IC 2944)', 'ESO'),
    # ESA/Hubble（CC BY 4.0、https://esahubble.org/）
    ('heic0506a', 'Whirlpool Galaxy (M51)', 'NASA, ESA, S. Beckwith (STScI), and The Hubble Heritage Team (STScI/AURA)'),
    ('opo0328a', 'Sombrero Galaxy (M104)', 'NASA/ESA and The Hubble Heritage Team (STScI/AURA)'),
    ('heic0515a', 'Crab Nebula (M1)', 'NASA, ESA and Allison Loll/Jeff Hester (Arizona State University). Acknowledgement: Davide De Martin (ESA/Hubble)'),
    ('heic1310a', 'Ring Nebula (M57)', 'NASA, ESA, and C. Robert O’Dell (Vanderbilt University)'),
    # NOIRLab（CC BY 4.0、https://noirlab.edu/public/、画像の xmpRights:UsageTerms も CC BY 4.0）。北天の広い天体
    ('noao-m31fsqblock', 'Andromeda Galaxy (M31)', 'KPNO/NOIRLab/NSF/AURA/Adam Block'),
    ('noao-m45denton', 'Pleiades (M45)', 'KPNO/NOIRLab/NSF/AURA/Tad Denton/Adam Block'),
    ('noao-02190', 'Rosette Nebula (NGC 2237)', 'NOIRLab/NSF/AURA'),
    ('noao0126a', 'Horsehead Nebula (IC 434)', 'T.A.Rector (NOIRLab/NSF/AURA) and Hubble Heritage Team (STScI/AURA/NASA)'),
    ('noao-n7000mosblock', 'North America and Pelican Nebulae (NGC 7000, IC 5070)', 'KPNO/NOIRLab/NSF/AURA/Adam Block'),
    ('noao-n1499block', 'California Nebula (NGC 1499)', 'KPNO/NOIRLab/NSF/AURA/Adam Block'),
    ('noao-m81wideblock', 'Bode’s Galaxy and Cigar Galaxy (M81, M82)', 'KPNO/NOIRLab/NSF/AURA/Adam Block'),
    ('noao1209a', 'Cygnus Loop (Veil Nebula)', 'T.A. Rector (University of Alaska Anchorage) and WIYN/NOIRLab/NSF/AURA'),
    ('noao-ic2118calvert', 'Witch Head Nebula (IC 2118)', 'KPNO/NOIRLab/NSF/AURA/Fred Calvert/Adam Block'),
    ('noao-vdb142block', 'Elephant’s Trunk and IC 1396', 'KPNO/NOIRLab/NSF/AURA/Adam Block'),
    ('noao-04494', 'Crescent Nebula (NGC 6888)', 'T.A. Rector (NRAO/AUI/NSF and NOIRLab/NSF/AURA)'),
    ('noao-04493', 'Cone Nebula and Christmas Tree Cluster (NGC 2264)', 'T.A. Rector (NRAO/AUI/NSF and NOIRLab/NSF/AURA) and B.A. Wolpa (NOIRLab/NSF/AURA)'),
    ('noao0702a', 'Bubble Nebula (NGC 7635)', 'T.A. Rector/University of Alaska Anchorage, H. Schweiker/WIYN and NOIRLab/NSF/AURA'),
    ('noao-02881', 'Pinwheel Galaxy (M101)', 'George Jacoby, Bruce Bohannan, Mark Hanna/NOIRLab/NSF/AURA/'),
]
# 元の画像の長い辺の上限（タイルは 1024 px なので十分。NOIRLab の 8000 px 級の画像のメモリを抑える）
MAX_SRC = 4096


def avm(path):
    b = open(path, 'rb').read()

    def seq(tag):
        m = re.search(rb'avm:' + tag + rb'>\s*<rdf:Seq>(.*?)</rdf:Seq>', b, re.S)
        if m:
            return [float(x) for x in re.findall(rb'<rdf:li>(.*?)</rdf:li>', m.group(1))]
        m = re.search(rb'avm:' + tag + rb'="([^"]*)"', b) or re.search(rb'avm:' + tag + rb'>([^<]*)<', b)
        return [float(m.group(1))] if m else None

    proj = re.search(rb'avm:Spatial\.CoordsystemProjection(?:="|>)([A-Z]+)', b)
    if not proj or proj.group(1) != b'TAN':
        raise ValueError(f'{path}: projection is not TAN')
    return {
        'ref': seq(rb'Spatial\.ReferenceValue'),
        'pix': seq(rb'Spatial\.ReferencePixel'),
        'scale': seq(rb'Spatial\.Scale'),
        'rot': seq(rb'Spatial\.Rotation')[0],
        'dim': seq(rb'Spatial\.ReferenceDimension'),
    }


def basis(ra_deg, dec_deg):
    ra, dec = math.radians(ra_deg), math.radians(dec_deg)
    c = np.array([math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec)])
    e = np.array([-math.sin(ra), math.cos(ra), 0.0])
    n = np.array([-math.sin(dec) * math.cos(ra), -math.sin(dec) * math.sin(ra), math.cos(dec)])
    return c, e, n


class Wcs:
    """AVM（FITS の CDELT・CROTA2・TAN）。画素 (px, py) は 1 始まり・左下が原点。実際の画像の寸法に合わせて縮める"""

    def __init__(self, a, w, h):
        k = w / a['dim'][0]
        self.crpix = np.array(a['pix']) * k
        cd1, cd2 = a['scale'][0] / k, a['scale'][1] / k
        r = math.radians(a['rot'])
        self.m = np.array([[cd1 * math.cos(r), -cd2 * math.sin(r)], [cd1 * math.sin(r), cd2 * math.cos(r)]])
        self.minv = np.linalg.inv(self.m)
        self.c, self.e, self.n = basis(a['ref'][0], a['ref'][1])
        self.w, self.h = w, h

    def pix_to_dir(self, px, py):
        xi, eta = self.m @ np.array([px - self.crpix[0], py - self.crpix[1]])
        d = self.c + math.tan(math.radians(xi)) * self.e + math.tan(math.radians(eta)) * self.n
        return d / np.linalg.norm(d)

    def dirs_to_pix(self, d):
        z = d @ self.c
        xi = np.degrees(np.arctan((d @ self.e) / z))
        eta = np.degrees(np.arctan((d @ self.n) / z))
        p = self.minv @ np.vstack([xi, eta])
        return p[0] + self.crpix[0], p[1] + self.crpix[1], z


def vec_to_radec(d):
    return math.degrees(math.atan2(d[1], d[0])) % 360, math.degrees(math.asin(max(-1, min(1, d[2]))))


def reproject(src_dir, work, hyg_csv=None):
    os.makedirs(work, exist_ok=True)
    stars = load_hyg_stars(hyg_csv)
    meta = []
    for k, (eso, name, credit) in enumerate(SOURCES):
        path = os.path.join(src_dir, eso + '.jpg')
        src = Image.open(path).convert('RGB')
        if max(src.size) > MAX_SRC:
            f = MAX_SRC / max(src.size)
            src = src.resize((round(src.size[0] * f), round(src.size[1] * f)), Image.LANCZOS)
        im = np.asarray(src).astype(np.float32)
        h, w = im.shape[:2]
        wcs = Wcs(avm(path), w, h)
        # タイルの中心 = 画像の中心、幅 = 画像の長い辺の角度
        cdir = wcs.pix_to_dir((w + 1) / 2, (h + 1) / 2)
        ra0, dec0 = vec_to_radec(cdir)
        c, e, n = basis(ra0, dec0)
        # 幅：画像の縁（4 辺の点）が入る最小の正方形（北が上のタイルの座標で）
        edge_pts = [(x, y) for x in np.linspace(1, w, 9) for y in (1, h)] + [(x, y) for y in np.linspace(1, h, 9) for x in (1, w)]
        t = max(max(abs(q @ e), abs(q @ n)) / (q @ c) for q in (wcs.pix_to_dir(x, y) for x, y in edge_pts)) * 1.01
        half = math.atan(t)
        j, i = np.mgrid[0:TILE, 0:TILE]
        u = (i + 0.5) / TILE
        v = 1 - (j + 0.5) / TILE
        xi = (0.5 - u) * 2 * t
        eta = (v - 0.5) * 2 * t
        d = c[None, None, :] + xi[..., None] * e + eta[..., None] * n
        d = (d / np.linalg.norm(d, axis=-1, keepdims=True)).reshape(-1, 3)
        px, py, _ = wcs.dirs_to_pix(d)
        col = px - 1
        row = h - py
        out = np.zeros((TILE * TILE, 3), np.float32)
        for ch in range(3):
            out[:, ch] = map_coordinates(im[..., ch], [row, col], order=1, mode='constant', cval=0)
        # 元の画像の縁から内側へ 12% でぼかして 0 へ（四角い縁を見せない）
        edge = np.minimum.reduce([col, w - 1 - col, row, h - 1 - row]) / (0.12 * min(w, h))
        alpha = np.clip(edge, 0, 1)
        alpha = alpha * alpha * (3 - 2 * alpha)
        out = out.reshape(TILE, TILE, 3)
        alpha = alpha.reshape(TILE, TILE)
        Image.fromarray(out.clip(0, 255).astype(np.uint8)).save(os.path.join(work, f'tile_{k:02d}.tif'))
        np.save(os.path.join(work, f'alpha_{k:02d}.npy'), alpha.astype(np.float32))
        # 確認用：星表の星（V < 9）を丸で重ねる
        chk = Image.fromarray(out.clip(0, 255).astype(np.uint8))
        dr = ImageDraw.Draw(chk)
        for sd, mag in stars:
            z = sd @ c
            if z <= 0:
                continue
            uu = 0.5 - (sd @ e) / z / (2 * t)
            vv = 0.5 + (sd @ n) / z / (2 * t)
            if 0 <= uu <= 1 and 0 <= vv <= 1:
                x, y = uu * TILE, (1 - vv) * TILE
                r = 9 - mag
                dr.ellipse([x - r - 4, y - r - 4, x + r + 4, y + r + 4], outline=(0, 255, 0))
        chk.resize((512, 512)).save(os.path.join(work, f'check_{k:02d}.jpg'))
        meta.append({'eso': eso, 'name': name, 'credit': credit, 'ra': ra0, 'dec': dec0, 'tanHalf': t, 'tile': k})
        print(f'{k:2d} {eso} {name}: ra {ra0:.4f} dec {dec0:.4f} width {math.degrees(2 * half):.3f} deg')
    json.dump(meta, open(os.path.join(work, 'meta.json'), 'w'), indent=1)


def load_hyg_stars(path):
    out = []
    if not path:
        return out
    import csv
    for r in csv.DictReader(open(path, encoding='utf-8')):
        try:
            mag = float(r['mag'])
        except ValueError:
            continue
        if mag >= 9 or r['proper'] == 'Sol':
            continue
        ra, dec = math.radians(float(r['ra']) * 15), math.radians(float(r['dec']))
        out.append((np.array([math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec)]), mag))
    return out


def pack(work, dso_json, out_dir):
    meta = json.load(open(os.path.join(work, 'meta.json')))
    dsos = json.load(open(dso_json, encoding='utf-8'))
    atlas = np.zeros((OUT_TILE * GRID_Y, OUT_TILE * GRID_X, 3), np.float32)
    entries = []
    for m in meta:
        k = m['tile']
        im = np.asarray(Image.open(os.path.join(work, f'tile_{k:02d}_starless.tif')).convert('RGB')).astype(np.float32) / 255
        alpha = np.load(os.path.join(work, f'alpha_{k:02d}.npy'))
        lin = np.power(im, 2.2)
        # 背景：縁のぼかしの帯（alpha 0.05〜0.6）の明るさの下から 25%（天の川の濃い所の画像では空そのものが明るく、
        # 引かないと四角い枠が見えた）
        band = (alpha > 0.05) & (alpha < 0.6)
        floor = np.percentile(lin[band], 25, axis=0)
        lin = np.clip(lin - floor, 0, None) * alpha[..., None]
        mx = float(lin.max())
        small = np.stack([np.asarray(Image.fromarray(lin[..., ch] / mx, mode='F').resize((OUT_TILE, OUT_TILE), Image.LANCZOS)) for ch in range(3)], -1)
        enc = np.power(np.clip(small, 0, 1), 1 / 2.2)
        gy, gx = divmod(k, GRID_X)
        atlas[gy * OUT_TILE:(gy + 1) * OUT_TILE, gx * OUT_TILE:(gx + 1) * OUT_TILE] = enc
        # 画像に写っている星表の深宇宙天体（中心がタイルの内側で 2′ 以上）は四角形を重ねない
        c, e, n = basis(m['ra'], m['dec'])
        hide = []
        best = None
        for o in dsos:
            ra, dec = math.radians(o['ra']), math.radians(o['dec'])
            d = np.array([math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec)])
            z = d @ c
            if z <= 0 or o['maj'] < 2:
                continue
            uu = 0.5 - (d @ e) / z / (2 * m['tanHalf'])
            vv = 0.5 + (d @ n) / z / (2 * m['tanHalf'])
            if 0.08 < uu < 0.92 and 0.08 < vv < 0.92:
                hide.append(o['name'])
                # 明るさの合わせ先：画像の中でいちばん大きい天体。その円（半径 √(長径·短径)/2）の中の L / max の平均
                r = math.radians(math.sqrt(o['maj'] * max(o['min'], 1e-3)) / 2 / 60)
                if best is None or o['maj'] > best['maj']:
                    jj, ii = np.mgrid[0:TILE, 0:TILE]
                    px = uu * TILE
                    py = (1 - vv) * TILE
                    rp = math.tan(r) / (2 * m['tanHalf']) * TILE
                    mask = (ii + 0.5 - px) ** 2 + (jj + 0.5 - py) ** 2 <= rp * rp
                    mean = float((lin.mean(axis=2)[mask] / mx).mean()) if mask.any() else 0.0
                    best = {'name': o['name'], 'mag': o['mag'], 'maj': o['maj'], 'min': o['min'], 'meanInObject': round(mean, 5)}
        entries.append({**m, 'max': mx, 'hide': sorted(set(hide)), 'object': best})
        print(m['eso'], m['name'], 'max', round(mx, 4), 'hide', hide)
    enc8 = (atlas * 255 + 0.5).clip(0, 255).astype(np.uint8)
    Image.fromarray(enc8).save(os.path.join(out_dir, 'dso-atlas.jpg'), quality=88, optimize=True, progressive=True)
    json.dump({'tile': OUT_TILE, 'gridX': GRID_X, 'gridY': GRID_Y, 'patches': entries}, open(os.path.join(out_dir, 'dso-atlas.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False)


if __name__ == '__main__':
    if sys.argv[1] == 'reproject':
        reproject(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else None)
    elif sys.argv[1] == 'pack':
        pack(sys.argv[2], 'public/data/dso-hyg.json', 'public/data')
