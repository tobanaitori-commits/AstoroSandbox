/**
 * プリセット total-solar-eclipse（ADR 0029 追記 2026-12-16）：2035-09-02 の日本の皆既日食を、実際の日時・場所で。
 * 実行：npx tsx scripts/genEclipsePreset.ts
 *
 * 1. Astronomy Engine（ADR 0040 と同じ天体暦）で、観測地 SITE の皆既の始まりの時刻を求める（SearchLocalSolarEclipse）。
 *    中心線（最も長く続く緯度）は東経 140.47° で北緯 36.24°（測地緯度、茨城県の中央部）。sandbox の地点は地心緯度（下の SITE）。
 * 2. 時刻 0（epoch）= 皆既の始まりの LEAD_S 秒前（秒で丸める）。solarSystemScene(epoch) で太陽系（主な 15 天体）を置く。
 * 3. その後は sandbox の N 体（1PN）。World で進めて、観測地での見えている太陽の割合を確かめる（tests/eclipsePreset.test.ts も同じ）。
 *    太陽と月は光時間の位置（見える位置）で比べる。幾何学的な位置のままだと皆既が約 60 秒遅れた。
 */
import { writeFileSync } from 'node:fs';
import * as A from 'astronomy-engine';
import { eclipseVisibility } from '../src/physics/eclipse';
import { closeViewParams, rockyEyeHeight, rockyStandPose } from '../src/render/sandbox/closeRouting';
import { solarBodyId, solarSystemScene } from '../src/world/solarSystem';
import { parseScene } from '../src/world/scene';
import { C, T0_SECONDS } from '../src/world/units';
import { lightTimePosition } from '../src/core/retardedTime';
import { World } from '../src/world/world';

const OUT = process.env.OUT ?? 'src/data/scenes/total-solar-eclipse.json';
/** 観測地：中心線の上、茨城県の中央部（水戸市の南西）。測地緯度・経度・標高 30 m（Astronomy Engine に渡す） */
const GEO = { latDeg: 36.24, lonDeg: 140.47, altitudeM: 30 };
/**
 * sandbox の地球は球なので、地点の向きが合うように地心緯度 φc = atan((1 − f)² tan φ)（WGS84、f = 1/298.257223563）に置く [ESTABLISHED]。
 * 測地緯度のまま置くと約 0.18°（約 20 km）北にずれ、皆既が約 15 秒短くなった
 */
const F = 1 / 298.257223563;
const SITE = {
  latDeg: +((Math.atan((1 - F) ** 2 * Math.tan((GEO.latDeg * Math.PI) / 180)) * 180) / Math.PI).toFixed(3),
  lonDeg: GEO.lonDeg,
  altitudeM: GEO.altitudeM,
};
/** 皆既の始まりの何秒前から始めるか */
const LEAD_S = 480;

const ae = A.SearchLocalSolarEclipse(A.MakeTime(new Date('2035-09-01T00:00:00Z')), new A.Observer(GEO.latDeg, GEO.lonDeg, GEO.altitudeM));
if (ae.kind !== A.EclipseKind.Total || !ae.total_begin || !ae.total_end) throw new Error(`not total: ${ae.kind}`);
const tBegin = ae.total_begin.time.date.getTime();
const aeDur = (ae.total_end.time.date.getTime() - tBegin) / 1000;
const epoch = new Date(Math.round((tBegin - LEAD_S * 1000) / 1000) * 1000);
console.log(`Astronomy Engine: totality ${ae.total_begin.time.date.toISOString()} – ${ae.total_end.time.date.toISOString()} (${aeDur.toFixed(1)} s), sun alt ${ae.peak.altitude.toFixed(1)}°`);

const EARTH = solarBodyId('earth');
const SUN = solarBodyId('sun');
const MOON = solarBodyId('moon');
const groups = { satellites: false, small: false, comets: false, probes: false, artificial: false };

function observer(w: World) {
  const b = w.body(EARTH)!;
  const s = b.spec;
  if (s.class !== 'planet') throw new Error('earth');
  const spin = closeViewParams(s, b.derived, w.time * T0_SECONDS).rocky!.spin;
  const pose = rockyStandPose(s.obliquityDeg, spin, SITE.latDeg, b.derived.radius, rockyEyeHeight(b.derived), SITE.lonDeg, s.poleLonDeg);
  const p = w.position(EARTH);
  return { obs: [p[0] + pose.pos[0], p[1] + pose.pos[1], p[2] + pose.pos[2]], pose };
}

// 視線：皆既の始まりの頃の太陽へ
const probe = new World();
probe.load(parseScene(solarSystemScene(epoch, { groups })));
probe.advance(LEAD_S / T0_SECONDS);
const { obs: o1, pose: p1 } = observer(probe);
const sp1 = probe.position(SUN);
const d1 = [sp1[0] - o1[0], sp1[1] - o1[1], sp1[2] - o1[2]];
const l1 = Math.hypot(d1[0], d1[1], d1[2]);
const dot = (a: readonly number[], b: readonly number[]) => (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / l1;
const az = (Math.atan2(dot(d1, p1.east), dot(d1, p1.north)) * 180) / Math.PI;
const el = (Math.asin(dot(d1, p1.up)) * 180) / Math.PI;
const view = { focus: EARTH, distance: 0.05, yawDeg: +az.toFixed(3), elevationDeg: +el.toFixed(3), fovDeg: 8 };

const raw = solarSystemScene(epoch, { groups, standOn: EARTH, site: SITE, view, time: { log10Rate: 1 }, display: { cloudAmount: 0 } });

// N 体で進めて確かめる（2 秒刻み、15 分）
const w = new World();
w.load(parseScene(raw));
const sun = w.body(SUN)!;
const moon = w.body(MOON)!;
const vis: number[] = [];
for (let i = 0; i <= 450; i++) {
  if (i > 0) w.advance(2 / T0_SECONDS);
  const { obs } = observer(w);
  // 見える位置（光時間、ADR 0042）：月は光が届く 1.3 秒に約 39 km 動く（太陽の光行差 20.5″ と合わせて約 40 秒の差）
  const sPos = lightTimePosition(w.position(SUN), w.velocity(SUN), obs, C);
  const mPos = lightTimePosition(w.position(MOON), w.velocity(MOON), obs, C);
  vis.push(eclipseVisibility(obs, sPos, sun.derived.radius, mPos, moon.derived.radius));
}
const first = vis.findIndex((v) => v === 0) * 2;
const total = vis.filter((v) => v === 0).length * 2;
console.log(`epoch ${epoch.toISOString()}, vis(0) ${vis[0].toFixed(3)}, N-body totality starts ${first} s (AE ${LEAD_S}), lasts ${total} s (AE ${aeDur.toFixed(0)}), az ${view.yawDeg} el ${view.elevationDeg}`);
writeFileSync(OUT, JSON.stringify(raw, null, 2) + '\n');
