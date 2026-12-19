// 空と地上の見え方（ADR 0066・0067）：表示モード 1 つ・スライダーとシェーダーの値の対応・光害
import { describe, expect, it } from 'vitest';
import {
  LIGHT_POLLUTION_CITY,
  SKY_LOOK_DEFAULT,
  SKY_LOOK_GUIDE,
  SKY_LOOK_MODES,
  SKY_LOOK_NAKED,
  SKY_LOOK_PHOTO,
  SKY_LOOK_PRESETS,
  SKY_LOOK_RANGES,
  clampSkyLook,
  defaultLightPollution,
  lightPollutionSkyFactor,
  milkyWayDetailFactor,
  mwLiftFactor,
  mwWarmTint,
  nightMwVector,
  nightGroundVector,
  nightSky2Vector,
  nightSkyVector,
  saturate,
  skyLookModeOf,
  skyTuneOf,
  starHaloWeight,
} from '../src/render/raytracer/nightLook';
import { SKY_TUNE_DEFAULT, skyTuneVector } from '../src/render/raytracer/skyTune';

describe('表示モード', () => {
  it('肉眼リアルは星空の uniform がすべて 0（物理の尺度のまま）。山並みは風景なので出す', () => {
    expect(skyTuneVector(skyTuneOf(SKY_LOOK_NAKED))).toEqual(skyTuneVector(SKY_TUNE_DEFAULT));
    expect(nightSkyVector(SKY_LOOK_NAKED)).toEqual([0, 0, 0, 0]);
    expect(nightSky2Vector(SKY_LOOK_NAKED, 0)).toEqual([0, 0, 0, 0]);
    expect(nightMwVector(SKY_LOOK_NAKED)).toEqual([0, 0, 0, 0]);
    const g = nightGroundVector(SKY_LOOK_NAKED);
    expect(g[0]).toBeGreaterThan(0);
    expect(g.slice(1)).toEqual([0, 0, 0]);
  });
  it('既定は星景写真。モードは 3 つで、どれも範囲の中', () => {
    expect(SKY_LOOK_DEFAULT).toBe(SKY_LOOK_PHOTO);
    expect(SKY_LOOK_MODES).toEqual(['naked', 'photo', 'guide']);
    for (const m of SKY_LOOK_MODES) {
      const p = SKY_LOOK_PRESETS[m];
      expect(skyLookModeOf(p)).toBe(m);
      for (const k of Object.keys(SKY_LOOK_RANGES) as (keyof typeof SKY_LOOK_RANGES)[]) {
        const [lo, hi] = SKY_LOOK_RANGES[k];
        expect(p[k]).toBeGreaterThanOrEqual(lo);
        expect(p[k]).toBeLessThanOrEqual(hi);
      }
    }
  });
  it('星景写真の値はスライダーの右端ではない（もっと強くする余白がある）', () => {
    for (const k of Object.keys(SKY_LOOK_RANGES) as (keyof typeof SKY_LOOK_RANGES)[])
      expect(SKY_LOOK_PHOTO[k]).toBeLessThan(SKY_LOOK_RANGES[k][1]);
  });
  it('1 本動かすとモードの表示は外れる', () => {
    expect(skyLookModeOf({ ...SKY_LOOK_PHOTO, fog: 1.5 })).toBeNull();
  });
  it('観測ガイドは光条なし・明るい星を強め・地平線を低く', () => {
    expect(SKY_LOOK_GUIDE.spikes).toBe(0);
    expect(SKY_LOOK_GUIDE.starMag).toBeGreaterThan(SKY_LOOK_PHOTO.starMag);
    expect(SKY_LOOK_GUIDE.mountains).toBeLessThan(SKY_LOOK_PHOTO.mountains);
  });
  it('範囲の外・数でない値は丸める／もとの値のまま', () => {
    const t = clampSkyLook({ starGlow: 99, fog: -3, mwSaturation: Number.NaN });
    expect(t.starGlow).toBe(SKY_LOOK_RANGES.starGlow[1]);
    expect(t.fog).toBe(SKY_LOOK_RANGES.fog[0]);
    expect(t.mwSaturation).toBe(SKY_LOOK_DEFAULT.mwSaturation);
  });
});

