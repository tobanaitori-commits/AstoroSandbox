import bhCompanion from '../../data/scenes/bh-companion.json';
import bhHoverVsFall from '../../data/scenes/bh-hover-vs-fall.json';
import bhInfall from '../../data/scenes/bh-infall.json';
import bhPlanetSurface from '../../data/scenes/bh-planet-surface.json';
import bhTimeClocks from '../../data/scenes/bh-time-clocks.json';
import whiteDwarf from '../../data/scenes/white-dwarf.json';
import brownDwarf from '../../data/scenes/brown-dwarf.json';
import gasGiantRing from '../../data/scenes/gas-giant-ring.json';
import solarOverview from '../../data/scenes/solar-overview.json';
import photosphereHalpha from '../../data/scenes/photosphere-halpha.json';
import solarInteriorWalk from '../../data/scenes/solar-interior-walk.json';
import bhPrecession from '../../data/scenes/bh-precession.json';
import bhGwChirp from '../../data/scenes/bh-gw-chirp.json';
import bhTde from '../../data/scenes/bh-tde.json';
import empty from '../../data/scenes/empty.json';
import figureEight from '../../data/scenes/figure-eight.json';
import innerSolarSystem from '../../data/scenes/inner-solar-system.json';
import kerrExtremeTimeDilation from '../../data/scenes/kerr-extreme-time-dilation.json';
import kerrHighSpinShadow from '../../data/scenes/kerr-high-spin-shadow.json';
import kerrRelativisticJet from '../../data/scenes/kerr-relativistic-jet.json';
import pythagorean from '../../data/scenes/pythagorean.json';
import pulsarLensing from '../../data/scenes/pulsar-lensing.json';
import nsSurface from '../../data/scenes/ns-surface.json';
import nsBinary from '../../data/scenes/neutron-star-binary.json';
import sunEarth from '../../data/scenes/sun-earth.json';
import totalSolarEclipse from '../../data/scenes/total-solar-eclipse.json';
import totalLunarEclipse from '../../data/scenes/total-lunar-eclipse.json';
import meteorGeminids from '../../data/scenes/meteor-geminids.json';
import asteroidAirburst from '../../data/scenes/asteroid-airburst.json';
import sl9TidalBreakup from '../../data/scenes/sl9-tidal-breakup.json';
import cometEarthOrbit from '../../data/scenes/comet-earth-orbit.json';
import cometSurfaceTail from '../../data/scenes/comet-surface-tail.json';
import cometGreatClose from '../../data/scenes/comet-great-close.json';
import cometHyakutake from '../../data/scenes/comet-hyakutake-1996.json';
import cometNeowise from '../../data/scenes/comet-neowise-2020.json';
import cometGreat from '../../data/scenes/comet-great-fictional.json';
import cometFragmentImpact from '../../data/scenes/comet-fragment-impact.json';
import binaryTransferDisk from '../../data/scenes/binary-transfer-disk.json';
import binaryTransferDirect from '../../data/scenes/binary-transfer-direct.json';
import urashimaProxima from '../../data/scenes/urashima-proxima.json';
import urashimaVega from '../../data/scenes/urashima-vega.json';
import { VIEW_FOV_RANGE, parseScene, type SceneDoc, type SceneView } from '../../world/scene';
import { solarSystemScene, type SolarSystemExtra } from '../../world/solarSystem';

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
 *   - ADR 0020（すべてのプリセットを sandbox から）：
 *     - bh-precession：nbody-lab の mercury-1pn-precession（c/v = 9、e = 0.5、遠点から）を、光速を変えずに本物の天体で作ったもの。
 *       いて座 A* の質量の BH（4.152 × 10⁶ M☉、GRAVITY Collaboration 2019, A&A 625, L10）と 1 M☉ の白色矮星を
 *       G(M+m)/(a c²) = 1/81（= (v/c)² の目安）、離心率 0.5 の軌道に置く（a ≈ 714 R☉ ≈ 3.32 au、周期 ≈ 26 時間）。
 *       初期値はニュートンのケプラー軌道の遠点（nbody-lab と同じ）。近点で GM/(rc²) ≈ 0.025 なので 1PN の範囲内。
 *       近点が 1 周あたり 6πGM/(a(1−e²)c²) ≈ 17.8° 進む（nbody-lab と同じ無次元の条件）。太陽型の恒星では潮汐破壊半径 2.44 R☉ (M/m)^(1/3) ≈ 392 R☉ が近点より外で引き裂かれる（ADR 0044）ので、
 *       同じ 1 M☉ の白色矮星（半径 約 0.008 R☉、r_t ≈ 3 R☉）にした。
 *     - bh-gw-chirp（ADR 0044 §3）：nbody-lab の binary-bh-gw-chirp（質量比 0.82、全質量 10⁶ M☉、間隔 14 GM/c² の 1PN の円軌道＋Peters の動径速度、
 *       2.5PN の放射反作用、合体の距離 5 GM/c²）。scripts/genGwChirpPreset.ts で作った。合体まで約 3,000 GM/c³（約 4 時間）。
 *     - bh-tde（ADR 0044 §4）：nbody-lab の tde-swift-j1644（10⁶ M☉ の BH、太陽型の恒星が放物線軌道で近点 r_t/1.5、ニュートン重力）。
 *       scripts/genTdePreset.ts で作った。恒星は 3 r_t から入り、r_t で破片の流れになる。
 *     - kerr-high-spin-shadow・kerr-relativistic-jet：kerr-bh の同名のプリセット（質量 10⁸ M☉、カメラは ZAMO）を、
 *       BH 1 個とシーンの視点（距離 = kerr-bh の r_g 単位の距離 × GM/c²、方位角・仰角・視野角は同じ値）で作ったもの（ADR 0021 §6）。
 *     - kerr-extreme-time-dilation：kerr-bh の同名（χ = 0.998、1.3 r_g = 0.65 r_s の順行の円軌道の観測者、ADR 0022）。速さは kerr-bh の 1.5 r_g/c 毎秒。
 *     - bh-infall：bh-showcase の infall-comparison（10 M☉、5 r_s から静止解放で落下、落下の向きは方位 0.6 rad・仰角 25°、視野角 80°、ADR 0022）。
 *       bh-showcase の公転する惑星（r = 10 R_s）は入れていない（6C-3 後半）。
 *     - bh-planet-surface：bh-showcase の planet-surface（10⁸ M☉、r = 10 r_s・傾き 10°・始めの位相 2.2 rad の円軌道を回る惑星の地表、
 *       視線は北から 0°・仰角 25° − 0.1 rad、視野角 72°、速さは bh-showcase の 8 r_s/c 毎秒、ADR 0022 §2.4）。
 *     - bh-hover-vs-fall：bh-showcase の hover-vs-fall（10⁸ M☉、2.2 r_s、画面の左にホバリング・右に落下、視野角 70°、ADR 0022 §2.4）。
 *     - bh-time-clocks：bh-showcase の time-clocks（いて座 A* 4 × 10⁶ M☉、円盤なし・格子あり、静止 2 r_s・静止から落下 6 r_s・雨滴 6 r_s の時計を
 *       仰角 25°・方位 0.6 rad ± 11° に並べ、方位 0.6 rad・仰角 25°・40 r_s の遠方の静止観測者から視野角 22° で見る、ADR 0023）。
 *     - white-dwarf・brown-dwarf・gas-giant-ring：compact-objects の同名のプリセット（天体のカタログの値、カメラは赤道半径の単位の距離・
 *       方位・仰角・視野角 40°、近接描画、ADR 0024）。gas-giant-ring の速さは compact-objects と同じ 1 秒で 1,200 秒。
 *     - solar-overview・photosphere-halpha・solar-interior-walk：sun-showcase の同名のプリセット（1 M☉・4.6 Gyr の恒星（MIST）、
 *       カメラは恒星の半径の単位の距離・方位・仰角・視野角、光球に立つ・断面、ADR 0025）。
 *     - pulsar-lensing：compact-objects の同名のプリセット（1.4 M☉・12 km・30 Hz・磁軸 80°、カメラは星の半径の 5.5 倍、視野角 40°）。
 *   - total-solar-eclipse（ADR 0029 追記 2026-12-16）：2035 年 9 月 2 日の日本の皆既日食。太陽系は天体暦（Astronomy Engine）の
 *     主な 15 天体、観測地は茨城県（北緯 36.24°・東経 140.47°、球の地球では地心緯度 36.05°）。始めは皆既の 8 分前（10:00:29 JST）、
 *     皆既は天体暦で 160.9 秒（N 体計算では約 152 秒）、太陽の高度 55°。scripts/genEclipsePreset.ts で作った。
 *   - total-lunar-eclipse（ADR 0038）：total-solar-eclipse と同じ太陽・地球に、平均距離 384,400 km の月。4,000 秒後に月の中心が地球の影の軸から
 *     北へ 1,500 km の所を通るよう scripts/genLunarEclipsePreset.ts で作った（皆既 約 1,300〜6,700 秒）。観測地は北緯 48.7°・経度 163.3°。観測の日付ではない。
 *   - meteor-geminids（ADR 0030）：太陽と地球（1 au の円軌道）、地球はふたご座流星群の極大（λ☉ = 262.2°）の位置。北緯 35° で放射点が東の空の高さ 61°。
 *     scripts/genMeteorPreset.ts で作った。流星の数は 10 倍。観測の日付ではない。
 *   - asteroid-airburst（ADR 0039）：チェリャビンスク級（直径 19.5 m・19.16 km/s・突入角 18.3°）の小惑星が、北緯 55.16° の観測者の南 40 km の上空で
 *     最も明るくなる。2 月 15 日ごろの朝（太陽の時角 −40°）、15 秒後に突入。scripts/genImpactPreset.ts で作った。観測の日付・地点の再現ではない。
 *   - sl9-tidal-breakup（ADR 0044 §5）：comet-showcase の sl9-tidal-breakup。木星と SL9 の核（半径 0.9 km・強度 30 Pa）が放物線軌道で
 *     近木点 1.35 R_J へ（3 時間前から、ニュートン重力）。近木点の約 34 分前に 21 個に分裂する。scripts/genSl9Preset.ts で作った。
 *   - comet-earth-orbit・comet-surface-tail（ADR 0044 §5）：comet-showcase の earth-orbit-comet・surface-comet-tail。彗星は近日点距離 0.5 au の
 *     放物線軌道で近日点の後、日心距離 1 au・0.8 au。地球はネオワイズのときと同じ位置、彗星の向き・時刻は見やすく選んだ。scripts/genCometShowcasePresets.ts で作った。
 *   - comet-great-close（ADR 0044 §6、6D-5 の目標シーン）：架空の大彗星が地球から 0.0151 au（記録の上で最も近づいたレクセル彗星の距離）を通る。
 *     太陽・地球はネオワイズのときの位置、月は新月の向き。最接近の 1.5 時間前の夕方の北緯 35° から。scripts/genGreatCometClosePreset.ts で作った。
 *   - comet-great-fictional（ADR 0032）：架空の大彗星。地球の位置はネオワイズと同じ JPL の値、彗星は scripts/genCometPresets.ts の design で置いた放物線軌道
 *   - comet-fragment-impact（ADR 0075）：架空の大彗星と、前の回帰で割れたかけら（半径 0.25 km）が同じ軌道を 6 時間ずれて進む。親は地球から約 58 万 km を通り、
 *     その約 4 時間後にかけらが大気に突入する。scripts/genCometFragmentPreset.ts で解いた
 *   - solar-system（ADR 0040）：開いた時刻（分の単位で切り捨て）の太陽系。太陽・8 惑星・月・ガリレオ衛星・冥王星の位置と速度は
 *     Astronomy Engine の太陽系の重心に対する値、自転軸と自転角は IAU WGCCRE 2015（src/world/solarSystem.ts）。JSON ではなくその場で作る。
 *   - comet-hyakutake-1996・comet-neowise-2020（ADR 0032）：太陽・地球・彗星の位置と速度は JPL Horizons のベクトル
 *     （1996-03-25 00:00 TDB・2020-07-15 20:00 TDB）。観測地の地方恒星時は地球の自転の位相で選んだ（scripts/genCometPresets.ts）。
 *   - urashima-proxima・urashima-vega（ADR 0102）：地球から宇宙船が固有加速度 1g で目的地へ行って帰る（rails の trip、
 *     中間点で加速から減速へ）。距離はプロキシマ・ケンタウリ 4.2465 光年（Gaia DR3 の年周視差 768.07 mas）、
 *     ベガ 25.04 光年（Hipparcos 新版の 130.23 mas、van Leeuwen 2007, A&A 474, 653）。向きは赤道 J2000 の赤経・赤緯（SIMBAD）。
 *     太陽と地球は 1 AU の円軌道（重心が原点）。出発は 2030-01-01 UTC。
 *   - binary-transfer-disk・binary-transfer-direct（ADR 0076）：円軌道の連星で、あふれる側の半径がロッシュ・ローブ（Eggleton 1983）の 1.02 倍。
 *     disk は赤色巨星（MIST 1 M☉、半径 20 R☉）→ BH 12.4 M☉（GRS 1915+105 に似た組、周期 約 33 日、円盤ができる。q ≈ 0.08 で安定）、
 *     direct は準巨星（1 M☉、半径 2.6 R☉）→ 主系列 5 M☉（アルゴル型に似た組、周期 約 1.5 日、流れが表面に当たる）。
 *     scripts/genMassTransferPresets.ts で作った。観測された組の再現ではない
 */

