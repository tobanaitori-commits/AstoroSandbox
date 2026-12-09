import type { Float64Vec3 } from './floatingOrigin';

/**
 * キーフレームカメラパス（SPEC §9.2：カメラパスの記録・再生、Milestone 1C）。
 *
 * キーフレームはカメラリグ（OrbitCameraRig）と視点モードの状態をそのまま持つ：
 *   - overview：yaw / pitch = 注視点まわりの方位角・仰角 [rad]、distance = 注視点までの距離 [実験の長さ単位, bh-showcase は R_s]
 *   - surface / infall / split：yaw / pitch = 視線の方位角・仰角 [rad]、distance = 視野角 [deg]（リグの distance を FOV に流用）
 *   - zamo（kerr-bh）：overview と同じ（距離の単位は r_g = GM/c²）
 *   - prograde（kerr-bh）：yaw / pitch = 視線、distance = 視野角 [deg]、orbitRadius = 軌道半径 [r_g]（対数空間で補間）
 *   - overview（sun-showcase）：同上（距離の単位は R_sun）／ interior（sun-showcase）：overview と同じ意味
 *   - photosphere（sun-showcase）：yaw / pitch = 視線、distance = 視野角 [deg]
 *   - neutron_star / white_dwarf / brown_dwarf / gas_giant（compact-objects）：overview と同じ
 *     （距離の単位は各天体の半径。ガス惑星は赤道半径）
 *   - earth_comet / sl9 / chelyabinsk（comet-showcase）：overview と同じ（距離の単位は地球半径 / 木星半径 / 10 km）
 *   - surface_comet（comet-showcase）：yaw / pitch = 視線、distance = 視野角 [deg]
 *   - binary_bh / precession / tde / three_body（nbody-lab）：overview と同じ
 *     （距離の単位は GM/c² / 軌道長半径 / 潮汐半径 / 系の長さ単位）
 *   - sn1987a / type_ia / light_echo（supernova-lab）：overview と同じ
 *     （距離の単位は赤道リング半径 / 表示単位 / ly）
 *   - stellar_system（stellar-evolution）：overview と同じ（距離の単位は AU）
 *   - wormhole（wormhole-lab）：overview と同じ（距離 = カメラの |ℓ|、単位は喉の半径 ρ。喉のどちら側かは記録しない）
 *
 * 補間（evaluateCameraPath）：
 *   - 同じ視点モードが続く区間内は、非一様ノットの Catmull-Rom 接線（m_i = (p_{i+1} − p_{i−1}) / (t_{i+1} − t_{i−1})）による
 *     3 次エルミート補間（C¹ 連続）。区間の端（パスの端・視点モードの切替点）では片側差分 (p₁ − p₀)/(t₁ − t₀) を使う。
 *     したがってキーフレームが 2 個だけの区間は厳密に線形（オーバーシュートしない）。
 *     参考：E. Catmull & R. Rom (1974), "A class of local interpolating splines"。
 *   - yaw は区間内で最短角になるよう ±2π を足して展開（unwrap）してから補間し、結果を (−π, π] に戻す
 *     → −π / +π を跨いでも反対回りに 360° 回転しない。
 *   - distance は対数空間で補間（常に正、ズームが等比で進むので見た目が等速）。
 *   - pitch はリグと同じ ±(π/2 − 10⁻³) にクランプ（スプラインのオーバーシュート対策）。
 *   - 視点モードが異なるキーフレーム同士は意味の異なる量（距離 vs 視野角）なので混ぜない：
 *     区間 [t_i, t_{i+1}) では左端 i の値を保持し、t_{i+1} で切り替わる（ステップ）。
 *   - 落下開始半径 startRadius も区間の左端の値を保持する（連続に変えると毎フレーム落下がリスタートしてしまうため）。
 */

export const CAMERA_VIEWS = [
  'overview',
  'surface',
  'infall',
  'split',
  'clocks',
  'zamo',
  'prograde',
  'photosphere',
  'interior',
  'neutron_star',
  'white_dwarf',
  'brown_dwarf',
  'gas_giant',
  'earth_comet',
  'surface_comet',
  'sl9',
  'chelyabinsk',
  'binary_bh',
  'precession',
  'tde',
  'three_body',
  'sn1987a',
  'type_ia',
  'light_echo',
  'stellar_system',
  'wormhole',
  'sandbox',
] as const;
export type CameraViewMode = (typeof CAMERA_VIEWS)[number];

