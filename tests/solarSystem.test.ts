// 日時を指定した太陽系（ADR 0040）：Astronomy Engine の位置・速度、自転軸の向き、自転の位相
import { describe, expect, it } from 'vitest';
import { closeViewParams, rockyStandPose, siteFromDirection, spinAxisOf } from '../src/render/sandbox/closeRouting';
import { parseScene } from '../src/world/scene';
import { SOLAR_SYSTEM_IDS, solarBodyId, solarSystemScene } from '../src/world/solarSystem';
import { AU, KM, T0_SECONDS } from '../src/world/units';
import { World } from '../src/world/world';

type V = [number, number, number];
const sub = (a: readonly number[], b: readonly number[]): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const nrm = (a: readonly number[]): V => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function load(iso: string) {
  const doc = parseScene(solarSystemScene(new Date(iso)));
  const w = new World();
  w.load(doc);
  return { doc, w };
}

describe('自転軸の向き（黄経 poleLonDeg）', () => {
  it('poleLonDeg = 90° は今までの (0, cos ε, −sin ε)', () => {
    const a = spinAxisOf(23.44, 90);
    const e = (23.44 * Math.PI) / 180;
    expect(a[0]).toBeCloseTo(0, 12);
    expect(a[1]).toBeCloseTo(Math.cos(e), 12);
    expect(a[2]).toBeCloseTo(-Math.sin(e), 12);
  });
  it('北極の真上の地点は自転軸、siteFromDirection は rockyStandPose の逆', () => {
    for (const [obl, pl] of [
      [25.2, 352.9],
      [177.4, 211.5],
      [97.8, 77.3],
    ]) {
      const ax = spinAxisOf(obl, pl);
      const np = rockyStandPose(obl, 1.3, 90, 1, 0, 0, pl).up;
      for (let i = 0; i < 3; i++) expect(np[i]).toBeCloseTo(ax[i], 9);
      const p = rockyStandPose(obl, 0.7, -33, 1, 0, 141, pl);
      const s = siteFromDirection(obl, 0.7, p.up, pl);
      expect(s.latDeg).toBeCloseTo(-33, 8);
      expect(s.lonDeg).toBeCloseTo(141, 8);
    }
  });
});

