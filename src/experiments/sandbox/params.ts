import bhCompanion from '../../data/scenes/bh-companion.json';
import empty from '../../data/scenes/empty.json';
import figureEight from '../../data/scenes/figure-eight.json';
import innerSolarSystem from '../../data/scenes/inner-solar-system.json';
import pythagorean from '../../data/scenes/pythagorean.json';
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
 *   - ADR 0017 §2.6（既存の実験 nbody-lab の三体のプリセット化と太陽系）：
 *     - figure-eight：三体の 8 の字解（Chenciner & Montgomery 2000, Ann. Math. 152, 881。G = m = 1 の初期値
 *       x₁ = −x₂ = (0.97000436, −0.24308753)、v₃ = −2v₁ = (−0.93240737, −0.86473146)）を 1 単位 = 1 au、質量 1 M☉ の恒星 3 つで。
 *       周期は 6.32591398 √(L³/GM)（約 1.004 年）。
 *     - pythagorean：ピタゴラスの三体（Burrau 1913、Szebehely & Peters 1967, AJ 72, 876）。質量 3・4・5 M☉ の BH を
 *       (1, 3)・(−2, −1)・(1, −1) au（xz 面）に静止させる（重心が原点）。
 *     - inner-solar-system：太陽・水星・金星・地球・火星・木星。軌道は同じ面の円軌道の近似 [APPROXIMATION]
 *       （長半径・質量は NASA の惑星の諸元、半径は平均半径）。初期の位相は重ならないように選んだ値（観測の日付ではない）。
 */

export const SANDBOX_PRESET_IDS = [
  'sun-earth',
  'inner-solar-system',
  'figure-eight',
  'pythagorean',
  'bh-companion',
  'neutron-star-binary',
  'empty',
] as const;
export type SandboxPresetId = (typeof SANDBOX_PRESET_IDS)[number];
export const DEFAULT_SANDBOX_PRESET_ID: SandboxPresetId = 'sun-earth';

const RAW: Record<SandboxPresetId, unknown> = {
  'sun-earth': sunEarth,
  'bh-companion': bhCompanion,
  'neutron-star-binary': nsBinary,
  'inner-solar-system': innerSolarSystem,
  'figure-eight': figureEight,
  pythagorean,
  empty,
};

export function sandboxPresetScene(id: SandboxPresetId): SceneDoc {
  return parseScene(RAW[id]);
}

export function isSandboxPresetId(v: unknown): v is SandboxPresetId {
  return typeof v === 'string' && (SANDBOX_PRESET_IDS as readonly string[]).includes(v);
}

/** 置く面（格子と円軌道の向き）：xz（y が上）・xy・yz・view（選んだ天体を通り視線に垂直、ADR 0017 §2.3） */
export const PLACE_PLANES = ['xz', 'xy', 'yz', 'view'] as const;
export type PlacePlane = (typeof PLACE_PLANES)[number];
/** 座標面の法線（view の法線は視線の向きで、実験がそのつど決める） */
export const PLANE_NORMAL: Record<Exclude<PlacePlane, 'view'>, [number, number, number]> = { xz: [0, 1, 0], xy: [0, 0, 1], yz: [1, 0, 0] };

/** 自動の速さ：いちばん短い力学的な時間が画面で何秒になるか（ADR 0016 §2.8） */
export const AUTO_SECONDS_PER_DYNAMICAL_TIME = 20;
