/**
 * stellar-evolution の再生シナリオ（three.js 非依存・決定的）。
 * advance(dt) の dt は画面（映像）の秒。同じ dt の列なら同じ状態になる（撮影モードの再現性）。
 *
 * 時間：年齢 ageYr [年]（ZAMS = 0）。時間倍率は「画面 1 秒あたりの年」。
 * 自動の時間倍率は、トラックの各区間（表の点と点の間）を決まった画面秒で再生する倍率
 *   scale = 区間の長さ / SEGMENT_SCREEN_S(段階)
 * （主系列の 10⁹ 年も、惑星状星雲の 10⁴ 年も見える長さにする。見かけの時間圧縮 [ILLUSTRATIVE]）。
 * 重い星はトラックの終端で重力崩壊し、その後 AFTERLIFE_SCREEN_S 秒だけ残骸を見せる（年齢は終端のまま）。
 */
import { stellarFate } from '../../physics/phaseTransitions';
import { stellarStateAt, trackEndAge, trackSegment, type StellarPhaseId, type StellarTrack } from '../../physics/stellarEvolution';

/** 区間を再生する画面の秒 */
const SEGMENT_SCREEN_S: Partial<Record<StellarPhaseId, number>> = { ms: 6, white_dwarf: 5 };
const DEFAULT_SEGMENT_SCREEN_S = 4;
/** 重力崩壊の後に残骸を見せる画面の秒 */
export const AFTERLIFE_SCREEN_S = 14;

export class StellarSim {
  autoTimeScale = true;
  manualScale = 1e7;
  ageYr = 0;
  /** 重力崩壊からの画面の秒（崩壊する前、または崩壊しない星は −1） */
  collapseAgeS = -1;
  readonly collapses: boolean;
  private readonly endAge: number;

  constructor(readonly track: StellarTrack) {
    this.endAge = trackEndAge(track);
    this.collapses = stellarFate(track.initialMassSolar).remnant !== 'white_dwarf';
  }

  get finished(): boolean {
    if (this.ageYr < this.endAge) return false;
    return !this.collapses || this.collapseAgeS > AFTERLIFE_SCREEN_S;
  }

  get phase(): StellarPhaseId {
    return stellarStateAt(this.track, this.ageYr).phase;
  }

  /** 画面 1 秒あたりの年 */
  get timeScale(): number {
    if (!this.autoTimeScale) return this.manualScale;
    const p = this.track.points;
    const i = trackSegment(this.track, this.ageYr);
    const seconds = SEGMENT_SCREEN_S[p[i].phase] ?? DEFAULT_SEGMENT_SCREEN_S;
    return (p[i + 1].ageYr - p[i].ageYr) / seconds;
  }

  advance(dt: number): void {
    if (!(dt > 0)) return;
    let rest = dt;
    // 区間の境目と終端をまたぐときは区切って進める（倍率が区間ごとに変わるため）
    while (rest > 1e-12) {
      if (this.ageYr >= this.endAge) {
        if (this.collapses) this.collapseAgeS = Math.max(this.collapseAgeS, 0) + rest;
        return;
      }
      const scale = this.timeScale;
      const p = this.track.points;
      const next = this.autoTimeScale ? p[trackSegment(this.track, this.ageYr) + 1].ageYr : this.endAge;
      const toNext = (next - this.ageYr) / scale;
      if (rest >= toNext) {
        this.ageYr = next;
        rest -= toNext;
        if (next >= this.endAge && this.collapses) this.collapseAgeS = 0;
      } else {
        this.ageYr += rest * scale;
        rest = 0;
      }
    }
  }

  /** 段階マーカーへ移動する。トラックにないマーカーなら false */
  jump(marker: string): boolean {
    const point = this.track.points.find((q) => q.marker === marker);
    if (!point) return false;
    this.seek(point.ageYr);
    return true;
  }

  /** 年齢へ移動する（範囲外は端へ）。終端へ移動したときは崩壊の瞬間から */
  seek(ageYr: number): void {
    const a = Number.isFinite(ageYr) ? Math.min(this.endAge, Math.max(0, ageYr)) : 0;
    this.ageYr = a;
    this.collapseAgeS = this.collapses && a >= this.endAge ? 0 : -1;
  }
}