/** リグ（OrbitCameraRig.rotate）と同じ仰角の上限 [rad] */
export const PITCH_LIMIT = Math.PI / 2 - 1e-3;

/** 同時刻とみなすキーフレーム時刻の差 [s] */
const SAME_TIME_EPS = 1e-6;

export interface CameraKeyframe {
  /** 映像時刻 [s]（撮影開始 = 0） */
  timeSec: number;
  view: CameraViewMode;
  /** overview：注視点までの距離／その他：視野角 [deg]（OrbitCameraRig.distance と同じ意味, > 0） */
  distance: number;
  /** 方位角 [rad] */
  yaw: number;
  /** 仰角 [rad] */
  pitch: number;
  /** 注視点（overview, float64 ワールド座標） */
  target?: Float64Vec3;
  /** 観測者の位置（記録時の参考値, float64 ワールド座標）。適用時は yaw / pitch / distance / target から再計算される。 */
  position?: Float64Vec3;
  /** 視野角 [deg]（参考値・HUD 表示用） */
  fovDeg?: number;
  /** 落下・分割の開始半径 [R_s]（区間内では保持） */
  startRadius?: number;
  /** kerr-bh の順行軌道の半径 [r_g]（連続に補間） */
  orbitRadius?: number;
}

/** 角度を (−π, π] に折り返す（範囲内の値はそのまま返し、丸め誤差を足さない） */
export function wrapAngle(a: number): number {
  if (a > -Math.PI && a <= Math.PI) return a;
  const twoPi = 2 * Math.PI;
  let x = (a + Math.PI) % twoPi;
  if (x <= 0) x += twoPi;
  return x - Math.PI;
}

/** from → to の最短の回転角（(−π, π]） */
export function shortestAngleDelta(from: number, to: number): number {
  return wrapAngle(to - from);
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function sanitizeVec3(v: unknown): Float64Vec3 | undefined {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(isFiniteNumber)) return undefined;
  return [v[0], v[1], v[2]];
}

