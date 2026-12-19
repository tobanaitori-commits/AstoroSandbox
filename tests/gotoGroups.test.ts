// 自動導入の一覧の分け方（ADR 0061）：天体は種類ごと、深宇宙天体は星雲・星団・銀河、地平線の下は外す
import { describe, expect, it } from 'vitest';
import { DSO_TYPE, dsoGroupOf, gotoBodyGroup, gotoGroups, parseUpKeys } from '../src/world/gotoGroups';
import { GOTO_DSOS } from '../src/world/gotoTargets';

describe('深宇宙天体の種類', () => {
  it('同梱の 128 個すべてに種類がある', () => {
    for (const d of GOTO_DSOS) expect(DSO_TYPE[d.id], d.id).toBeDefined();
  });
  it('代表的な天体の組', () => {
    expect(dsoGroupOf('M42')).toBe('nebulae');
    expect(dsoGroupOf('M57')).toBe('nebulae');
    expect(dsoGroupOf('M1')).toBe('nebulae');
    expect(dsoGroupOf('M45')).toBe('clusters');
    expect(dsoGroupOf('M13')).toBe('clusters');
    expect(dsoGroupOf('M31')).toBe('galaxies');
    expect(dsoGroupOf('LMC')).toBe('galaxies');
    expect(dsoGroupOf('NGC 5139')).toBe('clusters');
  });
});

describe('シーンの天体の組', () => {
  const sun = { id: 0, cls: 'star' as const, mass: 1, parentId: null };
  const earth = { id: 1, cls: 'planet' as const, mass: 3e-6, parentId: 0 };
  const moon = { id: 2, cls: 'planet' as const, mass: 3.7e-8, parentId: 1 };
  const ceres = { id: 3, cls: 'planet' as const, mass: 4.7e-10, parentId: 0 };
  const vesta = { id: 4, cls: 'planet' as const, mass: 1.3e-10, parentId: 0 };
  const comet = { id: 5, cls: 'comet' as const, mass: 1e-17, parentId: 0 };
  const probe = { id: 6, cls: 'probe' as const, mass: 1e-27, parentId: 0 };
  const rows = [sun, earth, moon, ceres, vesta, comet, probe];
  it('親が惑星なら衛星、質量で惑星・準惑星・小惑星', () => {
    expect(gotoBodyGroup(sun, rows)).toBe('stars');
    expect(gotoBodyGroup(earth, rows)).toBe('planets');
    expect(gotoBodyGroup(moon, rows)).toBe('moons');
    expect(gotoBodyGroup(ceres, rows)).toBe('dwarfs');
    expect(gotoBodyGroup(vesta, rows)).toBe('small');
    expect(gotoBodyGroup(comet, rows)).toBe('comets');
    expect(gotoBodyGroup(probe, rows)).toBe('probes');
  });

  it('一覧：立っている天体と地平線の下の目標は外し、空の組は出さない。選んでいる目標は下でも残す', () => {
    const up = parseUpKeys('body:0,body:2,star:Sirius,dso:M42,dso:M31');
    const g = gotoGroups(rows, 1, up, 'body:5');
    const keys = g.map((x) => x.key);
    // 並びは惑星・衛星を先に（よく見るもの）
    expect(keys).toEqual(['moons', 'stars', 'comets', 'brightStars', 'nebulae', 'galaxies']);
    expect(g.find((x) => x.key === 'comets')!.items).toEqual(['body:5']);
    expect(g.find((x) => x.key === 'brightStars')!.items).toEqual(['star:Sirius']);
    // 立っている地球は出さない
    expect(g.flatMap((x) => x.items)).not.toContain('body:1');
  });

  it('地平線の情報がない（宇宙にいる・まだ届かない）ときは全部出す', () => {
    const g = gotoGroups(rows, 1, null, '');
    expect(g.find((x) => x.key === 'clusters')!.items.length).toBeGreaterThan(30);
    // 惑星は立っている地球だけなので組ごと出さない
    expect(g.find((x) => x.key === 'planets')).toBeUndefined();
  });
});