describe('スライダーとシェーダーの値', () => {
  it('天の川の濃さ v は明るさ 5^v・コントラスト 0.3 v・細部 v を一緒に動かす（ADR 0070 でコントラストを半分に）', () => {
    const t = skyTuneOf({ ...SKY_LOOK_PHOTO, mwStrength: 1.5 });
    expect(t.milkyWay).toBeCloseTo(5 ** 1.5, 12);
    expect(t.contrast).toBeCloseTo(0.45, 12);
    expect(nightSkyVector({ ...SKY_LOOK_PHOTO, mwStrength: 1.5 })[2]).toBe(1.5);
  });
  it('夜空の青み：色の寄せは 1 まで、地平線の青い光は 2 まで', () => {
    const v = { ...SKY_LOOK_PHOTO, skyBlue: 1.8 };
    expect(nightSkyVector(v)[3]).toBe(1);
    expect(nightGroundVector(v)[1]).toBe(1.8);
  });
  it('地面の明るさと水面の反射は別の値', () => {
    const v = { ...SKY_LOOK_PHOTO, groundLight: 1.7, water: 0.2 };
    expect(nightGroundVector(v)[2]).toBe(1.7);
    expect(nightSky2Vector(v, 0)[3]).toBe(0.2);
  });
});

describe('星のにじみ', () => {
  it('3.5 等より暗い星にはつかず、明るい星ほど強い', () => {
    expect(starHaloWeight(4, 1)).toBe(0);
    expect(starHaloWeight(3.5, 1)).toBe(0);
    expect(starHaloWeight(2, 1)).toBeGreaterThan(0);
    expect(starHaloWeight(0, 1)).toBeGreaterThan(starHaloWeight(2, 1));
    expect(starHaloWeight(-1.5, 1)).toBeCloseTo(1, 6);
    expect(starHaloWeight(0, 0)).toBe(0);
  });
});

describe('天の川', () => {
  it('彩度：灰色は変わらず、色は強まる（負にならない）', () => {
    expect(saturate([0.3, 0.3, 0.3], 0.8)).toEqual([0.3, 0.3, 0.3].map((v) => expect.closeTo(v, 12)));
    const c = saturate([0.4, 0.3, 0.2], 1);
    expect(c[0] - c[2]).toBeGreaterThan(0.2);
    expect(Math.min(...saturate([1, 0, 0], 2))).toBeGreaterThanOrEqual(0);
  });
  it('細部：周りより暗い所（暗黒帯）はより暗く、明るい所は明るく。周りと同じなら 1', () => {
    expect(milkyWayDetailFactor(0.1, 0.1, 1)).toBeCloseTo(1, 12);
    expect(milkyWayDetailFactor(0.05, 0.1, 1)).toBeLessThan(1);
    expect(milkyWayDetailFactor(0.2, 0.1, 1)).toBeGreaterThan(1);
    expect(milkyWayDetailFactor(1e-9, 0.1, 2)).toBeGreaterThanOrEqual(0.25);
    expect(milkyWayDetailFactor(10, 0.1, 2)).toBeLessThanOrEqual(4);
    expect(milkyWayDetailFactor(0.05, 0.1, 0)).toBe(1);
  });
});

