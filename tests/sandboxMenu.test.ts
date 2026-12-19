/**
 * sandbox の右クリックのメニュー（ADR 0016 §2.6）とパーマリンク。
 */
import { describe, expect, it } from 'vitest';
import { decodePermalink, encodePermalink, permalinkFromState, permalinkToPresetConfig } from '../src/core/permalink';
import type { PickInfo, TelemetryValue } from '../src/core/types';
import type { MenuItem } from '../src/ui/contextMenu';
import { buildSandboxMenu, type SandboxMenuContext } from '../src/ui/sandboxMenu';

const t = (key: string, vars?: Record<string, string | number>) => (vars ? `${key}(${Object.values(vars).join(',')})` : key);

function ctx(state: Record<string, TelemetryValue>, sent: [string, unknown][]): SandboxMenuContext {
  return { state, canUndo: false, canRedo: false, canPaste: false, t, send: (n, v) => sent.push([n, v]), edit: () => {} };
}

const sunState: Record<string, TelemetryValue> = {
  bodiesCount: 1,
  focusId: -1,
  b0Id: 7,
  b0Spec: JSON.stringify({ id: 7, name: '', class: 'star', initialMass: 1, ageYr: 4.6e9 }),
  b0Mass: 1,
  b0X: 0,
  b0Y: 0,
  b0Z: 0,
};

const labelOf = (m: MenuItem) => (typeof m === 'object' && 'label' in m ? m.label : null);

describe('sandbox の右クリックのメニュー', () => {
  it('何もない所：種類ごとに「円軌道で（いちばん重力の強い天体のまわり）／止まった状態で」を置ける', () => {
    const sent: [string, unknown][] = [];
    const info: PickInfo = { target: null, point: [10, 0, 0], normal: [0, 1, 0] };
    const items = buildSandboxMenu(ctx(sunState, sent), info, new Map([[7, [0, 0, 0]]]));
    const planet = items.find((m) => labelOf(m) === 'sandbox.menu.placeKind(sandbox.classes.planet)');
    expect(planet && typeof planet === 'object' && 'children' in planet).toBe(true);
    if (!planet || typeof planet !== 'object' || !('children' in planet)) return;
    const circ = planet.children[0];
    if (typeof circ !== 'object' || !('action' in circ)) throw new Error('no action');
    expect(circ.label).toContain('sandbox.classes.star 7');
    expect(circ.disabled).toBe(false);
    circ.action();
    expect(sent[0]).toEqual(['add', { class: 'planet', x: 10, y: 0, z: 0, nx: 0, ny: 1, nz: 0, motion: 'circular' }]);
  });

  it('重力のある天体がなければ円軌道は選べない', () => {
    const info: PickInfo = { target: null, point: [1, 0, 0], normal: [0, 1, 0] };
    const items = buildSandboxMenu(ctx({ bodiesCount: 0 }, []), info);
    const star = items.find((m) => labelOf(m) === 'sandbox.menu.placeKind(sandbox.classes.star)');
    if (!star || typeof star !== 'object' || !('children' in star)) throw new Error('no submenu');
    const circ = star.children[0];
    expect(typeof circ === 'object' && 'disabled' in circ && circ.disabled).toBe(true);
  });

  it('天体の上：別の天体に入れ替える（質量はそのまま／標準の値で、ADR 0064）', () => {
    const sent: [string, unknown][] = [];
    const items = buildSandboxMenu(ctx(sunState, sent), { target: { kind: 'body', index: 7 }, point: null, normal: null });
    const rep = items.find((m) => labelOf(m) === 'sandbox.menu.replace');
    if (!rep || typeof rep !== 'object' || !('children' in rep)) throw new Error('no replace');
    const bh = rep.children.find((m) => labelOf(m) === 'sandbox.classes.black_hole');
    if (!bh || typeof bh !== 'object' || !('children' in bh)) throw new Error('no bh');
    const keep = bh.children[0];
    if (typeof keep !== 'object' || !('action' in keep)) throw new Error('no action');
    keep.action();
    expect(sent).toEqual([['replace', { id: 7, class: 'black_hole', keepMass: 1 }]]);
    const probe = rep.children.find((m) => labelOf(m) === 'sandbox.classes.probe');
    expect(probe && typeof probe === 'object' && 'action' in probe).toBe(true);
  });

  it('天体の上：追う・円軌道にする・コピー・外す', () => {
    const sent: [string, unknown][] = [];
    const items = buildSandboxMenu(ctx(sunState, sent), { target: { kind: 'body', index: 7 }, point: null, normal: null });
    const remove = items.find((m) => labelOf(m) === 'sandbox.menu.remove');
    if (!remove || typeof remove !== 'object' || !('action' in remove)) throw new Error('no remove');
    remove.action();
    expect(sent).toEqual([['remove', 7]]);
    expect(items.some((m) => labelOf(m) === 'sandbox.menu.follow')).toBe(true);
  });

  it('置く面と交わらないときは理由と「注視点の近くに置く」', () => {
    const items = buildSandboxMenu(ctx({ bodiesCount: 0 }, []), {
      target: null,
      point: null,
      normal: null,
      reasonKey: 'sandbox.pick.edgeOn',
    });
    expect(items.some((m) => typeof m === 'object' && 'header' in m && m.header === 'sandbox.pick.edgeOn')).toBe(true);
    expect(items.some((m) => labelOf(m) === 'sandbox.menu.addNearCenter')).toBe(true);
  });

  it('地上視点の空の右クリックでは「この座標を望遠鏡で覗く」「この座標へ導入・追尾」を出す', () => {
    const sent: [string, unknown][] = [];
    const groundState: Record<string, TelemetryValue> = {
      ...sunState,
      standOn: 3,
      standKind: 'rocky',
      scopeOn: false,
    };
    const info: PickInfo = {
      target: null,
      point: null,
      normal: null,
      sky: { raDeg: 101.25, decDeg: -16.75, azDeg: 180, altDeg: 35 },
    };
    const items = buildSandboxMenu(ctx(groundState, sent), info);
    expect(items.some((m) => labelOf(m) === 'sandbox.menu.placeKind(sandbox.classes.planet)')).toBe(false);
    const peek = items.find((m) => labelOf(m) === 'sandbox.menu.peekCoordScope');
    expect(peek && typeof peek === 'object' && 'action' in peek).toBe(true);
    if (peek && typeof peek === 'object' && 'action' in peek) peek.action();
    expect(sent[0]).toEqual(['pointRaDec', { raDeg: 101.25, decDeg: -16.75, instant: 1, scope: 1 }]);
  });
});

describe('sandbox のパーマリンク', () => {
  it('preset だけを往復し、不正な preset は捨てる', () => {
    const s = decodePermalink('?exp=sandbox&preset=neutron-star-binary');
    expect(s).toEqual({ exp: 'sandbox', preset: 'neutron-star-binary' });
    expect(decodePermalink(encodePermalink(s))).toEqual(s);
    expect(decodePermalink('?exp=sandbox&preset=nope')).toEqual({ exp: 'sandbox' });
    expect(permalinkToPresetConfig({ exp: 'sandbox' })).toEqual({ preset: 'sun-earth' });
    expect(permalinkFromState('sandbox', { preset: 'empty' })).toEqual({ exp: 'sandbox', preset: 'empty' });
  });
});