/** 不正な値を含むキーフレームは null（JSON 読み込み・URL 等の外部入力用） */
export function sanitizeKeyframe(x: unknown): CameraKeyframe | null {
  if (x === null || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  if (!isFiniteNumber(o.timeSec) || o.timeSec < 0) return null;
  if (typeof o.view !== 'string' || !(CAMERA_VIEWS as readonly string[]).includes(o.view)) return null;
  if (!isFiniteNumber(o.distance) || o.distance <= 0) return null;
  if (!isFiniteNumber(o.yaw) || !isFiniteNumber(o.pitch)) return null;
  const out: CameraKeyframe = { timeSec: o.timeSec, view: o.view as CameraViewMode, distance: o.distance, yaw: o.yaw, pitch: o.pitch };
  const target = sanitizeVec3(o.target);
  if (target) out.target = target;
  const position = sanitizeVec3(o.position);
  if (position) out.position = position;
  if (isFiniteNumber(o.fovDeg) && o.fovDeg > 0) out.fovDeg = o.fovDeg;
  if (isFiniteNumber(o.startRadius) && o.startRadius > 0) out.startRadius = o.startRadius;
  if (isFiniteNumber(o.orbitRadius) && o.orbitRadius > 0) out.orbitRadius = o.orbitRadius;
  return out;
}

function cloneKeyframe(k: CameraKeyframe): CameraKeyframe {
  const out: CameraKeyframe = { timeSec: k.timeSec, view: k.view, distance: k.distance, yaw: k.yaw, pitch: k.pitch };
  if (k.target) out.target = [k.target[0], k.target[1], k.target[2]];
  if (k.position) out.position = [k.position[0], k.position[1], k.position[2]];
  if (k.fovDeg !== undefined) out.fovDeg = k.fovDeg;
  if (k.startRadius !== undefined) out.startRadius = k.startRadius;
  if (k.orbitRadius !== undefined) out.orbitRadius = k.orbitRadius;
  return out;
}

/** 時刻順に並べたコピー（同時刻は後のものを優先） */
export function sortKeyframes(frames: readonly CameraKeyframe[]): CameraKeyframe[] {
  const out: CameraKeyframe[] = [];
  for (const f of frames) {
    const i = out.findIndex((o) => Math.abs(o.timeSec - f.timeSec) < SAME_TIME_EPS);
    if (i >= 0) out[i] = cloneKeyframe(f);
    else out.push(cloneKeyframe(f));
  }
  return out.sort((a, b) => a.timeSec - b.timeSec);
}

/** キーフレームの集合（UI の記録・削除・全消去用） */
export class CameraPath {
  private frames: CameraKeyframe[] = [];

  constructor(frames: readonly CameraKeyframe[] = []) {
    for (const f of frames) this.add(f);
  }

  get keyframes(): readonly CameraKeyframe[] {
    return this.frames;
  }

  /** 最後のキーフレームの時刻 [s]（空なら 0） */
  get duration(): number {
    return this.frames.length > 0 ? this.frames[this.frames.length - 1].timeSec : 0;
  }

  /** 追加（時刻順に挿入。ほぼ同時刻のキーフレームは置き換え） */
  add(frame: CameraKeyframe): void {
    const k = sanitizeKeyframe(frame);
    if (!k) throw new RangeError('invalid camera keyframe');
    this.frames = sortKeyframes([...this.frames, k]);
  }

  removeAt(index: number): void {
    if (index < 0 || index >= this.frames.length) return;
    this.frames = this.frames.filter((_, i) => i !== index);
  }

  clear(): void {
    this.frames = [];
  }

  toJSON(): string {
    return serializeCameraPath(this.frames);
  }

  static fromJSON(json: string): CameraPath {
    return new CameraPath(parseCameraPath(json));
  }
}

export function serializeCameraPath(frames: readonly CameraKeyframe[]): string {
  return JSON.stringify({ version: 1, keyframes: frames.map(cloneKeyframe) });
}

/** JSON → キーフレーム列（不正なエントリは捨てる。全体が壊れていれば空配列） */
export function parseCameraPath(json: string): CameraKeyframe[] {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return [];
  }
  const list = data !== null && typeof data === 'object' ? (data as { keyframes?: unknown }).keyframes : undefined;
  if (!Array.isArray(list)) return [];
  const out: CameraKeyframe[] = [];
  for (const x of list) {
    const k = sanitizeKeyframe(x);
    if (k) out.push(k);
  }
  return sortKeyframes(out);
}

/** 3 次エルミート補間（区間長 h、正規化パラメータ s ∈ [0,1]） */
function hermite(p0: number, p1: number, m0: number, m1: number, h: number, s: number): number {
  const s2 = s * s;
  const s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * h * m0 + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * h * m1;
}

/**
 * 同じ視点モードが連続する run [lo, hi] の中で、チャンネル値 values[j]（j = lo..hi）を区間 i（i, i+1）上で補間する。
 */
function splineChannel(times: readonly number[], values: readonly number[], lo: number, hi: number, i: number, t: number): number {
  const tangent = (j: number): number => {
    if (j > lo && j < hi) return (values[j + 1] - values[j - 1]) / (times[j + 1] - times[j - 1]);
    if (j === lo) return (values[lo + 1] - values[lo]) / (times[lo + 1] - times[lo]);
    return (values[hi] - values[hi - 1]) / (times[hi] - times[hi - 1]);
  };
  const h = times[i + 1] - times[i];
  const s = Math.min(1, Math.max(0, (t - times[i]) / h));
  return hermite(values[i], values[i + 1], tangent(i), tangent(i + 1), h, s);
}

/**
 * 時刻 timeSec [s] のカメラ状態。キーフレームが空なら null、1 個なら固定値、範囲外は端点の値（クランプ）。
 * frames は時刻順である必要はない（内部でソート済みとして扱うため、CameraPath.keyframes をそのまま渡すのが確実）。
 */
