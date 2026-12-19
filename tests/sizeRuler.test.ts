import { describe, expect, it } from 'vitest';
import {
  GRS_LAT_DEG,
  GRS_MAP_LON_DEG,
  RULER_REFS,
  chooseRulerRef,
  formatRulerKm,
  formatRulerRatio,
  grsBodyDir,
  offsetFromPosition,
  placeAtOffset,
  placeBeside,
  refById,
  refScaleKm,
  rulerRatio,
  spotBodyDir,
} from '../src/render/sandbox/sizeRuler';

const id = (r: { id: string }) => r.id;

describe('chooseRulerRef（大きさの物差し、ADR 0108）', () => {
  it('白色矮星（半径 5,840 km）は地球（前の「地球の大きさと比べる」と同じ）', () => {
    expect(id(chooseRulerRef(5840))).toBe('earth');
  });
  it('木星は自分（木星）を除いて地球、太陽は木星', () => {
    expect(id(chooseRulerRef(69911))).toBe('earth');
    // 赤道半径（71,492 km）でも自分は除く
    expect(id(chooseRulerRef(71492))).toBe('earth');
    expect(id(chooseRulerRef(695700))).toBe('jupiter');
  });
  it('地球は月、月は日本列島、土星は木星', () => {
    expect(id(chooseRulerRef(6371))).toBe('moon');
    expect(id(chooseRulerRef(1737.4))).toBe('japan');
    expect(id(chooseRulerRef(58232))).toBe('jupiter');
  });
  it('小さな天体：ケレスは東京〜大阪、中性子星は東京 23 区、彗星の核 3 km は富士山、0.2 km はスカイツリー', () => {
    expect(id(chooseRulerRef(470))).toBe('tokyoOsaka');
    expect(id(chooseRulerRef(12))).toBe('tokyo');
    expect(id(chooseRulerRef(3))).toBe('fuji');
    expect(id(chooseRulerRef(0.2))).toBe('skytree');
  });
  it('赤色超巨星（太陽の 1000 倍）は地球の軌道', () => {
    expect(id(chooseRulerRef(695700 * 1000))).toBe('earthOrbit');
  });
  it('いちばん小さい物差しより小さければいちばん小さい物差し', () => {
    expect(id(chooseRulerRef(0.01))).toBe('skytree');
  });
  it('物差しは小さい順に並ぶ', () => {
    for (let i = 1; i < RULER_REFS.length; i++) expect(refScaleKm(RULER_REFS[i])).toBeGreaterThan(refScaleKm(RULER_REFS[i - 1]));
  });
});

describe('rulerRatio', () => {
  it('木星の直径は地球の約 11 倍', () => {
    expect(rulerRatio(2 * 69911, refById('earth'))).toBeCloseTo(10.97, 1);
  });
  it('高さで比べる物差し（富士山）は高さに対して', () => {
    expect(rulerRatio(3.776 * 2, refById('fuji'))).toBeCloseTo(2, 5);
  });
});

describe('placeBeside', () => {
  const view = { W: 1000, H: 800 };
  it('左に置ける所は左（名前は右に出るので）', () => {
    const p = placeBeside({ x: 500, y: 400, r: 100 }, { halfW: 20, halfH: 20 }, view, 10);
    expect(p.side).toBe('left');
    expect(p.x).toBeCloseTo(500 - 100 - 10 - 20);
    expect(p.y).toBe(400);
  });
  it('左が画面の外なら右', () => {
    const p = placeBeside({ x: 120, y: 400, r: 100 }, { halfW: 20, halfH: 20 }, view, 10);
    expect(p.side).toBe('right');
  });
  it('横に収まらなければ天体と同じ中心に重ねる', () => {
    const q = placeBeside({ x: 520, y: 380, r: 300 }, { halfW: 330, halfH: 330 }, view, 10);
    expect(q).toEqual({ x: 520, y: 380, side: 'over' });
  });
  it('天体が画面より大きければ天体の上に重ねる（画面の中）', () => {
    const p = placeBeside({ x: 500, y: 400, r: 3000 }, { halfW: 30, halfH: 30 }, view, 10);
    expect(p.side).toBe('over');
    expect(p.x - 30).toBeGreaterThanOrEqual(0);
    expect(p.x + 30).toBeLessThanOrEqual(1000);
    expect(p.y + 30).toBeLessThanOrEqual(800);
  });
});

