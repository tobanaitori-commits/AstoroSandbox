/**
 * 地表から見上げる流星（ADR 0030）。three.js 非依存。
 *
 * 流星群ごと（と散在流星）に、時刻の区間（METEOR_BIN_S 秒）ごとの流星を src/physics/meteorShower.ts の meteorsInBin で作ってとっておき、
 * いま光っている流星の頭と尾（目の残像の長さ METEOR_PERSIST_S 秒）と見かけの等級を返す。座標は惑星の中心から [km]、向きは呼ぶ側の座標系のまま。
 * 区間は世界の時刻で決まるので、止めれば止まり、巻き戻せば同じ流星がまた流れる。
 */
import { meteorsInBin, type Meteor, type Vec3 } from '../../physics/meteorShower';

/** 1 フレームに描く流星の上限（明るい順） */
export const METEOR_MAX = 16;
/** 流星を作る時刻の区間 [s] */
export const METEOR_BIN_S = 10;
/** さかのぼって調べる区間の数（低い放射点の長い流星は数十秒光ることがある） */
const LOOKBACK_BINS = 3;
/** 目の残像で見える尾の長さ [s]（視覚の積分時間 約 0.1 秒）[APPROXIMATION] */
export const METEOR_PERSIST_S = 0.12;
/** 散在流星の ZHR（夜明け前に多いことは無視して一定）[APPROXIMATION]。放射点は地球の進む向き（向点）のまわり 60° の円錐から区間ごとに選ぶ */
export const SPORADIC_ZHR = 10;
export const SPORADIC_CONE_RAD = Math.PI / 3;

export interface MeteorSource {
  key: string;
  /** 放射点の向き（単位ベクトル）。cone があればその円錐の中から区間ごとに選ぶ（散在流星） */
  radiant: Vec3;
  cone?: number;
  zhr: number;
  populationIndex: number;
  entrySpeedKmS: number;
  seed: number;
}

export interface MeteorDraw {
  /** 頭と尾（惑星の中心から [km]） */
  head: Vec3;
  tail: Vec3;
  /** 観測者から見た等級（大気の減光の前） */
  mag: number;
  speedKmS: number;
  /**
   * 点にしか見えない天体（ADR 0051）：光の量（skyPointFlux、SUN_E の単位）・空の円盤の手前か・観測者からの距離と半径（立っている天体の半径の単位）・
   * その位置での恒星の見かけの半径 [rad]（衛星の影を円盤に落とす）。光の量 0 は影だけ（円盤で描いている衛星）
   */
  point?: { flux: number; front: boolean; dist: number; radius: number; sunRad: number };
}

function hashRandom(a: number, b: number): () => number {
  let s = (Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1)) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 向き a のまわりの半角 cone の円錐の中の向き（面積に一様）。u・v は [0, 1) */
export function directionInCone(a: Vec3, cone: number, u: number, v: number): Vec3 {
  const cosT = 1 - u * (1 - Math.cos(cone));
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
  const phi = 2 * Math.PI * v;
  const ax = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  let e1 = [a[1] * ax[2] - a[2] * ax[1], a[2] * ax[0] - a[0] * ax[2], a[0] * ax[1] - a[1] * ax[0]];
  const n = Math.hypot(e1[0], e1[1], e1[2]);
  e1 = [e1[0] / n, e1[1] / n, e1[2] / n];
  const e2 = [a[1] * e1[2] - a[2] * e1[1], a[2] * e1[0] - a[0] * e1[2], a[0] * e1[1] - a[1] * e1[0]];
  const c = Math.cos(phi) * sinT;
  const s = Math.sin(phi) * sinT;
  return [a[0] * cosT + e1[0] * c + e2[0] * s, a[1] * cosT + e1[1] * c + e2[1] * s, a[2] * cosT + e1[2] * c + e2[2] * s];
}

export class MeteorField {
  private cache = new Map<string, { bin: number; list: Meteor[] }>();

  /**
   * いま光っている流星（見かけの明るい順に最大 METEOR_MAX 個）。observerUp は観測者の上向き（惑星の中心から）、
   * boost は数の倍率（1 が実際の数、それ以上は演出）。
   */
  active(sources: readonly MeteorSource[], observerUp: Vec3, planetRadiusKm: number, tSec: number, boost = 1): MeteorDraw[] {
    const bin = Math.floor(tSec / METEOR_BIN_S);
    const upKey = observerUp.map((x) => x.toFixed(3)).join(',');
    const obs = [observerUp[0] * planetRadiusKm, observerUp[1] * planetRadiusKm, observerUp[2] * planetRadiusKm];
    const out: MeteorDraw[] = [];
    for (const src of sources) {
      const zhr = src.zhr * boost;
      if (!(zhr > 0)) continue;
      for (let b = bin - LOOKBACK_BINS; b <= bin; b++) {
        const key = `${src.key}|${b}|${zhr.toPrecision(3)}|${upKey}`;
        let e = this.cache.get(key);
        if (!e) {
          let radiant = src.radiant;
          if (src.cone) {
            const r = hashRandom(src.seed, b);
            radiant = directionInCone(src.radiant, src.cone, r(), r());
          }
          e = {
            bin: b,
            list: meteorsInBin({ planetRadiusKm, observerUp, radiant, zhr, populationIndex: src.populationIndex, entrySpeedKmS: src.entrySpeedKmS, seed: src.seed }, b, METEOR_BIN_S),
          };
          this.cache.set(key, e);
        }
        for (const m of e.list) {
          const f = (tSec - m.t0) / m.duration;
          if (!(f >= 0 && f < 1)) continue;
          const lerp = (x: number): Vec3 => [m.begin[0] + (m.end[0] - m.begin[0]) * x, m.begin[1] + (m.end[1] - m.begin[1]) * x, m.begin[2] + (m.end[2] - m.begin[2]) * x];
          const head = lerp(f);
          const tail = lerp(Math.max(0, f - METEOR_PERSIST_S / m.duration));
          // 光度曲線：f² (1 − f) を極大（f = 2/3）で 1 に（始まりはゆっくり明るく、終わりは急に消える）[APPROXIMATION]
          const L = 6.75 * f * f * (1 - f);
          const d = Math.hypot(head[0] - obs[0], head[1] - obs[1], head[2] - obs[2]);
          const mag = m.peakMag - 2.5 * Math.log10(Math.max(L, 1e-4)) + 5 * Math.log10(d / 100);
          out.push({ head, tail, mag, speedKmS: m.speedKmS });
        }
      }
    }
    // 古い区間を捨てる
    if (this.cache.size > 64) for (const [k, v] of this.cache) if (v.bin < bin - LOOKBACK_BINS - 1 || v.bin > bin + 1) this.cache.delete(k);
    out.sort((a, b) => a.mag - b.mag);
    return out.slice(0, METEOR_MAX);
  }
}
