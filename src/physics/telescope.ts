/**
 * 望遠鏡の光学（ADR 0046）。three.js 非依存。長さ mm、角度は [deg]・[arcsec]。
 *
 * - 倍率 M = F / f_e、実視野 TFOV ≈ AFOV / M（見かけ視野 AFOV の接眼レンズ）[APPROXIMATION：視野絞りの実寸から求める式の近似]
 * - 射出瞳 = D / M、点光源の集光力 = (D / 7 mm)²（暗順応した瞳 7 mm に対して）
 * - 面の明るさ（月・惑星・星雲）は肉眼より明るくならない：射出瞳が 7 mm より小さいと (射出瞳 / 7)² に暗くなる
 * - 回折：エアリーディスクの最初の暗環の角半径 1.22 λ/D（レイリーの分解能）、中心の山の半値全幅 1.029 λ/D（λ = 550 nm）[ESTABLISHED]
 * - シーイング（大気のゆらぎ）の半値全幅と回折の半値全幅は二乗和で合わせる（両方をガウス関数とみなす）[APPROXIMATION]
 * - 限界等級 ≈ 2.7 + 5 log₁₀ D[mm]（暗い空の目視の経験式）[APPROXIMATION]
 * - 有効な最大倍率 ≈ 2 D[mm]、最小倍率 ≈ D / 7
 */
export const WAVELENGTH_NM = 550;
export const EYE_PUPIL_MM = 7;
const RAD_TO_ARCSEC = (180 / Math.PI) * 3600;
/** 半値全幅 / σ（ガウス関数） */
export const FWHM_PER_SIGMA = 2 * Math.sqrt(2 * Math.LN2);

export interface TelescopeSetup {
  /** 口径 D [mm] */
  apertureMm: number;
  /** 対物の焦点距離 F [mm] */
  focalMm: number;
  /** 接眼レンズの焦点距離 f_e [mm] */
  eyepieceMm: number;
  /** 接眼レンズの見かけ視野 [deg] */
  afovDeg: number;
  /** シーイングの半値全幅 [arcsec]（大気の外では 0） */
  seeingArcsec: number;
  /** 中央遮蔽（副鏡の直径 / 口径、0 は屈折、ADR 0050） */
  obstruction: number;
  /** スパイダーの羽根（4 本の十字）の幅 [mm]（0 は羽根なし、ADR 0050） */
  vaneMm: number;
}

/** 範囲と既定（口径 200 mm・f/6 のニュートン式（副鏡 0.25・羽根 1 mm）、10 mm・52° のプレッスル、シーイング 2″） */
export const TELESCOPE_RANGES = {
  apertureMm: { min: 50, max: 1000, default: 200 },
  focalMm: { min: 300, max: 5000, default: 1200 },
  eyepieceMm: { min: 3, max: 40, default: 10 },
  afovDeg: { min: 40, max: 100, default: 52 },
  seeingArcsec: { min: 0.3, max: 5, default: 2 },
  obstruction: { min: 0, max: 0.5, default: 0.25 },
  vaneMm: { min: 0, max: 4, default: 1 },
} as const;

export function defaultTelescope(): TelescopeSetup {
  const r = TELESCOPE_RANGES;
  return { apertureMm: r.apertureMm.default, focalMm: r.focalMm.default, eyepieceMm: r.eyepieceMm.default, afovDeg: r.afovDeg.default, seeingArcsec: r.seeingArcsec.default, obstruction: r.obstruction.default, vaneMm: r.vaneMm.default };
}

