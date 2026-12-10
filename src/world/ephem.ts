/**
 * 同梱の天体暦のデータ（ADR 0042）：惑星の衛星（scripts/buildSatellites.ts）・探査機（scripts/buildProbes.ts）。
 * 読み込むと rails のデータに登録する。キーは "sat:<名前>"・"probe:<名前>"。
 */
import artificial from '../data/ephem/artificial.json';
import probes from '../data/ephem/probes.json';
import satellites from '../data/ephem/satellites.json';
import { registerRailSource, type KeplerRail, type TrackRail } from './rails';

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

export interface ProbeEntry {
  key: string;
  name: string;
  naif: number;
  /** 日時 [ms UTC]、位置・速度（太陽中心、黄道 J2000、km・km/s） */
  t: number[];
  data: number[];
}

export const PROBES = probes as unknown as readonly ProbeEntry[];

export const probeRailKey = (p: ProbeEntry) => `probe:${p.key}`;

export const probeRail = (p: ProbeEntry): TrackRail => ({ kind: 'track', t: p.t, data: p.data });

for (const p of PROBES) registerRailSource(probeRailKey(p), probeRail(p));

/** 人工衛星（scripts/buildArtificial.ts、地球のまわりの kepler。使える日時の範囲つき）。キーは "art:<名前>" */
export interface ArtificialEntry {
  key: string;
  name: string;
  radiusKm: number;
  rail: KeplerRail;
}

export const ARTIFICIAL = artificial as unknown as readonly ArtificialEntry[];

export const artificialRailKey = (a: ArtificialEntry) => `art:${a.key}`;

for (const a of ARTIFICIAL) registerRailSource(artificialRailKey(a), a.rail);
