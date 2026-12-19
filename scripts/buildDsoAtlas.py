"""
深宇宙天体の画像のアトラスを作る（ADR 0028 追記 2〜4）。

  python -I scripts/buildDsoAtlas.py reproject <画像のフォルダ> <作業フォルダ> [hygdata_v41.csv]   # 1. 投影し直したタイル（星あり）と確認用の重ね描き
  （PixInsight の StarNet2 で <作業フォルダ>/tile_*.tif の星を除き、tile_*_starless.tif に保存する。stars='keep' の球状星団は除かない）
  python -I scripts/buildDsoAtlas.py pack <作業フォルダ> [hygdata_v41.csv]       # 2. 背景を引いてアトラスと目録へ
  python -I scripts/buildDsoAtlas.py append-reproject <画像のフォルダ> <作業フォルダ> <id>  # 既存のアトラスに 1 件足す（SOURCES の末尾）：タイル
  （StarNet2 で tile_NN_starless.tif を作る）
  python -I scripts/buildDsoAtlas.py append-pack <作業フォルダ> <id>          # アトラスの下に足す（ほかの区画は画素を保つ、ADR 0071）

入力：ESO・ESA/Hubble・NOIRLab の公開画像（CC BY 4.0）の publicationjpg（なければ large）。画像に埋め込まれた AVM（Astronomy Visualization Metadata 1.2）の
Spatial.*（参照値・参照画素・縮尺・回転・参照の寸法、投影は TAN）で天球に合わせる。FITS の規約（画素は 1 始まり・左下が原点、
CDELT と CROTA2）。Legacy Surveys の切り出し（ls-*.jpg、CC BY 4.0）は AVM がないので、取得したときの中心・画素の角度
（CUTOUTS、北が上・東が左の TAN）から同じ形を作る。
出力：public/data/dso-atlas.jpg（幅 4096、区画は天体の幅に合わせて 128・256・512 px を棚詰め）・public/data/dso-atlas.json（目録、区画の uv の範囲 rect）。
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
# 投影し直しと星の除去は 1024 px。アトラスへは天体の幅に合わせて縮める（およそ 8″/画素、128〜512 px、GPU のメモリを抑える）
TILE = 1024
ATLAS_W = 4096
ARCSEC_PER_PX = 8.0
PX_RANGE = (128, 512)
LS_CREDIT = 'Legacy Surveys / D. Lang (Perimeter Institute)'
# DECaPS2 の層：Legacy Surveys の使用許諾のページは DECaPS を同じ CC BY 4.0 に含めるが、専用の表記はないので層の名前を添える
DECAPS_CREDIT = 'DECaPS2 / Legacy Surveys / D. Lang (Perimeter Institute)'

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
    # メシエ天体の残り（ADR 0028 追記 4）。出典が None なら画像に埋め込まれた photoshop:Credit。
    # 4 つ目が 'keep' の球状星団は星を除かない（星そのものが天体。星表の明るい星の所だけ周りで埋める）
    ('noao-m3-burrell-schmid', 'M3 (NGC 5272)', None, 'keep'),
    ('noao-m4', 'M4 (NGC 6121)', None, 'keep'),
    ('noao-m5', 'M5 (NGC 5904)', None, 'keep'),
    ('noao-m10', 'M10 (NGC 6254)', None, 'keep'),
    ('noao-m12', 'M12 (NGC 6218)', None, 'keep'),
    ('noao0103a', 'Hercules Globular Cluster (M13)', None, 'keep'),
    ('noao-m14', 'M14 (NGC 6402)', None, 'keep'),
    ('noao-02215', 'M15 (NGC 7078)', None, 'keep'),
    ('noao-m19', 'M19 (NGC 6273)', None, 'keep'),
    ('noao-m22', 'M22 (NGC 6656)', None, 'keep'),
    ('noao-m27-kpno-mayall-4-m', 'Dumbbell Nebula (M27)', None),
    ('noao-m30', 'M30 (NGC 7099)', None, 'keep'),
    ('noao-02275', 'M49 (NGC 4472)', None),
    ('noao-m53', 'M53 (NGC 5024)', None, 'keep'),
    ('noao-m54', 'M54 (NGC 6715)', None, 'keep'),
    ('noao-m55', 'M55 (NGC 6809)', None, 'keep'),
    ('noao-m58', 'M58 (NGC 4579)', None),
    ('noao-m60', 'M60 (NGC 4649)', None),
    ('noao-m61block', 'M61 (NGC 4303)', None),
    ('noao-m63', 'Sunflower Galaxy (M63)', None),
    ('noao-m64chadwell', 'Black Eye Galaxy (M64)', None),
    ('noao-m66hapeman', 'M66 (NGC 3627)', None),
    ('noao-m70', 'M70 (NGC 6681)', None, 'keep'),
    ('noao-m74', 'M74 (NGC 628)', None),
    ('noao-m75', 'M75 (NGC 6864)', None, 'keep'),
    ('noao-m76block', 'Little Dumbbell Nebula (M76)', None),
    ('noao-m77pelletier', 'M77 (NGC 1068)', None),
    ('noao-m80', 'M80 (NGC 6093)', None, 'keep'),
    ('noao-02346', 'Markarian’s Chain (M84, M86)', None),
    ('noao-m87block', 'M87 (NGC 4486)', None),
    ('noao-m88quinn', 'M88 (NGC 4501)', None),
    ('noao-m90', 'M90 (NGC 4569)', None),
    ('noao-m91', 'M91 (NGC 4548)', None),
    ('noao-m92', 'M92 (NGC 6341)', None, 'keep'),
    ('noao-m94', 'M94 (NGC 4736)', None),
    ('noao-m95mcguiggan', 'M95 (NGC 3351)', None),
    ('noirlab2620a', 'M96 (NGC 3368)', None),
    ('noao0310a', 'Owl Nebula (M97)', None),
    ('noao-m98', 'M98 (NGC 4192)', None),
    ('noao-m99block', 'M99 (NGC 4254)', None),
    ('noao-m100', 'M100 (NGC 4321)', None),
    ('noirlab2112b', 'M106 (NGC 4258)', None),
    ('noao-m108', 'M108 (NGC 3556)', None),
    ('noao-m109hatfield', 'M109 (NGC 3992)', None),
    # ESA/Hubble：地上の画像がない銀河面の近くの球状星団（中心の 3′ だけ）
    ('heic1205a', 'M9 (NGC 6333, core)', None, 'keep'),
    ('potw1910a', 'M28 (NGC 6626, core)', None, 'keep'),
    ('potw1234a', 'M56 (NGC 6779, core)', None, 'keep'),
    ('potw1240a', 'M69 (NGC 6637, core)', None, 'keep'),
    ('potw1018a', 'M71 (NGC 6838, core)', None, 'keep'),
    # Legacy Surveys DR10 の切り出し（天体の幅の 3 倍、512 px）
    ('ls-m2', 'M2 (NGC 7089)', None, 'keep'),
    ('ls-m59', 'M59 (NGC 4621)', None),
    ('ls-m62', 'M62 (NGC 6266)', None, 'keep'),
    ('ls-m65', 'M65 (NGC 3623)', None),
    ('ls-m68', 'M68 (NGC 4590)', None, 'keep'),
    ('ls-m72', 'M72 (NGC 6981)', None, 'keep'),
    ('ls-m79', 'M79 (NGC 1904)', None, 'keep'),
    ('ls-m85', 'M85 (NGC 4382)', None),
    ('ls-m89', 'M89 (NGC 4552)', None),
    ('ls-m102', 'Spindle Galaxy (M102, NGC 5866)', None),
    ('ls-m105', 'M105 (NGC 3379)', None),
    ('ls-m107', 'M107 (NGC 6171)', None, 'keep'),
    # 以下は append-reproject・append-pack で既存のアトラスに 1 件ずつ足したもの（ADR 0071）
    ('eso1248e', 'Rho Ophiuchi cloud complex', 'ESO/Digitized Sky Survey 2. Acknowledgement: Davide De Martin'),
]


def source(e):
    """SOURCES の 1 行 → (id, 表示名, 出典 or None, 'remove' | 'keep')"""
    return (e[0], e[1], e[2], e[3] if len(e) > 3 else 'remove')


def xmp_credit(path):
    import html
    b = open(path, 'rb').read(600000).decode('utf-8', 'replace')
    m = re.search(r'photoshop:Credit="([^"]*)"', b) or re.search(r'<photoshop:Credit>(.*?)</photoshop:Credit>', b, re.S)
    return re.sub(r'\s+', ' ', html.unescape(m.group(1))).strip() if m else None
# Legacy Surveys の切り出しの条件（https://www.legacysurvey.org/viewer/jpeg-cutout?ra=&dec=&layer=&pixscale=&size=512）。
# 層は可視の g・r・z だけの色（ls-dr10 の既定は i も混ぜて紫・緑になった）。M102 は北の観測の色が青緑なので dr8、
# M107 はどの層も色が崩れるので明るさだけにする（gray）。M62（銀河面、DECaPS2）は色の雑音が強いので明るさだけにして少しぼかし（blur、画素）、
# 背景は雑音ごと引く（floor：縁の帯の明るさの百分位、既定 25）
CUTOUTS = {
    'ls-m2': {'ra': 323.3715, 'dec': -0.82306, 'ps': 4.57, 'layer': 'ls-dr10-grz'},
    'ls-m59': {'ra': 190.5105, 'dec': 11.6467, 'ps': 1.898, 'layer': 'ls-dr10-grz'},
    'ls-m62': {'ra': 255.3015, 'dec': -30.1122, 'ps': 4.922, 'layer': 'decaps2', 'gray': True, 'blur': 1.2, 'floor': 90},
    'ls-m65': {'ra': 169.7325, 'dec': 13.0936, 'ps': 3.445, 'layer': 'ls-dr10-grz'},
    'ls-m68': {'ra': 189.867, 'dec': -26.7428, 'ps': 4.219, 'layer': 'ls-dr10-grz'},
    'ls-m72': {'ra': 313.3665, 'dec': -12.5369, 'ps': 2.074, 'layer': 'ls-dr10-grz'},
    'ls-m79': {'ra': 81.0441, 'dec': -24.5242, 'ps': 3.059, 'layer': 'ls-dr10-grz'},
    'ls-m85': {'ra': 186.351, 'dec': 18.1908, 'ps': 2.496, 'layer': 'ls-dr10-grz'},
    'ls-m89': {'ra': 188.916, 'dec': 12.5564, 'ps': 1.793, 'layer': 'ls-dr10-grz'},
    'ls-m102': {'ra': 226.6229, 'dec': 55.7633, 'ps': 1.652, 'layer': 'ls-dr8'},
    'ls-m105': {'ra': 161.9565, 'dec': 12.5814, 'ps': 1.898, 'layer': 'ls-dr10-grz'},
    'ls-m107': {'ra': 248.133, 'dec': -13.0528, 'ps': 3.516, 'layer': 'ls-dr10-grz', 'gray': True},
}
# 背景として引く縁の帯の明るさの百分位（既定 25）。ρ Oph の画像は縁まで暗黒星雲・反射星雲の淡い光があり、25 では丸い円盤が見えた（ADR 0071）
FLOOR_PCT = {'eso1248e': 70}
# 明るさを星表に合わせない区画（ADR 0072）。円錐星雲は HYG の「Cone nebula」の 4.1 等が実はクリスマスツリー星団（NGC 2264、
# 星を除いた写真には写っていない）の明るさで、合わせると約 3.8 倍明るくなり、空に橙色の四角が浮いた
NO_GAIN_MATCH = {'noao-04493'}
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
    meta = [reproject_one(k, e, src_dir, work, stars) for k, e in enumerate(SOURCES)]
    json.dump(meta, open(os.path.join(work, 'meta.json'), 'w'), indent=1)


def reproject_one(k, e, src_dir, work, stars):
    """SOURCES の 1 行 → タイル k（tile_k.tif・alpha_k.npy・check_k.jpg）と目録の 1 件"""
    cutouts = CUTOUTS
    eso, name, credit, stars_mode = source(e)
    path = os.path.join(src_dir, eso + '.jpg')
    src = Image.open(path).convert('RGB')
    if max(src.size) > MAX_SRC:
        f = MAX_SRC / max(src.size)
        src = src.resize((round(src.size[0] * f), round(src.size[1] * f)), Image.LANCZOS)
    im = np.asarray(src).astype(np.float32)
    h, w = im.shape[:2]
    if eso in cutouts:
        # 切り出し：中心が画像の中心、北が上・東が左の TAN（画素の角度は取得の値）
        c = cutouts[eso]
        a = {'ref': [c['ra'], c['dec']], 'pix': [(w + 1) / 2, (h + 1) / 2], 'scale': [-c['ps'] / 3600, c['ps'] / 3600], 'rot': 0.0, 'dim': [w, h]}
        credit = credit or (DECAPS_CREDIT if c['layer'].startswith('decaps') else LS_CREDIT)
        if c.get('gray'):
            lum = im @ np.array([0.2126, 0.7152, 0.0722], np.float32)
            im = np.repeat(lum[..., None], 3, axis=2)
        if c.get('blur'):
            from scipy.ndimage import gaussian_filter
            im = np.stack([gaussian_filter(im[..., ch], c['blur']) for ch in range(3)], -1)
    else:
        a = avm(path)
        credit = credit or xmp_credit(path)
    if not credit:
        raise ValueError(f'{eso}: no credit')
    wcs = Wcs(a, w, h)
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
    print(f'{k:2d} {eso} {name}: ra {ra0:.4f} dec {dec0:.4f} width {math.degrees(2 * half):.3f} deg')
    return {'eso': eso, 'name': name, 'credit': credit, 'stars': stars_mode, 'ra': ra0, 'dec': dec0, 'tanHalf': t, 'tile': k}


def load_hyg_stars(path, mag_limit=9):
    out = []
    if not path:
        return out
    import csv
    for r in csv.DictReader(open(path, encoding='utf-8')):
        try:
            mag = float(r['mag'])
        except ValueError:
            continue
        if mag >= mag_limit or r['proper'] == 'Sol':
            continue
        ra, dec = math.radians(float(r['ra']) * 15), math.radians(float(r['dec']))
        out.append((np.array([math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec)]), mag))
    return out


def tile_px(tan_half):
    """区画の画素数：天体の幅を約 ARCSEC_PER_PX ″/画素で表す 2 のべき（PX_RANGE の範囲）"""
    width = math.degrees(2 * math.atan(tan_half)) * 3600
    px = 2 ** math.ceil(math.log2(max(width / ARCSEC_PER_PX, 1)))
    return int(min(PX_RANGE[1], max(PX_RANGE[0], px)))


def shelf_pack(sizes, width):
    """正方形の区画を大きい順に棚へ詰める。戻り値は (各区画の左上 (x, y), 全体の高さ)"""
    order = sorted(range(len(sizes)), key=lambda i: -sizes[i])
    pos = [None] * len(sizes)
    x = y = row = 0
    for i in order:
        s = sizes[i]
        if x + s > width:
            x, y, row = 0, y + row, 0
        pos[i] = (x, y)
        x += s
        row = max(row, s)
    return pos, y + row


def mask_catalog_stars(lin, m, stars):
    """星を残した区画（球状星団）：星表の星の所を周りの輪の中央値で埋める（星表の星を二重に描かない）"""
    c, e, n = basis(m['ra'], m['dec'])
    t = m['tanHalf']
    arcsec_per_px = math.degrees(2 * math.atan(t)) * 3600 / TILE
    jj, ii = np.mgrid[0:TILE, 0:TILE]
    for sd, mag in stars:
        z = sd @ c
        if z <= 0:
            continue
        uu = 0.5 - (sd @ e) / z / (2 * t)
        vv = 0.5 + (sd @ n) / z / (2 * t)
        if not (0 <= uu <= 1 and 0 <= vv <= 1):
            continue
        px, py = uu * TILE, (1 - vv) * TILE
        r = max(3.0, (6 + 8 * (9.5 - mag)) / arcsec_per_px)
        d2 = (ii + 0.5 - px) ** 2 + (jj + 0.5 - py) ** 2
        inner = d2 <= r * r
        ring = (d2 > (1.3 * r) ** 2) & (d2 <= (1.8 * r) ** 2)
        if inner.any() and ring.any():
            lin[inner] = np.median(lin[ring], axis=0)
    return lin


def patch_rect(x0, y0, px, height):
    """アトラスの中の区画の uv の範囲（v は上が 1、テクスチャの 1 行目が上）"""
    return [round(v, 7) for v in (x0 / ATLAS_W, 1 - (y0 + px) / height, px / ATLAS_W, px / height)]


# 星表の等級が仮の値（HYG の散光星雲の 10 など）とみなす下限（src/physics/starCatalog.ts の PLACEHOLDER_MAG と同じ）
PLACEHOLDER_MAG = 9.95


def best_key(o):
    """明るさの合わせ先の選び方：等級が仮の値でない天体を先に、その中で長径の大きい順"""
    return (o['mag'] < PLACEHOLDER_MAG, o['maj'])


def pack_tile(m, px, work, dsos, stars):
    """タイル 1 枚 → アトラスに置く px × px の画像（(L / max)^(1/2.2)）と目録の 1 件（rect なし）"""
    k = m['tile']
    keep = m.get('stars') == 'keep'
    name = f'tile_{k:02d}.tif' if keep else f'tile_{k:02d}_starless.tif'
    im = np.asarray(Image.open(os.path.join(work, name)).convert('RGB')).astype(np.float32) / 255
    alpha = np.load(os.path.join(work, f'alpha_{k:02d}.npy'))
    lin = np.power(im, 2.2)
    if keep:
        if not stars:
            raise ValueError('pack: hygdata csv is needed for star clusters')
        lin = mask_catalog_stars(lin, m, stars)
    # 背景：縁のぼかしの帯（alpha 0.05〜0.6）の明るさの下から 25%（天の川の濃い所の画像では空そのものが明るく、
    # 引かないと四角い枠が見えた）
    band = (alpha > 0.05) & (alpha < 0.6)
    floor = np.percentile(lin[band], FLOOR_PCT.get(m['eso'], CUTOUTS.get(m['eso'], {}).get('floor', 25)), axis=0)
    lin = np.clip(lin - floor, 0, None) * alpha[..., None]
    mx = float(lin.max())
    small = np.stack([np.asarray(Image.fromarray(lin[..., ch] / mx, mode='F').resize((px, px), Image.LANCZOS)) for ch in range(3)], -1)
    img = np.power(np.clip(small, 0, 1), 1 / 2.2)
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
        # 星を除いた区画では星団も消えている（ρ Oph の NGC 6144）ので、星表の星団の印は残す
        if not keep and o.get('kind') in ('globular', 'open'):
            continue
        uu = 0.5 - (d @ e) / z / (2 * m['tanHalf'])
        vv = 0.5 + (d @ n) / z / (2 * m['tanHalf'])
        if 0.08 < uu < 0.92 and 0.08 < vv < 0.92:
            hide.append(o['name'])
            # 明るさの合わせ先：画像の中でいちばん大きい天体。その円（半径 √(長径·短径)/2）の中の L / max の平均
            r = math.radians(math.sqrt(o['maj'] * max(o['min'], 1e-3)) / 2 / 60)
            if best is None or best_key(o) > best_key(best):
                jj, ii = np.mgrid[0:TILE, 0:TILE]
                cx = uu * TILE
                cy = (1 - vv) * TILE
                rp = math.tan(r) / (2 * m['tanHalf']) * TILE
                mask = (ii + 0.5 - cx) ** 2 + (jj + 0.5 - cy) ** 2 <= rp * rp
                mean = float((lin.mean(axis=2)[mask] / mx).mean()) if mask.any() else 0.0
                best = {'name': o['name'], 'mag': o['mag'], 'maj': o['maj'], 'min': o['min'], 'meanInObject': round(mean, 5)}
    if m['eso'] in NO_GAIN_MATCH:
        best = None
    print(m['eso'], px, 'max', round(mx, 4), 'hide', hide)
    return img, {**m, 'px': px, 'max': mx, 'hide': sorted(set(hide)), 'object': best}


def pack(work, dso_json, out_dir, hyg_csv=None):
    meta = json.load(open(os.path.join(work, 'meta.json')))
    dsos = json.load(open(dso_json, encoding='utf-8'))
    stars = load_hyg_stars(hyg_csv, 10)
    sizes = [tile_px(m['tanHalf']) for m in meta]
    pos, height = shelf_pack(sizes, ATLAS_W)
    height = int(math.ceil(height / 128) * 128)
    atlas = np.zeros((height, ATLAS_W, 3), np.float32)
    entries = []
    for m, px, (x0, y0) in zip(meta, sizes, pos):
        img, entry = pack_tile(m, px, work, dsos, stars)
        atlas[y0:y0 + px, x0:x0 + px] = img
        entries.append({**entry, 'rect': patch_rect(x0, y0, px, height)})
    enc8 = (atlas * 255 + 0.5).clip(0, 255).astype(np.uint8)
    feather_footprints({'patches': entries}, enc8)
    Image.fromarray(enc8).save(os.path.join(out_dir, 'dso-atlas.jpg'), quality=88, optimize=True, progressive=True)
    cat = annotate({'width': ATLAS_W, 'height': height, 'patches': entries}, np.asarray(Image.open(os.path.join(out_dir, 'dso-atlas.jpg')).convert('RGB')))
    json.dump(cat, open(os.path.join(out_dir, 'dso-atlas.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    print('atlas', ATLAS_W, 'x', height, 'patches', len(entries))


# 白黒の写真に掛ける色（線形の RGB、輝度で割って使う）。ばら星雲は Hα の赤に少し O III の青緑が混じる色 [ILLUSTRATIVE]
TINT = {'noao-02190': [1.0, 0.36, 0.42]}
# 縁の明るさ（edge）を測る輪（区画の内接円の半径の比）と百分位
EDGE_RING = (0.5, 0.95)
EDGE_PCT = 80


def annotate(cat, atlas_rgb):
    """目録の各区画に edge（縁の輪の輝度 L / max の 80 百分位）と tint（白黒の写真の色）を入れる。
    シェーダー（skyCatalogGpu.ts の p1DsoPatch）は中心から縁へ edge × 2 まで滑らかに引く。
    縁まで星雲の淡い光や写真の空の明るさが残る画像は、明るさの係数と「星雲の発光」で持ち上がり、
    区画の四角や内接円の形が空に浮いて見えた（ユーザーの指摘 2026-12-13、ADR 0072）"""
    h, w = atlas_rgb.shape[:2]
    lin = np.power(atlas_rgb.astype(np.float32) / 255, 2.2) @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    for p in cat['patches']:
        u0, v0, du, dv = p['rect']
        x0, y0, s = round(u0 * w), round((1 - v0 - dv) * h), p['px']
        t = lin[y0:y0 + s, x0:x0 + s]
        jj, ii = np.mgrid[0:s, 0:s]
        r = 2 * np.hypot((ii + 0.5) / s - 0.5, (jj + 0.5) / s - 0.5)
        p['edge'] = round(float(np.percentile(t[(r > EDGE_RING[0]) & (r < EDGE_RING[1])], EDGE_PCT)), 5)
        if p['eso'] in TINT:
            p['tint'] = TINT[p['eso']]
        else:
            p.pop('tint', None)
    return cat


def _smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# feather_footprints の区画ごとの調整（ADR 0072 追記）：sub・mul は引く・掛ける幅（区画幅の比）、k は引く量（F の何倍）、
# flat は写真の空の明るさ（F × flat）を区画全体から引く、circle は区画の中心からの距離（区画幅の比）で (r0, r1) の間で 0 へ
FEATHER_OVERRIDE = {
    'noao-vdb142block': {'sub': 0.5, 'mul': 0.45, 'k': 2.5},  # 象の鼻：濃い星雲が写真の縁まで続き、左下の辺が残った
    'noao-m98': {'flat': 2.2},  # M98：写真の空（灰青色）が四角く残った
    'potw1018a': {'circle': (0.22, 0.34)},  # M71 の核：星が傾いた四角いっぱいに写っている
}


def feather_footprints(cat, atlas):
    """元の写真が区画より小さく、写真の縁（傾いた四角）が区画の内側にある区画で、その縁へ向かって光を 0 へ寄せる（ADR 0072）。
    シェーダーの縁の処理は区画の中心からの距離で効くので、内側にある写真の縁には効かず、まっすぐな辺が空に見えた
    （M31・すばる・カリフォルニア星雲・魔女の横顔・象の鼻・ハッブルの球状星団の核など）。
    写真の縁 = 光のある所（5 px の平均が 5/255 超の、いちばん大きい塊）の凸包。そこからの距離 d [px] で：
      ・縁の内側の帯（d < 0.1 px）の輝度の 80 百分位 F を、縁で 2F、d = 0.35 px で 0 になるように滑らかに引く（x² / (x + 0.5 f)）
      ・F が 0.003 を超える（縁にはっきりした段がある）区画は、さらに smoothstep(0, 0.3 px, d) を掛ける
        （0.15 px では、星の詰まったハッブルの球状星団の核や象の鼻の四角が残った）
    黒い空に写った銀河は凸包が銀河そのものになり、F が小さいのでほとんど変わらない。画素を書き換えるので 1 回だけ（feathered で印）。
    atlas は uint8 の RGB（書き換える）"""
    from scipy import ndimage
    from scipy.spatial import ConvexHull
    from matplotlib.path import Path
    h, w = atlas.shape[:2]
    lumw = np.array([0.2126, 0.7152, 0.0722], np.float32)
    changed = []
    for p in cat['patches']:
        if p.get('feathered'):
            continue
        u0, v0, du, dv = p['rect']
        x0, y0, s = round(u0 * w), round((1 - v0 - dv) * h), p['px']
        tile = atlas[y0:y0 + s, x0:x0 + s].astype(np.float32) / 255
        g = tile.max(2)
        lit = ndimage.uniform_filter(g, 5) > 5 / 255
        lab, n = ndimage.label(lit)
        if n == 0:
            continue
        sizes = ndimage.sum(lit, lab, range(1, n + 1))
        m = lab == (1 + int(np.argmax(sizes)))
        # 光のある所がばらばら（白黒のノイズの多い M62 など）なら、写真の縁は決められないので触らない
        if m.sum() < 0.5 * lit.sum():
            continue
        ys, xs = np.nonzero(m)
        pts = np.c_[xs + 0.5, ys + 0.5]
        poly = Path(pts[ConvexHull(pts).vertices])
        jj, ii = np.mgrid[0:s, 0:s]
        inside = poly.contains_points(np.c_[ii.ravel() + 0.5, jj.ravel() + 0.5]).reshape(s, s)
        # 写真が区画をほぼ埋めている（縁が区画の縁と同じ）ならシェーダーに任せる
        if 1 - inside.mean() < 0.02:
            continue
        dist = ndimage.distance_transform_edt(np.pad(inside, 1))[1:-1, 1:-1]
        lin = np.power(tile, 2.2)
        L = lin @ lumw
        band = inside & (dist < 0.1 * s)
        F = float(np.percentile(L[band], 80)) if band.any() else 0.0
        o = FEATHER_OVERRIDE.get(p['eso'], {})
        f = o.get('k', 2) * F * (1 - _smooth(0, o.get('sub', 0.35) * s, dist))
        if 'flat' in o:
            f = np.maximum(f, o['flat'] * F)
        x = np.maximum(L - f, 0)
        k = np.where(L > 1e-9, x * x / (x + 0.5 * f + 1e-12) / np.maximum(L, 1e-9), 0)
        if F > 0.003:
            k = k * _smooth(0, o.get('mul', 0.3) * s, dist)
        if 'circle' in o:
            k = k * (1 - _smooth(o['circle'][0], o['circle'][1], np.hypot(ii + 0.5 - s / 2, jj + 0.5 - s / 2) / s))
        k = np.where(inside, k, 0)
        out = np.power(np.clip(lin * k[..., None], 0, 1), 1 / 2.2)
        atlas[y0:y0 + s, x0:x0 + s] = (out * 255 + 0.5).clip(0, 255).astype(np.uint8)
        p['feathered'] = True
        changed.append((p['eso'], round(F, 4)))
    print('feathered', len(changed), changed)
    return cat


def feather_files(out_dir='public/data'):
    """今のアトラスに feather_footprints を掛け、JPEG は元の量子化表で保存し直し、edge を測り直す"""
    jpath, mpath = os.path.join(out_dir, 'dso-atlas.jpg'), os.path.join(out_dir, 'dso-atlas.json')
    cat = json.load(open(mpath, encoding='utf-8'))
    src = Image.open(jpath)
    qt = src.quantization
    from PIL import JpegImagePlugin
    sub = JpegImagePlugin.get_sampling(src)
    atlas = np.array(src.convert('RGB'))
    feather_footprints(cat, atlas)
    Image.fromarray(atlas).save(jpath, qtables=qt, subsampling=sub, optimize=True, progressive=True)
    annotate(cat, np.asarray(Image.open(jpath).convert('RGB')))
    json.dump(cat, open(mpath, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)


def annotate_files(out_dir='public/data'):
    """今のアトラスの画素は変えず、目録に edge と tint だけを書き足す"""
    jpath, mpath = os.path.join(out_dir, 'dso-atlas.jpg'), os.path.join(out_dir, 'dso-atlas.json')
    cat = json.load(open(mpath, encoding='utf-8'))
    annotate(cat, np.asarray(Image.open(jpath).convert('RGB')))
    json.dump(cat, open(mpath, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    print('annotated', len(cat['patches']))


def append_reproject(src_dir, work, eso):
    """SOURCES の末尾に足した 1 件だけをタイルにする（番号は SOURCES の順。既存のアトラスの区画数と同じでなければ止める）"""
    k = next(i for i, e in enumerate(SOURCES) if e[0] == eso)
    have = len(json.load(open('public/data/dso-atlas.json', encoding='utf-8'))['patches'])
    if k != have:
        raise ValueError(f'{eso}: SOURCES index {k} != atlas patches {have}')
    os.makedirs(work, exist_ok=True)
    m = reproject_one(k, SOURCES[k], src_dir, work, [])
    json.dump(m, open(os.path.join(work, f'meta_{k:02d}.json'), 'w'), indent=1)


def append_pack(work, eso, dso_json='public/data/dso-hyg.json', out_dir='public/data'):
    """1 件だけを既存のアトラスの下に足す（ほかの区画は画素を動かさない。高さが変わるので rect の v だけ計算し直す）。
    手で直した区画（IC 1396 の縁、LICENSE-SKY-IMAGES.txt）を作り直さずに残すため。JPEG は元の量子化表で保存し直す"""
    k = next(i for i, e in enumerate(SOURCES) if e[0] == eso)
    m = json.load(open(os.path.join(work, f'meta_{k:02d}.json')))
    jpath, mpath = os.path.join(out_dir, 'dso-atlas.jpg'), os.path.join(out_dir, 'dso-atlas.json')
    cat = json.load(open(mpath, encoding='utf-8'))
    if any(p['eso'] == eso for p in cat['patches']):
        raise ValueError(f'{eso}: already in the atlas')
    src = Image.open(jpath)
    qt = src.quantization
    from PIL import JpegImagePlugin
    sub = JpegImagePlugin.get_sampling(src)
    old = np.asarray(src.convert('RGB'))
    h0 = cat['height']
    px = tile_px(m['tanHalf'])
    img, entry = pack_tile(m, px, work, json.load(open(dso_json, encoding='utf-8')), [])
    # 下に px の帯を足して左端に置く（高さは 128 の倍数）
    height = int(math.ceil((h0 + px) / 128) * 128)
    atlas = np.zeros((height, ATLAS_W, 3), np.uint8)
    atlas[:h0] = old
    atlas[h0:h0 + px, 0:px] = (img * 255 + 0.5).clip(0, 255).astype(np.uint8)
    for p in cat['patches']:
        u0, v0, du, dv = p['rect']
        y0 = round((1 - v0) * h0) - p['px']
        x0 = round(u0 * ATLAS_W)
        p['rect'] = patch_rect(x0, y0, p['px'], height)
    cat['patches'].append({**entry, 'rect': patch_rect(0, h0, px, height)})
    cat['height'] = height
    feather_footprints(cat, atlas)
    Image.fromarray(atlas).save(jpath, qtables=qt, subsampling=sub, optimize=True, progressive=True)
    annotate(cat, np.asarray(Image.open(jpath).convert('RGB')))
    json.dump(cat, open(mpath, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    print('atlas', ATLAS_W, 'x', height, 'patches', len(cat['patches']))


if __name__ == '__main__':
    if sys.argv[1] == 'reproject':
        reproject(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else None)
    elif sys.argv[1] == 'pack':
        pack(sys.argv[2], 'public/data/dso-hyg.json', 'public/data', sys.argv[3] if len(sys.argv) > 3 else None)
    elif sys.argv[1] == 'append-reproject':
        append_reproject(sys.argv[2], sys.argv[3], sys.argv[4])
    elif sys.argv[1] == 'append-pack':
        append_pack(sys.argv[2], sys.argv[3])
    elif sys.argv[1] == 'annotate':
        annotate_files()
    elif sys.argv[1] == 'feather':
        feather_files()
