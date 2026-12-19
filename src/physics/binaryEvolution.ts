/**
 * 連星の質量移動の長い時間の変化（ADR 0076 追記 4）。three.js 非依存。
 *
 * 単位系：質量 M☉、長さ R☉、時間 年。円軌道を仮定する。
 *
 * 考え方（ロッシュ・ローブを満たし続ける、Webbink, Rappaport & Savonije 1983；Rappaport et al. 1995 と同じ枠組み）：
 *   - あふれる側の半径 R は、単独の星の進化の線（MIST）の年齢での半径とする。巨星の半径は芯の質量でほぼ決まり、外層の質量によらない
 *     （芯の質量と半径の関係）ので、外層を失っても単独の星と同じように膨らむとみなす [APPROXIMATION]。
 *     主系列・準巨星では、外層を失うと半径も変わる（熱的な応答）ので合わない（アルゴル型は目安）。
 *   - 各時刻で、あふれる側の質量 M_d を「R = r_L(M_d/M_a) a(M_d)」（Eggleton のロッシュ・ローブ）となるように決める（二分法）。
 *     流れの速さは Ṁ = ΔM / Δt。半径がローブより小さければ流れは止まる（離れた連星）。
 *   - 受け取る側が受け取るのは β = min(1, Ṁ_Edd / Ṁ)。残りは受け取る側のそばから、受け取る側の比角運動量を持って出ていく
 *     （isotropic re-emission、Soberman, Phinney & van den Heuvel 1997）。恒星が受け取る側なら β = 1（保存的）。
 *     白色矮星にたまった水素が新星爆発で吹き飛ぶ分は入れない（白色矮星は受け取った分だけ太る）[APPROXIMATION]。
 *   - エディントン限界の降着率 Ṁ_Edd = L_Edd / (η c²)、L_Edd = 1.26×10³¹ W (M/M☉)（電子散乱、水素）。
 *     η は BH 0.1、中性子星・白色矮星は表面に落ちるエネルギー G M / (R c²) [ESTABLISHED の目安]。
 *   - 角運動量 J = M_d M_a √(G a / M)（円軌道）。出ていく質量の分だけ減らし、新しい質量から a を出す。
 *   - 外層がなくなる（M_d が芯の質量 M_c に届く）と、芯がヘリウムの白色矮星として残る。M_c は rocheLobe.giantCoreMass（光度から）。
 *   - 安定でない組（q > q_crit）は、流れが暴走して共通外層になるので、この計算はしない。
 */
import { stellarStateAt, type StellarTrack } from './stellarEvolution';
import { rocheLobeRadius, giantCoreMass } from './rocheLobe';

const G_SI = 6.6743e-11;
const C_SI = 299792458;
const M_SUN = 1.98847e30;
const R_SUN = 6.957e8;
const YEAR_S = 365.25 * 86400;
/** G M☉ を R☉³/年² の単位で（ケプラーの周期・角運動量に使う） */
const G_UNIT = (G_SI * M_SUN * YEAR_S * YEAR_S) / R_SUN ** 3;

export type AccretorKind = 'black_hole' | 'neutron_star' | 'white_dwarf' | 'other';

export interface BinaryState {
  /** あふれる側の年齢 [年] */
  ageYr: number;
  /** あふれる側が失った質量 [M☉]（単独の星の線の質量から引く） */
  massLost: number;
  /** 受け取る側の質量・半径 [M☉・R☉] */
  accretorMass: number;
  accretorRadius: number;
  /** 間隔 [R☉] */
  a: number;
}

/** エディントン限界の降着率 [M☉/年] */
export function eddingtonRate(kind: AccretorKind, mass: number, radius: number): number {
  if (kind === 'other') return Infinity;
  const eta = kind === 'black_hole' ? 0.1 : Math.min(0.4, (G_SI * mass * M_SUN) / (radius * R_SUN * C_SI * C_SI));
  return ((1.26e31 * mass) / (eta * C_SI * C_SI)) * (YEAR_S / M_SUN);
}

