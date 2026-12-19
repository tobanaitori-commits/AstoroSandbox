import { equatorialFromSandbox } from '../physics/starCatalog';

/**
 * 望遠鏡（と目）の向きの読みと自動導入（ADR 0056）。
 * - 地平座標：立つ地点の東・北・上（ワールドの向き）に対する方位（北 0、東 90°）と高度。視線の yaw・pitch と同じ定義
 *   （world/landing.ts の standLookBasis：yaw が方位、pitch が高度）。
 * - 赤道座標：J2000 の赤経・赤緯（sandbox の座標系は黄道 J2000、starCatalog.equatorialFromSandbox）。歳差・章動は入れない
 *   [APPROXIMATION：2000 年から 26 年で赤経・赤緯が最大 ≈ 0.4° ずれる。星表・天体の位置も J2000 なので向ける先は一致する]。
 * - 導入の速さ：市販の経緯台・赤道儀の最高速（≈ 3〜8°/s）の目安で 6°/s [ILLUSTRATIVE]。
 */
export type V3 = readonly number[];

const EQ = equatorialFromSandbox();

export interface LocalFrame {
  east: V3;
  north: V3;
  up: V3;
}

const dot = (a: V3, b: V3) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

/** 向き（長さは任意）→ 方位 az [rad]（0〜2π、北から東へ）・高度 alt [rad] */
export function altAzOf(dir: V3, l: LocalFrame): { az: number; alt: number } {
  const n = Math.hypot(dir[0]!, dir[1]!, dir[2]!) || 1;
  const e = dot(dir, l.east) / n;
  const no = dot(dir, l.north) / n;
  const u = dot(dir, l.up) / n;
  let az = Math.atan2(e, no);
  if (az < 0) az += 2 * Math.PI;
  return { az, alt: Math.asin(Math.max(-1, Math.min(1, u))) };
}

/** sandbox の向き → 赤経 ra [rad]（0〜2π）・赤緯 dec [rad]（J2000） */
export function raDecOf(dir: V3): { ra: number; dec: number } {
  // EQ は行優先（赤道 = EQ · sandbox）
  const x = EQ[0]! * dir[0]! + EQ[1]! * dir[1]! + EQ[2]! * dir[2]!;
  const y = EQ[3]! * dir[0]! + EQ[4]! * dir[1]! + EQ[5]! * dir[2]!;
  const z = EQ[6]! * dir[0]! + EQ[7]! * dir[1]! + EQ[8]! * dir[2]!;
  const n = Math.hypot(x, y, z) || 1;
  let ra = Math.atan2(y, x);
  if (ra < 0) ra += 2 * Math.PI;
  return { ra, dec: Math.asin(Math.max(-1, Math.min(1, z / n))) };
}

