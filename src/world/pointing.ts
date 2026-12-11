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
