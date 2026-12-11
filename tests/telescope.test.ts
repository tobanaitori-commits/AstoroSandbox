import { describe, expect, it } from 'vitest';
import { FWHM_PER_SIGMA, TELESCOPE_RANGES, clampTelescope, defaultTelescope, psfSigmaPx, telescopeView } from '../src/physics/telescope';

describe('望遠鏡の光学（ADR 0046）', () => {
  it('既定（口径 200 mm・F 1200 mm・10 mm・52°）：120 倍、実視野 0.433°、射出瞳 1.67 mm', () => {
    const v = telescopeView(defaultTelescope(), true);
    expect(v.magnification).toBeCloseTo(120, 9);
    expect(v.trueFovDeg).toBeCloseTo(52 / 120, 9);
    expect(v.exitPupilMm).toBeCloseTo(200 / 120, 9);
    expect(v.surfaceBrightness).toBeCloseTo((200 / 120 / 7) ** 2, 9);
    expect(v.lightGain).toBeCloseTo((200 / 7) ** 2, 9);
  });

  it('レイリーの分解能 1.22 λ/D：口径 100 mm で 1.38″（λ = 550 nm）。限界等級 2.7 + 5 log D', () => {
    const v = telescopeView(clampTelescope({ apertureMm: 100 }), false);
    expect(v.rayleighArcsec).toBeCloseTo(1.384, 3);
    expect(v.airyFwhmArcsec).toBeCloseTo(1.167, 3);
    expect(v.limitingMag).toBeCloseTo(12.7, 9);
    // 大気の外ではシーイングなし
    expect(v.psfFwhmArcsec).toBeCloseTo(v.airyFwhmArcsec, 12);
  });

  it('地表ではシーイングと回折の二乗和。大きな口径ではシーイングが決める', () => {
    const v = telescopeView(clampTelescope({ apertureMm: 1000, seeingArcsec: 2 }), true);
    expect(v.psfFwhmArcsec).toBeCloseTo(Math.hypot(v.airyFwhmArcsec, 2), 12);
    expect(v.psfFwhmArcsec).toBeLessThan(2.01);
  });

  it('射出瞳が 7 mm を超えても面は肉眼より明るくならない。範囲の外は切る', () => {
    const v = telescopeView(clampTelescope({ apertureMm: 300, focalMm: 1200, eyepieceMm: 40 }), true);
    expect(v.exitPupilMm).toBeCloseTo(10, 9);
    expect(v.surfaceBrightness).toBe(1);
    const c = clampTelescope({ apertureMm: 5, eyepieceMm: 100, seeingArcsec: Number.NaN });
    expect(c.apertureMm).toBe(50);
    expect(c.eyepieceMm).toBe(40);
    expect(c.seeingArcsec).toBe(2);
  });

  it('星の像の σ [px]：半値全幅 / 2.355 / (1 画素の角)', () => {
    // 0.1° を 900 画素 → 0.4″/px。半値全幅 2″ → σ = 2 / 2.3548 / 0.4
    expect(psfSigmaPx(2, 0.1, 900)).toBeCloseTo(2 / FWHM_PER_SIGMA / 0.4, 9);
  });
});

describe('シーンの display.telescope', () => {
  it('読み込みで範囲に収め、シーンコードを往復する', async () => {
    const { parseScene, emptyScene, serializeScene } = await import('../src/world/scene');
    const { encodeSceneCode, decodeSceneCode } = await import('../src/world/sceneCode');
    const raw = serializeScene(emptyScene());
    raw.display = { telescope: { apertureMm: 5000, focalMm: 1200, eyepieceMm: 10, afovDeg: 52, seeingArcsec: 1, erect: true } };
    const doc = parseScene(raw);
    expect(doc.display?.telescope?.apertureMm).toBe(TELESCOPE_RANGES.apertureMm.max);
    expect(doc.display?.telescope?.erect).toBe(true);
    const back = decodeSceneCode(encodeSceneCode(doc));
    expect(back?.display?.telescope).toEqual(doc.display?.telescope);
    expect(parseScene(serializeScene(emptyScene())).display?.telescope).toBeUndefined();
  });
});
