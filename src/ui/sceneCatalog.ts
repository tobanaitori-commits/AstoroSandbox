import { SANDBOX_PRESET_GROUPS, type SandboxPresetId } from '../experiments/sandbox/params';

/**
 * シーンのギャラリーの中身（ADR 0057 §11・12）：サンドボックスのプリセット（組ごと）、専用の実験、やってみよう。
 * 名前と説明は i18n（プリセットは sandbox.presets.<id>、実験は experiments.selector.*、やってみようは ui.challenges.<id>）
 */

export type ExperimentId =
  | 'bh-showcase'
  | 'kerr-bh'
  | 'sun-showcase'
  | 'compact-objects'
  | 'comet-showcase'
  | 'nbody-lab'
  | 'supernova-lab'
  | 'stellar-evolution'
  | 'wormhole-lab'
  | 'sandbox'
  | 'phase0-spike';

export const EXPERIMENT_IDS: readonly ExperimentId[] = [
  'bh-showcase',
  'kerr-bh',
  'sun-showcase',
  'compact-objects',
  'comet-showcase',
  'nbody-lab',
  'supernova-lab',
  'stellar-evolution',
  'wormhole-lab',
  'sandbox',
  'phase0-spike',
];

export interface ExperimentEntry {
  id: ExperimentId;
  icon: string;
  /** sandbox：自由に置く、showcase：専用の見せ方の実験、dev：開発用 */
  kind: 'sandbox' | 'showcase' | 'dev';
}

/** 並び：サンドボックス → 専用の実験 → 開発用（実験は消さない。TODO「Phase の実験の整理」） */
const EXPERIMENT_ENTRIES: readonly ExperimentEntry[] = [
  { id: 'sandbox', icon: '🪐', kind: 'sandbox' },
  { id: 'bh-showcase', icon: '🕳️', kind: 'showcase' },
  { id: 'kerr-bh', icon: '🌀', kind: 'showcase' },
  { id: 'sun-showcase', icon: '☀️', kind: 'showcase' },
  { id: 'compact-objects', icon: '💫', kind: 'showcase' },
  { id: 'comet-showcase', icon: '☄️', kind: 'showcase' },
  { id: 'nbody-lab', icon: '♾️', kind: 'showcase' },
  { id: 'supernova-lab', icon: '💥', kind: 'showcase' },
  { id: 'stellar-evolution', icon: '⭐', kind: 'showcase' },
  { id: 'wormhole-lab', icon: '🌌', kind: 'showcase' },
  { id: 'phase0-spike', icon: '🔧', kind: 'dev' },
];

/** includeDev：開発用（技術スパイク）も入れるか（「くわしく」のとき） */
export function experimentEntries(includeDev: boolean): readonly ExperimentEntry[] {
  return includeDev ? EXPERIMENT_ENTRIES : EXPERIMENT_ENTRIES.filter((e) => e.kind !== 'dev');
}

/** 実験の名前の i18n キー */
export const EXPERIMENT_LABEL: Record<ExperimentId, string> = {
  'bh-showcase': 'experiments.selector.bhShowcase',
  'kerr-bh': 'experiments.selector.kerrBh',
  'sun-showcase': 'experiments.selector.sunShowcase',
  'compact-objects': 'experiments.selector.compactObjects',
  'comet-showcase': 'experiments.selector.cometShowcase',
  'nbody-lab': 'experiments.selector.nbodyLab',
  'supernova-lab': 'experiments.selector.supernovaLab',
  'stellar-evolution': 'experiments.selector.stellarEvolution',
  'wormhole-lab': 'experiments.selector.wormholeLab',
  sandbox: 'experiments.selector.sandbox',
  'phase0-spike': 'experiments.selector.phase0',
};

const GROUP_ICON: Record<string, string> = {
  solar: '☀️',
  comet: '☄️',
  nbody: '♾️',
  blackHole: '🕳️',
  compact: '💫',
  relativity: '🚀',
  other: '✨',
};

const PRESET_ICON: Partial<Record<SandboxPresetId, string>> = {
  'solar-system': '🪐',
  'sun-earth': '🌍',
  'inner-solar-system': '🪐',
  'total-solar-eclipse': '🌑',
  'total-lunar-eclipse': '🌕',
  'solar-overview': '☀️',
  'photosphere-halpha': '🔥',
  'solar-interior-walk': '🔬',
  'meteor-geminids': '🌠',
  'asteroid-airburst': '💥',
  'sl9-tidal-breakup': '🪨',
  'figure-eight': '♾️',
  'pythagorean': '📐',
  'bh-gw-chirp': '〰️',
  'bh-tde': '🌪️',
  'bh-time-clocks': '⏱️',
  'bh-infall': '⬇️',
  'kerr-relativistic-jet': '🌀',
  'neutron-star-binary': '💫',
  'binary-transfer-disk': '🌀',
  'binary-transfer-direct': '🔴',
  'urashima-proxima': '🚀',
  'urashima-vega': '🚀',
  'pulsar-lensing': '📡',
  'ns-surface': '🌟',
  'white-dwarf': '⚪',
  'brown-dwarf': '🟤',
  'gas-giant-ring': '🪐',
  empty: '✨',
};

/** プリセットのアイコン（無ければ組のアイコン） */
export function presetIcon(id: SandboxPresetId): string {
  const own = PRESET_ICON[id];
  if (own) return own;
  const g = SANDBOX_PRESET_GROUPS.find((x) => x.ids.includes(id));
  return (g && GROUP_ICON[g.id]) ?? '✨';
}

/** ギャラリーの組（右のパネルのドロップダウンと同じ分け方。名前は sandbox.presetGroups.<id>） */
export function galleryGroups(): readonly { id: string; icon: string; ids: readonly SandboxPresetId[] }[] {
  return SANDBOX_PRESET_GROUPS.map((g) => ({ id: g.id, icon: GROUP_ICON[g.id] ?? '✨', ids: g.ids }));
}

export interface Challenge {
  id: string;
  preset: SandboxPresetId;
  icon: string;
}

/** やってみよう（ADR 0057 §12）：目的のはっきりした遊び方。選ぶとプリセットを開き、やることの案内を出す */
export const CHALLENGES: readonly Challenge[] = [
  { id: 'eclipse', preset: 'total-solar-eclipse', icon: '🌑' },
  { id: 'land', preset: 'solar-system', icon: '🌍' },
  { id: 'meteors', preset: 'meteor-geminids', icon: '🌠' },
  { id: 'blackHole', preset: 'bh-infall', icon: '🕳️' },
  { id: 'threeBody', preset: 'figure-eight', icon: '♾️' },
  { id: 'build', preset: 'empty', icon: '✨' },
  { id: 'redMoon', preset: 'total-lunar-eclipse', icon: '🌕' },
  { id: 'cometTails', preset: 'comet-neowise-2020', icon: '☄️' },
];
