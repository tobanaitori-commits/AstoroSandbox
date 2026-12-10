/**
 * 時計の配置（Phase 6 / 6A、ADR 0013・ADR 0014）。three.js 非依存の純粋ロジック。
 *
 * 単位系：R_s = 1, c = 1。時刻は PG 座標時 T（R_s/c）。座標系：PG デカルト（BH 中心が原点、y 軸が円盤の回転軸）。
 *
 * - 時計は種類・半径に加え、方向 dir（単位ベクトル。静止・落下はこの動径上、円軌道は φ = 0 の方向）、円軌道の面の法線 normal、
 *   解放時刻 epoch（PG 座標時）を持つ。途中で置いた時計はその時点の T で解放される。
 * - シュワルツシルト時空は T の平行移動で不変（∂_T はキリングベクトル）なので、時計の状態は wl.at(T − epoch) で厳密に求まる。
 *   T < epoch（巻き戻しで置く前に戻ったとき）は解放前の姿（静止落下は r₀ で静止、他は世界線の過去への延長）。
 * - 配置の変更は EditHistory に記録し、元に戻す／やり直しができる。時刻の巻き戻し（スナップショット）は配置を持たない（ADR 0014 §2.3）。
 * - ID は単調に増やし、削除・元に戻すのあとも使い回さない（スナップショットのカメラは ID で覚える）。
 */
import type { Float64Vec3 } from '../../core/floatingOrigin';
import { EditHistory } from '../../core/editHistory';
import { circularOrbitTetrad, freeFallFromRestTetrad, raindropTetrad, staticTetrad, type Tetrad } from '../../physics/schwarzschild';
import type { ClockEvent } from '../../physics/schwarzschildClocks';
import { CLOCK_RADIUS_RANGE, DEFAULT_CLOCKS, MAX_CLOCKS, clampClockRadius, type ClockKind, type ClockSpec } from './params';

export interface PlacedClock extends ClockSpec {
  id: number;
  /** 動径方向（単位ベクトル） */
  dir: Float64Vec3;
  /** 円軌道の面の法線（dir に垂直な単位ベクトル。他の種類では使わない） */
  normal: Float64Vec3;
  /** 解放した PG 座標時 */
  epoch: number;
}

export interface ClockBoardState {
  clocks: PlacedClock[];
  /** 最後にリスタートした PG 座標時（時空図・表の「解放から」の起点） */
  origin: number;
}

export type PlacementIssue = 'full' | 'staticInside' | 'circularInside' | 'releaseInside' | 'tooFar';

/** 置けない理由（置けるなら null）。count は今の時計の数 */
export function placementIssue(kind: ClockKind, r: number, count: number): PlacementIssue | null {
  if (count >= MAX_CLOCKS) return 'full';
  const range = CLOCK_RADIUS_RANGE[kind];
  if (!Number.isFinite(r) || r > range.max) return 'tooFar';
  if (r < range.min) return kind === 'static' ? 'staticInside' : kind === 'circular' ? 'circularInside' : 'releaseInside';
  return null;
}

/** y 軸まわりの回転 */
export function rotateY(v: Float64Vec3, a: number): Float64Vec3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]];
}

const cross = (a: Float64Vec3, b: Float64Vec3): Float64Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Float64Vec3, b: Float64Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = (v: Float64Vec3): Float64Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** 円軌道の面の中で dir に直交する方向 e2 = normal × dir（円軌道の位置 r (cos φ dir + sin φ e2)） */
export function circularPlaneE2(dir: Float64Vec3, normal: Float64Vec3): Float64Vec3 {
  return normalize(cross(normal, dir));
}

/** 時計の位置（円軌道は r (cos φ dir + sin φ e2)、他は dir 上の r）。e2 = circularPlaneE2(dir, normal) */
export function placedClockPosition(spec: { kind: ClockKind; radius: number; dir: Float64Vec3 }, e2: Float64Vec3, ev: ClockEvent): Float64Vec3 {
  const e1 = spec.dir;
  if (spec.kind === 'circular') {
    const c = Math.cos(ev.phi);
    const s = Math.sin(ev.phi);
    return [spec.radius * (c * e1[0] + s * e2[0]), spec.radius * (c * e1[1] + s * e2[1]), spec.radius * (c * e1[2] + s * e2[2])];
  }
  return [e1[0] * ev.r, e1[1] * ev.r, e1[2] * ev.r];
}

