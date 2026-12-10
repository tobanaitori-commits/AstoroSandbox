/**
 * JPL Horizons API（https://ssd-api.jpl.nasa.gov/doc/horizons.html）の小さな道具（ADR 0042 のデータ作り）。スクリプト専用。
 */
export interface HzVec {
  jd: number;
  ms: number;
  pos: [number, number, number];
  vel: [number, number, number];
}

const BASE = 'https://ssd.jpl.nasa.gov/api/horizons.api';

async function get(params: Record<string, string>): Promise<string> {
  const q = Object.entries({ format: 'json', ...params })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  for (let k = 0; k < 5; k++) {
    try {
      const r = await fetch(`${BASE}?${q}`);
      const j = (await r.json()) as { result?: string; error?: string };
      if (j.error) throw new Error(j.error);
      return j.result ?? '';
    } catch (e) {
      if (k === 4) throw e;
      await new Promise((res) => setTimeout(res, 2000 * (k + 1)));
    }
  }
  return '';
}

/** 位置・速度の表（km・km/s）。plane：'ecliptic'（黄道 J2000）か 'frame'（ICRF の赤道）。時刻は UT */
export async function horizonsVectors(cmd: string, center: string, start: string, stop: string, step: string, plane: 'ecliptic' | 'frame'): Promise<HzVec[]> {
  const txt = await get({
    COMMAND: `'${cmd}'`,
    CENTER: `'${center}'`,
    EPHEM_TYPE: 'VECTORS',
    START_TIME: `'${start}'`,
    STOP_TIME: `'${stop}'`,
    STEP_SIZE: `'${step}'`,
    REF_PLANE: plane === 'ecliptic' ? 'ECLIPTIC' : 'FRAME',
    REF_SYSTEM: 'ICRF',
    VEC_TABLE: '2',
    OUT_UNITS: 'KM-S',
    CSV_FORMAT: 'YES',
    TIME_TYPE: 'UT',
    OBJ_DATA: 'NO',
  });
  const a = txt.indexOf('$$SOE');
  const b = txt.indexOf('$$EOE');
  if (a < 0 || b < 0) throw new Error(`Horizons: no data for ${cmd}\n${txt.slice(0, 1500)}`);
  const out: HzVec[] = [];
  for (const line of txt.slice(a + 5, b).trim().split('\n')) {
    const f = line.split(',').map((s) => s.trim());
    if (f.length < 8) continue;
    const jd = Number(f[0]);
    const n = f.slice(2, 8).map(Number);
    out.push({ jd, ms: (jd - 2440587.5) * 86400000, pos: [n[0], n[1], n[2]], vel: [n[3], n[4], n[5]] });
  }
  return out;
}

/** 接触軌道要素の表（太陽中心・黄道 J2000、TDB）。返すのは [JD, e, q(au), i, Ω, ω, Tp(JD)] の行 */
export async function horizonsElements(cmd: string, start: string, stop: string, step: string): Promise<number[][]> {
  const txt = await get({
    COMMAND: `'${cmd}'`,
    CENTER: `'500@10'`,
    EPHEM_TYPE: 'ELEMENTS',
    START_TIME: `'${start}'`,
    STOP_TIME: `'${stop}'`,
    STEP_SIZE: `'${step}'`,
    REF_PLANE: 'ECLIPTIC',
    REF_SYSTEM: 'ICRF',
    OUT_UNITS: 'AU-D',
    CSV_FORMAT: 'YES',
    OBJ_DATA: 'NO',
  });
  const a = txt.indexOf('$$SOE');
  const b = txt.indexOf('$$EOE');
  if (a < 0 || b < 0) throw new Error(`Horizons: no elements for ${cmd}\n${txt.slice(0, 1500)}`);
  const out: number[][] = [];
  for (const line of txt.slice(a + 5, b).trim().split('\n')) {
    // JDTDB, Calendar, EC, QR, IN, OM, W, Tp, N, MA, TA, A, AD, PR
    const f = line.split(',').map((s) => s.trim());
    if (f.length < 12) continue;
    out.push([Number(f[0]), Number(f[2]), Number(f[3]), Number(f[4]), Number(f[5]), Number(f[6]), Number(f[7])]);
  }
  return out;
}
