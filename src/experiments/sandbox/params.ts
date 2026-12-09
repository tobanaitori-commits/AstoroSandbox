import bhCompanion from '../../data/scenes/bh-companion.json';
import empty from '../../data/scenes/empty.json';
import nsBinary from '../../data/scenes/neutron-star-binary.json';
import sunEarth from '../../data/scenes/sun-earth.json';
import { parseScene, type SceneDoc } from '../../world/scene';

/**
 * sandbox のシーンのプリセット（ADR 0016 §2.5、src/data/scenes/*.json）。
 * 位置・速度の出典：
 *   - sun-earth：地球の軌道長半径 1 AU・離心率 0.0167（IAU 2012 の au）。時計は太陽のまわり 0.3 AU の円軌道（水星の近く）。
 *   - bh-companion：はくちょう座 X-1 に近い組（BH 21.2 M☉・χ = 0.95、Miller-Jones et al. 2021, Science 371, 1046。
 *     伴星は MIST の 25 M☉ の線で代用 [APPROXIMATION]、間隔 0.2 AU の円軌道）。
 *   - neutron-star-binary：ハルス・テイラー連星 PSR B1913+16（m = 1.4398・1.3886 M☉、a = 1.9501×10⁹ m、e = 0.6171、
 *     Weisberg & Huang 2016, ApJ 829, 55）。半径 12 km は仮定。近点から始める。
 */

export const SANDBOX_PRESET_IDS = ['sun-earth', 'bh-companion', 'neutron-star-binary', 'empty'] as const;
export type SandboxPresetId = (typeof SANDBOX_PRESET_IDS)[number];
export const DEFAULT_SANDBOX_PRESET_ID: SandboxPresetId = 'sun-earth';

const RAW: Record<SandboxPresetId, unknown> = {
  'sun-earth': sunEarth,
  'bh-companion': bhCompanion,
  'neutron-star-binary': nsBinary,
  empty,
};

export function sandboxPresetScene(id: SandboxPresetId): SceneDoc {
  return parseScene(RAW[id]);
}

export function isSandboxPresetId(v: unknown): v is SandboxPresetId {
  return typeof v === 'string' && (SANDBOX_PRESET_IDS as readonly string[]).includes(v);
}

/** 置く面（格子と円軌道の向き）：xz（y が上）・xy・yz */
export const PLACE_PLANES = ['xz', 'xy', 'yz'] as const;
export type PlacePlane = (typeof PLACE_PLANES)[number];
export const PLANE_NORMAL: Record<PlacePlane, [number, number, number]> = { xz: [0, 1, 0], xy: [0, 0, 1], yz: [1, 0, 0] };

/** 自動の速さ：いちばん短い力学的な時間が画面で何秒になるか（ADR 0016 §2.8） */
export const AUTO_SECONDS_PER_DYNAMICAL_TIME = 20;