/** 赤経・赤緯 [deg]（J2000）→ sandbox の単位ベクトル */
export function sandboxDirFromRaDec(raDeg: number, decDeg: number): [number, number, number] {
  const a = (raDeg * Math.PI) / 180;
  const d = (decDeg * Math.PI) / 180;
  const e = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  // 逆は転置（回転）
  return [EQ[0]! * e[0]! + EQ[3]! * e[1]! + EQ[6]! * e[2]!, EQ[1]! * e[0]! + EQ[4]! * e[1]! + EQ[7]! * e[2]!, EQ[2]! * e[0]! + EQ[5]! * e[1]! + EQ[8]! * e[2]!];
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 赤経 [rad] → 「6h 45m 09s」 */
export function formatRa(ra: number): string {
  let s = Math.round(((((ra / (2 * Math.PI)) % 1) + 1) % 1) * 86400);
  if (s >= 86400) s -= 86400;
  return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m ${pad(s % 60)}s`;
}

/** 赤緯 [rad] → 「−16° 42′ 58″」 */
export function formatDec(dec: number): string {
  const sign = dec < 0 ? '−' : '+';
  const s = Math.round((Math.abs(dec) * 180 * 3600) / Math.PI);
  return `${sign}${Math.floor(s / 3600)}° ${pad(Math.floor((s % 3600) / 60))}′ ${pad(s % 60)}″`;
}

/** 赤経 [deg] → (h, m, s)（0h〜23h59m59s に折り返し） */
export function raDegToHms(raDeg: number): { h: number; m: number; s: number } {
  const wrapped = ((raDeg % 360) + 360) % 360;
  let total = Math.round((wrapped / 360) * 86400);
  if (total >= 86400) total -= 86400;
  return { h: Math.floor(total / 3600), m: Math.floor((total % 3600) / 60), s: total % 60 };
}

/** (h, m, s) → 赤経 [deg]（0〜360） */
export function hmsToRaDeg(h: number, m: number, s: number): number {
  const deg = (h + m / 60 + s / 3600) * 15;
  return ((deg % 360) + 360) % 360;
}

/** 赤緯 [deg] → (sign, d, m, s)（−90°〜+90° に丸め） */
export function decDegToDms(decDeg: number): { sign: 1 | -1; d: number; m: number; s: number } {
  const clamped = Math.max(-90, Math.min(90, decDeg));
  const sign: 1 | -1 = clamped < 0 ? -1 : 1;
  const total = Math.min(90 * 3600, Math.round(Math.abs(clamped) * 3600));
  return { sign, d: Math.floor(total / 3600), m: Math.floor((total % 3600) / 60), s: total % 60 };
}

/** (sign, d, m, s) → 赤緯 [deg]（−90〜+90） */
export function dmsToDecDeg(sign: 1 | -1, d: number, m: number, s: number): number {
  const deg = sign * (Math.abs(d) + m / 60 + s / 3600);
  return Math.max(-90, Math.min(90, deg));
}

/** 赤経・赤緯の入力欄（時分秒・度分秒） */
export type RaDecField = 'raH' | 'raM' | 'raS' | 'decD' | 'decM' | 'decS';

/** 入力欄の上でホイールを 1 段回したときの動き（その欄の 1 単位、ADR 0091）。RA は赤経の角度（空の上の角ではない） */
export function raDecFieldStep(field: RaDecField): { dRaDeg: number; dDecDeg: number } {
  switch (field) {
    case 'raH':
      return { dRaDeg: 15, dDecDeg: 0 };
    case 'raM':
      return { dRaDeg: 0.25, dDecDeg: 0 };
    case 'raS':
      return { dRaDeg: 15 / 3600, dDecDeg: 0 };
    case 'decD':
      return { dRaDeg: 0, dDecDeg: 1 };
    case 'decM':
      return { dRaDeg: 0, dDecDeg: 1 / 60 };
    case 'decS':
      return { dRaDeg: 0, dDecDeg: 1 / 3600 };
  }
}

/**
 * 微動のスライダー（ADR 0091）：つかんだときの向き anchor から、空の上の角 offSkyRaDeg（東へ）・offDecDeg（北へ）だけずらした赤経・赤緯。
 * 赤経の差は ÷ cos δ（極の近くで飛びすぎないよう cos δ は 0.1 まで）
 */
export function jogRaDec(anchor: { raDeg: number; decDeg: number }, offSkyRaDeg: number, offDecDeg: number): { raDeg: number; decDeg: number } {
  const cosD = Math.max(Math.cos((anchor.decDeg * Math.PI) / 180), 0.1);
  return stepRaDecDeg(anchor.raDeg, anchor.decDeg, offSkyRaDeg / cosD, offDecDeg);
}

/** 微動のスライダーの片側の幅 [deg]：実視野の 2 倍（10″〜30°）。5 倍では高い倍率で粗すぎた（2026-12-19） */
export function jogSpanDeg(tfovArcmin: number): number {
  return Math.min(30, Math.max(10 / 3600, (2 * tfovArcmin) / 60));
}

/** 微動のスライダーの位置 x（−1..1）→ 幅に対する割合。3 乗で、真ん中の近くほど細かく動く（端で 1） */
export function jogCurve(x: number): number {
  const c = Math.max(-1, Math.min(1, x));
  return c * c * c;
}

/** 赤経・赤緯 [deg] を dRaDeg・dDecDeg だけ動かす（RA は 0..360 に折り返し、Dec は −90..+90 に丸め） */
export function stepRaDecDeg(raDeg: number, decDeg: number, dRaDeg: number, dDecDeg: number): { raDeg: number; decDeg: number } {
  const sum = raDeg + dRaDeg;
  const ra = sum >= 0 && sum < 360 ? sum : ((sum % 360) + 360) % 360;
  const dec = Math.max(-90, Math.min(90, decDeg + dDecDeg));
  return { raDeg: ra, decDeg: dec };
}

/** 導入の最高速 [rad/s]（実時間） */
export const SLEW_RATE = (6 * Math.PI) / 180;

/**
 * 導入の 1 歩：今の yaw（方位）・pitch（高度）から目標へ、空の上の角度で maxStep まで。方位は近い向きへ回る。
 * 着いた（残りが maxStep 以下）ら目標そのものと arrived
 */
export function slewStep(cur: { yaw: number; pitch: number }, tgt: { yaw: number; pitch: number }, maxStep: number): { yaw: number; pitch: number; arrived: boolean } {
  let dy = (tgt.yaw - cur.yaw) % (2 * Math.PI);
  if (dy > Math.PI) dy -= 2 * Math.PI;
  if (dy < -Math.PI) dy += 2 * Math.PI;
  const dp = tgt.pitch - cur.pitch;
  const c = Math.max(Math.cos(cur.pitch), 1e-3);
  const dist = Math.hypot(dy * c, dp);
  if (dist <= maxStep) return { yaw: cur.yaw + dy, pitch: tgt.pitch, arrived: true };
  const k = maxStep / dist;
  return { yaw: cur.yaw + dy * k, pitch: cur.pitch + dp * k, arrived: false };
}

/** オービットカメラの、注視点からカメラへの向き（cameraRig.position と同じ式） */
export function orbitOffsetDir(yaw: number, pitch: number): [number, number, number] {
  const cp = Math.cos(pitch);
  return [cp * Math.sin(yaw), Math.sin(pitch), cp * Math.cos(yaw)];
}

/** 極を越えたピッチ（|p| > 90°、自由なピッチのカメラ）を、同じ向きの |p| ≤ 90° に直す */
export function normalizeOrbitAngles(yaw: number, pitch: number): { yaw: number; pitch: number } {
  let p = pitch - 2 * Math.PI * Math.floor((pitch + Math.PI) / (2 * Math.PI));
  let y = yaw;
  if (p > Math.PI / 2) {
    p = Math.PI - p;
    y += Math.PI;
  } else if (p < -Math.PI / 2) {
    p = -Math.PI - p;
    y += Math.PI;
  }
  return { yaw: y, pitch: p };
}

/**
 * 宇宙での導入（ADR 0089）：カメラの位置 cam を変えずに視線を向き dir へ。オービットカメラの角（注視点からカメラへの向き = −dir）と、
 * 距離 distance を保った注視点を返す
 */
export function spaceAimPose(cam: readonly number[], distance: number, dir: readonly number[]): { yaw: number; pitch: number; target: [number, number, number] } {
  const l = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const d = [dir[0] / l, dir[1] / l, dir[2] / l];
  const yaw = Math.atan2(-d[0], -d[2]);
  const pitch = Math.asin(Math.max(-1, Math.min(1, -d[1])));
  return { yaw, pitch, target: [cam[0] + d[0] * distance, cam[1] + d[1] * distance, cam[2] + d[2] * distance] };
}

/** 角 (yaw, pitch) のオービットカメラで、位置 cam を保つ注視点 */
export function targetKeepingCamera(cam: readonly number[], distance: number, yaw: number, pitch: number): [number, number, number] {
  const off = orbitOffsetDir(yaw, pitch);
  return [cam[0] - off[0] * distance, cam[1] - off[1] * distance, cam[2] - off[2] * distance];
}