describe('日時を指定した太陽系', () => {
  it('太陽・8 惑星・月・冥王星・ガリレオ衛星を入れる（ほかの衛星を外すとちょうどこれだけ）', () => {
    const doc = parseScene(solarSystemScene(new Date('2026-01-01T00:00:00Z'), { groups: { satellites: false, small: false, comets: false, probes: false, artificial: false } }));
    expect(doc.bodies.length).toBe(SOLAR_SYSTEM_IDS.length);
    expect(doc.epoch).toBe('2026-01-01T00:00:00.000Z');
    expect(doc.rails).toBeUndefined();
  });
  it('地球と太陽の距離：近日点（2026-01-03）0.9833 au・遠日点（2026-07-06）1.0166 au', () => {
    for (const [iso, au] of [
      ['2026-01-03T17:00:00Z', 0.98329],
      ['2026-07-06T18:00:00Z', 1.01664],
    ] as const) {
      const { w } = load(iso);
      expect(Math.hypot(...sub(w.position(SOLAR_SYSTEM_IDS.indexOf('earth') + 1), w.position(1))) / AU).toBeCloseTo(au, 4);
    }
  });
  it('JPL Horizons の地球（2020-07-15 20:00 TDB、太陽中心、黄道 J2000）と 5,000 km 以内（1 au から 7″、Astronomy Engine の精度は約 1′）', () => {
    const { w } = load('2020-07-15T19:58:51Z'); // TDB − 69.2 s ≈ UTC
    const e = SOLAR_SYSTEM_IDS.indexOf('earth') + 1;
    const rel = sub(w.position(e), w.position(1));
    const horizons: V = [4.051911843697955e-1, -9.321962327845628e-1, 4.391107604913629e-5];
    const want: V = [horizons[0] * AU, horizons[2] * AU, -horizons[1] * AU];
    expect(Math.hypot(...sub(rel, want)) / KM).toBeLessThan(5000);
  });
  it('月の地心距離は 356,000〜407,000 km、月は地球にいつも同じ面（経度 0 の近く）を向ける', () => {
    for (const iso of ['2026-01-01T00:00:00Z', '2026-05-17T06:00:00Z', '2031-11-30T12:00:00Z']) {
      const { w } = load(iso);
      const e = SOLAR_SYSTEM_IDS.indexOf('earth') + 1;
      const m = SOLAR_SYSTEM_IDS.indexOf('moon') + 1;
      const d = Math.hypot(...sub(w.position(m), w.position(e))) / KM;
      expect(d).toBeGreaterThan(356000);
      expect(d).toBeLessThan(407000);
      const mb = w.body(m)!;
      if (mb.spec.class !== 'planet') throw new Error('moon');
      const spin = closeViewParams(mb.spec, mb.derived, 0).rocky!.spin;
      const st = siteFromDirection(mb.spec.obliquityDeg, spin, sub(w.position(e), w.position(m)), mb.spec.poleLonDeg);
      expect(Math.abs(st.lonDeg)).toBeLessThan(9); // 経度の秤動 ±7.9°
      expect(Math.abs(st.latDeg)).toBeLessThan(7.5); // 緯度の秤動 ±6.7°
    }
  });
  it('グリニッジ（北緯 51.48°・経度 0）で UTC 12 時の太陽はほぼ真南（均時差 ±17 分 = ±4.3° 以内）', () => {
    for (const iso of ['2026-02-11T12:00:00Z', '2026-06-21T12:00:00Z', '2026-11-03T12:00:00Z']) {
      const { w } = load(iso);
      const e = SOLAR_SYSTEM_IDS.indexOf('earth') + 1;
      const eb = w.body(e)!;
      if (eb.spec.class !== 'planet') throw new Error('earth');
      const spin = closeViewParams(eb.spec, eb.derived, 0).rocky!.spin;
      const pose = rockyStandPose(eb.spec.obliquityDeg, spin, 51.48, eb.derived.radius, 0, 0, eb.spec.poleLonDeg);
      const u = nrm(sub(w.position(1), w.position(e)));
      const az = (Math.atan2(dot(u, pose.east), dot(u, pose.north)) * 180) / Math.PI;
      expect(Math.abs(Math.abs(az) - 180)).toBeLessThan(4.5);
      // 夏至の南中高度 90 − 51.48 + 23.44 = 61.96°
      if (iso.startsWith('2026-06')) expect((Math.asin(dot(u, pose.up)) * 180) / Math.PI).toBeCloseTo(61.96, 0);
    }
  });
  it('1 日進めると地球は 1 回自転して、翌日の UTC 12 時もほぼ真南（N 体で進めても同じ）', () => {
    const { w } = load('2026-03-20T12:00:00Z');
    w.advance(86400 / T0_SECONDS);
    const e = SOLAR_SYSTEM_IDS.indexOf('earth') + 1;
    const eb = w.body(e)!;
    if (eb.spec.class !== 'planet') throw new Error('earth');
    const spin = closeViewParams(eb.spec, eb.derived, 86400).rocky!.spin;
    const pose = rockyStandPose(eb.spec.obliquityDeg, spin, 51.48, eb.derived.radius, 0, 0, eb.spec.poleLonDeg);
    const u = nrm(sub(w.position(1), w.position(e)));
    const az = (Math.atan2(dot(u, pose.east), dot(u, pose.north)) * 180) / Math.PI;
    expect(Math.abs(Math.abs(az) - 180)).toBeLessThan(3);
  });
  it('自転軸：地球の赤道傾斜 23.44°、天王星は横倒し（約 98°）、金星は逆行（約 177°）、土星は環つき', () => {
    const { doc } = load('2026-01-01T00:00:00Z');
    const spec = (k: (typeof SOLAR_SYSTEM_IDS)[number]) => doc.bodies[SOLAR_SYSTEM_IDS.indexOf(k)].spec as { obliquityDeg: number; ring: number };
    expect(spec('earth').obliquityDeg).toBeCloseTo(23.44, 1);
    expect(spec('uranus').obliquityDeg).toBeGreaterThan(95);
    expect(spec('uranus').obliquityDeg).toBeLessThan(100);
    expect(spec('venus').obliquityDeg).toBeGreaterThan(175);
    expect(spec('saturn').ring).toBe(1);
  });
});