/** 公転の周期 [日] */
export function periodDays(a: number, mTotal: number): number {
  return ((2 * Math.PI * Math.sqrt(a ** 3 / (G_UNIT * mTotal))) * YEAR_S) / 86400;
}

/** 円軌道の角運動量（G_UNIT 単位系） */
function angularMomentum(md: number, ma: number, a: number): number {
  return md * ma * Math.sqrt((G_UNIT * a) / (md + ma));
}

/** 角運動量 J と質量から間隔 */
function separationFrom(J: number, md: number, ma: number): number {
  const M = md + ma;
  return ((J / (md * ma)) ** 2 * M) / G_UNIT;
}

export interface EvolveStep {
  state: BinaryState;
  /** あふれる側の質量 [M☉] */
  donorMass: number;
  /** この刻みで移った質量の速さ [M☉/年]（あふれる側が失う） */
  mdot: number;
  /** 受け取った割合 β */
  beta: number;
  /** 外層がなくなった（あふれる側は芯 coreMass の白色矮星になる） */
  exhausted: boolean;
  coreMass: number;
}

/**
 * dt 年だけ進める。track はあふれる側の単独の星の線、kind は受け取る側の種類。
 * あふれる側がローブより小さければ、年齢だけ進めて流れはない
 */
export function evolveStep(track: StellarTrack, s: BinaryState, dt: number, kind: AccretorKind): EvolveStep {
  const ageYr = s.ageYr + dt;
  const st = stellarStateAt(track, ageYr);
  const R = st.radiusSolar;
  const mdOld = Math.max(1e-3, stellarStateAt(track, s.ageYr).massSolar - s.massLost);
  // 風で減る分（単独の星の線の質量の変化）は失った質量に数えず、そのまま M_d から引く（角運動量は簡単のため風の分は保つ）
  const mdWind = Math.max(1e-3, st.massSolar - s.massLost);
  const mc = giantCoreMass(st.luminositySolar, st.massSolar);
  const ma0 = s.accretorMass;
  const J0 = angularMomentum(mdOld, ma0, s.a);
  const edd = eddingtonRate(kind, ma0, s.accretorRadius);
  // M_d を決めたときの a と M_a（β は M_d の差から）
  const at = (md: number) => {
    const dm = Math.max(0, mdWind - md);
    const beta = dm > 0 ? Math.min(1, (edd * dt) / dm) : 1;
    const ma = ma0 + beta * dm;
    const lost = (1 - beta) * dm;
    // 出ていく質量は受け取る側の比角運動量 (M_d/M)² √(G M a) を持っていく（刻みの中ほどの値）
    const mdm = 0.5 * (mdOld + md);
    const mam = 0.5 * (ma0 + ma);
    const Mm = mdm + mam;
    const jAcc = (mdm / Mm) ** 2 * Math.sqrt(G_UNIT * Mm * s.a);
    const J = J0 - lost * jAcc;
    return { a: separationFrom(J, md, ma), ma, beta };
  };
  const fill = (md: number) => {
    const r = at(md);
    return R - rocheLobeRadius(md / r.ma) * r.a;
  };
  const mdot0 = { state: { ...s, ageYr }, donorMass: mdWind, mdot: 0, beta: 1, exhausted: false, coreMass: mc };
  // 流れがなくてもローブに収まっている
  if (fill(mdWind) <= 0) {
    const r = at(mdWind);
    return { ...mdot0, state: { ...s, ageYr, a: r.a } };
  }
  // 外層を全部失ってもまだあふれる：外層がなくなる
  if (fill(mc) > 0) {
    const r = at(mc);
    return {
      state: { ...s, ageYr, massLost: st.massSolar - mc, accretorMass: r.ma, a: r.a },
      donorMass: mc,
      mdot: (mdWind - mc) / dt,
      beta: r.beta,
      exhausted: true,
      coreMass: mc,
    };
  }
  let lo = mc;
  let hi = mdWind;
  for (let i = 0; i < 60; i++) {
    const m = 0.5 * (lo + hi);
    if (fill(m) > 0) hi = m;
    else lo = m;
  }
  const md = 0.5 * (lo + hi);
  const r = at(md);
  return {
    state: { ...s, ageYr, massLost: st.massSolar - md, accretorMass: r.ma, a: r.a },
    donorMass: md,
    mdot: (mdWind - md) / dt,
    beta: r.beta,
    exhausted: false,
    coreMass: mc,
  };
}

