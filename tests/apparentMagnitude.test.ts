// 見かけの等級（ADR 0042 追記）：既知の値と比べる
import { describe, expect, it } from 'vitest';
import { absoluteMagnitude, hgPhase, lambertPhase, reflectedMagnitude, satelliteMagnitude } from '../src/physics/apparentMagnitude';

describe('見かけの等級', () => {
  it('木星の H ≈ −9.4（直径 139,822 km・幾何アルベド 0.538）、衝（r 5.2・Δ 4.2 au）で約 −2.7 等', () => {
    const H = absoluteMagnitude(139822, 0.538);
    expect(H).toBeCloseTo(-9.4, 1);
    expect(reflectedMagnitude(H, 5.2, 4.2, 0, 'lambert')).toBeCloseTo(-2.7, 0);
  });
  it('セレス（直径 939 km・0.09）の H ≈ 3.3〜3.5、衝（r 2.55・Δ 1.6）で 7 等前後（肉眼では見えない）', () => {
    const H = absoluteMagnitude(939, 0.09);
    expect(H).toBeGreaterThan(3.2);
    expect(H).toBeLessThan(3.6);
    const m = reflectedMagnitude(H, 2.55, 1.6, 0.05, 'hg');
    expect(m).toBeGreaterThan(6.5);
    expect(m).toBeLessThan(7.6);
  });
  it('海王星（直径 49,528 km・0.442、r 30・Δ 29）は 7.8 等前後（肉眼では見えない）', () => {
    const m = reflectedMagnitude(absoluteMagnitude(49528, 0.442), 30, 29, 0.01, 'lambert');
    expect(m).toBeGreaterThan(7.5);
    expect(m).toBeLessThan(8.1);
  });
  it('位相関数は 0° で 1、角が大きいほど暗い', () => {
    expect(lambertPhase(0)).toBeCloseTo(1, 12);
    expect(hgPhase(0)).toBeCloseTo(1, 12);
    expect(lambertPhase(Math.PI / 2)).toBeCloseTo(1 / Math.PI, 12);
    expect(hgPhase(1)).toBeLessThan(hgPhase(0.5));
  });
  it('ISS は真上（高度 420 km・位相角 60°）で約 −3.9 等（最も明るい通過の観測は −3.9 前後）', () => {
    const m = satelliteMagnitude(-1.3, 420, Math.PI / 3);
    expect(m).toBeLessThan(-3.5);
    expect(m).toBeGreaterThan(-4.2);
  });
});