describe('ほかの衛星（rails、ADR 0042）', () => {
  // JPL Horizons の衛星の位置（惑星中心、黄道 J2000、km、UT）
  const REF: [string, string, string, V][] = [
    ['Titan', 'saturn', '2026-03-01T00:00:00Z', [-797605, -806765, 495406]],
    ['Phobos', 'mars', '1990-06-15T06:00:00Z', [3111, -8511, -2074]],
    ['Triton', 'neptune', '2100-01-01T00:00:00Z', [-212471, 86667, 270531]],
    ['Miranda', 'uranus', '1986-01-24T18:00:00Z', [-124103, 29197, 23892]],
  ];
  it('19 個の衛星が親の惑星に付いた rails として入る', () => {
    const { doc, w } = load('2026-01-01T00:00:00Z');
    expect(doc.rails?.filter((r) => r.key.startsWith('sat:')).length).toBe(19);
    const titan = doc.bodies.find((b) => b.spec.name === 'Titan')!;
    expect(w.isRail(titan.spec.id)).toBe(true);
    expect(w.railRef(titan.spec.id)?.parent).toBe(solarBodyId('saturn'));
  });
  it('Horizons の位置と 1.5° 以内', () => {
    for (const [name, parent, iso, ref] of REF) {
      const { doc, w } = load(iso);
      const id = doc.bodies.find((b) => b.spec.name === name)!.spec.id;
      const rel = sub(w.position(id), w.position(solarBodyId(parent as never)));
      const want: V = [ref[0] * KM, ref[2] * KM, -ref[1] * KM];
      const ang = (Math.acos(dot(nrm(rel), nrm(want))) * 180) / Math.PI;
      expect(ang, name).toBeLessThan(1.5);
      expect(Math.hypot(...rel) / Math.hypot(...want)).toBeCloseTo(1, 1);
    }
  });
  it('N 体で 28 日進めても親の惑星のまわりの日時の位置', () => {
    const { doc, w } = load('2026-02-01T00:00:00Z');
    w.advance((28 * 86400) / T0_SECONDS);
    const id = doc.bodies.find((b) => b.spec.name === 'Titan')!.spec.id;
    const rel = sub(w.position(id), w.position(solarBodyId('saturn')));
    const ref = REF[0][3];
    const want: V = [ref[0] * KM, ref[2] * KM, -ref[1] * KM];
    expect((Math.acos(dot(nrm(rel), nrm(want))) * 180) / Math.PI).toBeLessThan(1.5);
  }, 20000); // 全体を並列で回すと 5 秒を超えることがある（単独で約 4〜5 秒）
});

describe('準惑星・小惑星・彗星（ADR 0042）', () => {
  it('入る：セレス・ベスタは planet、ハレー彗星は comet。外すと入らない', () => {
    const doc = parseScene(solarSystemScene(new Date('1986-02-09T11:00:00Z')));
    const by = (n: string) => doc.bodies.find((b) => b.spec.name === n);
    expect(by('Ceres')?.spec.class).toBe('planet');
    expect(by('Vesta')?.spec.class).toBe('planet');
    expect(by('1P/Halley')?.spec.class).toBe('comet');
    const none = parseScene(solarSystemScene(new Date('1986-02-09T11:00:00Z'), { groups: { small: false, comets: false } }));
    expect(none.bodies.some((b) => b.spec.name === 'Ceres' || b.spec.name === '1P/Halley')).toBe(false);
  });
  it('ハレー彗星は 1986-02-09 に太陽から 0.587 au（N 体で 30 日進めても近日点の後の距離）', () => {
    const { doc, w } = load('1986-02-09T11:00:00Z');
    const id = doc.bodies.find((b) => b.spec.name === '1P/Halley')!.spec.id;
    const d0 = Math.hypot(...sub(w.position(id), w.position(1))) / AU;
    expect(d0).toBeGreaterThan(0.58);
    expect(d0).toBeLessThan(0.595);
    w.advance((30 * 86400) / T0_SECONDS);
    // Horizons：1986-03-11 の太陽からの距離 約 0.83 au
    const d1 = Math.hypot(...sub(w.position(id), w.position(1))) / AU;
    expect(d1).toBeGreaterThan(0.78);
    expect(d1).toBeLessThan(0.88);
  }, 20000); // 全体を並列で回すと 5 秒を超えることがある（単独で約 4〜5 秒）
});