describe('光害（ADR 0067）', () => {
  it('風景の初期値：都市は 0.8、水平線・高原と湖畔・森林は 0〜0.15（風景と空の明るさは別の値、ADR 0068）', () => {
    expect(defaultLightPollution('city')).toBe(LIGHT_POLLUTION_CITY);
    expect(LIGHT_POLLUTION_CITY).toBe(0.8);
    for (const l of ['horizon', 'ocean', 'lake', 'forest', 'observatory', undefined] as const) {
      expect(defaultLightPollution(l)).toBeGreaterThanOrEqual(0);
      expect(defaultLightPollution(l)).toBeLessThanOrEqual(0.15);
    }
    expect(defaultLightPollution('ocean')).toBe(0);
    expect(defaultLightPollution('observatory')).toBe(0);
  });
  it('空の明るさ（自然の夜空の何倍を足すか）：0 で 0、単調に増え、都市の初期値で約 18 倍（都市の郊外〜市街、Bortle 7）', () => {
    expect(lightPollutionSkyFactor(0)).toBe(0);
    let prev = -1;
    for (let x = 0; x <= 1.0001; x += 0.1) {
      const v = lightPollutionSkyFactor(x);
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
    expect(lightPollutionSkyFactor(LIGHT_POLLUTION_CITY)).toBeGreaterThan(12);
    expect(lightPollutionSkyFactor(LIGHT_POLLUTION_CITY)).toBeLessThan(25);
    expect(lightPollutionSkyFactor(1)).toBeGreaterThan(30);
  });
  it('光害はモードに関わらずそのまま渡す（uNightSky2.z）', () => {
    expect(nightSky2Vector(SKY_LOOK_NAKED, 0.7)[2]).toBe(0.7);
  });
});

describe('天の川の明るさと色調（ADR 0070）', () => {
  it('星景写真は淡い部分の持ち上げ・暖色の色調・強い彩度。肉眼リアルは 0', () => {
    expect(SKY_LOOK_PHOTO.mwLift).toBeGreaterThan(0);
    expect(SKY_LOOK_PHOTO.mwWarmth).toBeGreaterThan(0);
    expect(SKY_LOOK_PHOTO.mwSaturation).toBeGreaterThanOrEqual(2);
    expect(SKY_LOOK_NAKED.mwLift).toBe(0);
    expect(SKY_LOOK_NAKED.mwWarmth).toBe(0);
    expect(nightMwVector(SKY_LOOK_PHOTO)).toEqual([SKY_LOOK_PHOTO.mwLift, SKY_LOOK_PHOTO.mwWarmth, 0, 0]);
  });
  it('持ち上げ：淡いほど強く（0 で 1 + s 倍）、明るい所は 1 倍に近づく。s = 0 なら 1', () => {
    expect(mwLiftFactor(0, 2)).toBeCloseTo(3, 12);
    let prev = Infinity;
    for (const L of [0, 0.01, 0.05, 0.2, 1, 10]) {
      const f = mwLiftFactor(L, 2);
      expect(f).toBeLessThanOrEqual(prev);
      expect(f).toBeGreaterThanOrEqual(1);
      prev = f;
    }
    expect(mwLiftFactor(10, 2)).toBeLessThan(1.05);
    expect(mwLiftFactor(0.05, 0)).toBe(1);
  });
  it('持ち上げても明るさの順は入れ替わらない（L × 倍率が単調に増える）', () => {
    let prev = -1;
    for (let L = 0; L < 2; L += 0.01) {
      const v = L * mwLiftFactor(L, 3);
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
  });
  it('色調：暗い背景は無彩色のまま、淡い所（暗黒帯・外側）は茶色、明るい所（中心）はクリーム色。輝度は変えない。w = 0 なら白', () => {
    const lum = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const lo = mwWarmTint(0.02, 1);
    const hi = mwWarmTint(1, 1);
    expect(lo[0]).toBeGreaterThan(lo[1]);
    expect(lo[1]).toBeGreaterThan(lo[2]);
    expect(hi[0]).toBeGreaterThan(hi[2]);
    expect(lo[0] / lo[2]).toBeGreaterThan(hi[0] / hi[2]);
    expect(lum(lo)).toBeCloseTo(1, 6);
    expect(lum(hi)).toBeCloseTo(1, 6);
    expect(mwWarmTint(0.3, 0)).toEqual([1, 1, 1]);
    // 星のない暗い背景（ほぼ 0）は色を付けない（黒い空が茶色くならない）
    mwWarmTint(0, 1).forEach((v) => expect(v).toBeCloseTo(1, 6));
  });
});
