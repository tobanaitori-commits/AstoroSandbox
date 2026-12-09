import { describe, expect, it } from 'vitest';
import {
  CAMERA_VIEWS,
  CameraPath,
  PITCH_LIMIT,
  evaluateCameraPath,
  parseCameraPath,
  serializeCameraPath,
  shortestAngleDelta,
  wrapAngle,
  type CameraKeyframe,
} from '../src/core/cameraPath';

const kf = (timeSec: number, extra: Partial<CameraKeyframe> = {}): CameraKeyframe => ({
  timeSec,
  view: 'overview',
  distance: 25,
  yaw: 0,
  pitch: 0.1,
  ...extra,
});

describe('CameraPath: keyframe management', () => {
  it('adds keyframes in time order regardless of insertion order', () => {
    const p = new CameraPath();
    p.add(kf(2));
    p.add(kf(0));
    p.add(kf(1));
    expect(p.keyframes.map((k) => k.timeSec)).toEqual([0, 1, 2]);
    expect(p.duration).toBe(2);
  });

  it('replaces a keyframe at (almost) the same time', () => {
    const p = new CameraPath();
    p.add(kf(1, { yaw: 0.1 }));
    p.add(kf(1 + 1e-9, { yaw: 0.2 }));
    expect(p.keyframes).toHaveLength(1);
    expect(p.keyframes[0].yaw).toBe(0.2);
  });

  it('removes by index and clears', () => {
    const p = new CameraPath();
    for (const t of [0, 1, 2, 3]) p.add(kf(t));
    p.removeAt(1);
    expect(p.keyframes.map((k) => k.timeSec)).toEqual([0, 2, 3]);
    p.removeAt(99); // 範囲外は無視
    expect(p.keyframes).toHaveLength(3);
    p.clear();
    expect(p.keyframes).toHaveLength(0);
    expect(p.duration).toBe(0);
  });

  it('stores copies (external mutation does not leak in)', () => {
    const p = new CameraPath();
    const k = kf(0, { target: [1, 2, 3] });
    p.add(k);
    k.yaw = 5;
    k.target![0] = 99;
    expect(p.keyframes[0].yaw).toBe(0);
    expect(p.keyframes[0].target).toEqual([1, 2, 3]);
  });

  it('rejects non-finite keyframes', () => {
    const p = new CameraPath();
    expect(() => p.add(kf(Number.NaN))).toThrow();
    expect(() => p.add(kf(0, { yaw: Number.POSITIVE_INFINITY }))).toThrow();
  });
});

