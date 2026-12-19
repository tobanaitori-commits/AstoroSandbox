/**
 * 星空の見え方の調整（ユーザーの要望 2026-12-12）：星の明るさ・星の大きさ・天の川（と暗い星・星雲）の明るさ・天の川のコントラスト。
 * 既定（すべて「肉眼」）は物理の表示の尺度のまま。動かすと見やすさのための表現になる [ILLUSTRATIVE]。
 * シェーダーへは vec4 uSkyTune（skyCatalogGpu の共有の uniform）で渡す。既定が (0,0,0,0) になるように並べるので、
 * 値を設定しない実験・マテリアルは今までと同じ絵になる。
 *   x = 星の明るさ [等級]（正で明るい）。表示の明るさは 10^(0.4 γ x) 倍（γ = STAR_MAG_GAMMA）
 *   y = 星の大きさの倍率 − 1（点の広がりと、明るい星のにじみの上限）
 *   z = log₂（天の川の明るさの倍率）
 *   w = 天の川のコントラストの指数（0 で今まで。輝度 / 基準の w 乗を掛ける）
 */
export interface SkyTune {
  starMag: number;
  starSize: number;
  milkyWay: number;
  contrast: number;
}

export const SKY_TUNE_DEFAULT: SkyTune = { starMag: 0, starSize: 1, milkyWay: 1, contrast: 0 };

/** 「写真のような星空」：長時間露光の写真の見え方に寄せた組み合わせ [ILLUSTRATIVE] */
export const SKY_TUNE_PHOTO: SkyTune = { starMag: 1, starSize: 1.3, milkyWay: 4, contrast: 0.6 };

export const SKY_TUNE_RANGES = {
  starMag: [-2, 3],
  starSize: [0.5, 2],
  milkyWay: [0.25, 16],
  contrast: [0, 1.5],
} as const satisfies Record<keyof SkyTune, readonly [number, number]>;

/** 天の川のコントラストの基準の輝度（表示の単位。手続きの天の川の円盤 ~0.08・バルジ ~0.3 の間）[ILLUSTRATIVE] */
export const SKY_TUNE_CONTRAST_REF = 0.05;
/** コントラストで掛ける倍率の上限（キューブマップに焼いた明るい天体が跳ね上がらないように） */
export const SKY_TUNE_CONTRAST_MAX = 8;

const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

export function clampSkyTune(t: Partial<SkyTune>, base: SkyTune = SKY_TUNE_DEFAULT): SkyTune {
  const pick = (k: keyof SkyTune) => {
    const v = t[k];
    return typeof v === 'number' && Number.isFinite(v) ? clamp(v, SKY_TUNE_RANGES[k]) : base[k];
  };
  return { starMag: pick('starMag'), starSize: pick('starSize'), milkyWay: pick('milkyWay'), contrast: pick('contrast') };
}

/** uSkyTune の値（既定で 0,0,0,0） */
export function skyTuneVector(t: SkyTune): [number, number, number, number] {
  return [t.starMag, t.starSize - 1, Math.log2(t.milkyWay), t.contrast];
}

/** 天の川の画素に掛ける倍率（シェーダーの p1Sky と同じ式）。lum は輝度（表示の単位） */
export function milkyWayTuneFactor(lum: number, t: SkyTune): number {
  const c = t.contrast > 0 ? Math.min(SKY_TUNE_CONTRAST_MAX, (Math.max(lum, 1e-8) / SKY_TUNE_CONTRAST_REF) ** t.contrast) : 1;
  return t.milkyWay * c;
}