describe('模様の位置（描画のシェーダーの回し方の逆）', () => {
  it('黒点：太陽の模様の自転の角 rot で回した向きを、シェーダーと同じ回し方で戻すと元の向き', () => {
    const spot: [number, number, number] = [0.3, 0.4, Math.sqrt(1 - 0.25)];
    for (const rot of [0, 0.7, 2.5, -1.2]) {
      const n = spotBodyDir(spot, rot);
      const cr = Math.cos(rot);
      const sr = Math.sin(rot);
      // sunShaders.ts：q = (cr n.x − sr n.z, n.y, sr n.x + cr n.z)
      const q = [cr * n[0] - sr * n[2], n[1], sr * n[0] + cr * n[2]];
      expect(q[0]).toBeCloseTo(spot[0], 10);
      expect(q[1]).toBeCloseTo(spot[1], 10);
      expect(q[2]).toBeCloseTo(spot[2], 10);
    }
  });
  it('大赤斑：木星の地図の uv（pmUv）に戻すと地図の位置', () => {
    for (const angle of [0, 1.3, 4.0]) {
      const c = grsBodyDir(angle, 1);
      // compactShaders.ts：sa = −angle、q = (c.x cos sa + c.z sin sa, c.y, −c.x sin sa + c.z cos sa)
      const sa = -angle;
      const q = [c[0] * Math.cos(sa) + c[2] * Math.sin(sa), c[1], -c[0] * Math.sin(sa) + c[2] * Math.cos(sa)];
      const l = Math.hypot(q[0], q[1], q[2]);
      const lon = (Math.atan2(q[0] / l, q[2] / l) * 180) / Math.PI;
      const lat = (Math.asin(q[1] / l) * 180) / Math.PI;
      expect(lon).toBeCloseTo(GRS_MAP_LON_DEG, 6);
      expect(lat).toBeCloseTo(GRS_LAT_DEG, 6);
    }
  });
});

describe('表示の書式', () => {
  it('長さ：1 km 未満は m、ほかは有効数字 3 桁', () => {
    expect(formatRulerKm(0.634, 'ja')).toBe('634 m');
    expect(formatRulerKm(139822, 'en')).toBe('140,000 km');
    expect(formatRulerKm(12742, 'ja')).toBe('12,700 km');
  });
  it('倍率', () => {
    expect(formatRulerRatio(109.2, 'en')).toBe('109');
    expect(formatRulerRatio(10.97, 'en')).toBe('11');
    expect(formatRulerRatio(1.08, 'en')).toBe('1.1');
    expect(formatRulerRatio(0.273, 'en')).toBe('0.27');
  });
});

describe('シーンの display.sizeRuler（ADR 0108）', () => {
  it('古い earthCompare は地球の物差しとして読む', async () => {
    const { parseScene } = await import('../src/world/scene');
    const base = { format: 'astrosandbox-scene', version: 1, bodies: [] };
    expect(parseScene({ ...base, display: { earthCompare: true } }).display?.sizeRuler).toEqual({ ref: 'earth', at: 'body' });
    expect(parseScene({ ...base, display: { sizeRuler: { ref: 'fuji', at: 'feature' } } }).display?.sizeRuler).toEqual({ ref: 'fuji', at: 'feature' });
    expect(parseScene({ ...base, display: { sizeRuler: { ref: 'nope' } } }).display?.sizeRuler).toEqual({ ref: 'auto', at: 'body' });
  });
});

describe('動かした物差し（ADR 0108 追記）', () => {
  const view = { W: 1000, H: 800 };
  it('ずれは天体の画面の半径が単位：拡大しても同じ側', () => {
    const off = offsetFromPosition({ x: 500, y: 400, r: 100 }, 700, 300);
    expect(off).toEqual({ u: 2, v: -1 });
    const p = placeAtOffset({ x: 500, y: 400, r: 50 }, off, { halfW: 10, halfH: 10 }, view);
    expect(p).toEqual({ x: 600, y: 350, side: 'moved' });
  });
  it('画面の外へは出さない', () => {
    const p = placeAtOffset({ x: 500, y: 400, r: 300 }, { u: 3, v: 0 }, { halfW: 20, halfH: 20 }, view);
    expect(p.x).toBe(1000 - 20 - 8);
  });
  it('天体の円に重ねたら over（半透明で描く）', () => {
    const p = placeAtOffset({ x: 500, y: 400, r: 100 }, { u: 0.3, v: 0 }, { halfW: 20, halfH: 20 }, view);
    expect(p.side).toBe('over');
  });
});