describe('探査機（ADR 0042）', () => {
  it('ボイジャー 1 号は 1979-03-05（木星の最接近）に木星から 0.01 au 以内、2026 年は太陽から 160〜175 au。打ち上げ前はいない', () => {
    const a = load('1979-03-05T12:05:00Z');
    const v1 = a.doc.bodies.find((b) => b.spec.name === 'Voyager 1')!;
    expect(v1.spec.class).toBe('probe');
    expect(a.w.isRail(v1.spec.id)).toBe(true);
    expect(Math.hypot(...sub(a.w.position(v1.spec.id), a.w.position(solarBodyId('jupiter')))) / AU).toBeLessThan(0.01);
    const b = load('2026-01-01T00:00:00Z');
    const v1b = b.doc.bodies.find((x) => x.spec.name === 'Voyager 1')!;
    const d = Math.hypot(...sub(b.w.position(v1b.spec.id), b.w.position(1))) / AU;
    expect(d).toBeGreaterThan(160);
    expect(d).toBeLessThan(175);
    const c = load('1975-01-01T00:00:00Z');
    expect(c.doc.bodies.some((x) => x.spec.name === 'Voyager 1')).toBe(false);
  });
  it('表の範囲を過ぎると隠す（inRailRange が false）', () => {
    const { doc, w } = load('2022-09-20T00:00:00Z');
    const dart = doc.bodies.find((b) => b.spec.name === 'DART')!;
    expect(w.inRailRange(dart.spec.id)).toBe(true);
    w.advance((10 * 86400) / T0_SECONDS);
    expect(w.inRailRange(dart.spec.id)).toBe(false);
  });
});

describe('人工衛星（ADR 0042）', () => {
  it('ISS は高度 400〜440 km・周期 約 93 分、ひまわり 9 号は高度 35,786 km で地球の自転と一緒に回る（東経 140.7° の上）', () => {
    const { doc, w } = load('2026-12-11T12:00:00Z');
    const iss = doc.bodies.find((b) => b.spec.name === 'ISS')!;
    const e = solarBodyId('earth');
    const alt = Math.hypot(...sub(w.position(iss.spec.id), w.position(e))) / KM - 6371;
    expect(alt).toBeGreaterThan(400);
    expect(alt).toBeLessThan(440);
    const hima = doc.bodies.find((b) => b.spec.name === 'Himawari-9')!;
    const r0 = sub(w.position(hima.spec.id), w.position(e));
    expect(Math.hypot(...r0) / KM - 6378.137).toBeCloseTo(35786, -1);
    // 東経 140.7°・緯度 0 の地点の真上（地球の自転の向き）と 0.5° 以内。6 時間後も
    for (const hours of [0, 6]) {
      if (hours > 0) w.advance((hours * 3600) / T0_SECONDS);
      const eb = w.body(e)!;
      const sp = eb.spec as never as { obliquityDeg: number; poleLonDeg: number };
      const spin = closeViewParams(eb.spec, eb.derived, w.time * T0_SECONDS).rocky!.spin;
      const up = rockyStandPose(sp.obliquityDeg, spin, 0, eb.derived.radius, 0, 140.7, sp.poleLonDeg).up;
      const r = sub(w.position(hima.spec.id), w.position(e));
      expect((Math.acos(dot(nrm(r), nrm(up))) * 180) / Math.PI, `${hours} h`).toBeLessThan(0.5);
    }
    expect(w.isRail(hima.spec.id)).toBe(true);
  });
  it('作った日から 45 日より離れた日時には入らない', () => {
    const doc = parseScene(solarSystemScene(new Date('2025-06-01T00:00:00Z')));
    expect(doc.bodies.some((b) => b.spec.name === 'ISS')).toBe(false);
    expect(doc.bodies.some((b) => b.spec.name === 'Himawari-9')).toBe(true);
  });
});
