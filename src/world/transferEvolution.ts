/**
 * サンドボックスの連星の質量移動の長い時間の変化（ADR 0076 追記 4）：見通しと早送り。three.js 非依存。
 *
 * physics/binaryEvolution.ts を、ワールドの組（findTransfers の TransferPair）に当てはめる。
 * - あふれる側が恒星（MIST の線がある）のときだけ。褐色矮星・白色矮星・惑星があふれる側なら計算しない（unsupported）
 * - 安定でない組（q > q_crit、Hurley et al. 2002）は共通外層になるので計算しない（unstable）
 * - 早送り：あふれる側の年齢・失った質量（massLost）、受け取る側の質量、間隔を変える。外層がなくなればあふれる側を
 *   ヘリウムの白色矮星（芯の質量、表面温度 30,000 K の目安）に入れ替える。連星は今の重心・軌道面・向きのまま円軌道に置き直す。
 *   世界の時刻は進めない（配置の編集として、元に戻せる）
 * - 受け取る側の上限：中性子星が 2.2 M☉ を超えたら BH に、白色矮星はチャンドラセカール質量の手前 1.38 M☉ で止める（その先は Ia 型超新星など。ここでは扱わない）
 */
import { evolveStep, forecast, stepFor, type AccretorKind, type BinaryState, type Forecast } from '../physics/binaryEvolution';
import { criticalMassRatio, donorKind, giantCoreMass } from '../physics/rocheLobe';
import { trackForMass, type StellarTrack } from '../physics/stellarEvolution';
import { BODY_RANGES, starAgeRange, type NewBodySpec } from './bodies';
import type { TransferPair } from './massTransfer';
import type { Vec3 } from './scene';
import type { World } from './world';

export type TransferPlan = { ok: true; forecast: Forecast; state: BinaryState } | { ok: false; reason: 'unsupported' | 'unstable' };

function accretorKind(cls: string): AccretorKind {
  return cls === 'black_hole' || cls === 'neutron_star' || cls === 'white_dwarf' ? cls : 'other';
}

function setup(world: World, pair: TransferPair): { track: StellarTrack; s0: BinaryState; kind: AccretorKind; maxAge: number } | 'unsupported' | 'unstable' {
  const d = world.body(pair.donorId);
  const a = world.body(pair.accretorId);
  if (!d || !a || d.spec.class !== 'star') return 'unsupported';
  const dm = d.derived.mass;
  const kind = donorKind('star', d.derived.phase, dm);
  const qCrit = criticalMassRatio(kind, kind === 'giant' ? giantCoreMass(d.derived.luminosity ?? 1, dm) / dm : 0);
  if (pair.q > qCrit) return 'unstable';
  const track = trackForMass(d.spec.initialMass);
  return {
    track,
    s0: { ageYr: d.spec.ageYr, massLost: d.spec.massLost ?? 0, accretorMass: a.derived.mass, accretorRadius: a.derived.radius, a: pair.separation },
    kind: accretorKind(a.spec.class),
    maxAge: starAgeRange(d.spec.initialMass).max,
  };
}

/** 外層がなくなるまでの見通し */
export function transferForecast(world: World, pair: TransferPair): TransferPlan {
  const st = setup(world, pair);
  if (typeof st === 'string') return { ok: false, reason: st };
  return { ok: true, forecast: forecast(st.track, st.s0, st.kind, st.maxAge), state: st.s0 };
}

export type FastForwardResult =
  | { ok: true; years: number; exhausted: boolean; donorMass: number; accretorMass: number; a: number; collapsed: boolean; chandrasekhar: boolean }
  | { ok: false; reason: 'unsupported' | 'unstable' | 'invalid' };

