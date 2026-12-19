"""
天の川の画像（ESO eso0932a）の座標の向きを、星表の星で測り直す（ADR 0074）。

星のある元の画像（https://cdn.eso.org/images/large/eso0932a.jpg、6000×3000、CC BY 4.0）を使う。
同梱の画像は星を除いてあるので、測るのには使えない。

1. 星表（public/data/stars-hyg41.bin、V < 6.5）を、今の式（本当の銀河座標の正距円筒図法）で画像の画素に描く。
2. 銀経・銀緯 10° ごとの区画（|b| ≤ 60°）で、元の画像の細部（ぼかしを引いた残り）と相互相関を取り、ずれを測る。
3. ずれの大きい区画を外しながら、剛体の回転（本当の銀河座標 → 画像の座標）を当てはめる（Kabsch）。

結果は src/physics/starCatalog.ts の MW_IMAGE_ROTATION に書く。

使い方：python scripts/registerMilkyWay.py <eso0932a.jpg>
"""
import json
import math
import struct
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

Image.MAX_IMAGE_PIXELS = None
# 赤道座標 J2000 → 銀河座標（starCatalog.ts の GALACTIC_FROM_EQUATORIAL と同じ）
GAL = np.array([[-0.0548755604, -0.8734370902, -0.4838350155],
                [0.4941094279, -0.4448296300, 0.7469822445],
                [-0.8676661490, -0.1980763734, 0.4559837762]])


def load_stars(path='public/data/stars-hyg41.bin', mag_limit=6.5):
    buf = open(path, 'rb').read()
    n = struct.unpack_from('<I', buf, 8)[0]
    a = np.frombuffer(buf, dtype='<i2', offset=16, count=n * 5).reshape(n, 5).astype(np.float64)
    xyz, mag = a[:, :3] / 32767, a[:, 3] / 100
    keep = mag < mag_limit
    return xyz[keep], mag[keep]


def measure(img_path):
    im = np.asarray(Image.open(img_path).convert('L')).astype(np.float32) / 255
    H, W = im.shape
    ppd = W / 360
    xyz, mag = load_stars()
    g = xyz @ GAL.T
    l, b = np.arctan2(g[:, 1], g[:, 0]), np.arcsin(np.clip(g[:, 2], -1, 1))
    sx, sy = ((0.5 - l / (2 * np.pi)) % 1) * W, (1 - (0.5 + b / np.pi)) * H
    flux = 10 ** (-0.4 * (mag - 2))
    hp = np.clip(im - ndimage.gaussian_filter(im, 4), 0, None)
    win, srch = int(10 * ppd), int(7 * ppd)
    out = []
    for bc in range(-60, 61, 10):
        cosb = math.cos(math.radians(bc))
        for lc in np.arange(0, 360, 10 / max(cosb, 0.5)):
            cx = ((0.5 - math.radians(lc) / (2 * np.pi)) % 1) * W
            cy = (1 - (0.5 + math.radians(bc) / np.pi)) * H
            x0, y0, S = int(cx - win / 2 - srch), int(cy - win / 2 - srch), win + 2 * srch
            if y0 < 0 or y0 + S > H:
                continue
            A = ndimage.gaussian_filter(hp[y0:y0 + S][:, (np.arange(S) + x0) % W], 1.5)
            B = np.zeros((S, S), np.float32)
            dx, dy = (sx - x0 + W / 2) % W - W / 2, sy - y0
            m = (dx >= 0) & (dx < S) & (dy >= 0) & (dy < S)
            np.add.at(B, (dy[m].astype(int), dx[m].astype(int)), flux[m])
            B = ndimage.gaussian_filter(B, 1.5)
            T = np.zeros_like(B)
            T[srch:srch + win, srch:srch + win] = B[srch:srch + win, srch:srch + win]
            cc = np.fft.fftshift(np.real(np.fft.ifft2(np.fft.fft2(A) * np.conj(np.fft.fft2(T)))))
            c0 = S // 2
            sub = cc[c0 - srch:c0 + srch + 1, c0 - srch:c0 + srch + 1]
            k = np.unravel_index(np.argmax(sub), sub.shape)
            q = float(sub[k] / (np.std(sub) + 1e-12))
            # 画像の +x は銀経の減る向き、+y は銀緯の減る向き
            out.append((float(lc), bc, (k[1] - srch) / ppd, (k[0] - srch) / ppd, q))
    return out


def fit_rotation(res, min_quality=9):
    def vec(l, b):
        return np.array([math.cos(b) * math.cos(l), math.cos(b) * math.sin(l), math.sin(b)])
    P, Q = [], []
    for lc, bc, ox, oy, q in res:
        if q <= min_quality:
            continue
        l, b = math.radians(lc), math.radians(bc)
        P.append(vec(l, b))
        Q.append(vec(l - math.radians(ox), b - math.radians(oy)))
    P, Q = np.array(P), np.array(Q)
    keep = np.ones(len(P), bool)
    for it in range(6):
        U, _, Vt = np.linalg.svd(P[keep].T @ Q[keep])
        D = np.diag([1, 1, np.sign(np.linalg.det(Vt.T @ U.T))])
        R = Vt.T @ D @ U.T
        err = np.degrees(np.arccos(np.clip(np.sum((P @ R.T) * Q, 1), -1, 1)))
        if it < 5:
            keep = err < max(0.6, np.percentile(err[keep], 90) * 1.2)
    print('区画', keep.sum(), '/', len(P), '残りのずれ 中央値', round(float(np.median(err[keep])), 3), '° 90%', round(float(np.percentile(err[keep], 90)), 3), '°')
    print('回転', round(math.degrees(math.acos((np.trace(R) - 1) / 2)), 3), '°')
    return R


if __name__ == '__main__':
    R = fit_rotation(measure(sys.argv[1]))
    print(json.dumps([round(float(x), 7) for x in R.ravel()]))
