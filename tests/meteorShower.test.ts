// 流星群（ADR 0030）：母天体の軌道と惑星の速度から放射点・速さ・出現数を出し、個々の流星を 3 次元の軌跡として作る
import { describe, expect, it } from 'vitest';
import {
  AU_KM,
  GEMINIDS,
  LEONIDS,
  GM_SUN_KM3_S2,
  PERSEIDS,
  entrySpeed,
  meteorsInBin,
  orbitState,
  streamEncounter,
  zenithAttraction,
  type MeteorBinParams,
} from '../src/physics/meteorShower';

const D = Math.PI / 180;
const OBL = 23.4392911 * D;

/** 黄道 J2000 の地球（円軌道で近似）：太陽黄経 λ☉ のとき地球の日心黄経は λ☉ + 180° */
function earthAt(solarLongDeg: number) {
  const L = (solarLongDeg + 180) * D;
  const v = Math.sqrt(GM_SUN_KM3_S2 / AU_KM);
  return {
    pos: [AU_KM * Math.cos(L), AU_KM * Math.sin(L), 0] as const,
    vel: [-v * Math.sin(L), v * Math.cos(L), 0] as const,
  };
}

/** 黄道 → 赤道の赤経・赤緯 [deg] */
function eclToRaDec(d: readonly number[]) {
  const x = d[0];
  const y = d[1] * Math.cos(OBL) - d[2] * Math.sin(OBL);
  const z = d[1] * Math.sin(OBL) + d[2] * Math.cos(OBL);
  return { ra: ((Math.atan2(y, x) / D) + 360) % 360, dec: Math.asin(z) / D };
}

describe('orbitState（軌道要素 → 位置・速度）', () => {
  it('円軌道の速さは √(μ/a)、近日点の距離は a(1−e)', () => {
    const c = orbitState({ a: AU_KM, e: 0, i: 0, node: 0, peri: 0 }, GM_SUN_KM3_S2, 1.0);
    expect(Math.hypot(...c.vel)).toBeCloseTo(Math.sqrt(GM_SUN_KM3_S2 / AU_KM), 6);
    const p = orbitState({ a: 2 * AU_KM, e: 0.5, i: 30, node: 40, peri: 50 }, GM_SUN_KM3_S2, 0);
    expect(Math.hypot(...p.pos) / AU_KM).toBeCloseTo(1.0, 9);
  });
  it('角運動量は軌道傾斜角 i・昇交点黄経 Ω の向き（h = (sin i sin Ω, −sin i cos Ω, cos i)）', () => {
    const s = orbitState({ a: AU_KM, e: 0.3, i: 30, node: 70, peri: 10 }, GM_SUN_KM3_S2, 0.7);
    const [x, y, z] = s.pos;
    const [u, v, w] = s.vel;
    const h = [y * w - z * v, z * u - x * w, x * v - y * u];
    const n = Math.hypot(...h);
    expect(h[0] / n).toBeCloseTo(Math.sin(30 * D) * Math.sin(70 * D), 9);
    expect(h[1] / n).toBeCloseTo(-Math.sin(30 * D) * Math.cos(70 * D), 9);
    expect(h[2] / n).toBeCloseTo(Math.cos(30 * D), 9);
  });
});