export const SANDBOX_PRESET_IDS = [
  'solar-system',
  'sun-earth',
  'inner-solar-system',
  'figure-eight',
  'pythagorean',
  'bh-precession',
  'bh-gw-chirp',
  'bh-tde',
  'bh-companion',
  'neutron-star-binary',
  'binary-transfer-disk',
  'binary-transfer-direct',
  'urashima-proxima',
  'urashima-vega',
  'kerr-high-spin-shadow',
  'kerr-relativistic-jet',
  'kerr-extreme-time-dilation',
  'pulsar-lensing',
  'ns-surface',
  'white-dwarf',
  'brown-dwarf',
  'gas-giant-ring',
  'solar-overview',
  'photosphere-halpha',
  'solar-interior-walk',
  'bh-infall',
  'bh-hover-vs-fall',
  'bh-planet-surface',
  'bh-time-clocks',
  'total-solar-eclipse',
  'total-lunar-eclipse',
  'comet-hyakutake-1996',
  'comet-neowise-2020',
  'comet-great-fictional',
  'comet-fragment-impact',
  'meteor-geminids',
  'asteroid-airburst',
  'sl9-tidal-breakup',
  'comet-earth-orbit',
  'comet-surface-tail',
  'comet-great-close',
  'empty',
] as const;
export type SandboxPresetId = (typeof SANDBOX_PRESET_IDS)[number];