/** 時計に乗った観測者のテトラッド（PG） */
export function placedClockTetrad(spec: { kind: ClockKind; radius: number; dir: Float64Vec3 }, e2: Float64Vec3, ev: ClockEvent, pos: Float64Vec3): Tetrad {
  switch (spec.kind) {
    case 'static':
      return staticTetrad(pos);
    case 'circular':
      return circularOrbitTetrad(pos, cross(spec.dir, e2));
    case 'raindrop':
      return raindropTetrad(pos);
    case 'dropFromRest':
      return ev.uR === 0 ? staticTetrad(pos) : freeFallFromRestTetrad(pos, spec.radius);
  }
}

/** dir に垂直な法線（希望の法線 want を dir に直交化。平行なら x 軸、それも平行なら z 軸を使う） */
export function orthogonalNormal(dir: Float64Vec3, want: Float64Vec3): Float64Vec3 {
  for (const w of [want, [1, 0, 0] as Float64Vec3, [0, 0, 1] as Float64Vec3]) {
    const d = dot(w, dir);
    const v: Float64Vec3 = [w[0] - d * dir[0], w[1] - d * dir[1], w[2] - d * dir[2]];
    if (Math.hypot(v[0], v[1], v[2]) > 1e-6) return normalize(v);
  }
  return [0, 1, 0];
}

/** 時計 c の時刻（解放から）：T − epoch */
export function clockLocalTime(c: PlacedClock, T: number): number {
  return T - c.epoch;
}

/** 既存の方向と重ならない次の方向：基準から y 軸まわりに 0, +1, −1, +2, … 間隔で、どの時計とも 0.75 間隔以上離れた最初のもの */
export function nextClockDirection(existing: readonly Float64Vec3[], base: Float64Vec3, spacing: number): Float64Vec3 {
  for (let k = 0; k < 24; k++) {
    const m = k === 0 ? 0 : k % 2 === 1 ? (k + 1) / 2 : -k / 2;
    const d = rotateY(base, m * spacing);
    if (existing.every((e) => Math.acos(Math.min(1, Math.max(-1, dot(e, d)))) >= 0.75 * spacing)) return d;
  }
  return [...base];
}

export type AddResult = { ok: true; id: number } | { ok: false; issue: PlacementIssue };

export interface PlaceAt {
  /** 置く点（実際の位置） */
  point: Float64Vec3;
  /** 置く面の法線（円軌道はこの面の中を回る） */
  normal: Float64Vec3;
}

export class ClockBoard {
  private s: ClockBoardState;
  private nextId = 1;
  private readonly history = new EditHistory<ClockBoardState>({
    limit: 100,
    coalesceMs: 800,
  });
  private clip: { kind: ClockKind; radius: number } | null = null;
  /** 配置が変わるたびに増える（世界線の作り直しの判定用） */
  version = 0;

  constructor(
    private readonly base: Float64Vec3,
    private readonly spacing: number,
    defaults: readonly ClockSpec[] = DEFAULT_CLOCKS,
    T = 0,
  ) {
    this.s = this.layout(defaults, T);
  }

  /** 既定の並び：基準方向から y 軸まわりに等間隔、すべて T で解放 */
  private layout(specs: readonly ClockSpec[], T: number): ClockBoardState {
    const n = specs.length;
    const clocks = specs.map((d, i): PlacedClock => {
      const dir = rotateY(this.base, (i - (n - 1) / 2) * this.spacing);
      return {
        id: this.nextId++,
        kind: d.kind,
        radius: d.radius,
        dir,
        normal: orthogonalNormal(dir, [0, 1, 0]),
        epoch: T,
      };
    });
    return { clocks, origin: T };
  }

  /** プリセットの時計に置き換える（空でもよい）。元に戻すの履歴は消す（プリセットの切り替えは編集ではない）。クリップボードは残す */
  reset(specs: readonly ClockSpec[], T: number): void {
    this.s = this.layout(specs, T);
    this.history.clear();
    this.version++;
  }

  get state(): Readonly<ClockBoardState> {
    return this.s;
  }

  get clocks(): readonly PlacedClock[] {
    return this.s.clocks;
  }

  get canUndo(): boolean {
    return this.history.canUndo;
  }

  get canRedo(): boolean {
    return this.history.canRedo;
  }

  get canPaste(): boolean {
    return this.clip !== null;
  }

  indexOf(id: number): number {
    return this.s.clocks.findIndex((c) => c.id === id);
  }

  private commit(next: ClockBoardState, key?: string, time?: number): void {
    this.history.record(this.s, key !== undefined ? { key, time } : {});
    this.s = next;
    this.version++;
  }