describe('streamEncounter（放射点と速さは軌道から出る）', () => {
  it('ふたご座流星群：ファエトンの軌道と λ☉ = 262.2° の地球から、放射点 赤経 112°・赤緯 +33°、v_g ≈ 34 km/s（IMO）', () => {
    const e = earthAt(GEMINIDS.peakSolarLongitude);
    const r = streamEncounter(GEMINIDS, GM_SUN_KM3_S2, e.pos, e.vel);
    const rd = eclToRaDec(r.radiant);
    expect(rd.ra).toBeGreaterThan(108);
    expect(rd.ra).toBeLessThan(116);
    expect(rd.dec).toBeGreaterThan(29);
    expect(rd.dec).toBeLessThan(37);
    expect(r.vg).toBeGreaterThan(31);
    expect(r.vg).toBeLessThan(37);
    // ファエトンの MOID は約 0.019 au
    expect(r.distance / AU_KM).toBeLessThan(0.04);
  });
  it('ペルセウス座流星群：スイフト・タットル彗星の軌道と λ☉ = 140° から、放射点 赤経 48°・赤緯 +58°、v_g ≈ 59 km/s', () => {
    const e = earthAt(PERSEIDS.peakSolarLongitude);
    const r = streamEncounter(PERSEIDS, GM_SUN_KM3_S2, e.pos, e.vel);
    const rd = eclToRaDec(r.radiant);
    expect(rd.ra).toBeGreaterThan(43);
    expect(rd.ra).toBeLessThan(53);
    expect(rd.dec).toBeGreaterThan(54);
    expect(rd.dec).toBeLessThan(62);
    expect(r.vg).toBeGreaterThan(57);
    expect(r.vg).toBeLessThan(61);
  });
  it('しし座流星群：テンペル・タットル彗星の軌道と λ☉ = 235.3° から、放射点 赤経 152°・赤緯 +22°、v_g ≈ 70 km/s（IMO）', () => {
    const e = earthAt(LEONIDS.peakSolarLongitude);
    const r = streamEncounter(LEONIDS, GM_SUN_KM3_S2, e.pos, e.vel);
    const rd = eclToRaDec(r.radiant);
    expect(rd.ra).toBeGreaterThan(147);
    expect(rd.ra).toBeLessThan(157);
    expect(rd.dec).toBeGreaterThan(18);
    expect(rd.dec).toBeLessThan(26);
    expect(r.vg).toBeGreaterThan(68);
    expect(r.vg).toBeLessThan(73);
  });
  it('出現数：極大で ZHR_max、太陽黄経で 1° 離れると 10^(−B) 倍（Jenniskens 1994 の形）', () => {
    const at = (dl: number) => {
      const e = earthAt(GEMINIDS.peakSolarLongitude + dl);
      return streamEncounter(GEMINIDS, GM_SUN_KM3_S2, e.pos, e.vel);
    };
    // 極大の位置は軌道の最接近点（λ☉ の表の値と 1° 以内でずれてよい）
    let best = -Infinity;
    let bestDl = 0;
    for (let dl = -3; dl <= 3; dl += 0.05) {
      const z = at(dl).zhr;
      if (z > best) {
        best = z;
        bestDl = dl;
      }
    }
    expect(Math.abs(bestDl)).toBeLessThan(1.5);
    expect(best).toBeGreaterThan(0.8 * GEMINIDS.zhrMax);
    const one = at(bestDl + 1).zhr / best;
    expect(Math.log10(one)).toBeGreaterThan(-GEMINIDS.slope * 1.6);
    expect(Math.log10(one)).toBeLessThan(-GEMINIDS.slope * 0.5);
    // 遠く離れれば 0 に近い
    expect(at(30).zhr).toBeLessThan(1);
  });
});

describe('大気への突入', () => {
  it('突入の速さは √(v_g² + v_esc²)', () => {
    expect(entrySpeed(59, 11.1)).toBeCloseTo(Math.sqrt(59 * 59 + 11.1 * 11.1), 9);
  });
  it('天頂引力：天頂では 0、遅い流星ほど地平線側へ大きくずれる（Schiaparelli）', () => {
    expect(zenithAttraction(0, 35, 11.1)).toBeCloseTo(0, 12);
    const slow = zenithAttraction(60 * D, 15, 11.1);
    const fast = zenithAttraction(60 * D, 60, 11.1);
    expect(slow).toBeGreaterThan(fast);
    expect(fast).toBeGreaterThan(0);
  });
});