/** 互換性（旧共有リンク・等価性テスト）のために読み込みだけ維持し、UI の一覧からは外した重複・旧展示プリセット */
export const LEGACY_SANDBOX_PRESET_IDS: readonly SandboxPresetId[] = [
  'sun-earth',
  'inner-solar-system',
  'solar-overview',
  'comet-earth-orbit',
  'comet-surface-tail',
  'comet-great-fictional',
  'gas-giant-ring',
  'bh-hover-vs-fall',
  'kerr-high-spin-shadow',
] as const;

/** 右のパネルのドロップダウンとギャラリーに表示する分類（名前は i18n の sandbox.presetGroups.<id>） */
export const SANDBOX_PRESET_GROUPS: readonly { id: string; ids: readonly SandboxPresetId[] }[] = [
  { id: 'solar', ids: ['solar-system', 'total-solar-eclipse', 'total-lunar-eclipse', 'photosphere-halpha', 'solar-interior-walk'] },
  { id: 'comet', ids: ['comet-neowise-2020', 'comet-hyakutake-1996', 'comet-great-close', 'comet-fragment-impact', 'sl9-tidal-breakup', 'meteor-geminids', 'asteroid-airburst'] },
  { id: 'nbody', ids: ['figure-eight', 'pythagorean'] },
  {
    id: 'blackHole',
    ids: ['bh-precession', 'bh-gw-chirp', 'bh-tde', 'bh-companion', 'bh-infall', 'bh-planet-surface', 'bh-time-clocks', 'kerr-relativistic-jet', 'kerr-extreme-time-dilation'],
  },
  { id: 'compact', ids: ['neutron-star-binary', 'binary-transfer-disk', 'binary-transfer-direct', 'ns-surface', 'pulsar-lensing', 'white-dwarf', 'brown-dwarf'] },
  { id: 'relativity', ids: ['urashima-proxima', 'urashima-vega'] },
  { id: 'other', ids: ['empty'] },
];
export const DEFAULT_SANDBOX_PRESET_ID: SandboxPresetId = 'sun-earth';