export interface Forecast {
  /** 今の流れの速さ [M☉/年]（最初の刻みを除いた、次の 1 刻みの値） */
  mdotNow: number;
  /** 外層がなくなるまで [年]（なくならなければ Infinity） */
  yearsToEnd: number;
  /** 終わりのあふれる側（ヘリウムの白色矮星）の質量・受け取る側の質量 [M☉]・間隔 [R☉]・周期 [日] */
  finalDonorMass: number;
  finalAccretorMass: number;
  finalA: number;
  finalPeriodDays: number;
  /** 途中の状態（年・あふれる側の質量・受け取る側の質量・間隔・Ṁ）。グラフ用 */
  history: { t: number; md: number; ma: number; a: number; mdot: number }[];
}

/** 年齢の刻み：半径の変わり方が 0.3% ほどになるように（10 年〜1000 万年） */
export function stepFor(track: StellarTrack, age: number, maxAge: number): number {
  const r0 = stellarStateAt(track, age).radiusSolar;
  let dt = 1e5;
  for (let i = 0; i < 30; i++) {
    const r1 = stellarStateAt(track, Math.min(maxAge, age + dt)).radiusSolar;
    const rel = Math.abs(r1 / r0 - 1);
    if (rel > 0.006) dt /= 2;
    else if (rel < 0.0015 && dt < 1e7) dt *= 2;
    else break;
  }
  return Math.max(10, Math.min(dt, Math.max(10, maxAge - age)));
}

/**
 * 外層がなくなるか、線の終わり（maxAge）まで進めた見通し。最初の刻みは、置いたときのあふれすぎ（R > r_L）を
 * ローブに合わせる分なので、Ṁ には数えない
 */
export function forecast(track: StellarTrack, s0: BinaryState, kind: AccretorKind, maxAge: number, maxSteps = 4000): Forecast {
  let s = s0;
  // 置いたときのあふれすぎを合わせる（年齢は進めない）
  let first = evolveStep(track, s, 0, kind);
  s = first.state;
  const history: Forecast['history'] = [{ t: 0, md: first.donorMass, ma: s.accretorMass, a: s.a, mdot: 0 }];
  let mdotNow = NaN;
  let last = first;
  for (let i = 0; i < maxSteps && s.ageYr < maxAge && !last.exhausted; i++) {
    const dt = stepFor(track, s.ageYr, maxAge);
    last = evolveStep(track, s, dt, kind);
    s = last.state;
    if (Number.isNaN(mdotNow)) mdotNow = last.mdot;
    history.push({ t: s.ageYr - s0.ageYr, md: last.donorMass, ma: s.accretorMass, a: s.a, mdot: last.mdot });
  }
  if (first.exhausted) last = first;
  const md = last.exhausted ? last.coreMass : last.donorMass;
  return {
    mdotNow: Number.isNaN(mdotNow) ? 0 : mdotNow,
    yearsToEnd: last.exhausted ? s.ageYr - s0.ageYr : Infinity,
    finalDonorMass: md,
    finalAccretorMass: s.accretorMass,
    finalA: s.a,
    finalPeriodDays: periodDays(s.a, md + s.accretorMass),
    history,
  };
}

/** Rappaport et al. (1995) の、外層を失った巨星の芯（ヘリウムの白色矮星）の質量と最後の周期の関係 [日]（比べ用） */
export function rappaportPeriodDays(coreMass: number): number {
  return (1.3e5 * coreMass ** 6) / (1 + 4 * coreMass ** 4) ** 1.5;
}