describe('meteorsInBin（個々の流星）', () => {
  const R = 6371;
  const base: MeteorBinParams = {
    planetRadiusKm: R,
    observerUp: [0, 0, 1],
    radiant: [0, 0, 1],
    zhr: 100,
    populationIndex: 2.2,
    entrySpeedKmS: 60,
    seed: 7,
  };
  const count = (p: MeteorBinParams, bins: number, filter: (m: ReturnType<typeof meteorsInBin>[number]) => boolean = () => true) => {
    let n = 0;
    for (let b = 0; b < bins; b++) n += meteorsInBin(p, b, 10).filter(filter).length;
    return n;
  };

  it('同じ区間からは同じ流星（巻き戻しても変わらない）', () => {
    expect(meteorsInBin(base, 123, 10)).toEqual(meteorsInBin(base, 123, 10));
  });
  it('流星の数は ZHR に比例し、放射点の高さ h で sin h 倍、地平線の下なら 0', () => {
    const n100 = count(base, 400);
    const n50 = count({ ...base, zhr: 50 }, 400);
    expect(n50 / n100).toBeGreaterThan(0.4);
    expect(n50 / n100).toBeLessThan(0.6);
    const h30 = [Math.cos(30 * D), 0, Math.sin(30 * D)] as const;
    const n30 = count({ ...base, radiant: h30 }, 400);
    expect(n30 / n100).toBeGreaterThan(0.4);
    expect(n30 / n100).toBeLessThan(0.6);
    expect(count({ ...base, radiant: [0, 0, -1] }, 50)).toBe(0);
  });
  it('軌跡は放射点から離れる向き：始点から終点への動きを逆にたどると放射点へ向かう', () => {
    const ms = meteorsInBin(base, 5, 60);
    expect(ms.length).toBeGreaterThan(0);
    const obs = [0, 0, R];
    for (const m of ms) {
      const dir = (p: readonly number[]) => {
        const v = [p[0] - obs[0], p[1] - obs[1], p[2] - obs[2]];
        const n = Math.hypot(...v);
        return v.map((x) => x / n);
      };
      const a = dir(m.begin);
      const b = dir(m.end);
      // 放射点（天頂）からの角距離は始点より終点が大きい
      expect(b[2]).toBeLessThan(a[2] + 1e-9);
      // 始点は終点より高い
      expect(Math.hypot(...m.begin)).toBeGreaterThan(Math.hypot(...m.end));
      // 速さ = 経路の長さ / 継続時間
      const len = Math.hypot(m.begin[0] - m.end[0], m.begin[1] - m.end[1], m.begin[2] - m.end[2]);
      expect(len / m.duration).toBeCloseTo(60, 6);
      expect(m.t0).toBeGreaterThanOrEqual(5 * 60);
      expect(m.t0).toBeLessThan(6 * 60);
    }
  });
  it('観測者に見える 6.5 等より明るい流星の数は 1 時間に ZHR 程度（放射点が天頂・地平線から 20° 以上）', () => {
    const obs = [0, 0, R];
    const visible = (m: ReturnType<typeof meteorsInBin>[number]) => {
      const mid = [(m.begin[0] + m.end[0]) / 2 - obs[0], (m.begin[1] + m.end[1]) / 2 - obs[1], (m.begin[2] + m.end[2]) / 2 - obs[2]];
      const d = Math.hypot(...mid);
      const el = Math.asin(mid[2] / d);
      return el > 20 * D && m.peakMag + 5 * Math.log10(d / 100) <= 6.5;
    };
    const perHour = count(base, 360 * 4, visible) / 4;
    expect(perHour).toBeGreaterThan(0.3 * base.zhr);
    expect(perHour).toBeLessThan(3 * base.zhr);
  });
});

describe('出現数は流星体の帯との距離で決まる', () => {
  it('地球を 1.5 au の軌道へ動かすと、極大の太陽黄経でも流星群は出ない', () => {
    for (const s of [GEMINIDS, PERSEIDS]) {
      const e = earthAt(s.peakSolarLongitude);
      const far = e.pos.map((x) => x * 1.5);
      const v = e.vel.map((x) => x / Math.sqrt(1.5));
      expect(streamEncounter(s, GM_SUN_KM3_S2, far, v).zhr).toBeLessThan(0.01 * s.zhrMax);
    }
  });
  it('実際の地球では暦どおり：極大の太陽黄経で ZHR_max、1° ずれると 10^(−B) 倍の前後', () => {
    const e0 = earthAt(PERSEIDS.peakSolarLongitude);
    expect(streamEncounter(PERSEIDS, GM_SUN_KM3_S2, e0.pos, e0.vel).zhr).toBeCloseTo(PERSEIDS.zhrMax, 6);
    const zp = streamEncounter(PERSEIDS, GM_SUN_KM3_S2, earthAt(PERSEIDS.peakSolarLongitude + 1).pos, earthAt(PERSEIDS.peakSolarLongitude + 1).vel).zhr;
    const zm = streamEncounter(PERSEIDS, GM_SUN_KM3_S2, earthAt(PERSEIDS.peakSolarLongitude - 1).pos, earthAt(PERSEIDS.peakSolarLongitude - 1).vel).zhr;
    expect(Math.log10(Math.sqrt(zp * zm) / PERSEIDS.zhrMax)).toBeCloseTo(-PERSEIDS.slope, 0);
  });
});