describe('evaluateCameraPath: interpolation', () => {
  it('empty path → null, one keyframe → fixed value', () => {
    expect(evaluateCameraPath([], 1)).toBeNull();
    const one = [kf(1, { yaw: 0.3, distance: 40 })];
    for (const t of [-5, 0, 1, 2, 100]) {
      const e = evaluateCameraPath(one, t)!;
      expect(e.yaw).toBeCloseTo(0.3, 12);
      expect(e.distance).toBeCloseTo(40, 12);
      expect(e.timeSec).toBe(t);
    }
  });

  it('passes exactly through keyframes and clamps at the ends', () => {
    const frames = [kf(0, { yaw: 0, pitch: 0, distance: 10 }), kf(1, { yaw: 1, pitch: 0.5, distance: 20 }), kf(3, { yaw: -0.5, pitch: 0.2, distance: 80 })];
    for (const f of frames) {
      const e = evaluateCameraPath(frames, f.timeSec)!;
      expect(e.yaw).toBeCloseTo(f.yaw, 10);
      expect(e.pitch).toBeCloseTo(f.pitch, 10);
      expect(e.distance).toBeCloseTo(f.distance, 8);
    }
    expect(evaluateCameraPath(frames, -1)!.yaw).toBeCloseTo(0, 12);
    expect(evaluateCameraPath(frames, 10)!.distance).toBeCloseTo(80, 8);
  });

  it('two keyframes interpolate monotonically (no overshoot)', () => {
    const frames = [kf(0, { yaw: 0, distance: 10 }), kf(2, { yaw: 1, distance: 100 })];
    let prevYaw = -Infinity;
    let prevD = 0;
    for (let i = 0; i <= 40; i++) {
      const e = evaluateCameraPath(frames, (2 * i) / 40)!;
      expect(e.yaw).toBeGreaterThanOrEqual(prevYaw - 1e-12);
      expect(e.distance).toBeGreaterThanOrEqual(prevD - 1e-9);
      expect(e.yaw).toBeLessThanOrEqual(1 + 1e-12);
      prevYaw = e.yaw;
      prevD = e.distance;
    }
    // 距離は対数空間で補間（正値を保ち、ズームの見た目が等速）
    expect(evaluateCameraPath(frames, 1)!.distance).toBeCloseTo(Math.sqrt(10 * 100), 6);
  });

  it('is smooth (C1) across interior keyframes (Catmull-Rom tangents)', () => {
    const frames = [kf(0, { yaw: 0 }), kf(1, { yaw: 1 }), kf(2, { yaw: 0.5 }), kf(3, { yaw: 2 })];
    const h = 1e-5;
    for (const t of [1, 2]) {
      const left = (evaluateCameraPath(frames, t)!.yaw - evaluateCameraPath(frames, t - h)!.yaw) / h;
      const right = (evaluateCameraPath(frames, t + h)!.yaw - evaluateCameraPath(frames, t)!.yaw) / h;
      expect(Math.abs(left - right)).toBeLessThan(1e-3);
    }
  });

  it('yaw takes the shortest way across ±π (no 360° spin)', () => {
    const frames = [kf(0, { yaw: Math.PI - 0.1 }), kf(1, { yaw: -Math.PI + 0.1 })];
    for (let i = 0; i <= 20; i++) {
      const e = evaluateCameraPath(frames, i / 20)!;
      // 経路上は常に ±π の近く（0 付近を通らない）
      expect(Math.abs(e.yaw)).toBeGreaterThan(Math.PI - 0.1 - 1e-9);
      expect(e.yaw).toBeGreaterThan(-Math.PI);
      expect(e.yaw).toBeLessThanOrEqual(Math.PI);
    }
    expect(Math.abs(evaluateCameraPath(frames, 0.5)!.yaw)).toBeCloseTo(Math.PI, 9);
  });

  it('wrapAngle / shortestAngleDelta', () => {
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(-3 * Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(wrapAngle(0.5)).toBe(0.5);
    expect(shortestAngleDelta(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2, 12);
    expect(shortestAngleDelta(-Math.PI + 0.1, Math.PI - 0.1)).toBeCloseTo(-0.2, 12);
    expect(shortestAngleDelta(0, 1)).toBeCloseTo(1, 12);
  });

  it('clamps pitch to the camera rig limit even if the spline overshoots', () => {
    const frames = [kf(0, { pitch: 0 }), kf(1, { pitch: PITCH_LIMIT }), kf(2, { pitch: PITCH_LIMIT }), kf(3, { pitch: -PITCH_LIMIT })];
    for (let i = 0; i <= 60; i++) {
      const e = evaluateCameraPath(frames, (3 * i) / 60)!;
      expect(Math.abs(e.pitch)).toBeLessThanOrEqual(PITCH_LIMIT + 1e-12);
    }
  });

  it('interpolates the overview target vector', () => {
    const frames = [kf(0, { target: [0, 0, 0] }), kf(2, { target: [2, 4, -6] })];
    const e = evaluateCameraPath(frames, 1)!;
    expect(e.target![0]).toBeCloseTo(1, 10);
    expect(e.target![1]).toBeCloseTo(2, 10);
    expect(e.target![2]).toBeCloseTo(-3, 10);
  });
});

describe('evaluateCameraPath: view modes', () => {
  it('holds the left keyframe across a view change (no blending between different camera semantics)', () => {
    const frames = [
      kf(0, { view: 'overview', distance: 25, yaw: 0.2 }),
      kf(2, { view: 'surface', distance: 72, yaw: -1, fovDeg: 72 }),
    ];
    const mid = evaluateCameraPath(frames, 1.5)!;
    expect(mid.view).toBe('overview');
    expect(mid.distance).toBeCloseTo(25, 12);
    expect(mid.yaw).toBeCloseTo(0.2, 12);
    const after = evaluateCameraPath(frames, 2)!;
    expect(after.view).toBe('surface');
    expect(after.distance).toBeCloseTo(72, 12);
  });

  it('interpolates FOV and holds the fall start radius within each view', () => {
    for (const view of ['infall', 'split'] as const) {
      const frames = [
        kf(0, { view, distance: 80, fovDeg: 80, yaw: 0, pitch: 0, startRadius: 6 }),
        kf(1, { view, distance: 40, fovDeg: 40, yaw: 0.4, pitch: -0.2, startRadius: 6 }),
        kf(2, { view, distance: 60, fovDeg: 60, yaw: 0.1, pitch: 0.1, startRadius: 3 }),
      ];
      for (let i = 0; i <= 40; i++) {
        const t = (2 * i) / 40;
        const e = evaluateCameraPath(frames, t)!;
        expect(e.view).toBe(view);
        expect(Number.isFinite(e.distance) && e.distance > 0).toBe(true);
        expect(Number.isFinite(e.fovDeg!) && e.fovDeg! > 0).toBe(true);
        // 落下開始半径は区間の左端の値を保持（連続に変えると毎フレーム落下がリスタートするため）
        expect(e.startRadius).toBe(t < 2 ? 6 : 3);
      }
    }
  });

  it('kerr-bh views: interpolates the orbit radius logarithmically and never blends zamo with prograde', () => {
    const pro = [
      kf(0, { view: 'prograde', distance: 90, orbitRadius: 8 }),
      kf(2, { view: 'prograde', distance: 90, orbitRadius: 2 }),
    ];
    expect(evaluateCameraPath(pro, 1)!.orbitRadius).toBeCloseTo(4, 10);
    expect(parseCameraPath(serializeCameraPath(pro))).toEqual(pro);
    const mixed = [kf(0, { view: 'zamo', distance: 30 }), kf(2, { view: 'prograde', distance: 90, orbitRadius: 2 })];
    const mid = evaluateCameraPath(mixed, 1)!;
    expect(mid.view).toBe('zamo');
    expect(mid.distance).toBeCloseTo(30, 12);
    expect(mid.orbitRadius).toBeUndefined();
  });

  it('sun-showcase views: accepted, and never blended with each other', () => {
    expect(CAMERA_VIEWS).toContain('photosphere');
    expect(CAMERA_VIEWS).toContain('interior');
    const frames = [kf(0, { view: 'interior', distance: 3.6 }), kf(2, { view: 'photosphere', distance: 75 })];
    const mid = evaluateCameraPath(frames, 1)!;
    expect(mid.view).toBe('interior');
    expect(mid.distance).toBeCloseTo(3.6, 12);
    expect(parseCameraPath(serializeCameraPath(frames))).toEqual(frames);
  });

  it('compact-objects views: accepted, and never blended with each other', () => {
    for (const v of ['neutron_star', 'white_dwarf', 'brown_dwarf', 'gas_giant'] as const) expect(CAMERA_VIEWS).toContain(v);
    const frames = [kf(0, { view: 'neutron_star', distance: 5 }), kf(2, { view: 'gas_giant', distance: 8 })];
    const mid = evaluateCameraPath(frames, 1)!;
    expect(mid.view).toBe('neutron_star');
    expect(mid.distance).toBeCloseTo(5, 12);
    expect(parseCameraPath(serializeCameraPath(frames))).toEqual(frames);
  });

  it('comet-showcase views: accepted, and never blended with each other', () => {
    for (const v of ['earth_comet', 'surface_comet', 'sl9', 'chelyabinsk'] as const) expect(CAMERA_VIEWS).toContain(v);
    const frames = [kf(0, { view: 'sl9', distance: 9 }), kf(2, { view: 'surface_comet', distance: 75 })];
    const mid = evaluateCameraPath(frames, 1)!;
    expect(mid.view).toBe('sl9');
    expect(mid.distance).toBeCloseTo(9, 12);
    expect(parseCameraPath(serializeCameraPath(frames))).toEqual(frames);
  });

  it('nbody-lab views: accepted, and never blended with each other', () => {
    for (const v of ['binary_bh', 'precession', 'tde', 'three_body'] as const) expect(CAMERA_VIEWS).toContain(v);
    const frames = [kf(0, { view: 'binary_bh', distance: 55 }), kf(2, { view: 'tde', distance: 16 })];
    const mid = evaluateCameraPath(frames, 1)!;
    expect(mid.view).toBe('binary_bh');
    expect(mid.distance).toBeCloseTo(55, 12);
    expect(parseCameraPath(serializeCameraPath(frames))).toEqual(frames);
  });

  it('supernova-lab views: accepted, and never blended with each other', () => {
    for (const v of ['sn1987a', 'type_ia', 'light_echo'] as const) expect(CAMERA_VIEWS).toContain(v);
    const frames = [kf(0, { view: 'sn1987a', distance: 10 }), kf(2, { view: 'light_echo', distance: 30 })];
    const mid = evaluateCameraPath(frames, 1)!;
    expect(mid.view).toBe('sn1987a');
    expect(mid.distance).toBeCloseTo(10, 12);
    expect(parseCameraPath(serializeCameraPath(frames))).toEqual(frames);
  });

  it('JSON round-trips every view mode', () => {
    const frames: CameraKeyframe[] = CAMERA_VIEWS.map((view, i) => ({
      timeSec: i * 1.5,
      view,
      distance: 20 + i,
      yaw: -3 + i,
      pitch: 0.1 * i,
      target: [i, 1 - i, 0.5],
      position: [1, 2, 3 + i],
      fovDeg: 50 + i,
      ...(view === 'infall' || view === 'split' ? { startRadius: 4 + i } : {}),
    }));
    const json = serializeCameraPath(frames);
    expect(parseCameraPath(json)).toEqual(frames);
    const p = CameraPath.fromJSON(new CameraPath(frames).toJSON());
    expect(p.keyframes).toEqual(frames);
  });

  it('parseCameraPath drops invalid entries safely', () => {
    const json = JSON.stringify({
      version: 1,
      keyframes: [
        { timeSec: 0, view: 'overview', distance: 25, yaw: 0, pitch: 0 },
        { timeSec: 1, view: 'warp-drive', distance: 25, yaw: 0, pitch: 0 },
        { timeSec: 'x', view: 'overview', distance: 25, yaw: 0, pitch: 0 },
        { timeSec: 2, view: 'surface', distance: -1, yaw: 0, pitch: 0 },
        null,
      ],
    });
    const out = parseCameraPath(json);
    expect(out).toHaveLength(1);
    expect(out[0].timeSec).toBe(0);
    expect(parseCameraPath('not json')).toEqual([]);
    expect(parseCameraPath('{"keyframes": 3}')).toEqual([]);
  });
});