export function clampTelescope(t: Partial<TelescopeSetup>, base: TelescopeSetup = defaultTelescope()): TelescopeSetup {
  const out = { ...base };
  for (const k of Object.keys(TELESCOPE_RANGES) as (keyof TelescopeSetup)[]) {
    const v = t[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(TELESCOPE_RANGES[k].max, Math.max(TELESCOPE_RANGES[k].min, v));
  }
  return out;
}

export interface TelescopeView {
  magnification: number;
  trueFovDeg: number;
  exitPupilMm: number;
  /** 点光源の集光力（肉眼の何倍） */
  lightGain: number;
  /** 面の明るさの肉眼に対する比（≤ 1） */
  surfaceBrightness: number;
  /** レイリーの分解能 1.22 λ/D [arcsec] */
  rayleighArcsec: number;
  /** エアリーディスクの中心の山の半値全幅 [arcsec] */
  airyFwhmArcsec: number;
  /** 星の像の半値全幅（回折とシーイング）[arcsec] */
  psfFwhmArcsec: number;
  limitingMag: number;
  maxUsefulMag: number;
  minUsefulMag: number;
}

/** atmosphere：大気のある天体の地表から見る（シーイングを入れる） */
export function telescopeView(t: TelescopeSetup, atmosphere: boolean): TelescopeView {
  const M = t.focalMm / t.eyepieceMm;
  const exit = t.apertureMm / M;
  const lambdaOverD = (WAVELENGTH_NM * 1e-9) / (t.apertureMm * 1e-3);
  const airy = 1.029 * lambdaOverD * RAD_TO_ARCSEC;
  const seeing = atmosphere ? t.seeingArcsec : 0;
  return {
    magnification: M,
    trueFovDeg: t.afovDeg / M,
    exitPupilMm: exit,
    lightGain: (t.apertureMm / EYE_PUPIL_MM) ** 2,
    surfaceBrightness: Math.min(1, (exit / EYE_PUPIL_MM) ** 2),
    rayleighArcsec: 1.22 * lambdaOverD * RAD_TO_ARCSEC,
    airyFwhmArcsec: airy,
    psfFwhmArcsec: Math.hypot(airy, seeing),
    limitingMag: 2.7 + 5 * Math.log10(t.apertureMm),
    maxUsefulMag: 2 * t.apertureMm,
    minUsefulMag: t.apertureMm / EYE_PUPIL_MM,
  };
}

/** 画面の 1 画素の角 [arcsec]（縦の画素数 heightPx に実視野 fovDeg が入る）と、星の像の σ [px] */
export function psfSigmaPx(psfFwhmArcsec: number, fovDeg: number, heightPx: number): number {
  const arcsecPerPx = (fovDeg * 3600) / Math.max(heightPx, 1);
  return psfFwhmArcsec / FWHM_PER_SIGMA / arcsecPerPx;
}

export const SCOPE_EXPOSURE_EV_RANGE = { min: -6, max: 4, default: 0 } as const;

/** 望遠鏡の露光補正 EV を範囲に丸める */
export function clampScopeExposureEv(ev: number): number {
  if (!Number.isFinite(ev)) return SCOPE_EXPOSURE_EV_RANGE.default;
  return Math.min(SCOPE_EXPOSURE_EV_RANGE.max, Math.max(SCOPE_EXPOSURE_EV_RANGE.min, ev));
}

/** 望遠鏡の露光補正を「-2.5 EV (1/5.7×)」「+2.0 EV (4×)」のように表示する */
export function formatScopeExposure(ev: number): string {
  const e = clampScopeExposureEv(ev);
  if (Math.abs(e) < 1e-6) return '0.0 EV (1×)';
  const factor = 2 ** e;
  if (factor >= 1) {
    const fText = factor >= 10 ? Math.round(factor) : Number(factor.toFixed(1));
    return `+${e.toFixed(1)} EV (${fText}×)`;
  }
  const inv = 1 / factor;
  const iText = inv >= 10 ? Math.round(inv) : Number(inv.toFixed(1));
  return `${e.toFixed(1)} EV (1/${iText}×)`;
}

/**
 * 望遠鏡の口径・限界等級・PSF ぼかしから、星空シェーダーへ渡す
 * uScopeStar = (等級持ち上げ, 限界等級, PSF ピーク補正, 0) を求める
 */
export function telescopeStarBoost(
  apertureMm: number,
  limitingMag: number,
  psfSigmaPxValue: number,
): [number, number, number, number] {
  const gainMag = Math.max(0, 5 * Math.log10(Math.max(apertureMm, EYE_PUPIL_MM) / EYE_PUPIL_MM));
  const magBoost = gainMag * 0.72;
  const s = Math.max(0, psfSigmaPxValue) / 0.62;
  const psfComp = Math.min(14, 1 + 0.65 * s * s);
  return [magBoost, limitingMag, psfComp, 0];
}
