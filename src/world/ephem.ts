/**
 * 同梱の天体暦のデータ（ADR 0042）：惑星の衛星（scripts/buildSatellites.ts が作る）。読み込むと rails のデータに登録する。
 * キーは "sat:<名前>"。
 */
import satellites from '../data/ephem/satellites.json';
import { registerRailSource, type KeplerRail } from './rails';

export interface SatelliteEntry {
  key: string;
  name: string;
  naif: number;
  /** 親の惑星（solarSystem.ts の SolarBodyKey） */
  parent: string;
  /** GM [km³/s²]、平均半径 [km] */
  gm: number;
  radiusKm: number;
  /** Horizons との角度のずれの最大（1850〜2150 年）[deg] */
  maxErrDeg: number;
  rail: KeplerRail;
}

export const SATELLITES = satellites as unknown as readonly SatelliteEntry[];

export const satelliteRailKey = (s: SatelliteEntry) => `sat:${s.key}`;

for (const s of SATELLITES) registerRailSource(satelliteRailKey(s), s.rail);