  private place(kind: ClockKind, radius: number, T: number, at?: PlaceAt): AddResult {
    let dir: Float64Vec3;
    let normal: Float64Vec3;
    let r = radius;
    if (at) {
      r = Math.hypot(at.point[0], at.point[1], at.point[2]);
      const issue = placementIssue(kind, r, this.s.clocks.length);
      if (issue) return { ok: false, issue };
      dir = normalize(at.point);
      normal = orthogonalNormal(dir, at.normal);
    } else {
      const issue = placementIssue(kind, r, this.s.clocks.length);
      if (issue) return { ok: false, issue };
      dir = nextClockDirection(
        this.s.clocks.map((c) => c.dir),
        this.base,
        this.spacing,
      );
      normal = orthogonalNormal(dir, [0, 1, 0]);
    }
    const id = this.nextId++;
    this.commit({
      ...this.s,
      clocks: [...this.s.clocks, { id, kind, radius: r, dir, normal, epoch: T }],
    });
    return { ok: true, id };
  }

  /** 時計を置く（at を省くと、空いた方向に既定の半径で置く）。T は今の PG 座標時（解放時刻になる） */
  add(kind: ClockKind, T: number, at?: PlaceAt): AddResult {
    return this.place(kind, CLOCK_RADIUS_RANGE[kind].default, T, at);
  }

  remove(index: number): boolean {
    if (!this.s.clocks[index]) return false;
    this.commit({
      ...this.s,
      clocks: this.s.clocks.filter((_, i) => i !== index),
    });
    return true;
  }

  setKind(index: number, kind: ClockKind): boolean {
    const cur = this.s.clocks[index];
    if (!cur || cur.kind === kind) return false;
    const next = { ...cur, kind, radius: clampClockRadius(kind, cur.radius) };
    this.commit({
      ...this.s,
      clocks: this.s.clocks.map((c, i) => (i === index ? next : c)),
    });
    return true;
  }

  /** 半径を変える（範囲に収める）。同じ時計への連続した変更は 1 回の「元に戻す」にまとめる */
  setRadius(index: number, r: number, timeMs?: number): boolean {
    const cur = this.s.clocks[index];
    if (!cur) return false;
    const radius = clampClockRadius(cur.kind, r);
    if (radius === cur.radius) return false;
    this.commit(
      {
        ...this.s,
        clocks: this.s.clocks.map((c, i) => (i === index ? { ...c, radius } : c)),
      },
      `radius:${cur.id}`,
      timeMs,
    );
    return true;
  }

  /** すべての時計を時刻 T で解放し直す（record = false は視点の切り替えなど編集ではないとき） */
  restart(T: number, record = true): void {
    const next: ClockBoardState = {
      origin: T,
      clocks: this.s.clocks.map((c) => ({ ...c, epoch: T })),
    };
    if (record) this.commit(next);
    else {
      this.s = next;
      this.version++;
    }
  }

  copy(index: number): boolean {
    const c = this.s.clocks[index];
    if (!c) return false;
    this.clip = { kind: c.kind, radius: c.radius };
    return true;
  }

  /** 貼り付け：at があればその点（半径は点で決まる）、なければ空いた方向にコピーした半径で置く */
  paste(T: number, at?: PlaceAt): AddResult {
    if (!this.clip) return { ok: false, issue: 'full' };
    return this.place(this.clip.kind, this.clip.radius, T, at);
  }

  undo(): boolean {
    const prev = this.history.undo(this.s);
    if (!prev) return false;
    this.s = prev;
    this.version++;
    return true;
  }

  redo(): boolean {
    const next = this.history.redo(this.s);
    if (!next) return false;
    this.s = next;
    this.version++;
    return true;
  }
}

/**
 * 画面分割のとき、画面全体の NDC x を左右どちらの視点のものかと、その視点の NDC x [−1, 1] に写す。
 * splitFrac は左の領域の幅 ÷ 全幅（描画は左 floor(W/2)、右 W − floor(W/2)）。null なら分割なし。
 */
export function splitViewportNdc(ndcX: number, splitFrac: number | null): { index: number; ndcX: number } {
  if (splitFrac === null) return { index: 0, ndcX };
  const u = (ndcX + 1) / 2;
  if (u < splitFrac) return { index: 0, ndcX: (u / splitFrac) * 2 - 1 };
  return { index: 1, ndcX: ((u - splitFrac) / (1 - splitFrac)) * 2 - 1 };
}