/** solar-system を開いたときの視点：太陽を中心に木星の軌道まで見える距離（約 6 au）、黄道の上 35° から */
export const SOLAR_SYSTEM_PRESET_EXTRA: SolarSystemExtra = { view: { focus: 1, distance: 1300, yawDeg: 20, elevationDeg: 35 } };

const RAW: Record<Exclude<SandboxPresetId, 'solar-system'>, unknown> = {
  'sun-earth': sunEarth,
  'bh-companion': bhCompanion,
  'bh-precession': bhPrecession,
  'bh-gw-chirp': bhGwChirp,
  'bh-tde': bhTde,
  'neutron-star-binary': nsBinary,
  'inner-solar-system': innerSolarSystem,
  'figure-eight': figureEight,
  pythagorean,
  'kerr-high-spin-shadow': kerrHighSpinShadow,
  'kerr-relativistic-jet': kerrRelativisticJet,
  'kerr-extreme-time-dilation': kerrExtremeTimeDilation,
  'pulsar-lensing': pulsarLensing,
  'ns-surface': nsSurface,
  'white-dwarf': whiteDwarf,
  'brown-dwarf': brownDwarf,
  'gas-giant-ring': gasGiantRing,
  'solar-overview': solarOverview,
  'photosphere-halpha': photosphereHalpha,
  'solar-interior-walk': solarInteriorWalk,
  'bh-infall': bhInfall,
  'bh-hover-vs-fall': bhHoverVsFall,
  'bh-planet-surface': bhPlanetSurface,
  'bh-time-clocks': bhTimeClocks,
  'total-solar-eclipse': totalSolarEclipse,
  'total-lunar-eclipse': totalLunarEclipse,
  'meteor-geminids': meteorGeminids,
  'asteroid-airburst': asteroidAirburst,
  'sl9-tidal-breakup': sl9TidalBreakup,
  'comet-earth-orbit': cometEarthOrbit,
  'comet-surface-tail': cometSurfaceTail,
  'comet-great-close': cometGreatClose,
  'comet-hyakutake-1996': cometHyakutake,
  'comet-neowise-2020': cometNeowise,
  'comet-great-fictional': cometGreat,
  'comet-fragment-impact': cometFragmentImpact,
  'binary-transfer-disk': binaryTransferDisk,
  'binary-transfer-direct': binaryTransferDirect,
  'urashima-proxima': urashimaProxima,
  'urashima-vega': urashimaVega,
  empty,
};