export function evaluateCameraPath(framesIn: readonly CameraKeyframe[], timeSec: number): CameraKeyframe | null {
  if (framesIn.length === 0) return null;
  const frames = isSorted(framesIn) ? framesIn : sortKeyframes(framesIn);
  const n = frames.length;
  const at = (k: CameraKeyframe): CameraKeyframe => ({ ...cloneKeyframe(k), timeSec, yaw: wrapAngle(k.yaw), pitch: clampPitch(k.pitch) });
  if (n === 1 || timeSec <= frames[0].timeSec) return at(frames[0]);
  if (timeSec >= frames[n - 1].timeSec) return at(frames[n - 1]);

  // 区間 i：frames[i].timeSec ≤ t < frames[i+1].timeSec
  let i = 0;
  while (i < n - 2 && timeSec >= frames[i + 1].timeSec) i++;
  const a = frames[i];
  const b = frames[i + 1];
  // 視点モードが変わる区間は左端を保持（ステップ）
  if (a.view !== b.view) return at(a);

  // 同じ視点モードが続く run [lo, hi]
  let lo = i;
  while (lo > 0 && frames[lo - 1].view === a.view) lo--;
  let hi = i + 1;
  while (hi < n - 1 && frames[hi + 1].view === a.view) hi++;

  const times = frames.map((f) => f.timeSec);
  // yaw：run 内で最短角になるよう展開
  const yaw = frames.map((f) => f.yaw);
  for (let j = lo + 1; j <= hi; j++) yaw[j] = yaw[j - 1] + shortestAngleDelta(frames[j - 1].yaw, frames[j].yaw);
  const pitch = frames.map((f) => f.pitch);
  const logDist = frames.map((f) => Math.log(f.distance));

  const out: CameraKeyframe = {
    timeSec,
    view: a.view,
    yaw: wrapAngle(splineChannel(times, yaw, lo, hi, i, timeSec)),
    pitch: clampPitch(splineChannel(times, pitch, lo, hi, i, timeSec)),
    distance: Math.exp(splineChannel(times, logDist, lo, hi, i, timeSec)),
  };

  const fovs = frames.map((f) => f.fovDeg);
  if (allDefinedInRun(fovs, lo, hi)) {
    const logFov = fovs.map((f) => Math.log(f ?? 1));
    out.fovDeg = Math.exp(splineChannel(times, logFov, lo, hi, i, timeSec));
  } else if (a.fovDeg !== undefined) {
    out.fovDeg = a.fovDeg;
  }
  const vecChannel = (pick: (f: CameraKeyframe) => Float64Vec3 | undefined): Float64Vec3 | undefined => {
    const vs = frames.map(pick);
    if (!allDefinedInRun(vs, lo, hi)) {
      const v = pick(a);
      return v ? [v[0], v[1], v[2]] : undefined;
    }
    const c = (axis: 0 | 1 | 2) =>
      splineChannel(
        times,
        vs.map((v) => (v ? v[axis] : 0)),
        lo,
        hi,
        i,
        timeSec,
      );
    return [c(0), c(1), c(2)];
  };
  const target = vecChannel((f) => f.target);
  if (target) out.target = target;
  const position = vecChannel((f) => f.position);
  if (position) out.position = position;
  if (a.startRadius !== undefined) out.startRadius = a.startRadius;
  const radii = frames.map((f) => f.orbitRadius);
  if (allDefinedInRun(radii, lo, hi)) {
    out.orbitRadius = Math.exp(
      splineChannel(
        times,
        radii.map((v) => Math.log(v ?? 1)),
        lo,
        hi,
        i,
        timeSec,
      ),
    );
  } else if (a.orbitRadius !== undefined) {
    out.orbitRadius = a.orbitRadius;
  }
  return out;
}

function clampPitch(p: number): number {
  return Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, p));
}

function allDefinedInRun<T>(vs: readonly (T | undefined)[], lo: number, hi: number): boolean {
  for (let j = lo; j <= hi; j++) if (vs[j] === undefined) return false;
  return true;
}

function isSorted(frames: readonly CameraKeyframe[]): boolean {
  for (let i = 1; i < frames.length; i++) if (!(frames[i].timeSec - frames[i - 1].timeSec >= SAME_TIME_EPS)) return false;
  return true;
}