/** years 年（Infinity なら外層がなくなるまで）進めて、ワールドに当てはめる */
export function fastForwardTransfer(world: World, pair: TransferPair, years: number): FastForwardResult {
  const st = setup(world, pair);
  if (typeof st === 'string') return { ok: false, reason: st };
  const { track, kind, maxAge } = st;
  const end = Math.min(maxAge, st.s0.ageYr + years);
  // 置いたときのあふれすぎを合わせる刻み（年齢は進めない）から
  let r = evolveStep(track, st.s0, 0, kind);
  let s = r.state;
  for (let i = 0; i < 20000 && !r.exhausted && s.ageYr < end; i++) {
    const dt = Math.min(stepFor(track, s.ageYr, maxAge), end - s.ageYr);
    if (!(dt > 0)) break;
    r = evolveStep(track, s, dt, kind);
    s = r.state;
  }
  const donor = world.body(pair.donorId)!;
  const acc = world.body(pair.accretorId)!;
  if (donor.spec.class !== 'star') return { ok: false, reason: 'unsupported' };
  // あふれる側
  const md = r.exhausted ? r.coreMass : r.donorMass;
  const donorSpec: NewBodySpec = r.exhausted
    ? { class: 'white_dwarf', mass: Math.max(BODY_RANGES.white_dwarf.mass.min, md), radiusKm: 0, teffK: 30000 }
    : { ...donor.spec, ageYr: s.ageYr, massLost: s.massLost };
  // 受け取る側（増えた質量）
  const gain = s.accretorMass - st.s0.accretorMass;
  let ma = s.accretorMass;
  let accSpec: NewBodySpec | undefined;
  let collapsed = false;
  let chandrasekhar = false;
  const as = acc.spec;
  switch (as.class) {
    case 'black_hole':
    case 'brown_dwarf':
    case 'planet':
      accSpec = { ...as, mass: ma };
      break;
    case 'neutron_star':
      if (ma > BODY_RANGES.neutron_star.mass.max) {
        // 中性子星の上限を超えたら BH に（上限は状態方程式による）
        collapsed = true;
        accSpec = { class: 'black_hole', mass: Math.max(BODY_RANGES.black_hole.mass.min, ma), spin: 0, disk: 0, diskTiltDeg: 0, jet: 0 };
        ma = Math.max(BODY_RANGES.black_hole.mass.min, ma);
      } else accSpec = { ...as, mass: ma };
      break;
    case 'white_dwarf':
      if (ma > BODY_RANGES.white_dwarf.mass.max) {
        chandrasekhar = true;
        ma = BODY_RANGES.white_dwarf.mass.max;
      }
      accSpec = { ...as, mass: ma };
      break;
    case 'star':
      // 恒星は線の質量から失った質量を引くので、もらった分は負の失った質量
      accSpec = { ...as, massLost: (as.massLost ?? 0) - gain };
      break;
    default:
      return { ok: false, reason: 'invalid' };
  }
  // 円軌道に置き直す（重心・軌道面・今の向きはそのまま）
  const pd = world.position(pair.donorId);
  const pa = world.position(pair.accretorId);
  const vd = world.velocity(pair.donorId);
  const va = world.velocity(pair.accretorId);
  const m0d = donor.derived.mass;
  const m0a = acc.derived.mass;
  const M0 = m0d + m0a;
  const cm: Vec3 = [0, 1, 2].map((k) => (m0d * pd[k] + m0a * pa[k]) / M0) as Vec3;
  const vcm: Vec3 = [0, 1, 2].map((k) => (m0d * vd[k] + m0a * va[k]) / M0) as Vec3;
  const rel: Vec3 = [pd[0] - pa[0], pd[1] - pa[1], pd[2] - pa[2]];
  const rl = Math.hypot(...rel);
  const e: Vec3 = [rel[0] / rl, rel[1] / rl, rel[2] / rl];
  const vr: Vec3 = [vd[0] - va[0], vd[1] - va[1], vd[2] - va[2]];
  let n: Vec3 = [e[1] * vr[2] - e[2] * vr[1], e[2] * vr[0] - e[0] * vr[2], e[0] * vr[1] - e[1] * vr[0]];
  const nl = Math.hypot(...n);
  n = nl > 0 ? [n[0] / nl, n[1] / nl, n[2] / nl] : [0, 1, 0];
  const tdir: Vec3 = [n[1] * e[2] - n[2] * e[1], n[2] * e[0] - n[0] * e[2], n[0] * e[1] - n[1] * e[0]];
  const M = md + ma;
  const v = Math.sqrt(M / s.a);
  const pos = (sgn: number, f: number): Vec3 => [cm[0] + sgn * f * s.a * e[0], cm[1] + sgn * f * s.a * e[1], cm[2] + sgn * f * s.a * e[2]];
  const vel = (sgn: number, f: number): Vec3 => [vcm[0] + sgn * f * v * tdir[0], vcm[1] + sgn * f * v * tdir[1], vcm[2] + sgn * f * v * tdir[2]];
  const ok = world.applyChanges([
    { id: pair.donorId, spec: donorSpec, pos: pos(1, ma / M), vel: vel(1, ma / M) },
    { id: pair.accretorId, spec: accSpec, pos: pos(-1, md / M), vel: vel(-1, md / M) },
  ]);
  if (!ok) return { ok: false, reason: 'invalid' };
  return { ok: true, years: s.ageYr - st.s0.ageYr, exhausted: r.exhausted, donorMass: md, accretorMass: ma, a: s.a, collapsed, chandrasekhar };
}