export function sandboxPresetScene(id: SandboxPresetId, now: Date = new Date()): SceneDoc {
  if (id === 'solar-system') return parseScene(solarSystemScene(new Date(Math.floor(now.getTime() / 60000) * 60000), SOLAR_SYSTEM_PRESET_EXTRA));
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

/** シーンに視点が書いていないときの既定（距離 [R☉]・方位角・仰角 [deg]・縦の視野角 [deg]） */
export const DEFAULT_SCENE_CAMERA = { distance: 400, yawDeg: 20, elevationDeg: 35, fovDeg: VIEW_FOV_RANGE.default } as const;

/** シーンの view → 開いたときのカメラ（OrbitCameraRig の distance・yaw・pitch と視野角。ADR 0021 §6） */
export function sceneCamera(view: SceneView | undefined): { distance: number; yawDeg: number; elevationDeg: number; fovDeg: number } {
  return {
    distance: view?.distance ?? DEFAULT_SCENE_CAMERA.distance,
    yawDeg: view?.yawDeg ?? DEFAULT_SCENE_CAMERA.yawDeg,
    elevationDeg: view?.elevationDeg ?? DEFAULT_SCENE_CAMERA.elevationDeg,
    fovDeg: view?.fovDeg ?? DEFAULT_SCENE_CAMERA.fovDeg,
  };
}

/** ニュートリノの絵のゲインの上限（桁、ADR 0089） */
export const NU_GAIN_MAX = 16;
